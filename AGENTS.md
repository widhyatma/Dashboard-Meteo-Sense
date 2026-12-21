<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Tropical Dynamics vs. Global Climate Drivers & UI Layout Conventions

### 1. Domain Separation
- **Global Climate Drivers (`/dashboard/climate-drivers`)**:
  - Keep this module dedicated to macro-scale global ocean-atmosphere teleconnections: ENSO (El Niño / La Niña in Pacific), IOD (Indian Ocean Dipole in Indian Ocean), and Seasonal Monsoon circulation (Asia-Australia).
- **Tropical Dynamics & Waves (`/dashboard/tropical-dynamics`)**:
  - Maintain a dedicated sidebar navigation menu for synoptic & intraseasonal tropical atmospheric dynamics: Madden-Julian Oscillation (MJO), Convectively Coupled Kelvin Waves (KW), Equatorial Rossby Waves (ER), Mixed Rossby-Gravity Waves (MRG), Wheeler-Hendon RMM Phase Diagrams, and NCICS Equatorial Hovmöller Satellite Diagnostics.

### 2. Dashboard UI Layout Ergonomics (Anti-Long-Scroll)
- Never stack multiple heavy visualizers (e.g. 4-wave stacked maps, ECMWF 46-day ensemble, NCICS maps, and 5-year historical tables) vertically on a single page.
- Organize complex scientific and meteorological modules using high-contrast, theme-aware tabs (`Tabs` / `TabsContent`), modular cards, and lightbox modals so that each view remains compact, performant, and legible without excessive vertical scrolling.

### 3. Meteorological Standards: Relative Humidity (RH) Error Correction
- **Absolute Physical Boundaries (0% - 100%)**:
  - Neither relative humidity values nor their uncertainty intervals $(RH \pm \Delta RH)$ may ever exceed $100\%$ or fall below $0\%$.
  - Upper error bounds must be physically clamped: $\Delta RH \le \min(\Delta RH, 100 - RH, RH)$ with a practical floor of $2\%$.
- **Robust Multi-Model Ensemble Spread**:
  - Use sample standard deviation ($\sigma$) or IQR across ensemble members rather than the raw $(\max - \min)/2$ range to eliminate distortions from single outlier NWP models.
- **Diurnal Saturation Consistency**:
  - Near dew-point saturation ($RH \ge 90\%$, e.g., dawn/night conditions), humidity uncertainty must contract toward the physical saturation ceiling ($\Delta RH \le 5\%$).

### 4. GIS & Map Visualization Conventions: Fullscreen & Viewport Ergonomics
- **Dual-Layer Fullscreen Strategy**:
  - Peta GIS harus mendukung mode layar penuh menggunakan arsitektur dual-layer: CSS viewport expansion (`fixed inset-0 z-[9999] w-screen h-screen`) dikombinasikan dengan Native Browser Fullscreen API (`requestFullscreen` / `exitFullscreen`).
- **Leaflet Invalidation Handling**:
  - Setiap perubahan mode viewport atau resize kontainer peta WAJIB memicu `map.invalidateSize({ pan: false })` dengan staggered debouncing (0ms, 150ms, 350ms) guna mencegah distorsi atau *tile gray-out*.
- **HUD & Interactivity Invariants**:
  - Saat berada dalam mode layar penuh, kontrol utama (Layer Selector, Geo-focus, Stasiun Search, dan Telemetry Badges) harus tetap dapat diakses melalui floating HUD berlatar `backdrop-blur` tanpa menutupi area observasi utama.
  - Sediakan selalu tombol keluar cepat dan shortcut tombol `Escape`.

### 5. Standard Kop & Format Pelaporan Resmi (Weather & Climate Report Standardization)
- **Logo Resmi & Atribut Cross-Origin**:
  - Setiap modal ekspor, cetak, atau halaman dokumen laporan (Laporan Harian, Laporan Bulanan, Laporan Curah Hujan, Buletin/Laporan Dinamika Tropis) WAJIB menyertakan logo resmi instansi `/img/logo.webp` dengan properti `crossOrigin="anonymous"`.
  - Dilarang keras menggunakan placeholder SVG kotak generik untuk identitas instansi pada dokumen laporan resmi.
