<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# MeteoSense Agent Guardrails & Standards

---

## 1. Non-Negotiable Global Guardrails

- **NEVER (Git):** Execute `git commit` or `git push`. Read-only checks (`git status`, `git diff`) are allowed; commits and pushes belong strictly to the user.
- **NEVER (Agency Claims in UI/Reports):** Mention meteorological/climatological agency names or acronyms (BMKG, WMO, NOAA, ECMWF, BoM, NASA, NCICS, JMA, UKMO, Météo-France, etc.) in UI titles, subtitles, banners, tabs, buttons, badges, tooltips, chart axes, report headers/claims, or standard citations (`"Standar Baku ..."`, `"Klasifikasi ..."`, `"UTC (...)"`, `"Batas ..."`, `"No. 8/100/1203/1090"`).
  - **Sole Exception:** Pure factual data-source credit (`Sumber Data: ...`) for data genuinely fetched from that provider's API/dataset, or required open-license attribution (`CC-BY-4.0`).
  - **MUST (Neutral Terms):** Use `UTC (Sinoptik)`, `Standar Sinoptik UTC (00:00–24:00 UTC)`, `Klasifikasi Intensitas Curah Hujan`, `Batas Fisik Meteorologi`, `Filter Fisika Atmosfer`, `August-Roche-Magnus`, `Catatan Provenansi & Integritas Data`, `Normal Klimatologi (30 Tahun)`, `Waktu Lokal (UTC+7)`.
- **NEVER (Reanalysis Node Exposure):** Show validator node `id-11` (*MetSen Reanalisis Kebumen*) as a physical IoT sensor (Beranda, Perangkat, Peta, Node Health, Editor Data, or Calibration target), or upload 1-minute data to RTDB/Firestore.
- **MUST (Physical Device Filter):** Filter all Firestore/RTDB device lists via `filterPhysicalDevices()` / `isReanalysisNode()` from `lib/nodeRole.ts`.
- **NEVER (Client RTDB Writes):** Write directly to Firebase RTDB from browser/client code (`lib/FetchingSensorData.ts` is strictly read-only). Route all sensor batch corrections/imputations through `POST /api/sensors/batch-correct` (`requireAdminAuth`, `MAX_FUTURE_SKEW_SEC = 300`, field allowlist, `qc_flag: 0..3`, chunked `fullDiffs` audit logs).
- **NEVER (Zero-Coercion of Nulls):** Replace `null`/`NaN` continuous state variables (`T`, `Td`, `RH`, `P`) with `0`. Trim unassimilated trailing nulls from API series; only calm wind (`0 m/s`) and dry rain (`0 mm`) are physically valid zeros.
- **MUST (Cross-Repo Sync Policy):** `Meteo-Sense-Administrator` = full **Superset**; `Dashboard-Meteo-Sense` = **Vercel-Free Subset**.
  - `Dashboard -> Administrator`: Mirror every new feature/change identically without removing or degrading Admin-only capabilities.
  - `Administrator -> Dashboard` (*Vercel-Free Gate*): Pure TS/React/Web Worker/stateless API (`<10s`, no Python, `child_process`, local `fs`, or `localhost`) **MUST** sync back; Python/local FS/heavy Zarr-GEE/VPS controls **NEVER** enter Dashboard.
  - **MUST:** End every task with a concise `[Sync Status]` summary listing synced vs Admin-only files.

---

## 2. Devices, Telemetry & Data Isolation

### 2.1 Benchmark Stations (`benchmarkdevices`)
- **MUST:** Store static station arrays in `lib/data/<domain>Stations.ts` (e.g., `kebumenStations.ts`)—**NEVER** inline large coordinate arrays in `page.tsx`.
- **MUST:** Centralize CRUD & auto-seed (`seedBenchmarkDevicesIfEmpty`, 20 default stations) in `lib/FetchingBenchmarkDevice.ts`.
- **MUST / NEVER (Metadata-Only Schema):** Save **ONLY** station metadata (`id`, `name`, `location`, `lat`, `lng`, `status`, `createdAt`, `updatedAt`) in Firestore `benchmarkdevices`. **NEVER** persist weather variables (`temperature`, `humidity`, `pressure`, `rainfall`, `windSpeed`, `windDirection`); fetch live/historical series on demand via `fetchLiveERA5WeatherForStations` (add params like `wind_direction_10m`, `precipitation`, `uv_index` to the live batch query URL).
- **MUST (Sidebar Submenus):** Register child routes in `lib/navigation.ts` with `isSubmenu: true`; `Sidebar.tsx` applies `ml-4 pl-3 py-2 text-xs border-l-2`.

