# Dashboard Meteo Sense

Aplikasi web pemantauan stasiun cuaca otomatis (AWS), analisis meteorologi-klimatologi, dinamika iklim global, prakiraan cuaca, dan pelaporan operasional untuk jaringan **Jerukagung Meteorologi**. Repositori ini merupakan *subset* yang aman untuk deployment **Vercel Free** (client-side & Next.js API route stateless ringan) dan berpasangan dengan `Meteo-Sense-Administrator` sebagai *superset* lokal (dengan backend Python & SQLite).

## Stack & Dependensi Utama

Berdasarkan [package.json](package.json) (`v4.2.5`):

| Kategori | Paket & Versi |
| --- | --- |
| Framework & Runtime | `next ^16.5.1`, `react ^19.3.1`, `react-dom ^19.3.1`, `typescript ^5.9.3` |
| Styling & UI | `tailwindcss ^4.3.3`, `@tailwindcss/postcss ^4.3.5`, Radix UI (`@radix-ui/*`), `lucide-react ^1.91.0`, `sonner ^2.0.8` |
| Visualisasi & Peta | `echarts ^6.1.0`, `echarts-for-react ^3.1.0`, `recharts ^3.11.3`, `plotly.js ^4.3.1`, `react-plotly.js ^4.1.0`, `leaflet ^1.9.4`, `react-leaflet ^5.0.0` |
| Data & Validasi | `firebase ^13.5.0`, `firebase-admin ^14.6.0`, `swr ^2.5.1`, `zod ^4.6.7`, `react-hook-form ^7.93.0`, `date-fns ^4.4.0` |
| Ekspor | `jspdf ^4.2.1`, `html2canvas-pro ^2.5.0` |

## Fitur & Modul Aktif

### Rute Halaman Utama (`app/`)
- **Publik:** `/` (landing page), `/observasi` (form pengamatan visual), `/doc` (dokumentasi developer), `/login`.
- **Operasional & Perangkat (`Admin` / `User` sesuai [lib/navigation.ts](lib/navigation.ts)):**
  - `/dashboard` — Beranda ringkasan
  - `/dashboard/perangkat` & `/dashboard/perangkat/[id]` — Manajemen & detail node sensor (`Admin`)
  - `/dashboard/perangkat-benchmark` — Stasiun pembanding (`Admin`)
  - `/dashboard/peta` — Sistem Informasi Geografis (Leaflet)
  - `/dashboard/data` — Basis data (`Admin`)
  - `/dashboard/koreksi-data` — Koreksi & QC data sensor (`Admin`, Web Worker di `lib/aws-qc/`)
  - `/dashboard/kalibrasi` — Kalibrasi & validasi bias (`Admin`)
  - `/dashboard/laporan` — Laporan cuaca (`Admin`)
  - `/dashboard/pws` — Sinkronisasi PWS klien Windy / Weather Underground (`Admin`)
  - `/dashboard/profil` & `/dashboard/pengelola` — Profil pengguna & manajemen user (`Admin`)
- **Meteorologi, Iklim & Prakiraan:**
  - `/dashboard/meteorologi` (`Admin`)
  - `/dashboard/agromet`, `/dashboard/klimatologi`
  - `/dashboard/pengendali-iklim` (`/enso`, `/iod`), `/dashboard/indeks-monsun`, `/dashboard/dinamika-tropis`, `/dashboard/kualitas-udara`
  - `/dashboard/prakirawan` (`Admin`), `/dashboard/prediksi-musim`

### Kelompok API Route (`app/api/` — 45 route)
- **Sensor, Perangkat & Sistem:** `/api/devices`, `/api/sensors`, `/api/sensors/batch-correct`, `/api/system/node-health`, `/api/admin/users`, `/api/admin/users/[uid]`.
- **Analisis & Klimatologi:** `/api/analysis/daily`, `/api/analysis/weekly`, `/api/climatology`, `/api/climatology/normals`, `/api/reanalysis/data`, `/api/reanalysis/geocode`, `/api/seasonal/villages`.
- **Iklim Global & Atmosfer:** `/api/climate-drivers/{all,summary,enso,enso/forecast,enso/history,iod,iod/forecast,iod/history,itcz,mjo,mjo/history,monsoon,tropical-waves}`, `/api/monsoon-indices`, `/api/air-quality/data`, `/api/ecmwf/{aerosol,cams,mjo}`.
- **Cuaca & Prakiraan:** `/api/weather/{agromet,bmkg,consensus,daily-report,ensemble,fts-forecast,ml-model,multi-model-validation,reference-guide}`.
- **PWS Sync:** `/api/pws/{config,cron,sync}`, `/api/pws/windy/{import,rotate-password}`.

## Arsitektur & Alur Data

```text
Sensor IoT / PWS / API Cuaca Eksternal (BMKG, Open-Meteo, ECMWF, dll.)
        │
        ├──> Firebase RTDB & Firestore (termasuk reanalysis_monthly node id-11, 30-menit)
        │
        v
Next.js App Router (Vercel-safe)
   ├── Client UI (React 19, ECharts, Leaflet, Recharts, Web Worker QC)
   └── Stateless API Routes (/api/*) ──> Validasi & agregasi ──> Respons JSON
```

Node validator reanalisis (`id-11`) dipisahkan dari daftar perangkat IoT fisik melalui `lib/nodeRole.ts`.

