"use client";

import React, { useState, useEffect } from "react";
import { UserPlus, Eye, EyeOff, KeyRound, Loader2 } from "lucide-react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { CreateAdminUserPayload, UserRole } from "@/lib/adminUsersTypes";
import { generateSecurePassword } from "./adminUsersClient";

export interface AddUserDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  submitting: boolean;
  onSubmit: (payload: CreateAdminUserPayload) => Promise<void>;
}

export function AddUserDialog({
  open,
  onOpenChange,
  submitting,
  onSubmit,
}: AddUserDialogProps) {
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("User");
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDisplayName("");
      setEmail("");
      setPassword("");
      setRole("User");
      setShowPassword(false);
      setLocalError(null);
    }
  }, [open]);

  const handleGenerate = () => {
    setPassword(generateSecurePassword(12));
    setShowPassword(true);
    setLocalError(null);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setLocalError("Masukkan alamat email yang valid.");
      return;
    }
    if (password.length < 6) {
      setLocalError("Password minimal 6 karakter.");
      return;
    }
    setLocalError(null);
    await onSubmit({
      email: trimmedEmail,
      password,
      displayName: displayName.trim() || undefined,
      role,
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
            <UserPlus className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            Tambah Pengguna Baru
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500">
            Akun langsung dibuat di Firebase Authentication beserta Custom Claim dan dokumen profil tanpa mengganggu sesi login Anda.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleFormSubmit} className="space-y-4 py-1">
          <div className="space-y-1.5">
            <Label htmlFor="add-user-email" className="text-xs font-semibold">
              Alamat Email <span className="text-rose-500">*</span>
            </Label>
            <Input
              id="add-user-email"
              type="email"
              required
              autoComplete="off"
              placeholder="operator@domain.id"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="add-user-name" className="text-xs font-semibold">
              Nama Tampilan
            </Label>
            <Input
              id="add-user-name"
              type="text"
              placeholder="Opsional (default dari awalan email)"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="add-user-password" className="text-xs font-semibold">
                Password <span className="text-rose-500">*</span>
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
                id="add-user-password"
                type={showPassword ? "text" : "password"}
                required
                minLength={6}
                autoComplete="new-password"
                placeholder="Minimal 6 karakter"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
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

          <div className="space-y-1.5">
            <Label htmlFor="add-user-role" className="text-xs font-semibold">
              Hak Akses (Role)
            </Label>
            <Select value={role} onValueChange={(v) => setRole(v as UserRole)}>
              <SelectTrigger id="add-user-role" className="h-9 text-xs">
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
                <>
                  <UserPlus className="h-3.5 w-3.5" />
                  Buat Pengguna
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