### 2.2 Single-Collection Reanalysis (`reanalysis_monthly`) & Local SQLite
- **MUST:** Read 30-min reanalysis via `lib/reanalysis/reanalysisMonthlyStore.ts` + `reanalysisMonthlyParser.ts` using point reads `doc(db, "reanalysis_monthly", docId)` (`_catalog`, `YYYY-MM`, v1/v2 `t` or `t0`/`dt`/`idx` + arrays `ta, rh, p, td, r, rr, ws, wd, sr`).
- **NEVER:** Call `getDocs(collection(db, "reanalysis_monthly"))` on the client or attach `onSnapshot` listeners to historical docs.
- **MUST:** Keep tiered cache TTL (`15 min` recent mutable month via `getRecentMutableMonthFloor()`; `24h` frozen historical months).
- **MUST:** Preserve `firestore.indexes.json` `fieldOverrides` (`"indexes": []` on `reanalysis_monthly` for `t, ta, rh, p, td, r, rr, ws, wd, sr`) and `firestore.rules` (`allow read: if true; allow write: if isAdmin();`, prod writes via `Meteo-Sense-Administrator` `Id11ReanalysisBuilder` / Admin SDK).
- **MUST (Admin SQLite Tiers — di `Meteo-Sense-Administrator`):** Maintain `meteo_local_cache.db` (raw AWS), `meteo_clean_data.db` (1-min 1440/day clean, never uploaded), `meteo_reanalysis.db` (AWS Reanalisis `id-11` terpisah), `era5_data.db` & `rain_sat.db` (reanalysis/satellite), `meteo_seasonal.db` (AMH/AMK); verify integrity with `PRAGMA quick_check(1)` (`backups/snapshots/` is retired). `Dashboard-Meteo-Sense` tetap 100% bebas SQLite lokal/Python.

### 2.3 Active Sensor Persistence & Calibration Cache
- **NEVER:** Initialize or reset a station selector to `options[0].value` or hardcoded `"id-01"`.
- **MUST:** Use `getStoredActiveSensorId()`, `resolveActiveSensorId(options, searchParams?.get("sensorId"))`, and `setStoredActiveSensorId(val, { label })` from `@/lib/activeSensorStorage` with SSR-safe `typeof window !== "undefined"` + `try...catch`.
- **MUST:** Keep `withCalibration()` (`lib/calibration/applyCalibration.ts`) bypassing `isReanalysisNode(stationId)` with 15-minute in-memory TTL cache.

---

## 3. Scientific, QC, Climatology & Reporting Standards

### 3.1 Physical Bounds, Humidity Uncertainty & Rain Counters

