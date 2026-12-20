"use client";

import React, { useEffect, useState } from "react";
import {
  FileText,
  Clock,
  Calendar,
  User,
  Database,
  CheckCircle2,
  Code2,
  Save,
  RefreshCw,
  ShieldCheck,
  Info,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  updateSensorCorrectionReviewNote,
  type SensorCorrectionAuditLog,
  ACTION_CATEGORY_LABELS,
  FIELD_LABELS_ID,
  FIELD_UNITS,
  formatAuditTime,
  formatAuditRangeLabel,
  formatAuditParameters,
} from "@/lib/correctionAuditFirestore";

export interface AuditDetailDialogProps {
  log: SensorCorrectionAuditLog | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stationNameMap: Map<string, string>;
  isAdmin: boolean;
  currentReviewerName: string;
  onReviewSaved: (
    logId: string,
    review: { reviewNote: string; reviewedAt: string; reviewedBy: string }
  ) => void;
}

function formatNumberWithUnit(val: number | null | undefined, field: string): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "-";
  const decimals = field === "humidity" ? 1 : field === "lux" ? 0 : 2;
  const unit = FIELD_UNITS[field] ? ` ${FIELD_UNITS[field]}` : "";
  return `${val.toFixed(decimals)}${unit}`;
}

function formatSignedDelta(val: number | null | undefined, field: string): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "-";
  const decimals = field === "humidity" ? 1 : field === "lux" ? 0 : 2;
  const unit = FIELD_UNITS[field] ? ` ${FIELD_UNITS[field]}` : "";
  const sign = val > 0 ? "+" : "";
  return `${sign}${val.toFixed(decimals)}${unit}`;
}