- **Struktur Kop Surat Resmi**:
  - Sub-judul instansi: `Jerukagung Meteorologi • Automatic Weather Station` atau `Jerukagung Seismologi & Meteorologi • MeteoSense`.
  - Judul Dokumen Utama: Huruf kapital tebal (misal: `LAPORAN DINAMIKA GELOMBANG ATMOSFER TROPIS`, `LAPORAN CUACA HARIAN`).
  - Garis batas tegas `border-b-4 border-slate-800` dipadukan dengan aksen batang warna gradien (`bg-gradient-to-r from-orange-400 via-sky-400 to-blue-500 rounded-full`).
  - Panel metadata sisi kanan: Mencantumkan Tanggal Data/Analisis, Status Observasi/Prediksi, dan Waktu Kompilasi/Cetak.
- **Standar Footer Dokumen**:
  - Menyertakan sumber data resmi (BoM, NOAA, NCICS, ECMWF, atau AWS lokal), atribusi otomatis oleh sistem *MeteoSense Dashboard*, serta penegasan bahwa dokumen dihasilkan otomatis dan sah tanpa tanda tangan basah.
- **Konsistensi Multi-Halaman & Ekspor (PNG / PDF A4 / Print)**:
  - Tata letak kop, logo, dan penomoran halaman harus konsisten baik pada pratinjau kontinu (PNG), pemecahan multi-halaman A4 (PDF), maupun dialog cetak bawaan browser (`@media print`).

### 6. Meteorological Standards: Daily Rainfall Observation (UTC Synoptic Standard)
- **Mandatory UTC Standard (00:00 – 24:00 UTC)**:
  - Total curah hujan harian (RR 24 Jam) WAJIB dihitung sebagai total akumulasi 24 jam penuh menggunakan **standar waktu UTC (00:00:00Z – 23:59:59Z)** sesuai standar baku Organisasi Meteorologi Dunia (WMO) dan BMKG (setara dengan pukul 07:00 WIB hari pengamatan s/d 07:00 WIB hari berikutnya).
  - Modul pelaporan curah hujan (`LaporanCurahHujan.tsx`) harus menjadikan Standar UTC sebagai standar baku utama (default).
- **Sensor Aggregation Integrity**:
  - Fungsi agregasi curah hujan (`aggregateDailyUTC` dan `aggregateHourlyUTC`) wajib mengakumulasi pulsa sensor diskrit (`rainfall`) maupun integrasi laju hujan kontinu (`rainrate * dt`) agar tidak ada presipitasi yang terlewat.
- **Cumulative Counter Reset & Jitter Protection**:
  - Daily tipping bucket counters (`rainfall`) yang mengalami fluktuasi/jitter negatif mikro **intra-hari** ($\Delta R < 0$ di mana $|\Delta R| \le 1.0\text{ mm}$, seperti 1-tip getaran mekanik atau noise desimal pada hari UTC yang sama) DILARANG dianggap sebagai reset counter, dan wajib menghasilkan $\Delta R = 0$ tanpa mengubah acuan counter sebelumnya.
  - Reset counter harian valid pada pergantian hari UTC (`curDay > prevDay` menuju $R_t = 0.0\text{ mm}$, atau menuju $0 \le R_t \le 5.0\text{ mm}$ di dalam jendela `±15 menit` sekitar `00:00 UTC` / `07:00 WIB`) WAJIB diakui sebagai reset harian meski akumulasi hari sebelumnya $\le 1.0\text{ mm}$, agar curah hujan hari berikutnya tidak terpotong.
  - Jika $R_t > 5.0\text{ mm}$ setelah terjadi penurunan ($\Delta R < 0$), maka kejadian tersebut adalah anomali transmisi/glitch sinyal dan DILARANG menambahkan seluruh nilai $R_t$ ke akumulasi hujan harian.
- **Physical Boundary for Visual Gauges**:
  - Tabung ukur curah hujan visual (*Rain Measuring Cup*) wajib menampilkan tabung kosong sempurna (tinggi cairan = 0%) saat curah hujan bernilai 0.0 mm.

### 7. Strict UI Minimalism & Documentation Separation (Anti-Label Clutter)
- **Minimalist Card Titles & Subtitles**:
  - Keep dashboard card headers, titles, descriptions, and empty states strictly concise and clean.
  - Prohibit appending verbose helper texts, explanatory subtitles, or runtime execution badges to standard headers (e.g. preserve `"Peringatan Terbaru"` and `"Notifikasi sistem dan status perangkat"` without appending `"pemantau offline"` or `"Auto QC Aktif (HH:MM)"`).
