"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, UploadCloud } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import { ToastProvider, ToastViewport } from "@/components/ui/toast";
import { PwsSyncWorkspace } from "@/components/pelaporan/pws/PwsSyncWorkspace";

export default function PwsSyncPage() {
  return (
    <ToastProvider>
      <div className="space-y-6 pb-12">
        <PageHeaderBanner
          gradient="blue"
          icon={UploadCloud}
          title="Sinkronisasi PWS"
          subtitle="Pengiriman data stasiun AWS ke jaringan Windy Stations API v2.0 dan Weather Underground."
          actions={
            <Button
              variant="outline"
              size="sm"
              asChild
              className="h-8 gap-1.5 text-xs font-semibold text-white bg-slate-800/90 hover:bg-slate-700 border-slate-700"
            >
              <Link href="/dashboard/laporan">
                <ArrowLeft className="h-3.5 w-3.5" />
                Pelaporan &amp; Ekspor
              </Link>
            </Button>
          }
        />

        <PwsSyncWorkspace />
      </div>
      <ToastViewport />
    </ToastProvider>
  );
}