| Parameter | Physical / Operational Bounds & Invariants (`lib/meteorologicalQcBounds.ts` & `lib/aws-qc/thermodynamics.ts`) |
| :--- | :--- |
| **Temperature ($T$)** | Elevation-aware bounds via `resolveVariableBounds()` (physical `-10..55°C`, tropical validity `T > 0°C` lapse-adjusted `-0.0065°C/m`); track instantaneous `tempMax`/`tempMin` inside hourly buckets (distinct from hourly mean). |
| **Relative Humidity ($RH$)** | Hard `0% <= RH <= 100%` (climatology filter `>= 5%`; solar recovery clamp `[10%, 100%]`). Uncertainty: `ΔRH <= min(ΔRH, 100 - RH, RH)`, floor `2%`, `<= 5%` when `RH >= 90%`; ensemble spread uses sample `σ`/IQR (never `(max - min)/2`). |
| **Pressure ($P$)** | Elevation-adjusted via `elevationPressureBounds(z)` (`lib/aws-qc/thermodynamics.ts`; broad validity `800–1100 hPa` lowland, server `450–1100 hPa`); solar QC reconstructs `pressure` only if `|P - (P_ref + nightOffset)| >= 0.6 hPa`. |
| **Dew Point ($T_d$)** | Validity `-15°C < Td <= 45°C` (climatology `<= 40°C`); strictly `Td <= T`; recalculate RH via **August-Roche-Magnus (`17.625`, `243.04`, `6.112`)**. |
| **Battery / Power (`volt`)** | Architecture-aware via `inferVoltBounds(medianVolt)` (`1S Li-Ion <=5.8V`, `12V`, `24V`). |
| **Daily Rainfall (UTC)** | Default 24h synoptic window `00:00–24:00 UTC` (`07:00–07:00 WIB`) via `aggregateDailyUTC()` / `aggregateHourlyUTC()` (both pulse `rainfall` & `rainrate * dt`); civil `00:00–23:59 WIB` via `aggregateDaily()`. Always label period explicitly. Rain cup renders `0%` liquid at `0.0 mm`. |
| **Tipping-Bucket Jitter** | Use `computeCumulativeRainDeltaStep()` (`lib/rainCounterUtils.ts`): intra-day `ΔR < 0` with `|ΔR| <= 1.0 mm` -> `ΔR = 0`; UTC rollover (`curDay > prevDay` to `0.0 mm`, or `0..5.0 mm` within `±15 min` of `00:00 UTC`) -> valid reset even if prev `<= 1.0 mm`; `30-min` transient zero-drop guard; `Rt > 5.0 mm` after drop -> glitch (`ΔR = 0`). |
| **Rain Classes (24h)** | `0` Tidak Ada; `0–5` Sangat Ringan; `5–20` Ringan; `20–50` Sedang; `50–100` Lebat; `100–150` Sangat Lebat; `>150 mm` Ekstrem. |