- **Documentation Separation**:
  - Do NOT clutter the live web UI with deep architectural explanations, math formulas, or algorithm descriptions.
  - All deep scientific formulas, physical justifications, and technical architecture MUST be comprehensively documented in `README.md`.

### 8. Git & Version Control Discipline
- **Absolute Commit/Push Prohibition**:
  - Under no circumstances should the agent execute `git commit` or `git push`.
  - Staging inspection (`git status`, `git diff`) is permitted for verification, but creating commits and pushing to remotes is strictly reserved for the user.

### 9. Time-Series Anomaly Visualization, QC Hysteresis & Anchor Ergonomics
- **Anti-Clutter Pin Clustering**:
  - When visualizing sequential time-series anomalies (e.g. solar overheating or sensor spikes), never render individual full-sized `markPoint` pins at every timestamp step ($\le 3$ step intervals).
  - Cluster consecutive anomalies into a single representative peak marker (`symbolSize: 32` or smaller) and use a soft, translucent `markArea` duration band in the background to avoid text overlap towers.
- **Dual-Threshold Hysteresis, Baseline Malam & Solar Reconstruction (`useCorrectionData` / `useAnomalyQC` / `useCorrectionEngine`)**:
  - Hitung `baselineNightOffset` menggunakan **median** pada jendela **22:00–05:00 WIB** dengan pemangkasan outlier 3×IQR agar tahan terhadap hujan malam / *cold pool*.
  - Gunakan **dual-threshold hysteresis** ($\theta_{\text{high}}$ pemicu dan $\theta_{\text{low}}$ pelepas pada 07:00–18:00 WIB) agar fluktuasi awan sesaat tidak memecah jendela overheating.
  - Rekonstruksi `temperature` & `dew` memakai `interpolateSolarCosineHermite()` dengan pembatas *overshoot* monoton pada jangkar batas $(\Delta = 0.00)$, jaga $T_d \le T$, rekalkulasi RH via WMO **August-Roche-Magnus (`17.625`, `243.04`)** ter-clamp `[10%, 100%]`, dan gerbang terpisah untuk `pressure` (`|P - P_nom| >= 0.6 hPa`).
  - Sertakan grafik diagnostik **`Excess_ΔT(t)`** ($\theta_{\text{high}}, \theta_{\text{low}}, \text{baseline\_night}$) serta ekspor `CSV`/`JSON` berstandar `qc_flag (0..3)` & `qc_reasons`.

### 10. Chart Library Preservation, Bundler Native Modules, & Windows Launcher Invariants
- **Preserve Existing Chart Engines on Migration**:
  - Never silently swap or rewrite an existing visualization component's rendering engine (e.g. Plotly in `ChartComponent.tsx` for Basis Data & Reanalysis) during refactoring or offline app extraction unless explicitly requested by the user.
- **Windows Batch Launchers (`.bat`)**:
  - Any `.bat` launcher created on Windows MUST use Windows **CRLF (`\r\n`)** line endings (never bare LF `\n`), escape parentheses inside `echo` (`^(...^)`), and use `ping -n 3 127.0.0.1 >nul` instead of `timeout` when launching browsers so double-clicking in Explorer or subshells never crashes with syntax/redirection errors.
- **Next.js Webpack Native Built-ins (`node:sqlite`)**:
  - Import Node built-ins directly via `import { DatabaseSync } from "node:sqlite"` rather than dynamic `createRequire(path.resolve(...))` inside webpack-bundled routes/libs so server bundles resolve reliably offline without fallback failures.

### 11. Isolasi Node Reanalisis (`id-11`) & Validator `reanalysis_monthly` Firestore
- **Pemisahan Mutlak Node Fisik IoT vs Reanalisis**:
  - Node `id-11` (*MetSen Reanalisis Kebumen*) adalah validator sistem (GEE `ECMWF/ERA5_LAND/HOURLY` + `NASA/GPM_L3/IMERG_V07` + EQM), **bukan** sensor IoT lapangan dan tidak boleh tampil di halaman pemantauan IoT Dashboard (Beranda, Perangkat, Peta, Node Health, Editor Data, atau target Kalibrasi).
  - Seluruh daftar perangkat dari Firestore/RTDB wajib disaring menggunakan `filterPhysicalDevices()` / `isReanalysisNode()` dari `lib/nodeRole.ts`.
