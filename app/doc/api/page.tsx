import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, KeyRound, Clock, ShieldCheck } from "lucide-react";
import Header from "@/components/header";
import Footer from "@/components/footer";
import SwaggerApiDocs from "@/components/doc/SwaggerApiDocs";

export const metadata: Metadata = {
  title: "Dokumentasi API v1",
  description:
    "Referensi interaktif OpenAPI 3.1 (Swagger UI) untuk ApiMeteo Gateway (https://apimeteo.jeris.web.id).",
};

export default function ApiDocPage() {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950">
      <Header />
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              href="/doc"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 mb-2"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Kembali ke Pusat Dokumentasi
            </Link>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Dokumentasi ApiMeteo Gateway v1
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Referensi interaktif OpenAPI 3.1 yang tersinkronisasi langsung dengan layanan edge{" "}
              <code className="rounded bg-slate-200/70 dark:bg-slate-800 px-1.5 py-0.5 text-xs">
                apimeteo.jeris.web.id
              </code>
              .
            </p>
          </div>
          <Link
            href="/dashboard"
            className="inline-flex items-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            Buka Dashboard
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-6">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <KeyRound className="h-4 w-4 text-sky-500" />
              Autentikasi Perangkat
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Header <code>X-API-Key</code> atau <code>X-Device-Key</code> yang dikelola dari{" "}
              <code>/dashboard/perangkat</code>.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <Clock className="h-4 w-4 text-amber-500" />
              Standar Waktu
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Jalur mesin: Unix epoch detik UTC. Jalur web: ISO-8601 UTC.
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <ShieldCheck className="h-4 w-4 text-emerald-500" />
              Batas Payload &amp; Pelacakan
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Maks. 32 KB / 60 record per batch. Semua respons menyertakan <code>X-Request-Id</code>.
            </p>
          </div>
        </div>

        <SwaggerApiDocs />
      </main>
      <Footer />
    </div>
  );
}