## Struktur Direktori Inti

```text
Dashboard-Meteo-Sense/
├── app/
│   ├── api/                 # 45 Next.js API route handler
│   ├── dashboard/           # Halaman operasional, analisis, iklim, dan admin
│   ├── doc/, login/, observasi/, page.tsx
├── components/              # Komponen UI & modul per fitur
├── context/                 # React context
├── hooks/                   # Custom hooks
├── lib/                     # Helper Firebase, QC (aws-qc/), reanalysis, climate-drivers, pws-sync, weather-models
├── public/                  # Aset statis (gambar, ikon, data geojson)
├── scripts/                 # Skrip utilitas (sync_id11_reanalysis.py, archive/)
├── tests/                   # 18 file unit test TypeScript
├── types/                   # Definisi tipe TypeScript
├── .env.example             # Template variabel environment
├── next.config.mjs          # Konfigurasi Next.js, redirect & tracing exclusions
└── package.json             # Dependensi & npm scripts
```

## Prasyarat & Instalasi

- **Node.js** 20+ (direkomendasikan LTS) dan **npm**.
- Akses proyek **Firebase** (Authentication, Realtime Database, Firestore).

```bash
npm install
cp .env.example .env.local
```

Isi nilai variabel di `.env.local` sesuai proyek Firebase dan layanan eksternal yang digunakan. Jangan pernah melakukan commit file `.env` atau `.env.local`.

## Konfigurasi Environment

Daftar variabel sesuai [.env.example](.env.example) dan penggunaan `process.env` di kode:

| Variabel | Wajib/Opsional | Deskripsi |
| --- | --- | --- |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Wajib | API key Firebase Client SDK |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Wajib | Auth domain Firebase |
| `NEXT_PUBLIC_FIREBASE_DATABASE_URL` | Wajib | URL Firebase Realtime Database |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Wajib | Project ID Firebase |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | Wajib | Storage bucket Firebase |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Wajib | Sender ID Firebase Cloud Messaging |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Wajib | App ID Firebase |
| `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID` | Opsional | Measurement ID Firebase Analytics |
| `FIREBASE_CLIENT_EMAIL` | Wajib (server) | Email service account Firebase Admin (server-only) |
| `FIREBASE_PRIVATE_KEY` | Wajib (server) | Private key service account Firebase Admin (server-only) |
| `FIREBASE_PROJECT_ID` | Opsional (server) | Override Project ID untuk Firebase Admin |
| `FIREBASE_DATABASE_URL` | Opsional (server) | Override URL RTDB untuk Firebase Admin |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Opsional (server) | JSON service account sebagai alternatif email/key |
| `ADMIN_ALLOWED_EMAILS` | Opsional (server) | Allowlist email admin |
| `WINDY_API_KEY` | Opsional (server) | API key Windy Stations v2.0 |
| `PWS_ENCRYPTION_KEY` | Opsional (server) | Kunci enkripsi kredensial PWS |
| `PWS_CRON_SECRET` | Opsional (server) | Secret otorisasi cron sync PWS |
| `CRON_SECRET` | Opsional (server) | Secret otorisasi endpoint cron |
| `PYTHON_ML_SERVICE_URL` | Opsional (server) | URL layanan eksternal ML Python (jika dipakai) |
| `ERA5_DB_PATH` | Opsional (server) | Path opsional database ERA5 lokal |
| `ENABLE_WEATHERNEXT3` | Opsional (server) | Flag pengaktifan integrasi WeatherNext 3 |

*Jangan pernah memakai awalan `NEXT_PUBLIC_` untuk variabel server-only.*

## Cara Menjalankan & Perintah Penting

```bash
npm run dev          # Development server (Next.js)
npm run build        # Build produksi (next build --webpack)
npm run start        # Jalankan server produksi di port 3000
npm run lint         # ESLint (next lint)
npx tsc --noEmit     # Pemeriksaan tipe TypeScript
```

Pada Windows tersedia skrip bantu `start-meteosense-local.bat` dan `rebuild-meteosense-local.bat`.

Unit test tersedia di `tests/*.test.ts` (18 file) dan `lib/aws-qc/__tests__/awsQcPipeline.test.ts`.

## Catatan Operasional / Deployment

- **Target Vercel:** `next.config.mjs` mengecualikan file `**/*.db`, `**/*.db-journal`, `**/*.sqlite`, dan `**/*.sqlite3` dari output tracing serverless serta menetapkan `images.unoptimized: true`.
- **Kompatibilitas Redirect (`next.config.mjs`):** Terdapat 6 redirect permanen untuk rute lama (`/dashboard/reanalisis-era5`, `/dashboard/validasi-bias`, `/dashboard/settings`, `/dashboard/settings/calibration`, `/dashboard/climate-drivers/mjo`, `/dashboard/climate-drivers/monsoon`). Catatan: redirect `/dashboard/climate-drivers/mjo` saat ini masih mengarah ke `/dashboard/tropical-dynamics`, sedangkan rute aktifnya adalah `/dashboard/dinamika-tropis`.
- **Typecheck saat build:** `next.config.mjs` masih menyetel `typescript.ignoreBuildErrors: true`, sehingga jalankan `npx tsc --noEmit` secara terpisah sebelum deploy.
