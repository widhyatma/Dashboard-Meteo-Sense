"use client";

import React from "react";
import { Trash2, Loader2, AlertTriangle } from "lucide-react";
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

export interface DeleteUserDialogProps {
  targetUser: AdminUserRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  submitting: boolean;
  onConfirm: (user: AdminUserRecord) => Promise<void>;
}

export function DeleteUserDialog({
  targetUser,
  open,
  onOpenChange,
  submitting,
  onConfirm,
}: DeleteUserDialogProps) {
  if (!targetUser) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-bold flex items-center gap-2 text-rose-600 dark:text-rose-400">
            <Trash2 className="h-4 w-4" />
            Hapus Akun Permanen
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-600 dark:text-slate-300 pt-1">
            Tindakan ini akan menghapus akun secara permanen dari{" "}
            <strong>Firebase Authentication</strong> dan dokumen profil Firestore. Data tidak dapat dikembalikan.
          </DialogDescription>
        </DialogHeader>

        <div className="p-3 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 text-xs space-y-1">
          <div className="flex items-center gap-1.5 font-semibold text-rose-800 dark:text-rose-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Target Penghapusan
          </div>
          <div className="font-semibold text-slate-900 dark:text-slate-100">
            {targetUser.displayName}
          </div>
          <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300 break-all">
            {targetUser.email || "(Tanpa Email)"}
          </div>
          <div className="font-mono text-[10px] text-slate-500 break-all">
            UID: {targetUser.uid}
          </div>
        </div>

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
            variant="destructive"
            size="sm"
            disabled={submitting}
            onClick={() => onConfirm(targetUser)}
            className="text-xs h-9 gap-1.5"
          >
            {submitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Menghapus...
              </>
            ) : (
              <>
                <Trash2 className="h-3.5 w-3.5" />
                Ya, Hapus Permanen
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
