"use client";

import React from "react";
import { ShieldAlert, Check, RefreshCw } from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { WeatherVarMeta } from "./types";
import { getVariableShortLabel } from "./nodeVariables";

export interface CorrectionConfirmModalProps {
  showConfirmModal: boolean;
  setShowConfirmModal: (val: boolean) => void;
  selectedStationName: string;
  selectedVariables: WeatherVarMeta[];
  fieldUpdateCounts: Record<string, number>;
  correctionMethod: string;
  interpolationSubMethod: string;
  totalModifiedPoints: number;
  autoDewCount?: number;
  loadedContext: {
    startDateStr: string;
    startTimeStr: string;
    endDateStr: string;
    endTimeStr: string;
  } | null;
  startDateStr: string;
  startTimeStr: string;
  endDateStr: string;
  endTimeStr: string;
  auditNotes: string;
  setAuditNotes: (notes: string) => void;
  handleApplyBatchCorrection: () => Promise<void>;
  isApplying: boolean;
}

export function CorrectionConfirmModal({
  showConfirmModal,
  setShowConfirmModal,
  selectedStationName,
  selectedVariables,
  fieldUpdateCounts,
  correctionMethod,
  interpolationSubMethod,
  totalModifiedPoints,
  autoDewCount = 0,
  loadedContext,
  startDateStr,
  startTimeStr,
  endDateStr,
  endTimeStr,
  auditNotes,
  setAuditNotes,
  handleApplyBatchCorrection,
  isApplying,
}: CorrectionConfirmModalProps) {
  const modifiedVars = selectedVariables.filter(
    (v) => (fieldUpdateCounts[v.key] || 0) > 0
  );

  return (
    <Dialog open={showConfirmModal} onOpenChange={setShowConfirmModal}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
            <ShieldAlert className="h-5 w-5 text-amber-500" /> Konfirmasi Koreksi Multi-Variabel
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500">
            Menulis pembaruan nilai RAW ke Firebase RTDB melalui jalur server aman.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-900 space-y-1.5 font-mono text-[11px]">
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 shrink-0">Stasiun:</span>
              <span className="font-semibold text-right">{selectedStationName}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 shrink-0">Metode:</span>
              <span className="font-semibold text-right">
                {correctionMethod === "interpolate"
                  ? `INTERPOLASI (${interpolationSubMethod.toUpperCase()})`
                  : correctionMethod.toUpperCase()}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 shrink-0">Total Pembaruan:</span>
              <span className="font-bold text-right text-emerald-600 dark:text-emerald-400">
                {totalModifiedPoints} Titik ({modifiedVars.length} Variabel)
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 shrink-0">Rentang Waktu:</span>
              <span className="text-right">
                {loadedContext
                  ? `${loadedContext.startDateStr} ${loadedContext.startTimeStr} s/d ${loadedContext.endDateStr} ${loadedContext.endTimeStr}`
                  : `${startDateStr} ${startTimeStr} s/d ${endDateStr} ${endTimeStr}`}{" "}
                WIB
              </span>
            </div>
          </div>

          {modifiedVars.length > 0 && (
            <div className="p-2.5 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 space-y-1.5">
              <div className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                Rincian per Variabel Aktif:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {modifiedVars.map((v) => (
                  <Badge
                    key={v.key}
                    variant="outline"
                    className="text-[11px] font-mono border-emerald-300 dark:border-emerald-700 bg-white/80 dark:bg-slate-900/60 text-emerald-800 dark:text-emerald-200"
                  >
                    {getVariableShortLabel(v.key)}: {fieldUpdateCounts[v.key]} titik
                  </Badge>
                ))}
              </div>
              {autoDewCount > 0 && (
                <div className="text-[11px] text-indigo-700 dark:text-indigo-300">
                  ✓ {autoDewCount} titik embun dihitung ulang otomatis (August-Roche-Magnus).
                </div>
              )}
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="auditNotes" className="text-xs font-medium">
              Catatan Alasan Koreksi (Opsional):
            </Label>
            <Input
              id="auditNotes"
              placeholder="Contoh: Koreksi anomali radiasi surya serentak seluruh variabel aktif"
              value={auditNotes}
              onChange={(e) => setAuditNotes(e.target.value)}
              className="text-xs h-9"
            />
          </div>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowConfirmModal(false)}
            disabled={isApplying}
            className="text-xs"
          >
            Batal
          </Button>
          <Button
            size="sm"
            onClick={handleApplyBatchCorrection}
            disabled={isApplying || totalModifiedPoints === 0}
            className="bg-emerald-600 hover:bg-emerald-700 text-white font-medium text-xs"
          >
            {isApplying ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Menerapkan...
              </>
            ) : (
              <>
                <Check className="h-3.5 w-3.5 mr-1.5" /> Ya, Terapkan Sekarang
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
