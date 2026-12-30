"use client";

import React from "react";
import { Sparkles, Check, RefreshCw } from "lucide-react";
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
import { WeatherVarMeta, formatWibYmd } from "./types";
import { getVariableShortLabel } from "./nodeVariables";
import { getWibTimeComponents } from "@/lib/meteorologicalImputationEngine";

export interface ImputationConfirmModalProps {
  showImputationConfirmModal: boolean;
  setShowImputationConfirmModal: (val: boolean) => void;
  selectedStationName: string;
  selectedVariables: WeatherVarMeta[];
  gapImputeMethod: string;
  missingCount: number;
  segmentsCount: number;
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
  effectiveEndMs?: number;
  isClampedToLastData?: boolean;
  auditNotes: string;
  setAuditNotes: (notes: string) => void;
  handleApplyGapImputation: () => Promise<void>;
  isApplyingImputation: boolean;
}

export function ImputationConfirmModal({
  showImputationConfirmModal,
  setShowImputationConfirmModal,
  selectedStationName,
  selectedVariables,
  gapImputeMethod,
  missingCount,
  segmentsCount,
  loadedContext,
  startDateStr,
  startTimeStr,
  endDateStr,
  endTimeStr,
  effectiveEndMs,
  isClampedToLastData,
  auditNotes,
  setAuditNotes,
  handleApplyGapImputation,
  isApplyingImputation,
}: ImputationConfirmModalProps) {
  return (
    <Dialog
      open={showImputationConfirmModal}
      onOpenChange={setShowImputationConfirmModal}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold flex items-center gap-2 text-slate-900 dark:text-slate-100">
            <Sparkles className="h-5 w-5 text-purple-500" /> Konfirmasi Imputasi Celah Multi-Variabel
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500">
            Menulis titik grid 1-menit baru hanya untuk variabel aktif terpilih pada node ini.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-2 text-xs">
          <div className="p-3 rounded-lg bg-slate-100 dark:bg-slate-900 space-y-1.5 font-mono text-[11px]">
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 shrink-0">Stasiun Target:</span>
              <span className="font-semibold text-right">{selectedStationName}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 shrink-0">Metode Imputasi:</span>
              <span className="font-semibold text-right">{gapImputeMethod.toUpperCase()}</span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 shrink-0">Celah Diisi:</span>
              <span className="font-bold text-right text-purple-600 dark:text-purple-400">
                {missingCount} Menit ({segmentsCount} Segmen · {selectedVariables.length} Var)
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-slate-500 shrink-0">Rentang Waktu:</span>
              <span className="text-right">
                {loadedContext
                  ? `${loadedContext.startDateStr} ${loadedContext.startTimeStr} s/d ${
                      isClampedToLastData && effectiveEndMs
                        ? `${formatWibYmd(effectiveEndMs)} ${getWibTimeComponents(effectiveEndMs).timeFormatted.slice(0, 5)}`
                        : `${loadedContext.endDateStr} ${loadedContext.endTimeStr}`
                    }`
                  : `${startDateStr} ${startTimeStr} s/d ${endDateStr} ${endTimeStr}`}{" "}
                WIB
              </span>
            </div>
          </div>

          <div className="p-2.5 rounded-lg bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 text-purple-800 dark:text-purple-300 text-xs space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold">
              <Check className="h-3.5 w-3.5 text-purple-600 shrink-0" />
              <span>Variabel Aktif yang Ditulis ({selectedVariables.length}):</span>
            </div>
            <div className="flex flex-wrap gap-1">
              {selectedVariables.map((v) => (
                <Badge
                  key={v.key}
                  variant="outline"
                  className="text-[10px] font-mono border-purple-300 dark:border-purple-700 bg-white/80 dark:bg-slate-900/60 text-purple-800 dark:text-purple-200"
                >
                  {getVariableShortLabel(v.key)} ({v.key})
                </Badge>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="imputeAuditNotes" className="text-xs font-medium">
              Catatan Alasan Imputasi (Opsional):
            </Label>
            <Input
              id="imputeAuditNotes"
              placeholder="Contoh: Imputasi celah data pasca pemadaman listrik"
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
            onClick={() => setShowImputationConfirmModal(false)}
            disabled={isApplyingImputation}
            className="text-xs"
          >
            Batal
          </Button>
          <Button
            size="sm"
            onClick={handleApplyGapImputation}
            disabled={isApplyingImputation || missingCount === 0}
            className="bg-purple-600 hover:bg-purple-700 text-white font-medium text-xs"
          >
            {isApplyingImputation ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Menerapkan...
              </>
            ) : (
              <>
                <Check className="h-3.5 w-3.5 mr-1.5" /> Ya, Tuliskan Sekarang
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