### 3.2 Bias Correction, Calibration, Solar QC & Imputation
- **MUST (3-Layer Immutability):** Keep `Layer 1 RAW` (AWS ground truth & ERA5) immutable; tag `Layer 2 QC` (`GOOD`, `SUSPECT`, `INVALID`, `MISSING`, `NOT_SIGNIFICANT`, `IMPUTED`); emit `Layer 3 CORRECTED` with provenance.
- **MUST (MBE & Auto-Fitting):** Use `MBE = mean(AWS - ERA5)` (`>0` add `+|MBE|`, `<0` subtract `-|MBE|`) and 24-hour diurnal `MBE_h` (`00–23 WIB`). Train strictly on Calibration set; evaluate `RMSE, MAE, MBE, r, R²` on independent Validation set (Degradation Alert). Auto-fit via Huber Robust Linear Regression (thermal/barometric) or Mean Bias Offset (RH); save only when `RMSE Improvement > 0`.
- **MUST (Direction & Preview Isolation):** Bias Validation holds AWS fixed (`ERA5_corr = ERA5 + Bias`); Sensor Calibration shifts AWS (`AWS_cal = AWS_raw + Offset`). Transfer-function previews isolate `effectiveConfig` (`enabled: true`, formula pill, `Δ`) regardless of operational toggle.
- **MUST (Hydration & Admin REST):** Async Firestore hydration (`form.reset()`) MUST deep-merge in-memory `stagedCalibrations`. Sanitize via Zod `safeNumber` + recursive `stripUndefined`. Admin Firestore REST PATCH uses native `node:crypto` RS256 JWT (`scope: datastore` -> `sensor_calibration/{nodeId}`).
- **MUST (Calibration Integrity `/dashboard/kalibrasi`):** Prioritize UTC epoch (`hourly.timestamps`/`unixtime`) + explicit `+07:00`/`Z` offsets (`reanalysisMonthlyStore.ts`, `climatology.ts`). Detect sub-hourly data by **median `dt <= 1800s`** (not `length > 1500`) + `computeCumulativeRainDeltaStep()`. Show warning banner and **block** Firestore draft/commit whenever synthetic fallback (`Math.random()`) is active.
- **MUST (Solar Overheating & Multi-Var QC `/dashboard/koreksi-data`):** Use `lib/meteorologicalQcBounds.ts` (`SPIKE_BASE_PER_MINUTE`, two-sided reversal spike with `1.5×` active-rain convective relaxation, `30-min` rain-cooldown solar mask), `baselineNightOffset` via **median `22:00–05:00 WIB`** (3×IQR trim), dual-threshold hysteresis (`θ_high`, `θ_low`, `07:00–18:00 WIB`), `interpolateSolarCosineHermite()` with monotone overshoot clamp (`Δ = 0.00`), `Excess_ΔT(t)` diagnostic plot, and `qc_flag (0..3)` + `qc_reasons` CSV/JSON export (`lib/aws-qc/pipeline.ts`). Protect rain vars (`isRainProtectedVar` in `nodeVariables.ts`) from blind linear/spline interpolation.
- **MUST (2-Phase Hybrid Imputation — `lib/meteorologicalImputationEngine.ts` & `imputationQc.ts`):** Micro-gaps (`<= 15 min`, max short `<= 30 min`) -> Linear/PCHIP; Macro-gaps -> Cross-Node Spatial Ridge, elevation-adjusted Model Guided (`adjustReferenceForElevation` / `ERA5 + MBE_h`), or unguided PCHIP capped `<= 120 min`; apply Dirichlet-Neumann Cosine S-Curve boundary bridging + boundary-pinned Savitzky-Golay + post-imputation QC (`valid`/`suspect`, night `lux <= 50` `19:00–05:00 WIB`). Always tag `IMPUTED` (never fill continuous gaps with `0`).
- **MUST (NWP Verification & Retry):** Use ERA5-Land (5d lag) for 1m–1y calibration; operational multi-model NWP (max 92d lookback, 0d lag) paired hourly via `aggregateSensorToHourly()` (`HH:00:00 WIB`, lowest RMSE = `"Best Fit Model"`). Wrap global atmospheric fetches in `fetchJsonWithRetry` (`AbortController` + exponential backoff).

### 3.3 Climatology, Synoptic Vectors & Official Reporting
- **MUST (30-Year Normal & Dual Delivery):** Use 30-year baseline (`1991–2020`, never 1 prior year). Archive fetchers return 12-month normals + `dailyRecords` (ETCCDI: `RX1day, RX5day, SDII, R10mm, R20mm, R50mm, R95p, CDD, CWD, SU35 >=35°C, DTR`) + `monthlySeries` (360m SPI-1/3/6/12).
- **MUST (Multi-Region & UTF-8):** Support multi-region geocoding/GPS/presets synced across tabs; preserve UTF-8 symbols (`°C, mm, km/j, hPa, W/m², ●`) without blind regex edits.
- **MUST (Tropical Taxonomy):**
  - **Oldeman:** `BB >200`, `BL 100–200`, `BK <100 mm` (A–E, sub 1–4); **MUST wrap consecutive wet/dry runs cyclically Dec->Jan**.
  - **Schmidt-Ferguson:** `BB >100`, `BK <60 mm`, `Q = (ΣBK / ΣBB) × 100%` (A–H). **Köppen-Geiger:** `Af / Am / Aw`.
  - **ZOM / AMH / AMK & Sifat Hujan:** AMH = first dasarian `>=50 mm` + `>=2` following `>=50 mm` **preceded by `<50 mm`**; AMK = `<50 mm` + `>=2` `<50 mm` **preceded by `>=50 mm`**. Sifat Hujan: `AN >115%`, `N 85–115%`, `BN <85%`.
  - **Java/Bali/NT Type I Sanity:** Unimodal DJF peak (`250–450 mm/mo`), JJA trough (`<60 mm/mo`), south Java lowland `2000–3000 mm/yr`; flag `<1000` or `>6000 mm/yr`.
