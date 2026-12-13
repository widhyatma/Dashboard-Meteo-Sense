"use client";

import React from "react";
import Link from "next/link";
import { ArrowLeft, UploadCloud } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner";
import { ToastProvider, ToastViewport } from "@/components/ui/toast";
import { PwsSyncWorkspace } from "@/components/pws/PwsSyncWorkspace";

export default function PwsSyncPage() {
  return (
    <ToastProvider>
      <div className="space-y-6 pb-12">
        <PageHeaderBanner
          gradient="blue"
          icon={UploadCloud}
          title="Sinkronisasi PWS"
          subtitle="Singkronisasi data stasiun lokal ke jaringan AWS"
        />

        <PwsSyncWorkspace />
      </div>
      <ToastViewport />
    </ToastProvider>
  );
}
