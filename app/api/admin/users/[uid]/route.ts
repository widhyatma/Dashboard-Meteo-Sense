// app/api/admin/users/[uid]/route.ts
// Vercel Node.js Serverless API Route for updating, syncing claims, disabling, and deleting users.

import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { getAdminAuth, getAdminFirestore } from "@/lib/firebaseAdmin";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";
import {
  mapAuthAndFirestoreUser,
  mapFirebaseAuthAdminError,
  normalizeRole,
} from "@/lib/server/adminUsersMapper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const updateUserSchema = z.object({
  displayName: z.string().trim().min(1, "Nama tampilan tidak boleh kosong.").max(120).optional(),
  email: z.string().trim().email("Format email tidak valid.").max(254).optional(),
  password: z
    .string()
    .refine((val) => val === "" || val.length >= 6, {
      message: "Password baru minimal 6 karakter.",
    })
    .refine((val) => val.length <= 128, {
      message: "Password maksimal 128 karakter.",
    })
    .optional(),
  disabled: z.boolean().optional(),
  role: z.enum(["Admin", "User"]).optional(),
  syncClaimOnly: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ uid: string }> }
) {
  const authResult = await requireAdminAuth(request);
  if (!authResult.ok) return authResult.response;

  const { uid: rawUid } = await context.params;
  const uid = (rawUid || "").trim();
  if (!uid || uid.length > 128) {
    return NextResponse.json(
      { ok: false, error: "UID pengguna tidak valid.", code: "invalid_uid" },
      { status: 400 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Payload JSON tidak valid." },
      { status: 400 }
    );
  }

  const parsed = updateUserSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || "Payload pembaruan tidak valid.";
    return NextResponse.json(
      { ok: false, error: firstIssue, code: "validation_error" },
      { status: 400 }
    );
  }

  const body = parsed.data;
  const isSelf = uid === authResult.admin.uid;

  // Self-Lockout Guard (server-side enforcement)
  if (isSelf && body.disabled === true) {
    return NextResponse.json(
      {
        ok: false,
        error: "Tidak diizinkan menonaktifkan akun Anda sendiri.",
        code: "self_lockout_disable",
      },
      { status: 400 }
    );
  }
  if (isSelf && body.role && body.role !== "Admin") {
    return NextResponse.json(
      {
        ok: false,
        error: "Tidak diizinkan menurunkan role akun Anda sendiri dari Admin.",
        code: "self_lockout_demote",
      },
      { status: 400 }
    );
  }

  try {
    const adminAuth = getAdminAuth();
    const adminDb = getAdminFirestore();
    const userDocRef = adminDb.collection("users").doc(uid);

    const [existingUser, existingDoc] = await Promise.all([
      adminAuth.getUser(uid),
      userDocRef.get(),
    ]);

    const existingFsData = existingDoc.exists
      ? ((existingDoc.data() || {}) as Record<string, unknown>)
      : null;
    const existingClaims = (existingUser.customClaims || {}) as Record<string, unknown>;
    const previousClaimRole = normalizeRole(existingClaims.role);
    const previousFsRole = normalizeRole(existingFsData?.role);
    const previousEffectiveRole = previousClaimRole || previousFsRole || "User";

    // Fast path: synchronize Custom Claims & Firestore document for legacy accounts
    if (body.syncClaimOnly) {
      const syncedRole = body.role ?? previousEffectiveRole;
      if (isSelf && syncedRole !== "Admin") {
        return NextResponse.json(
          {
            ok: false,
            error: "Tidak diizinkan menurunkan role akun Anda sendiri dari Admin.",
            code: "self_lockout_demote",
          },
          { status: 400 }
        );
      }

      await adminAuth.setCustomUserClaims(uid, {
        ...existingClaims,
        role: syncedRole,
      });

      const resolvedDisplayName =
        (existingUser.displayName || "").trim() ||
        (typeof existingFsData?.displayName === "string"
          ? existingFsData.displayName.trim()
          : "") ||
        (existingUser.email ? existingUser.email.split("@")[0] : uid);

      await userDocRef.set(
        {
          uid,
          email: existingUser.email || (typeof existingFsData?.email === "string" ? existingFsData.email : ""),
          displayName: resolvedDisplayName,
          role: syncedRole,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      const refreshed = await adminAuth.getUser(uid);
      return NextResponse.json({
        ok: true,
        user: mapAuthAndFirestoreUser(refreshed, {
          ...(existingFsData || {}),
          uid,
          email: refreshed.email || "",
          displayName: resolvedDisplayName,
          role: syncedRole,
        }),
      });
    }

    // Standard partial update
    const authUpdate: {
      displayName?: string;
      email?: string;
      password?: string;
      disabled?: boolean;
    } = {};

    if (body.displayName !== undefined) {
      authUpdate.displayName = body.displayName;
    }
    if (body.email !== undefined) {
      authUpdate.email = body.email.toLowerCase();
    }
    if (body.password && body.password.length >= 6) {
      authUpdate.password = body.password;
    }
    if (body.disabled !== undefined) {
      authUpdate.disabled = body.disabled;
    }

    if (Object.keys(authUpdate).length > 0) {
      await adminAuth.updateUser(uid, authUpdate);
    }

    const nextRole = body.role ?? previousEffectiveRole;
    const roleChanged = body.role !== undefined && body.role !== previousEffectiveRole;
    const claimNeedsSync = body.role !== undefined && previousClaimRole !== body.role;

    if (roleChanged || claimNeedsSync) {
      await adminAuth.setCustomUserClaims(uid, {
        ...existingClaims,
        role: nextRole,
      });
    }

    const fsPatch: Record<string, unknown> = {
      uid,
      email: authUpdate.email ?? existingUser.email ?? "",
      displayName:
        authUpdate.displayName ??
        existingUser.displayName ??
        (typeof existingFsData?.displayName === "string" ? existingFsData.displayName : "") ??
        uid,
      role: nextRole,
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (!existingDoc.exists) {
      fsPatch.createdAt = FieldValue.serverTimestamp();
    }

    await userDocRef.set(fsPatch, { merge: true });

    // Revoke refresh tokens if newly disabled or demoted from Admin
    const newlyDisabled = !existingUser.disabled && body.disabled === true;
    const demotedFromAdmin = previousEffectiveRole === "Admin" && nextRole === "User";
    if (newlyDisabled || demotedFromAdmin) {
      await adminAuth.revokeRefreshTokens(uid);
    }

    const refreshed = await adminAuth.getUser(uid);
    return NextResponse.json({
      ok: true,
      revokedSessions: newlyDisabled || demotedFromAdmin,
      user: mapAuthAndFirestoreUser(refreshed, {
        ...(existingFsData || {}),
        ...fsPatch,
      }),
    });
  } catch (err) {
    const mapped = mapFirebaseAuthAdminError(err);
    console.error(`[PATCH /api/admin/users/${uid}] Error:`, mapped.code);
    return NextResponse.json(
      { ok: false, error: mapped.message, code: mapped.code },
      { status: mapped.status }
    );
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ uid: string }> }
) {
  const authResult = await requireAdminAuth(request);
  if (!authResult.ok) return authResult.response;

  const { uid: rawUid } = await context.params;
  const uid = (rawUid || "").trim();
  if (!uid || uid.length > 128) {
    return NextResponse.json(
      { ok: false, error: "UID pengguna tidak valid.", code: "invalid_uid" },
      { status: 400 }
    );
  }

  // Self-Lockout Guard
  if (uid === authResult.admin.uid) {
    return NextResponse.json(
      {
        ok: false,
        error: "Tidak diizinkan menghapus akun Anda sendiri.",
        code: "self_lockout_delete",
      },
      { status: 400 }
    );
  }

  try {
    const adminAuth = getAdminAuth();
    const adminDb = getAdminFirestore();

    await adminAuth.deleteUser(uid);

    // Best-effort Firestore profile cleanup (ignore if doc does not exist)
    try {
      await adminDb.collection("users").doc(uid).delete();
    } catch (fsErr) {
      console.warn(`[DELETE /api/admin/users/${uid}] Firestore cleanup warning:`, fsErr);
    }

    return NextResponse.json({ ok: true, deletedUid: uid });
  } catch (err) {
    const mapped = mapFirebaseAuthAdminError(err);
    console.error(`[DELETE /api/admin/users/${uid}] Error:`, mapped.code);
    return NextResponse.json(
      { ok: false, error: mapped.message, code: mapped.code },
      { status: mapped.status }
    );
  }
}
