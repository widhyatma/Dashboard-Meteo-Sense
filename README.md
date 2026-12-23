<p align="center">
  <img src="public/img/logo.webp" alt="Logo Meteo Sense" width="88" height="88" />
</p>

<h1 align="center">Dashboard Meteo Sense</h1>

<p align="center">
  Portal web pemantauan stasiun cuaca otomatis (AWS), prakiraan cuaca, analisis meteorologi-klimatologi, dinamika iklim global, dan pelaporan operasional untuk jaringan <b>Jerukagung Meteorologi</b>.
</p>

<p align="center">
  <a href="https://meteo.jerukagunglabs.web.id"><img src="https://img.shields.io/badge/Portal_Live-meteo.jerukagunglabs.web.id-0284c7?style=for-the-badge&logo=vercel" alt="Portal Live" /></a>
  <a href="https://nextjs.org/"><img src="https://img.shields.io/badge/Next.js-16.5.1-000000?style=for-the-badge&logo=next.js" alt="Next.js" /></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19.3.1-0ea5e9?style=for-the-badge&logo=react" alt="React" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.9.3-2563eb?style=for-the-badge&logo=typescript" alt="TypeScript" /></a>
  <a href="https://tailwindcss.com/"><img src="https://img.shields.io/badge/Tailwind_CSS-4.3.3-38bdf8?style=for-the-badge&logo=tailwind-css" alt="Tailwind CSS" /></a>
  <a href="https://echarts.apache.org/"><img src="https://img.shields.io/badge/Apache_ECharts-6.1.0-e43961?style=for-the-badge&logo=apacheecharts" alt="Apache ECharts" /></a>
  <a href="https://firebase.google.com/"><img src="https://img.shields.io/badge/Firebase-13.5-ffca28?style=for-the-badge&logo=firebase&logoColor=black" alt="Firebase" /></a>
  <a href="#lisensi--kredit"><img src="https://img.shields.io/badge/License-MIT-16a34a?style=for-the-badge" alt="License MIT" /></a>
</p>

---

## Daftar Isi

