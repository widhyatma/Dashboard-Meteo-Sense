// app/api/admin/users/route.ts
// Vercel Node.js Serverless API Route for listing and creating Firebase Auth users.

import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { z } from "zod";
import { getAdminAuth, getAdminFirestore } from "@/lib/firebaseAdmin";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";
import {
  buildUsersSummary,
  mapAuthAndFirestoreUser,
  mapFirebaseAuthAdminError,
} from "@/lib/server/adminUsersMapper";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createUserSchema = z.object({
  email: z.string().trim().email("Format email tidak valid.").max(254),
  password: z.string().min(6, "Password minimal 6 karakter.").max(128),
  displayName: z.string().trim().max(120, "Nama tampilan maksimal 120 karakter.").optional(),
  role: z.enum(["Admin", "User"]).default("User"),
});

export async function GET(request: Request) {
  const authResult = await requireAdminAuth(request);
  if (!authResult.ok) return authResult.response;

  try {
    const adminAuth = getAdminAuth();
    const adminDb = getAdminFirestore();

    // 1. Fetch all Firebase Auth accounts (iterate pageToken if > 1000 users)
    const authUsers = [];
    let nextPageToken: string | undefined;
    do {
      const page = await adminAuth.listUsers(1000, nextPageToken);
      authUsers.push(...page.users);
      nextPageToken = page.pageToken;
    } while (nextPageToken);

    // 2. Fetch Firestore users collection once and index by uid
    const fsSnapshot = await adminDb.collection("users").get();
    const fsMap = new Map<string, Record<string, unknown>>();
    for (const docSnap of fsSnapshot.docs) {
      fsMap.set(docSnap.id, (docSnap.data() || {}) as Record<string, unknown>);
    }

    // 3. Merge Auth + Firestore records
    const users = authUsers.map((userRecord) =>
      mapAuthAndFirestoreUser(userRecord, fsMap.get(userRecord.uid) || null)
    );

    users.sort((a, b) => {
      const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
      const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
      return tb - ta;
    });

    return NextResponse.json({
      ok: true,
      users,
      summary: buildUsersSummary(users),
    });
  } catch (err) {
    const mapped = mapFirebaseAuthAdminError(err);
    console.error("[GET /api/admin/users] Error:", mapped.code);
    return NextResponse.json(
      { ok: false, error: mapped.message, code: mapped.code },
      { status: mapped.status }
    );
  }
}

export async function POST(request: Request) {
  const authResult = await requireAdminAuth(request);
  if (!authResult.ok) return authResult.response;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Payload JSON tidak valid." },
      { status: 400 }
    );
  }

  const parsed = createUserSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message || "Data pengguna tidak valid.";
    return NextResponse.json(
      { ok: false, error: firstIssue, code: "validation_error" },
      { status: 400 }
    );
  }

  const email = parsed.data.email.toLowerCase();
  const displayName = parsed.data.displayName?.trim() || email.split("@")[0];
  const { password, role } = parsed.data;

  try {
    const adminAuth = getAdminAuth();
    const adminDb = getAdminFirestore();

    const userRecord = await adminAuth.createUser({
      email,
      password,
      displayName,
      emailVerified: false,
      disabled: false,
    });

    await adminAuth.setCustomUserClaims(userRecord.uid, { role });

    await adminDb
      .collection("users")
      .doc(userRecord.uid)
      .set(
        {
          uid: userRecord.uid,
          email,
          displayName,
          role,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

    const refreshedRecord = await adminAuth.getUser(userRecord.uid);
    const createdUser = mapAuthAndFirestoreUser(refreshedRecord, {
      uid: userRecord.uid,
      email,
      displayName,
      role,
    });

    return NextResponse.json({ ok: true, user: createdUser }, { status: 201 });
  } catch (err) {
    const mapped = mapFirebaseAuthAdminError(err);
    console.error("[POST /api/admin/users] Error:", mapped.code);
    return NextResponse.json(
      { ok: false, error: mapped.message, code: mapped.code },
      { status: mapped.status }
    );
  }
}