- **Single-Collection Firestore (`reanalysis_monthly`) & Pola Cache**:
  - Data reanalisis 30-menit dibaca melalui `lib/reanalysis/reanalysisMonthlyStore.ts` + `lib/reanalysis/reanalysisMonthlyParser.ts` dari koleksi tunggal `reanalysis_monthly` (`_catalog` dan dokumen bulanan `YYYY-MM` dalam format v1/v2 `t` atau `t0`/`dt`/`idx` beserta array `ta`, `rh`, `p`, `td`, `r`, `rr`, `ws`, `wd`, `sr`).
  - Pertahankan cache TTL bertingkat (`15 menit` untuk bulan berjalan/baru, `24 jam` untuk bulan historis beku via `getRecentMutableMonthFloor()`), dan hanya gunakan `doc(db, "reanalysis_monthly", docId)` (hindari query koleksi penuh).
  - Data resolusi 1-menit **dilarang keras** diunggah ke RTDB atau Firestore.
- **Invarian `firestore.indexes.json` & `firestore.rules`**:
  - `firestore.indexes.json` wajib mempertahankan `fieldOverrides` `"indexes": []` pada `collectionGroup: "reanalysis_monthly"` untuk field `t`, `ta`, `rh`, `p`, `td`, `r`, `rr`, `ws`, `wd`, dan `sr` agar penulisan dokumen bulanan 30-menit tidak memicu batas index Firestore.
  - `firestore.rules` wajib menjaga `match /reanalysis_monthly/{docId} { allow read: if true; allow write: if isAdmin(); }` (penulisan produksi melalui Admin SDK / `sync_id11_reanalysis.py`).

### 12. Integritas Kalibrasi ERA5–AWS & Proteksi Data Sintetis (`/dashboard/kalibrasi`)
- **Acuan Epoch UTC (`timestamps` -> WIB)**: `era5SqliteSource.ts` dan `climatology.ts` wajib menyertakan `hourly.timestamps` (UTC epoch ms) dan offset zona waktu eksplisit (`+07:00` atau `Z`) sesuai `utc_offset_seconds`.
- **Agregasi Counter Hujan Kumulatif**: `aggregateSensorToHourly()` wajib memeriksa **median interval waktu (`dt <= 1800s`)** (bukan hanya `length > 1500`) dan menggunakan `computeCumulativeRainDeltaStep()` agar curah hujan tidak terkalikan 60x.
- **Blokir Simpan Sintetis**: Jika fallback sintetis aktif di `/dashboard/kalibrasi`, UI wajib menampilkan banner peringatan dan memblokir penyimpanan draft/commit ke Firestore.

### 13. Kebijakan Netralitas Istilah Instansi Resmi (Anti-Agency Claims)
- **Larangan Mutlak Pencantuman Istilah Instansi Non-Kredit**:
  - DILARANG mencantumkan nama, singkatan, atau rujukan instansi/lembaga resmi meteorologi maupun klimatologi (**BMKG**, **WMO**, **NOAA**, **ECMWF**, **BoM**, **NASA**, **NCICS**, **JMA**, **UKMO**, **Météo-France**, dll.) pada judul, subjudul, banner, tombol, badge, tooltip, label sumbu, kop/isi laporan, maupun klaim standar (mis. `"Standar Baku BMKG"`, `"Standar WMO"`, `"UTC (BMKG)"`, `"UTC (WMO)"`, `"Klasifikasi BMKG"`, `"WMO No. 8"`, `"WMO No. 100"`, `"Batas WMO"`, `"Filter Fisika WMO"`).
  - Gunakan istilah ilmiah netral: `"Standar Sinoptik UTC"`, `"UTC (Sinoptik)"`, `"Klasifikasi Intensitas Curah Hujan"`, `"Batas Fisik Meteorologi"`, `"Filter Fisika Atmosfer"`, `"August-Roche-Magnus"`, `"Normal Klimatologi (30 Tahun)"`.
- **Pengecualian Tunggal (Kredit Sumber Data Faktual)**:
  - Nama instansi **hanya boleh** dicantumkan murni sebagai **kredit/atribusi sumber data** (mis. `"Sumber Data: ..."` atau label asal dataset eksternal) bagi data yang benar-benar ditarik dari layanan/API instansi tersebut. Lihat rincian di `.agents/rules/official-agency-naming-policy.md`.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
