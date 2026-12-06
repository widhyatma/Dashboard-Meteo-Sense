// components/climatology/ClimatologyMobileFilterSheet.tsx
"use client";

import React from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ClimatologyWorkspaceHook } from "@/hooks/climatology/useClimatologyWorkspace";
import { ClimatologyLocationDialog } from "@/components/climatology/ClimatologyLocationDialog";

interface ClimatologyMobileFilterSheetProps {
  ws: ClimatologyWorkspaceHook;
}

/**
 * Compatibility wrapper replacing the legacy right-side Sheet drawer with
 * the centered ClimatologyLocationDialog Card Dialog.
 */
export function ClimatologyMobileFilterSheet({ ws }: ClimatologyMobileFilterSheetProps) {
  return (
    <ClimatologyLocationDialog
      ws={ws}
      trigger={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 px-3 text-xs flex items-center gap-1.5 bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 shadow-xs font-semibold text-slate-700 dark:text-slate-200"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
          <span>Filter &amp; Lokasi</span>
        </Button>
      }
    />
  );
}