- **MUST (Synoptic Wind & Cold Surge):** Decompose via `u = -spd·sin(θ·π/180)`, `v = -spd·cos(θ·π/180)`; daily mean MUST use True Daily Vector Mean (`Σu, Σv`, never scalar-averaged angles). Use `850 hPa` (AUSMI/WNPMI/SCSMI/EASMI), `925 hPa` (Cold Surge `10–15°N, 110–115°E`), `200 hPa` (WYI `u850-u200`, SASMI `v850-v200`)—**NEVER** 10m wind.
- **MUST (Cold Surge Labels — NEVER `"Positif"`):** `v925 <= -8.0 m/s` -> `"Seruakan Aktif"`; `-8.0 < v <= -5.0` -> `"Waspada"`; `v > -5.0` -> `"Aliran Tenang"`.
- **MUST (Official Reports — A4 Print / PDF / PNG):** Embed `/img/logo.webp` (`crossOrigin="anonymous"`, never SVG placeholder), sub-title `Jerukagung Meteorologi • Automatic Weather Station` or `Jerukagung Seismologi & Meteorologi • MeteoSense`, bold uppercase title, `border-b-4 border-slate-800` + `bg-gradient-to-r from-orange-400 via-sky-400 to-blue-500 rounded-full`, right metadata panel, `id-ID` date (`d MMMM yyyy`), station ID/coords/elevation/sign-off, and footer with factual data-source credit + auto-generated notice.
- **MUST (Monthly Reports & Imputation):** Use Month + Year `<Select>` + `◀`/`▶`/`Bulan Ini` (**NEVER** free date-range picker; exact day 1 `00:00:00` to month-end `23:59:59`). Support Smart Hybrid (`IFS` <6d / `ERA5-Land` or `reanalysis_monthly`) imputation with calibration continuity, `{ isImputed: true, imputedSource }`, UI integrity summary, A4/PDF provenance footnote, and standard metrics (`Mean, Min/Max, σ, P10/P50/P90, MBE, RMSE, r, MAE`).

---

## 4. UI/UX & Page Architecture

- **MUST (Domain Separation):** Keep `/dashboard/climate-drivers` for macro teleconnections (ENSO, IOD, Monsoon) and `/dashboard/tropical-dynamics` for synoptic/intraseasonal waves (MJO, KW, ER, MRG, Wheeler-Hendon RMM, Hovmöller).
- **MUST (Consolidated `/dashboard/klimatologi`):** Canonical *Analisis Klimatologi* page (badge `"Terpadu"`, icon `TrendingUp`) with 4 ordered tabs (`1. Kondisi Terkini & Agrometeorologi` -> `2. Statistik Klimatologi Stasiun` -> `3. Reanalisis ERA5` -> `4. Glosarium Iklim`), shared `sensorId` (Tabs 1–2), independent `appliedCoords` (Tab 3), single `isDarkMode` observer, components under `@/components/{climatology,reanalysis,agromet,climate-drivers}`.
- **NEVER (Retired Routes):** Recreate `/dashboard/agromet` or `/dashboard/reanalisis-era5` (must redirect to `/dashboard/klimatologi`) or re-add them to `lib/navigation.ts`.
- **MUST (Single Compact Page Banner):** Render **exactly 1** header banner per dashboard page (including `/dashboard` with `gradient="blue"`, `LayoutDashboard`, actions `Live 15d`/`Sinkron`/`Refresh`) using unmodified `components/ui/PageHeaderBanner.tsx` (or `SubpageHeader.tsx` / `MonsoonIndicesHeader.tsx`). **NEVER** stack 2 gradient hero banners.
- **MUST (Banner Dimensions):** Compact padding `p-4 sm:p-5` (no `p-8`/`p-10`), `rounded-2xl`, `text-xl sm:text-2xl font-extrabold tracking-tight`, subtitle `text-xs sm:text-sm max-w-3xl`, badge `text-[10px] font-bold uppercase tracking-wider`, right status/actions, optional bottom sub-nav (`px-4 sm:px-5 py-2 border-t`).
- **NEVER (Long-Scroll & Label Clutter):** Stack multiple heavy visualizers vertically (use Tabs, modular cards, lightbox modals), or append verbose helper text, math formulas, or runtime badges to card titles/subtitles (keep deep math/architecture in `README.md`).
- **MUST (Terminology & Icons):** Use formal Indonesian meteorological terms: `Zona Konvergensi Antar-Tropis (ITCZ)`/`DKAT` (never *"sabuk hujan"*), `Pergeseran Lintang ke BBS/BBU`, `Seruakan Dingin` (never *"massa udara beku"*), `Front Meiyu-Baiu`, `Sirkulasi Monsun Lintas Ekuator`. **NEVER** use emojis in titles, nav buttons, badges, or table headers—use Lucide icons.
- **MUST (Multi-Decade & Scientific Workflows):** Ranges `>5 yr` use descending `<Select>` with climate-driver badges + quick benchmark pills (never overflowing horizontal tabs). Complex calibration modules use 3-Step Guided Pipeline (`Diagnosis/Validasi` -> `Optimasi/Leaderboard` -> `Sinkronisasi/Deploy`) with callouts, 1-click horizontal variable chips, local staging + floating commit bar, 3 sensor categories (`Parameter Inti`, `Angin & Hujan`, `Agrometeorologi & Daya`), and contextual metric glossary modal.

