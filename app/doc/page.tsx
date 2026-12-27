import type { Metadata } from "next";
import Link from "next/link";
import { Activity, ArrowRight, BookOpen, Code2, LayoutDashboard } from "lucide-react";
import Header from "@/components/header";
import Footer from "@/components/footer";

export const metadata: Metadata = {
  title: "Dokumentasi",
  description:
    "Pusat dokumentasi Dashboard Meteo Sense dan referensi API Gateway (OpenAPI 3.1 / Swagger UI).",
};

const CodeLabel = ({ children }: { children: React.ReactNode }) => (
  <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded text-slate-800 dark:text-slate-200 text-sm">
    {children}
  </code>
);

export default function DokumentasiPage() {
  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-slate-950">
      <Header />
      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-10 font-sans">
        <header className="mb-10">
          <h1 className="text-3xl font-bold mb-3 text-slate-900 dark:text-slate-100">
            Dokumentasi Dashboard Meteo Sense
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-400">
            Panduan penggunaan operasional dashboard serta referensi teknis API Gateway.
          </p>
        </header>

        <section className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-12">
          <Link
            href="/doc/api"
            className="group rounded-xl border border-sky-200 dark:border-sky-900/60 bg-sky-50/60 dark:bg-sky-950/30 p-6 hover:border-sky-400 dark:hover:border-sky-700 transition-colors"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400">
                <Code2 className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2.5 py-0.5 text-xs font-semibold">
                Swagger UI · OpenAPI 3.1
              </span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              Referensi API Gateway v1
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              Katalog endpoint interaktif untuk <code>apimeteo.jeris.web.id</code> (<code>POST /v1/ingest</code>,{" "}
              <code>GET /health</code>, status Cloudflare, dan roadmap v1).
            </p>
          </Link>

          <a
            href="https://status.jeris.web.id"
            target="_blank"
            rel="noopener noreferrer"
            className="group rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 p-6 hover:border-emerald-400 dark:hover:border-emerald-700 transition-colors"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                <Activity className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 px-2.5 py-0.5 text-xs font-semibold">
                Publik · 90 Hari
              </span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              Status Sistem
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              Pantau uptime layanan, beban kerja server, trafik per subdomain, dan riwayat insiden di{" "}
              <code>status.jeris.web.id</code>.
            </p>
          </a>

          <Link
            href="/dashboard"
            className="group rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-6 hover:border-slate-400 dark:hover:border-slate-700 transition-colors"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-orange-500/15 text-orange-600 dark:text-orange-400">
                <LayoutDashboard className="h-5 w-5" />
              </div>
              <span className="rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2.5 py-0.5 text-xs font-medium">
                Operasional
              </span>
            </div>
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              Dashboard Pemantauan
              <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              Akses data sensor real-time, grafik historis, laporan meteorologi, dan pengelolaan kunci perangkat.
            </p>
          </Link>
        </section>

        <article className="space-y-10">
          <section id="dashboard-utama">
            <h2 className="text-2xl font-semibold mb-3 text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 pb-2 flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-slate-500" />
              Dashboard Utama
            </h2>
            <p className="mb-4 text-slate-700 dark:text-slate-300">
              Dashboard utama menampilkan ringkasan data terkini dari seluruh stasiun cuaca fisik yang terhubung.
            </p>
            <ul className="list-disc pl-6 space-y-2 text-slate-700 dark:text-slate-300">
              <li>
                <CodeLabel>Kartu Sensor</CodeLabel> Menampilkan pembacaan suhu, kelembapan, tekanan udara, titik embun, dan curah hujan terkini.
              </li>
              <li>
                <CodeLabel>Status Perangkat</CodeLabel> Indikator status online/offline dan manajemen kunci ingest di menu Perangkat.
              </li>
              <li>
                <CodeLabel>Pembaruan Real-time</CodeLabel> Data diperbarui otomatis tanpa perlu memuat ulang halaman.
              </li>
            </ul>
          </section>

          <section id="halaman-grafik">
            <h2 className="text-2xl font-semibold mb-3 text-slate-900 dark:text-slate-100 border-b border-slate-200 dark:border-slate-800 pb-2">
              Halaman Grafik &amp; Analisis
            </h2>
            <p className="mb-4 text-slate-700 dark:text-slate-300">
              Menyediakan visualisasi deret waktu historis untuk memantau tren harian, bulanan, dan klimatologi.
            </p>
            <ul className="list-disc pl-6 space-y-2 text-slate-700 dark:text-slate-300">
              <li>
                <CodeLabel>Rentang Waktu</CodeLabel> Mendukung tampilan 24 jam terakhir, mingguan, bulanan, hingga rentang tanggal kustom.
              </li>
              <li>
                <CodeLabel>Interaktivitas</CodeLabel> Arahkan kursor pada grafik untuk melihat detail observasi di setiap stempel waktu.
              </li>
              <li>
                <CodeLabel>Ekspor Data</CodeLabel> Mendukung ekspor CSV, poster PNG, maupun dokumen cetak A4.
              </li>
            </ul>
          </section>
        </article>
      </main>
      <Footer />
    </div>
  );
}
