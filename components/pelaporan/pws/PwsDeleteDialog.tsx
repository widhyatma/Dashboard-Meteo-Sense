"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  PWS_PROVIDER_META,
  type PwsDeviceConfigClient,
} from "@/lib/pws-sync/clientTypes";

interface PwsDeleteDialogProps {
  config: PwsDeviceConfigClient | null;
  onOpenChange: (open: boolean) => void;
  onConfirmDelete: (
    config: PwsDeviceConfigClient,
    options?: { deleteOnWindy?: boolean }
  ) => Promise<void>;
}

export function PwsDeleteDialog({
  config,
  onOpenChange,
  onConfirmDelete,
}: PwsDeleteDialogProps) {
  const [deleting, setDeleting] = useState(false);
  const [deleteOnWindy, setDeleteOnWindy] = useState(false);

  useEffect(() => {
    setDeleteOnWindy(false);
  }, [config]);

  const canDeleteOnWindy = Boolean(
    config?.provider === "windy" && config.stationId.trim()
  );

  const handleConfirm = async () => {
    if (!config) return;
    setDeleting(true);
    try {
      await onConfirmDelete(config, {
        deleteOnWindy: canDeleteOnWindy ? deleteOnWindy : false,
      });
      onOpenChange(false);
    } finally {
      setDeleting(false);
    }
  };

  const providerName = config ? PWS_PROVIDER_META[config.provider].title : "";

  return (
    <Dialog open={Boolean(config)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            <span className="p-1.5 rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
              <AlertTriangle className="h-4 w-4" />
            </span>
            Hapus Konfigurasi Perangkat
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
            Tindakan ini akan menghapus konfigurasi sinkronisasi {providerName} untuk perangkat berikut.
          </DialogDescription>
        </DialogHeader>

        {config && (
          <div className="space-y-3">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 p-3 text-xs space-y-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {config.label}
              </div>
              <div className="text-slate-500 dark:text-slate-400 font-mono">
                Device ID: {config.deviceId || "(Belum dipetakan)"}
                {config.stationId ? ` · Station ID: ${config.stationId}` : ""}
              </div>
            </div>

            {canDeleteOnWindy && (
              <div className="flex items-start gap-2.5 rounded-lg border border-rose-200/80 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/20 p-3">
                <Checkbox
                  id="pws-delete-on-windy"
                  checked={deleteOnWindy}
                  onCheckedChange={(checked) => setDeleteOnWindy(checked === true)}
                  className="mt-0.5 border-rose-400 data-[state=checked]:bg-rose-600 data-[state=checked]:border-rose-600"
                />
                <Label
                  htmlFor="pws-delete-on-windy"
                  className="text-xs leading-relaxed font-medium text-rose-800 dark:text-rose-200 cursor-pointer"
                >
                  Hapus permanen stasiun ini dari akun Windy juga (data historis di Windy akan terhapus)
                </Label>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={deleting}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={handleConfirm}
            disabled={deleting}
          >
            {deleting && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
            {canDeleteOnWindy && deleteOnWindy ? "Hapus Permanen" : "Hapus Konfigurasi"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
