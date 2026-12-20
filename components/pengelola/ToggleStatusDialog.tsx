"use client";

import React from "react";
import { UserCheck, UserX, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { AdminUserRecord } from "@/lib/adminUsersTypes";

export interface ToggleStatusDialogProps {
  targetUser: AdminUserRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  submitting: boolean;
  onConfirm: (user: AdminUserRecord, nextDisabled: boolean) => Promise<void>;
}

export function ToggleStatusDialog({
  targetUser,
  open,
  onOpenChange,
  submitting,
  onConfirm,
}: ToggleStatusDialogProps) {
  if (!targetUser) return null;

  const willDisable = !targetUser.disabled;

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-bold flex items-center gap-2 text-slate-900 dark:text-slate-100">
            {willDisable ? (
              <UserX className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            ) : (
              <UserCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            )}
            {willDisable ? "Nonaktifkan Akun Pengguna" : "Aktifkan Kembali Akun"}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500 leading-relaxed pt-1">
            {willDisable ? (
              <>
                Akun <strong className="text-slate-800 dark:text-slate-200">{targetUser.email || targetUser.displayName}</strong>{" "}
                akan dinonaktifkan dan seluruh refresh token sesi aktifnya akan dicabut segera.
              </>
            ) : (
              <>
                Akun <strong className="text-slate-800 dark:text-slate-200">{targetUser.email || targetUser.displayName}</strong>{" "}
                akan diaktifkan kembali agar dapat login ke sistem.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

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
            type="button"
            size="sm"
            disabled={submitting}
            onClick={() => onConfirm(targetUser, willDisable)}
            className={
              willDisable
                ? "text-xs h-9 bg-amber-600 hover:bg-amber-700 text-white gap-1.5"
                : "text-xs h-9 bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5"
            }
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {willDisable ? "Ya, Nonaktifkan" : "Ya, Aktifkan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