---

## 5. Visualization (Charts, Maps & OpenCharts)

### 5.1 Charts (Apache ECharts Standard)
- **MUST (Library & Loading):** Use `echarts` / `echarts-for-react` via `dynamic(..., { ssr: false })` + skeleton fallback and `ResponsiveEChart` (`ResizeObserver`) for all new and climatology charts. **NEVER** add Plotly/Recharts/Chart.js to new components; **NEVER** silently swap existing Plotly (`components/ChartComponent.tsx`) unless explicitly requested.
- **MUST (Shared Completeness Heatmaps):** Reuse `components/shared/completenessHeatmapPalette.ts` across `DataCompletenessHeatmap.tsx` (`/dashboard/data`) and `ImputationGapHeatmap.tsx` (`/dashboard/koreksi-data`) without redundant API/Firebase fetches.
- **MUST (Time & Y Axes):** Pass UTC epoch ms (`p.timestamp`) to `xAxis: { type: "time" }` (never naive date strings) with explicit WIB (`+7h`) / UTC (`0`) `min`/`max` & `axisLabel.formatter`. Y-axis uses data-driven `scale: true`, `Math.floor(min)` / `Math.ceil(max)` (no arbitrary padding; RH `[0,100]`, rain/evap `min: 0`, wind `min: max(0, floor)`).
- **MUST (Formatting, Zoom & Transitions):** Format numeric values/tooltips/axisPointer to `.toFixed(2)` (`–`/`—` for non-finite). Enable `dataZoom` (inside + slider) for `>48` points. Use `notMerge={false} lazyUpdate={true}` ONLY when series count/type is identical; for mode/type switches **MUST** use `notMerge={true}` + dynamic `chartKey`.
- **MUST (Synoptic Palette & Line Styles):** AWS Ground Truth = solid 3.5px `#059669`/`#10B981` (**NEVER black**); deterministic models solid; Ensemble Mean & Raw ERA5 dashed.
  - Thermal: avg `#f97316`/`#ef4444`, max `#dc2626`/`#b91c1c`, min `#38bdf8`/`#60a5fa`; RH: `#10b981`/`#059669`/`#06b6d4` (dry `#f59e0b`).
  - Rain: `#0284c7`/`#0ea5e9` (AN emerald, N blue, BN amber); Dew: `#3b82f6` + tooltip `T - Td`.
  - Pressure: indigo/blue `#6366f1`/`#4338ca`/`#818cf8` (**NEVER pink/fuchsia/magenta**).
  - SPI (`>=+2`..`<=-2`): `#1e40af`, `#0284c7`, `#06b6d4`, `#10b981`, `#f59e0b`, `#f97316`, `#ef4444`.
