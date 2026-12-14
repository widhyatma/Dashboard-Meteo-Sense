"use client";

import React, { useState } from "react";
import { Check, Clock, Copy, Shield, Terminal } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { PWS_CRON_METADATA } from "@/lib/pws-sync/clientTypes";

interface CronGuideDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function CronGuideDialog({ open, onOpenChange }: CronGuideDialogProps) {
  const [copiedField, setCopiedField] = useState<"endpoint" | "header" | null>(null);

  const handleCopy = async (text: string, field: "endpoint" | "header") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Ignore clipboard permission denials cleanly
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            <span className="p-1.5 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400">
              <Clock className="h-4 w-4" />
            </span>
            Panduan Penjadwalan Cron PWS
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
            Konfigurasi eksekusi otomatis tiap 5 menit via {PWS_CRON_METADATA.schedulerProvider}.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 text-xs text-slate-600 dark:text-slate-300">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5 text-slate-400" /> Target Endpoint
              </span>
              <Badge variant="outline" className="font-mono text-[10px] border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300">
                POST / GET
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono text-[11px] text-slate-900 dark:text-slate-100">
              <span className="truncate">https://&lt;domain-anda&gt;{PWS_CRON_METADATA.endpoint}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px] shrink-0"
                onClick={() => handleCopy(PWS_CRON_METADATA.endpoint, "endpoint")}
              >
                {copiedField === "endpoint" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-slate-500" />
                )}
              </Button>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" /> Contoh Header Autentikasi
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {PWS_CRON_METADATA.cronExpression}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 font-mono text-[11px] text-slate-900 dark:text-slate-100">
              <span className="truncate">{PWS_CRON_METADATA.authHeaderExample}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px] shrink-0"
                onClick={() => handleCopy(PWS_CRON_METADATA.authHeaderExample, "header")}
              >
                {copiedField === "header" ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-slate-500" />
                )}
              </Button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Ganti <code className="font-mono text-slate-700 dark:text-slate-200">&lt;PWS_CRON_SECRET&gt;</code> dengan nilai environment variable server. Nilai secret asli tidak pernah disimpan atau ditampilkan di halaman ini.
            </p>
          </div>

          <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-500 dark:text-slate-400">
            <li>Jadwal rekomendasi di {PWS_CRON_METADATA.schedulerProvider}: setiap 5 menit ({PWS_CRON_METADATA.cronExpression}).</li>
            <li>Hanya perangkat berstatus <strong>Aktif</strong> yang memiliki kredensial tersimpan yang akan dikirim oleh job cron.</li>
          </ul>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            Tutup
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