1. [Arsitektur Sistem & Alur Data](#arsitektur-sistem--alur-data)
2. [Fitur Utama](#fitur-utama)
3. [Standar Meteorologi & Metode Ilmiah](#standar-meteorologi--metode-ilmiah)
4. [Sumber Data & Integrasi API](#sumber-data--integrasi-api)
5. [Tech Stack](#tech-stack)
6. [Struktur Direktori](#struktur-direktori)
7. [Instalasi & Menjalankan Secara Lokal](#instalasi--menjalankan-secara-lokal)
8. [Konfigurasi Environment Variables](#konfigurasi-environment-variables)
9. [Deployment (Vercel)](#deployment-vercel)
10. [Ekosistem Terkait & Lisensi / Kredit](#ekosistem-terkait--lisensi--kredit)

---

## Arsitektur Sistem & Alur Data

### Arsitektur Aplikasi & Integrasi Eksternal

```mermaid
flowchart TB
  subgraph Client["Browser / Next.js Client (React 19)"]
    UI["Halaman App Router (/dashboard/*, /observasi, /doc)"]
    WW["Web Worker QC (lib/aws-qc/)"]
    UI <--> WW
  end

  subgraph Server["Vercel Serverless (app/api/* - 45 route)"]
    API_CORE["API Sensor, Perangkat & Sistem (/api/sensors, /api/devices, /api/system)"]
    API_SCI["API Analisis, Iklim & Cuaca (/api/weather, /api/climate-drivers, /api/climatology)"]
    API_PWS["API PWS Sync & Cron (/api/pws/*)"]
  end

  subgraph Firebase["Firebase Backend"]
    RTDB["Realtime Database (/auto_weather_stat/*)"]
    FS["Cloud Firestore (reanalysis_monthly, config, audit)"]
    AUTH["Firebase Authentication"]
  end

  subgraph Ext["Sumber Data & PWS Eksternal"]
    BMKG["BMKG Open Data (www.bmkg.go.id/publik/cuaca)"]
    OM["Open-Meteo APIs (IFS / ERA5 / SEAS5 / AQI)"]
    CLIM["ECMWF OpenCharts, BoM, NOAA CPC, NCICS"]
    PWS["Windy Stations v2.0 & Weather Underground"]
  end

  UI --> AUTH
  UI <--> RTDB
  UI --> API_CORE
  UI --> API_SCI
  UI --> API_PWS
  API_CORE <--> RTDB
  API_CORE <--> FS
  API_SCI --> FS
  API_SCI --> BMKG
  API_SCI --> OM
  API_SCI --> CLIM
  API_PWS <--> RTDB
  API_PWS <--> FS
  API_PWS --> PWS
```

### Alur Sinkronisasi PWS Cron (`/api/pws/cron`)

```mermaid
sequenceDiagram
  autonumber
  participant Cron as Scheduler (cron-job.org)
  participant Route as GET/POST /api/pws/cron
  participant Auth as adminAuth.ts (requirePwsCronSecret)
  participant Runner as syncRunner.ts (runPwsSync)
  participant Store as configStore.ts & crypto.ts
  participant RTDB as rtdbSensorReader.ts
  participant PWS as Windy / WU Adapters

  Cron->>Route: Request + Bearer PWS_CRON_SECRET
  Route->>Auth: Verifikasi secret server-only
  Auth-->>Route: Authorized
  Route->>Runner: runPwsSync(provider="all", mode="cron")
  Runner->>Store: readAllProviderStations() & decryptSecret(AES-256-GCM)
  Runner->>RTDB: fetchLatestNodeTelemetry()
  Runner->>Runner: evaluatePwsGuards() (Stale 15 mnt / Duplicate / Rate-Limit)
  Runner->>PWS: sendObservationToWindy() / sendObservationToWunderground()
  PWS-->>Runner: Status pengiriman
  Runner->>Store: writeMergedSyncStatuses()
  Runner-->>Route: Summary (synced / skipped / failed)
  Route-->>Cron: HTTP 200 JSON (aman dari penonaktifan jadwal)
```

---

## Fitur Utama

### 1. Pemantauan Real-Time & Jaringan Stasiun
- **Landing & Observasi Publik** (`/`, `/observasi`, `/dashboard`): Menampilkan telemetri cuaca terkini (suhu, kelembapan relatif, tekanan udara, titik embun, curah & laju hujan, radiasi/lux, angin, tegangan catu daya) dengan *smart polling* Firebase RTDB dan indikator status jaringan.
- **Sistem Informasi Geografis** (`/dashboard/peta`): Peta sebaran stasiun AWS berbasis Leaflet dengan mode layar penuh *dual-layer* (CSS viewport + Native Fullscreen API), HUD kontrol *backdrop-blur*, dan pencarian stasiun.
- **Manajemen Perangkat & Kesehatan Node** (`/dashboard/perangkat`, `/dashboard/perangkat/[id]`, `/dashboard/perangkat-benchmark`): Pemantauan status online/offline, detail telemetri per node, stasiun pembanding (benchmark), serta pengawas kesehatan node otomatis (`/api/system/node-health`). Node validator reanalisis (`id-11`) dipisahkan secara ketat dari daftar perangkat IoT fisik melalui `lib/nodeRole.ts`.

### 2. Analisis Meteorologi, Klimatologi & Agrometeorologi
- **Analisis Meteorologi** (`/dashboard/meteorologi`): Grafik harian & berkala (mingguan, dasarian, bulanan) dengan pemilih zona waktu **WIB / UTC**, distribusi frekuensi, **Heatmap Diurnal Harian** (`00:00–23:00` atas-ke-bawah × `00'–59'` menit), dan matriks heatmap 2D berkala.
- **Klimatologi & Reanalisis Kebumen** (`/dashboard/klimatologi`): Analisis normal iklim, ekstrem harian/bulanan, SPI, zona musim, dan validator reanalisis 30-menit Kebumen (`reanalysis_monthly` di Firestore) dengan cache TTL bertingkat.
- **Agrometeorologi** (`/dashboard/agromet`): Analisis iklim mikro, neraca air, evapotranspirasi acuan ($ET_0$), serta indikator ensemble agrometeorologi.
- **Kualitas Udara** (`/dashboard/kualitas-udara`): Pemantauan polutan udara (PM2.5, PM10, AQI) dan produk atmosfer ECMWF CAMS / Aerosol.

### 3. Pengendali Iklim Global & Dinamika Atmosfer Tropis
- **Indeks Iklim Global** (`/dashboard/pengendali-iklim`, `/dashboard/pengendali-iklim/enso`, `/dashboard/pengendali-iklim/iod`): Pemantauan telekoneksi makro samudra-atmosfer meliputi **ENSO** (indeks historis & prakiraan ansambel multi-model), **IOD** (*Dipole Mode Index*), dan ringkasan pengendali iklim.
- **Indeks Monsun** (`/dashboard/indeks-monsun`): Analisis dinamika sirkulasi Monsun Asia-Australia (AUSMI & WNPMI).
- **Dinamika Atmosfer Tropis** (`/dashboard/dinamika-tropis`): Modul khusus dinamika sinoptik & intraseasonal meliputi **MJO** (diagram fase Wheeler-Hendon RMM1/RMM2 & prakiraan ECMWF 46-hari), gelombang tropis terkopel konveksi (**Kelvin, Equatorial Rossby, MRG**), **ITCZ**, dan diagnostik satelit Hovmöller **NCICS**.
- **Prediksi Musim** (`/dashboard/prediksi-musim`): Proyeksi musiman dan pemetaan wilayah desa/kelurahan Kebumen.

### 4. Prakirawan Cuaca & Integrasi BMKG
- **Prakirawan Cuaca** (`/dashboard/prakirawan`): Integrasi prakiraan cuaca **BMKG** per desa/kelurahan, konsensus prakiraan multi-model (`/api/weather/consensus`, `/api/weather/ensemble`, `/api/weather/multi-model-validation`), peramalan curah hujan *Fuzzy Time Series* (`/api/weather/fts-forecast`), serta generator narasi & buletin prakiraan cuaca.

### 5. Kalibrasi, Basis Data & Koreksi Data (Admin)
- **Kalibrasi & Validasi Bias** (`/dashboard/kalibrasi`): Pencocokan data sensor terhadap referensi (termasuk perbandingan ERA5–AWS), evaluasi metrik statistik (MBE, MAE, RMSE, $R^2$), fitting regresi (offset, linier, polinomial), dan penyimpanan koefisien kalibrasi ke Firestore.
- **Koreksi Data & Imputasi Celah 1-Menit** (`/dashboard/koreksi-data`):
  - **Koreksi Nilai & Anomali:** Deteksi otomatis batas fisik meteorologi, *spike jump*, *flatline*, dan *solar radiative overheating* dengan *dual-threshold hysteresis*, *baseline* malam 22:00–05:00 WIB (median + pemangkasan 3×IQR), rekonstruksi **Cosine-Hermite** 4-variabel, rekalkulasi RH via **August-Roche-Magnus**, grafik diagnostik `Excess_ΔT(t)`, serta ekspor CSV/JSON berstandar `qc_flag (0..3)`.
  - **Imputasi Celah Data (1440 Menit/Hari):** Mesin imputasi 2-fase hibrida (mikro PCHIP + makro histori pola node / AWS tetangga / model ECMWF) dilengkapi **4 uji QC otomatis** (*Gross Range*, *Step Check*, *Local MAD / Overshoot*, *Cross-Parameter*), **Heatmap Kelengkapan & QC Imputasi Harian** (2 mode: *Status & QC* piecewise dan *Kontinuitas Nilai* continuous dengan arsiran `decal`), serta sinkronisasi zoom `±30 menit` pada line chart.
- **Basis Data** (`/dashboard/data`): Eksplorasi dan inspeksi deret waktu observasi historis berbasis Plotly.

### 6. Pelaporan Resmi & Sinkronisasi PWS (Admin)
- **Laporan Cuaca** (`/dashboard/laporan`): Pembuatan Laporan Harian, Laporan Bulanan, dan Laporan Curah Hujan (standar sinoptik **00:00–24:00 UTC** / 07:00–07:00 WIB) lengkap dengan kop resmi instansi serta ekspor PNG, PDF A4, dan cetak (`@media print`).
- **Sinkronisasi PWS** (`/dashboard/pws`): Pengelolaan unggah otomatis ke **Windy Stations API v2.0** dan **Weather Underground PWS** dengan enkripsi kredensial **AES-256-GCM** di Firestore (`private_pws_secrets/providers`), auto-import & CRUD stasiun Windy, *Dry-Run Variable Inspector* dengan opsi `excludedParams` & `zeroFallbackParams`, serta endpoint cron `/api/pws/cron` yang dilengkapi *Stale Guard*, *Duplicate Guard*, dan *Rate-Limit Guard*.

---

## Standar Meteorologi & Metode Ilmiah

- **Curah Hujan Harian Sinoptik:** Akumulasi 24 jam dihitung pada jendela **00:00:00Z–23:59:59Z** (07:00–07:00 WIB) dengan proteksi *jitter* negatif mikro (`|ΔR| <= 1.0 mm`) dan validasi reset counter harian (`R_t <= 5.0 mm`).
- **Termodinamika & Batas Fisik RH:** Rekalkulasi kelembapan relatif memakai persamaan **August-Roche-Magnus** (`a = 17.625`, `b = 243.04`) dengan batas fisik mutlak `0%–100%`, pengamanan $T_d \le T$, serta penyempitan ketidakpastian RH di dekat saturasi ($RH \ge 90\%$).
- **Quality Control Radiasi Surya & Imputasi:** Rekonstruksi suhu/embun memakai *Cosine-Hermite* berbatas *overshoot* monoton, gerbang drift barometrik (`>= 0.6 hPa`), dan 4 lapis uji QC otomatis untuk penandaan outlier hasil imputasi 1-menit.

---

## Sumber Data & Integrasi API

| Sumber Data / Layanan | Endpoint / Modul di Repositori | Peran Utama |
| :--- | :--- | :--- |
| **Firebase Realtime Database** | `lib/ConfigFirebase.ts`, `lib/FetchingSensorData.ts`, `app/api/sensors/**`, `app/api/system/node-health` | Penyimpanan & pembacaan telemetri sensor AWS 1-menit dan status kesehatan node |
| **Cloud Firestore** | `lib/pws-sync/firebaseAdmin.ts`, `lib/reanalysis/reanalysisMonthlyStore.ts`, `lib/calibration/**` | Konfigurasi perangkat, koefisien kalibrasi, audit trail koreksi, reanalisis bulanan (`reanalysis_monthly`), dan kredensial terenkripsi PWS |
| **BMKG Open Data** (`www.bmkg.go.id/publik/cuaca/{adm4}`) | `app/api/weather/bmkg/route.ts`, `lib/server/telegramDailyReportBuilder.ts` | Prakiraan cuaca resmi per wilayah desa/kelurahan |
| **Open-Meteo APIs** (`api`, `archive`, `ensemble`, `seasonal`, `air-quality`, `geocoding`) | `app/api/weather/**`, `app/api/climate-drivers/**`, `app/api/air-quality/data`, `app/api/reanalysis/**` | Data acuan ECMWF IFS/ERA5, prakiraan ansambel, proyeksi musiman SEAS5, kualitas udara, dan geocoding |
| **ECMWF OpenCharts** (`charts.ecmwf.int`) | `app/api/ecmwf/mjo`, `app/api/ecmwf/cams`, `app/api/ecmwf/aerosol` | Peta prakiraan MJO 46-hari, CAMS, dan aerosol atmosfer |
| **BoM Australia** (`www.bom.gov.au`) | `app/api/climate-drivers/mjo/**`, `app/api/climate-drivers/tropical-waves` | Indeks real-time RMM1/RMM2 MJO (Wheeler-Hendon) |
| **NOAA CPC** (`www.cpc.ncep.noaa.gov`) | `app/api/climate-drivers/enso/**`, `app/api/climate-drivers/iod/**`, `app/api/climate-drivers/itcz` | Indeks historis & pemantauan ENSO, IOD, dan ITCZ |
| **NCICS** (`ncics.org`) | `components/climate-drivers/**` | Diagnostik satelit Hovmöller gelombang tropis ekuatorial |
| **Windy Stations API v2.0** (`stations.windy.com`) | `lib/pws-sync/windyAdapter.ts`, `lib/pws-sync/windyManagement.ts`, `app/api/pws/**` | Auto-import, manajemen CRUD stasiun, rotasi password, dan pengiriman observasi PWS |
| **Weather Underground PWS** (`weatherstation.wunderground.com`) | `lib/pws-sync/wundergroundAdapter.ts`, `app/api/pws/**` | Pengiriman data observasi AWS dalam satuan Imperial ke jaringan PWS |

---

## Tech Stack

| Kategori | Teknologi & Versi (`package.json`) |
| :--- | :--- |
| **Framework** | Next.js `16.5.1` (App Router, build dengan `--webpack`) |
| **UI Library** | React `19.3.1`, React DOM `19.3.1`, Radix UI (`@radix-ui/*`), Lucide React `1.91.0` |
| **Bahasa & Validasi** | TypeScript `5.9.3`, Zod `4.6.7`, React Hook Form `7.93.0` |
| **Styling & Tema** | Tailwind CSS `4.3.3`, `next-themes` `0.4.6`, `tw-animate-css` `1.4.0` |
| **Visualisasi Grafik & Peta** | Apache ECharts `6.1.0` (`echarts-for-react` `3.1.0`), Plotly.js `4.3.1`, Recharts `3.11.3`, Leaflet `1.9.4` (`react-leaflet` `5.0.0`) |
| **Data Fetching & Ekspor** | SWR `2.5.1`, `date-fns` `4.4.0`, `jspdf` `4.2.1`, `html2canvas-pro` `2.5.0` |
| **Database & Auth** | Firebase Client SDK `13.5.0`, Firebase Admin SDK `14.6.0` (dengan `overrides.jose: ^5.9.6` untuk kompatibilitas CJS) |
| **Hosting** | Vercel (Serverless Node.js Runtime & Static Prerendering) |

---

## Struktur Direktori

```text
Dashboard-Meteo-Sense/
├── app/
│   ├── api/                        # Route Handlers Next.js (45 endpoint)
│   │   ├── admin/                  # Manajemen pengguna (users, users/[uid])
│   │   ├── air-quality/            # Kualitas udara
│   │   ├── analysis/               # Analisis harian & mingguan
│   │   ├── climate-drivers/        # ENSO, IOD, MJO, ITCZ, Monsun, Gelombang Tropis
│   │   ├── climatology/            # Klimatologi & normal iklim
│   │   ├── devices/                # Daftar perangkat (terautentikasi Admin SDK)
│   │   ├── ecmwf/                  # ECMWF MJO, CAMS, Aerosol
│   │   ├── monsoon-indices/        # Indeks Monsun (AUSMI / WNPMI)
│   │   ├── pws/                    # Config, Sync, Cron, Windy Import & Rotate Password
│   │   ├── reanalysis/             # Reanalisis ERA5 & geocode
│   │   ├── seasonal/               # Data wilayah/desa musiman
│   │   ├── sensors/                # Query sensor & batch correction
│   │   ├── system/                 # Node health supervisor
│   │   └── weather/                # BMKG, Agromet, Ensemble, Consensus, FTS, Daily Report
│   ├── dashboard/                  # Modul halaman dasbor (agromet, data, dinamika-tropis,
│   │                               # indeks-monsun, kalibrasi, klimatologi, koreksi-data,
│   │                               # kualitas-udara, laporan, meteorologi, pengelola,
│   │                               # pengendali-iklim, perangkat, perangkat-benchmark, peta,
│   │                               # prakirawan, prediksi-musim, profil, pws)
│   ├── doc/                        # Halaman dokumentasi aplikasi
│   ├── login/                      # Halaman autentikasi
│   ├── observasi/                  # Tampilan observasi publik
│   ├── layout.tsx                  # Root layout, metadata, ThemeProvider & AuthProvider
│   └── page.tsx                    # Halaman beranda publik
├── components/                     # Komponen UI modular per domain (agromet, air-quality,
│                                   # calibration, climate-drivers, climatology, dashboard,
│                                   # indeks-monsun, klimatologi, koreksi-data, pelaporan,
│                                   # peta, prakirawan, prediksi-musim, pws, reanalysis, ui,
│                                   # validasi-bias)
├── context/                        # AuthContext & NodeHealthContext
├── hooks/                          # Custom hooks (useAuth, useSmartRtdbPolling,
│                                   # useNodeHealthSupervisor, koreksi-data/*, climatology/*)
├── lib/                            # Mesin analitik, adapter & utilitas (aws-qc,
│                                   # bias-correction, calibration, climate-drivers,
│                                   # climatology, forecast, forecasting, pws-sync,
│                                   # reanalysis, server, weather-models, ConfigFirebase.ts,
│                                   # FetchingSensorData.ts, nodeRole.ts)
├── public/                         # Aset statis (img/logo.webp, data/geo, data/kebumen)
├── tests/                          # 18 unit test TypeScript (+ lib/aws-qc/__tests__/)
├── firestore.rules                 # Aturan keamanan Cloud Firestore
├── firestore.indexes.json          # Index & fieldOverrides koleksi reanalysis_monthly
├── database.rules.json             # Aturan keamanan Firebase Realtime Database
├── next.config.mjs                 # Konfigurasi Next.js, redirects, dan serverExternalPackages
└── package.json                    # Dependensi, script, dan overrides
```

---

## Instalasi & Menjalankan Secara Lokal

### Prasyarat
- **Node.js** `20 LTS` atau `22 LTS`
- **npm** (repositori ini menggunakan `package-lock.json`)
- Proyek **Firebase** dengan Realtime Database, Cloud Firestore, dan Firebase Authentication aktif

### Langkah Instalasi

1. **Kloning repositori & pasang dependensi:**
   ```bash
   git clone <url-repositori-dashboard-meteo-sense>
   cd Dashboard-Meteo-Sense
   npm install
   ```

2. **Siapkan file environment lokal:**
   ```bash
   cp .env.example .env.local
   ```
   *(Di Windows PowerShell: `Copy-Item .env.example .env.local`)*
   Isi kredensial pada `.env.local` sesuai tabel [Konfigurasi Environment Variables](#konfigurasi-environment-variables).

3. **Jalankan server pengembangan:**
   ```bash
   npm run dev
   ```
   Buka [http://localhost:3000](http://localhost:3000) di browser.

4. **Pemeriksaan tipe, linting, dan build produksi:**
   ```bash
   npx tsc --noEmit
   npm run lint
   npm run build
   npm run start
   ```

---

## Konfigurasi Environment Variables

Semua variabel di bawah ini sinkron dengan `.env.example` dan pemakaian `process.env.*` di kode. **Jangan pernah** menambahkan awalan `NEXT_PUBLIC_` pada kredensial privat atau API key server.

| Nama Variabel | Status | Lingkup | Keterangan |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Wajib | Client | API Key publik Firebase Client SDK |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Wajib | Client | Auth domain proyek Firebase |
| `NEXT_PUBLIC_FIREBASE_DATABASE_URL` | Wajib | Client & Server | URL Firebase Realtime Database |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Wajib | Client & Server | Project ID Firebase |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | Wajib | Client | Storage bucket Firebase |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Wajib | Client | Messaging Sender ID Firebase |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Wajib | Client | App ID Firebase |
| `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID` | Opsional | Client | Measurement ID Firebase Analytics |
| `FIREBASE_CLIENT_EMAIL` | Wajib (fitur Admin/PWS) | Server-only | Email Service Account untuk `firebase-admin` |
| `FIREBASE_PRIVATE_KEY` | Wajib (fitur Admin/PWS) | Server-only | Private key Service Account (gunakan `\n` untuk baris baru) |
| `FIREBASE_PROJECT_ID` | Opsional | Server-only | Override Project ID untuk `firebase-admin` (fallback ke `NEXT_PUBLIC_FIREBASE_PROJECT_ID`) |
| `FIREBASE_DATABASE_URL` | Opsional | Server-only | Override RTDB URL untuk `firebase-admin` (fallback ke `NEXT_PUBLIC_FIREBASE_DATABASE_URL`) |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Opsional | Server-only | JSON Service Account sebagai alternatif pasangan `FIREBASE_CLIENT_EMAIL` & `FIREBASE_PRIVATE_KEY` |
| `ADMIN_ALLOWED_EMAILS` | Wajib (fitur Admin/PWS) | Server-only | Daftar email admin yang diizinkan, dipisahkan koma |
| `WINDY_API_KEY` | Opsional (PWS Windy) | Server-only | API key Windy Stations v2.0 untuk auto-import & manajemen stasiun |
| `PWS_ENCRYPTION_KEY` | Wajib (PWS Sync) | Server-only | Kunci enkripsi **AES-256-GCM** sepanjang tepat 64 karakter hex (32 byte) |
| `PWS_CRON_SECRET` | Wajib (Cron PWS) | Server-only | Bearer secret untuk otorisasi endpoint `/api/pws/cron` & `/api/system/node-health` |
| `CRON_SECRET` | Opsional | Server-only | Bearer secret alternatif untuk cron `/api/system/node-health` |
| `PYTHON_ML_SERVICE_URL` | Opsional | Server-only | URL eksternal layanan prediksi ML opsional untuk `/api/weather/ml-model` |
| `ERA5_DB_PATH` | Opsional | Server-only | Path file database ERA5 lokal jika tersedia pada environment server |
| `ENABLE_WEATHERNEXT3` | Opsional | Server-only | Flag fitur (`true`/`false`) untuk mengaktifkan adapter WeatherNext 3 di `/api/weather/consensus` |

---

## Deployment (Vercel)

1. Hubungkan repositori ke proyek **Vercel** dengan preset framework **Next.js**.
2. Build command default memakai `npm run build` (`next build --webpack` sebagaimana terdefinisi di `package.json`).
3. Masukkan seluruh variabel dari `.env.example` pada **Vercel → Project Settings → Environment Variables**.
   - Untuk `FIREBASE_PRIVATE_KEY`, pastikan karakter baris baru `\n` dipertahankan utuh.
   - `package.json` telah menyertakan `"overrides": { "jose": "^5.9.6" }` agar `firebase-admin` berjalan stabil di runtime Node.js serverless Vercel tanpa error `ERR_REQUIRE_ESM`.
4. *(Opsional untuk PWS Sync otomatis)* Jadwalkan panggilan berkala (mis. setiap 5 menit melalui `cron-job.org`) ke `GET` atau `POST` `https://<domain-anda>/api/pws/cron` dengan header:
   ```http
   Authorization: Bearer <PWS_CRON_SECRET>
   ```
5. Pastikan aturan keamanan `firestore.rules` (termasuk pemblokiran akses client ke `private_pws_secrets` dan `pws_sync_status`) serta `firestore.indexes.json` telah di-deploy ke proyek Firebase produksi.
6. **Catatan Teknis `next.config.mjs`:** Jalankan `npx tsc --noEmit` sebelum deploy karena `typescript.ignoreBuildErrors: true` masih aktif. Redirect `/dashboard/climate-drivers/mjo` saat ini masih mengarah ke `/dashboard/tropical-dynamics`, sementara rute aktifnya adalah `/dashboard/dinamika-tropis`.

---

## Ekosistem Terkait & Lisensi / Kredit

### Ekosistem Meteo Sense
Repositori ini merupakan **portal web publik dan operasional** dalam ekosistem **Jerukagung Meteorologi • Meteo Sense**, yang menerima telemetri dari node sensor lapangan (ESP32 / LoRa AWS & gateway) melalui Firebase Realtime Database dan Cloud Firestore.

### Atribusi Sumber Data
Data meteorologi, iklim, dan prakiraan dalam platform ini memanfaatkan layanan publik dan jaringan observasi dari **BMKG**, **WMO**, **ECMWF (OpenCharts / ERA5 / SEAS5 / CAMS)**, **NOAA CPC**, **Bureau of Meteorology (BoM) Australia**, **NCICS**, **Open-Meteo**, **Windy Stations**, dan **Weather Underground PWS**.

### Lisensi
Proyek ini didistribusikan di bawah lisensi **MIT License** — © 2026 Jerukagung Seismologi & Meteorologi • Meteo Sense Team.
