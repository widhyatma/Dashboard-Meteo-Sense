"use client";

import React, { useState, useEffect } from "react";
import { Edit, Eye, EyeOff, KeyRound, Loader2, ShieldAlert } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  AdminUserRecord,
  UpdateAdminUserPayload,
  UserRole,
} from "@/lib/adminUsersTypes";
import { generateSecurePassword } from "./adminUsersClient";

export interface EditUserDialogProps {
  targetUser: AdminUserRecord | null;
  isSelf: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  submitting: boolean;
  onSubmit: (uid: string, payload: UpdateAdminUserPayload) => Promise<void>;
}

export function EditUserDialog({
  targetUser,
  isSelf,
  open,
  onOpenChange,
  submitting,
  onSubmit,
}: EditUserDialogProps) {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole>("User");
  const [disabled, setDisabled] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open && targetUser) {
      setDisplayName(targetUser.displayName || "");
      setEmail(targetUser.email || "");
      setRole(targetUser.role);
      setDisabled(targetUser.disabled);
      setNewPassword("");
      setShowPassword(false);
      setLocalError(null);
    }
  }, [open, targetUser]);

  if (!targetUser) return null;

  const handleGenerate = () => {
    setNewPassword(generateSecurePassword(12));
    setShowPassword(true);
    setLocalError(null);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = displayName.trim();
    const trimmedEmail = email.trim().toLowerCase();

    if (!trimmedName) {
      setLocalError("Nama tampilan tidak boleh kosong.");
      return;
    }
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setLocalError("Format alamat email tidak valid.");
      return;
    }
    if (newPassword && newPassword.length < 6) {
      setLocalError("Password baru minimal 6 karakter.");
      return;
    }

    setLocalError(null);

    const payload: UpdateAdminUserPayload = {
      displayName: trimmedName,
      email: trimmedEmail,
      role: isSelf ? "Admin" : role,
      disabled: isSelf ? false : disabled,
    };
    if (newPassword) {
      payload.password = newPassword;
    }

    await onSubmit(targetUser.uid, payload);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
            <Edit className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            Edit Pengguna &amp; Password
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500 font-mono truncate">
            UID: {targetUser.uid}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleFormSubmit} className="space-y-4 py-1">
          {isSelf && (
            <div className="p-2.5 rounded-lg border border-amber-300/70 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-[11px] flex items-start gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Ini adalah akun Anda sendiri. Penurunan role dan penonaktifan dikunci untuk mencegah self-lockout.
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="edit-user-name" className="text-xs font-semibold">
              Nama Tampilan
            </Label>
            <Input
              id="edit-user-name"
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-user-email" className="text-xs font-semibold">
              Alamat Email
            </Label>
            <Input
              id="edit-user-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-user-role" className="text-xs font-semibold">
              Hak Akses (Role)
            </Label>
            <Select
              value={role}
              onValueChange={(v) => setRole(v as UserRole)}
              disabled={isSelf}
            >
              <SelectTrigger id="edit-user-role" className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="User" className="text-xs">
                  User (Akses Pemantauan)
                </SelectItem>
                <SelectItem value="Admin" className="text-xs">
                  Admin (Akses Penuh &amp; Kelola Sistem)
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center justify-between gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
            <div>
              <Label htmlFor="edit-user-active" className="text-xs font-semibold cursor-pointer">
                Status Akun Aktif
              </Label>
              <p className="text-[11px] text-slate-500">
                {disabled
                  ? "Akun nonaktif; sesi refresh akan dicabut saat disimpan."
                  : "Pengguna dapat login ke sistem."}
              </p>
            </div>
            <Switch
              id="edit-user-active"
              checked={!disabled}
              disabled={isSelf}
              onCheckedChange={(checked) => setDisabled(!checked)}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="edit-user-password" className="text-xs font-semibold">
                Password Baru (Opsional)
              </Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleGenerate}
                className="h-6 px-2 text-[11px] text-indigo-600 dark:text-indigo-400 gap-1"
              >
                <KeyRound className="h-3 w-3" />
                Buat Otomatis
              </Button>
            </div>
            <div className="relative">
              <Input
                id="edit-user-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                placeholder="Kosongkan jika tidak mengubah password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="h-9 text-xs pr-9 font-mono"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                aria-label={showPassword ? "Sembunyikan password" : "Tampilkan password"}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {localError && (
            <p className="text-xs text-rose-600 dark:text-rose-400 font-medium">{localError}</p>
          )}

          <DialogFooter className="gap-2 sm:gap-0 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
              className="text-xs h-9"
            >
              Batal
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={submitting}
              className="text-xs h-9 bg-indigo-600 hover:bg-indigo-700 text-white gap-1.5"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Menyimpan...
                </>
              ) : (
                "Simpan Perubahan"
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