export function AuditDetailDialog({
  log,
  open,
  onOpenChange,
  stationNameMap,
  isAdmin,
  currentReviewerName,
  onReviewSaved,
}: AuditDetailDialogProps) {
  const { toast } = useToast();
  const [showRawJson, setShowRawJson] = useState(false);
  const [reviewInput, setReviewInput] = useState("");
  const [isSavingReview, setIsSavingReview] = useState(false);

  useEffect(() => {
    setReviewInput(log?.reviewNote || "");
    setShowRawJson(false);
  }, [log?.id, log?.reviewNote, open]);

  if (!log) return null;

  const appliedTime = formatAuditTime(log.appliedAt || log.timestamp);
  const rangeLabel = formatAuditRangeLabel(log.range);
  const formattedParams = formatAuditParameters(log);
  const stationLabel = stationNameMap.get(log.sensorId) || log.sensorId;
  const affectedFields =
    log.affectedFields && log.affectedFields.length > 0 ? log.affectedFields : [log.field];
  const categoryLabel =
    (log.actionCategory && ACTION_CATEGORY_LABELS[log.actionCategory]) || "Koreksi Batch";
  const statsEntries = log.statsSummary ? Object.entries(log.statsSummary) : [];
  const sampleDiffs = log.sampleDiffs || [];

  const handleSaveReview = async () => {
    if (!log.id) {
      toast({
        title: "Tidak Dapat Menyimpan",
        description: "ID dokumen audit tidak tersedia.",
        variant: "destructive",
      });
      return;
    }
    const trimmed = reviewInput.trim();
    if (!trimmed) {
      toast({
        title: "Catatan Kosong",
        description: "Isi catatan tinjauan ulang terlebih dahulu.",
        variant: "destructive",
      });
      return;
    }

    try {
      setIsSavingReview(true);
      const saved = await updateSensorCorrectionReviewNote(log.id, {
        reviewNote: trimmed,
        reviewedBy: currentReviewerName,
      });
      onReviewSaved(log.id, saved);
      toast({
        title: "Catatan Tinjauan Tersimpan",
        description: "Tinjauan berhasil ditambahkan tanpa mengubah bukti inti audit.",
        variant: "success",
      });
    } catch (err: any) {
      console.error("Gagal menyimpan review note:", err);
      toast({
        title: "Gagal Menyimpan Tinjauan",
        description: err?.message || "Pastikan akun memiliki hak akses Admin.",
        variant: "destructive",
      });
    } finally {
      setIsSavingReview(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader className="border-b pb-3 border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <Badge
              variant="outline"
              className="font-mono text-[11px] font-bold border-indigo-400 text-indigo-700 dark:text-indigo-300 bg-indigo-50/70 dark:bg-indigo-950/40"
            >
              {log.auditCode || log.id}
            </Badge>
            <Badge variant="outline" className="text-[11px] font-semibold">
              {categoryLabel}
            </Badge>
            <Badge variant="secondary" className="font-mono text-[11px]">
              {log.method.toUpperCase()}
            </Badge>
            {log.migratedFromRtdb && (
              <Badge
                variant="outline"
                className="text-[10px] border-amber-400 text-amber-700 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40"
              >
                <Database className="h-3 w-3 mr-1" /> Migrasi RTDB
              </Badge>
            )}
          </div>
          <DialogTitle className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <FileText className="h-4 w-4 text-indigo-500" />
            Detail Audit Koreksi — {stationLabel}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500">
            Rekaman bukti audit bersifat immutable (tidak dapat diubah atau dihapus).
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 py-2 text-xs">
          {/* 1. Ringkasan Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-slate-500 font-medium">
                <Clock className="h-3.5 w-3.5" /> Waktu Eksekusi
              </div>
              <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200">
                <div>{appliedTime.wib}</div>
                <div className="text-slate-500">{appliedTime.utc}</div>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-slate-500 font-medium">
                <Calendar className="h-3.5 w-3.5" /> Rentang Data Target
              </div>
              <div className="font-mono text-[11px] text-slate-800 dark:text-slate-200">
                <div>{rangeLabel.wib}</div>
                <div className="text-slate-500">{rangeLabel.utc}</div>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-slate-500 font-medium">
                <User className="h-3.5 w-3.5" /> Pelaksana
              </div>
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                {log.appliedBy}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-slate-500 font-medium">Dampak &amp; Variabel Terdampak</div>
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                {log.pointCount} {log.actionCategory === "gap_imputation" ? "node menit" : "titik update"}
                {log.totalCheckedCount != null
                  ? ` dari ${log.totalCheckedCount} diperiksa`
                  : ""}
              </div>
              <div className="flex flex-wrap gap-1 pt-0.5">
                {affectedFields.map((f) => {
                  const count = log.fieldCounts?.[f];
                  return (
                    <Badge
                      key={f}
                      variant="outline"
                      className="text-[10px] font-mono bg-white dark:bg-slate-950"
                    >
                      {FIELD_LABELS_ID[f] || f} ({f})
                      {typeof count === "number" ? `: ${count}` : ""}
                    </Badge>
                  );
                })}
              </div>
            </div>

            {log.notes && (
              <div className="sm:col-span-2 pt-2 border-t border-slate-200/80 dark:border-slate-800">
                <span className="text-slate-500 font-medium">Catatan Alasan: </span>
                <span className="italic text-slate-800 dark:text-slate-200">
                  &ldquo;{log.notes}&rdquo;
                </span>
              </div>
            )}
          </div>

          {/* 2. Parameter Operasi Terformat */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Parameter Operasi
              </h4>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowRawJson((prev) => !prev)}
                className="h-7 text-[11px] gap-1"
              >
                <Code2 className="h-3.5 w-3.5" />
                {showRawJson ? "Sembunyikan JSON" : "Lihat JSON Mentah"}
              </Button>
            </div>

            {showRawJson ? (
              <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 text-[11px] font-mono overflow-x-auto max-h-56">
                {JSON.stringify(log.parameters || {}, null, 2)}
              </pre>
            ) : formattedParams.length === 0 ? (
              <p className="text-[11px] text-slate-500 italic">
                Tidak ada parameter tambahan yang tersimpan.
              </p>
            ) : (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                <table className="w-full text-[11px]">
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {formattedParams.map((p) => (
                      <tr key={p.key} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                        <td className="px-3 py-2 font-medium text-slate-600 dark:text-slate-400 w-1/2">
                          {p.label}
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {p.value}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 3. Statistik Before vs After */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
              Perbandingan Statistik (Sebelum vs Sesudah)
            </h4>
            {statsEntries.length === 0 ? (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/50 border border-dashed border-slate-300 dark:border-slate-700 text-[11px] text-slate-500 flex items-center gap-2">
                <Info className="h-4 w-4 shrink-0 text-slate-400" />
                <span>
                  Log historis ini berasal dari format lama yang belum menyimpan ringkasan statistik before/after.
                </span>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <table className="w-full text-[11px] min-w-[540px]">
                  <thead className="bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Variabel</th>
                      <th className="px-3 py-2 text-right font-semibold">Min Awal</th>
                      <th className="px-3 py-2 text-right font-semibold">Mean Awal</th>
                      <th className="px-3 py-2 text-right font-semibold">Max Awal</th>
                      <th className="px-3 py-2 text-right font-semibold">Min Koreksi</th>
                      <th className="px-3 py-2 text-right font-semibold">Mean Koreksi</th>
                      <th className="px-3 py-2 text-right font-semibold">Max Koreksi</th>
                      <th className="px-3 py-2 text-right font-semibold">Δ Mean</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono">
                    {statsEntries.map(([field, st]) => (
                      <tr key={field}>
                        <td className="px-3 py-2 font-sans font-semibold text-slate-800 dark:text-slate-200">
                          {FIELD_LABELS_ID[field] || field}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatNumberWithUnit(st.rawMin, field)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatNumberWithUnit(st.rawMean, field)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {formatNumberWithUnit(st.rawMax, field)}
                        </td>
                        <td className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-400">
                          {formatNumberWithUnit(st.correctedMin, field)}
                        </td>
                        <td className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-400">
                          {formatNumberWithUnit(st.correctedMean, field)}
                        </td>
                        <td className="px-3 py-2 text-right text-emerald-700 dark:text-emerald-400">
                          {formatNumberWithUnit(st.correctedMax, field)}
                        </td>
                        <td className="px-3 py-2 text-right font-bold text-indigo-600 dark:text-indigo-400">
                          {formatSignedDelta(st.meanDelta, field)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 4. Sampel Titik Berubah (maks. 25) */}
          <div className="space-y-2">
            <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
              Sampel Titik Berubah ({sampleDiffs.length} sampel)
            </h4>
            {sampleDiffs.length === 0 ? (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/50 border border-dashed border-slate-300 dark:border-slate-700 text-[11px] text-slate-500 flex items-center gap-2">
                <Info className="h-4 w-4 shrink-0 text-slate-400" />
                <span>Belum ada sampel titik diff yang tersimpan pada entri ini.</span>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-x-auto max-h-64">
                <table className="w-full text-[11px] min-w-[600px]">
                  <thead className="bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Waktu (WIB / UTC)</th>
                      <th className="px-3 py-2 text-left font-semibold">Variabel</th>
                      <th className="px-3 py-2 text-right font-semibold">Nilai Awal</th>
                      <th className="px-3 py-2 text-right font-semibold">Nilai Terkoreksi</th>
                      <th className="px-3 py-2 text-right font-semibold">Selisih Δ</th>
                      <th className="px-3 py-2 text-left font-semibold">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {sampleDiffs.map((sample, idx) => {
                      const t = formatAuditTime(sample.timestamp);
                      return (
                        <tr
                          key={`${sample.timestamp}-${sample.field}-${idx}`}
                          className="hover:bg-slate-50 dark:hover:bg-slate-900/40"
                        >
                          <td className="px-3 py-2 font-mono whitespace-nowrap">
                            <div>{t.wib.replace(/:\d{2} WIB$/, " WIB")}</div>
                            <div className="text-[10px] text-slate-500">
                              {t.utc.replace(/:\d{2} UTC$/, " UTC")}
                            </div>
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold">{sample.field}</td>
                          <td className="px-3 py-2 text-right font-mono">
                            {formatNumberWithUnit(sample.rawVal, sample.field)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-700 dark:text-emerald-400">
                            {formatNumberWithUnit(sample.correctedVal, sample.field)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                            {formatSignedDelta(sample.diff, sample.field)}
                          </td>
                          <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                            {sample.reason || "-"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* 5. Catatan Tinjauan Ulang (Review Note — satu-satunya bagian yang dapat diperbarui) */}
          <div className="p-3.5 rounded-xl bg-teal-50/50 dark:bg-teal-950/20 border border-teal-200 dark:border-teal-900 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
                <ShieldCheck className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                Catatan Tinjauan Ulang (Review Note)
              </h4>
              {log.reviewedAt && (
                <Badge
                  variant="outline"
                  className="text-[10px] border-teal-400 text-teal-700 dark:text-teal-300"
                >
                  <CheckCircle2 className="h-3 w-3 mr-1" />
                  Ditinjau {log.reviewedBy} · {formatAuditTime(log.reviewedAt).wib}
                </Badge>
              )}
            </div>

            {isAdmin ? (
              <>
                <Textarea
                  value={reviewInput}
                  onChange={(e) => setReviewInput(e.target.value)}
                  placeholder="Tambahkan hasil verifikasi ulang atau catatan tindak lanjut (tidak mengubah bukti inti audit)..."
                  className="text-xs bg-white dark:bg-slate-950 min-h-[76px]"
                />
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSaveReview}
                    disabled={isSavingReview}
                    className="h-8 text-xs bg-teal-600 hover:bg-teal-700 text-white gap-1.5"
                  >
                    {isSavingReview ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Simpan Tinjauan
                  </Button>
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-300 italic">
                {log.reviewNote || "Belum ada catatan tinjauan ulang pada log ini."}
              </p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