- **MUST (Walter-Lieth Climograph):** Plot `Y = 2T` (`1°C = 2mm`) up to `100 mm`; compress 1:5 above `100 mm` (`100 mm = 20 units`) with markLine at `100 mm`, arid `P < 2T` shading (`#ea580c`), humid `#0284c7`, NO redundant third `2T` line, `60 mm` label `insideEndTop`, dynamic `yAxis.max` if `>500 mm`.
- **MUST (Zero-Overlap & Anomaly Clustering):** Render heavy dual-axis/3-col cards full-width (no nested `<Card>` or `xl:grid-cols-2`); set `grid.bottom >= 56` (`type: "scroll"` legend), dual-Y `grid.top >= 48` & `nameGap >= 14`; stagger nearby `markLine` labels (`<10%` span); cluster consecutive anomalies into 1 peak `markPoint` (`symbolSize <= 32`) + translucent `markArea`.
- **MUST (Seasonal 6–7 Mo Predictions):** Use operational dynamical multi-model ensembles + MME consensus (use ERA5 only for historical reanalysis/validation).

### 5.2 Geographic Maps (Leaflet GIS)
- **MUST (Default View & Coverage):** Initialize at Kebumen `[-7.685, 109.655]` zoom `12–13` (**NEVER** Jakarta), with `"Fokus Kebumen"` reset button, full microclimate station coverage, and clean layout without separating station cards/banners.
- **MUST (Dual-Layer Fullscreen):** CSS `fixed inset-0 z-[9999] w-screen h-screen` + Native Fullscreen API + `Escape` + `backdrop-blur` HUD, triggering `map.invalidateSize({ pan: false })` at `0ms, 150ms, 350ms`.
- **MUST (Markers & Popups):** `L.divIcon` markers with online green-pulse / offline gray ring, pinpoint mode switcher (`temperature`, `rainfall`, `wind` arrow `rotate(${deg}deg)` + `km/h`), popup embedding `OneHourTrendChart` (`T, RH, Rain, P`) + `"Analisis Detail"` drawer.

### 5.3 External OpenCharts API
- **MUST (2-Tier Flow):** Read metadata & `axis[0].values` from `/packages/opencharts/products/{product}/`, fetch graphic (`data.link.href`) from `/products/{product}/?{params}`. Normalize compact `base_time` (`202609130000`) -> ISO 8601 UTC (`2026-09-13T00:00:00Z`) with fallback omitting `base_time`.
- **MUST (MJO Viewer):** Dynamic `base_time` dropdown, Refresh (bypass cache), PNG download, Fullscreen modal, legend guide (100 ensemble members `+1` Red, `+5` Pink, `+10` Orange, `+15` Blue, `+20` Green; bold black 0–46d mean; gray 30d history; `r >= 1.0` active; Phases 4–5 Maritime Continent rainfall), plus mandatory `CC-BY-4.0` open-license attribution & portal link.

---

## 6. Engineering & Documentation

- **NEVER (Next.js Build Concurrency):** Run `npm run build` while `npm run dev` is active in the same directory (use `npx tsc --noEmit` for live type checks).
- **MUST (ENOENT Recovery):** Fix `ENOENT vendor-chunks` by killing the dev `node` process -> `Remove-Item -Recurse -Force .next` -> restarting `npm run dev`.
- **MUST (Bundler & Windows Launchers):** Import native Node built-ins directly (`import { DatabaseSync } from "node:sqlite"`, never dynamic `createRequire(path.resolve(...))` in webpack bundles). Windows `.bat` launchers MUST use CRLF (`\r\n`), escape `echo` parens `^(...^)`, and use `ping -n 3 127.0.0.1 >nul` instead of `timeout`.
- **MUST (`README.md` Standards):** Baseline-first (preserve structure, branding, and technical depth; no hype fluff like *"powerful/seamless/cutting-edge"*). Follow 11-section order: Centered Header (`public/img/logo.webp` `88×88` + verified `for-the-badge`) -> TOC -> Features -> Meteo Methods -> Data/API Table -> Tech Stack -> Directory Tree -> Local Setup -> Env Vars Table (**NEVER** real secrets; note `NEXT_PUBLIC_` ban) -> Deployment/Ops -> Ecosystem & Factual Credit/License. Verify all claims against code/manifests, run secret scan, leave git uncommitted.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
