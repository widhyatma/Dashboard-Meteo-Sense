import React from "react";
import { AlertTriangle, Sun } from "lucide-react";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  WeatherVarMeta,
  CorrectionMethod,
  InterpolationSubMethod,
} from "./types";
import { getVariableShortLabel } from "./nodeVariables";
import { useToast } from "@/hooks/use-toast";

export interface AnomalyAlertBannerProps {
  totalAnomaliesCount: number;
  selectedVariables: WeatherVarMeta[];
  anomalyCountByVar: Record<string, number>;
  hasTemperatureSelected: boolean;
  onSelectPreviewVar: (varKey: string) => void;
  setCorrectionMethod: (method: CorrectionMethod) => void;
  setOnlyAnomalies: (val: boolean) => void;
  setInterpolationSubMethod: (method: InterpolationSubMethod) => void;
  handleApplySolarOverheatingPreset: () => void;
}

export function AnomalyAlertBanner({
  totalAnomaliesCount,
  selectedVariables,
  anomalyCountByVar,
  hasTemperatureSelected,
  onSelectPreviewVar,
  setCorrectionMethod,
  setOnlyAnomalies,
  setInterpolationSubMethod,
  handleApplySolarOverheatingPreset,
}: AnomalyAlertBannerProps) {
  const { toast } = useToast();

  if (totalAnomaliesCount === 0) return null;

  const affectedVars = selectedVariables.filter(
    (v) => (anomalyCountByVar[v.key] || 0) > 0
  );

  return (
    <Alert className="border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200 py-2.5">
      <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />
      <AlertTitle className="text-xs sm:text-sm font-semibold flex flex-wrap items-center justify-between gap-2">
        <span>
          Terdeteksi {totalAnomaliesCount} Titik Anomali pada {affectedVars.length} Variabel Aktif
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {affectedVars.map((v) => (
            <button
              key={v.key}
              type="button"
              onClick={() => onSelectPreviewVar(v.key)}
              className="cursor-pointer"
            >
              <Badge
                variant="outline"
                className="border-amber-500/50 bg-amber-500/15 hover:bg-amber-500/25 text-amber-800 dark:text-amber-200 text-[10px] font-mono"
              >
                {getVariableShortLabel(v.key)}: {anomalyCountByVar[v.key]}
              </Badge>
            </button>
          ))}
        </div>
      </AlertTitle>
      <AlertDescription className="text-xs mt-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs border-amber-500/40 hover:bg-amber-500/20"
            onClick={() => {
              setCorrectionMethod("clamp");
              setOnlyAnomalies(true);
              toast({
                title: "Metode Clamping Dipilih",
                description: "Menjepit nilai anomali ke batas fisik meteorologi.",
              });
            }}
          >
            Jepit Batas Fisik
          </Button>
          {hasTemperatureSelected && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs border-amber-500/40 bg-amber-500/20 hover:bg-amber-500/30 text-amber-800 dark:text-amber-200 font-semibold"
              onClick={handleApplySolarOverheatingPreset}
            >
              <Sun className="h-3.5 w-3.5 mr-1 text-amber-500" />
              Preset Radiasi Surya
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs border-amber-500/40 hover:bg-amber-500/20"
            onClick={() => {
              setCorrectionMethod("interpolate");
              setInterpolationSubMethod("cubic_pchip");
              setOnlyAnomalies(true);
              toast({
                title: "Interpolasi PCHIP Dipilih",
                description: "Titik anomali direkonstruksi mulus bebas overshoot.",
              });
            }}
          >
            Rekonstruksi PCHIP
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
