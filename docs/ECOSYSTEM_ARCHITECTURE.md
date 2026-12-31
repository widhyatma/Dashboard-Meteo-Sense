# Arsitektur Lintas Repositori & Matriks Kontrak Ekosistem Meteo Sense

Dokumen referensi terpadu (*single source of truth*) untuk hubungan arsitektur, skema paket radio/HTTP, struktur database Firebase, serta kontrak integrasi lintas repositori pada ekosistem **Meteo Sense**. Gunakan dokumen ini (`@docs/ECOSYSTEM_ARCHITECTURE.md`) sebelum mengubah skema sensor, firmware OTA, endpoint Cloudflare Worker, maupun pembaca data di Dashboard.

---

## 1. Peta Repositori, Stack, & Build Environment

| Repositori (Path Workspace) | Stack & Runtime | Titik Masuk (*Entrypoint*) | Build Env / Target Deployment | Peran Utama dalam Ekosistem |
| :--- | :--- | :--- | :--- | :--- |
| **`Dashboard-Meteo-Sense`**<br>`d:\Github\Dashboard-Meteo-Sense` | Next.js `16.5.1` (App Router, Webpack), React `19.3`, TypeScript `5.9`, Firebase Web & Admin SDK | `app/` (UI & API Routes)<br>`lib/` (Store, PWS Sync, QC, Auth) | Vercel Production (`meteo.jeris.web.id`) + Vercel Cron (`/api/pws/cron`) | Web dashboard meteorologi/klimatologi, manajemen perangkat & kunci ingest (`private_device_keys`), koreksi data server-side, Node Health, serta relay PWS (Windy + Weather Underground + Open-Meteo gap-fill). |
| **`Dashboard-Meteo-Sense/workers/apimeteo`** | Cloudflare Workers (TypeScript murni, Web Crypto API, 0 runtime npm deps) | `workers/apimeteo/src/index.ts`<br>`src/routes/ingest.ts` | Worker `apimeteo-gateway`<br>• `apimeteo.jeris.web.id` (HTTPS `:443`)<br>• `nodemeteo.jeris.web.id/*` (HTTP `:80`, Always Use HTTPS OFF) | Edge API Gateway & Telemetry Ingest (`POST /v1/ingest`): verifikasi `X-API-Key`/`X-Device-Key` constant-time SHA-256, sanitasi batas fisik tropis, hitung `dew` (August-Roche-Magnus), multi-path `PATCH` ke RTDB + heartbeat Firestore `device_runtime_status`. |
| **`Dashboard-Meteo-Sense/workers/status`** | Cloudflare Workers + D1 SQLite (`meteo-status-db`) + Static Assets | `workers/status/src/index.ts`<br>`src/checks.ts`, `src/analytics.ts` | Worker `meteo-status`<br>• `status.jeris.web.id` + Cron `*/5 * * * *` | Halaman status publik beban kerja Cloudflare per-subdomain, uptime interval 3 jam (7 hari), probe latensi leaf RTDB, agregat keaktifan node fisik anonim, dan alert insiden Telegram. |
| **`Meteo Sense Rainfall`**<br>`d:\Github\Meteo Sense Rainfall` | PlatformIO (`espressif32 @ 7.1.3`, Arduino, `ArduinoJson ^7.4.3`, driver I2C ringan custom `Light*.h`) | `src/main.cpp` (v7.1)<br>`include/TelemetryQueue.h`<br>`src/TelemetryQueue.cpp` | • `esp32dev_riset_4` (`SENSOR_ID=4`, SHT40+BMP280)<br>• `esp32dev_riset_5` (`SENSOR_ID=5`, SHT40+MS5611+MAX17048+Rainfall GPIO17 `0.3215 mm/tip`)<br>• `esp32-c3_development` (`SENSOR_ID=4`, SHT31+BMP280) | Node AWS Wi-Fi mandiri + penakar hujan *tipping bucket*: akumulasi hujan harian di EEPROM I2C `0x57` (Dual-Record A/B + CRC-8, reset `00:00 UTC`), antrean RAM Ring Buffer 720 record (12 jam), kirim HTTP/1.1 Keep-Alive langsung ke `nodemeteo.jeris.web.id/v1/ingest`. |
| **`MeteoSense-LoRa-Gateway`**<br>`d:\Github\MeteoSense-Firmware\MeteoSense-LoRa-Gateway` | PlatformIO (`espressif32`, Arduino, `LoRa ^0.8.0`, `RTClib`, `SD`, `LittleFS`, `ArduinoJson ^7.4.3`, FreeRTOS dual-core) | `src/main.cpp` (v6.1.1) | • `gateway_1` (`FW_ENV="PROD"`, `MeteoSense-MainReceiver`, `USE_HSPI_FOR_SD`)<br>• `gateway_2` (`FW_ENV="RISET"`, `MeteoSense-Riset`, shared VSPI) | Penerima radio LoRa `922 MHz` (*Storage-First*): dekode paket biner `NodeMeteo` (11 B) & `NodeAgro` (15 B), tulis MicroSD (`/datalog/YYYYMMDD.csv`, `/syslog/YYYYMMDD.log`), spool bertingkat (RAM 16 → LittleFS `/spool.bin`), upload HTTP Core 0 per-node ke `nodemeteo.jeris.web.id/v1/ingest`, serta relay pemicu OTA LoRa (`CMD:OTA`). |
| **`MeteoSense-LoRa-Sender-Node`** *(Hulu Radio LoRa)*<br>`d:\Github\MeteoSense-Firmware\MeteoSense-LoRa-Sender-Node` | PlatformIO (`espressif32`, Arduino, `LoRa ^0.8.0`, `MAX17048`, *deep sleep* 60s) | `src/LoRa-Sender-Node.cpp` (v4.0) | • `esp32dev_type_agrometeorologi` (`ID=1`, `NODE_AGRO`: SHT31+BMP280+BH1750+DS18B20)<br>• `esp32dev_type_meteorologi` (`ID=3`, `NODE_METEO`: SHT40+MS5611)<br>• `esp32dev_type_meteorologi_bmp280` / `esp32d-c3_type_meteorologi` (`ID=3`) | Node sensor lapangan hemat daya (80 MHz, *deep sleep* 60s / 600s saat `<= 3.20 V`) yang memancarkan struct biner *packed* via LoRa `922 MHz` ke `MeteoSense-LoRa-Gateway`. |
| **Repositori Pendamping Lain** *(Batas Ekosistem)* | • `Telegram-LoRa-Receiver-Node` (ESP32+Ethernet → Telegram)<br>• `Meteo-Sense-Administrator` (Next.js `:3005` + Python/SQLite) | `Receiver_Node.cpp`<br>`python_backend/server.py` | Lokal / Admin Workstation | `Meteo-Sense-Administrator` membangun dataset validator reanalisis `id-11` ke koleksi Firestore `reanalysis_monthly` (terisolasi penuh dari node fisik IoT `id-01`..`id-05`). |

---

## 2. Arsitektur Alur Data Ujung-ke-Ujung (*End-to-End Data Flow*)

```mermaid
flowchart TD
  subgraph LoRaLeg["Jalur A: Jaringan Sensor Radio LoRa (id-01, id-03)"]
    S1["LoRa Sender Node (Deep Sleep 60s)\nid-01: NodeAgro (15 Byte, fixed x100)\nid-03: NodeMeteo (11 Byte, fixed x100)"]
    G1["LoRa Gateway Core 1 (gateway_1 & gateway_2)\n1. Dekode Struct (/100.0) + Cap Waktu DS3231/NTP\n2. Tulis MicroSD /datalog/YYYYMMDD.csv\n3. Enqueue FreeRTOS Core 0 atau Spool (RAM 16 -> LittleFS /spool.bin)"]
    G0["LoRa Gateway Core 0 (cloudUploadTask)\nHTTPClient POST (Single Record JSON, tanpa field deviceId)\nHeader: X-Device-Key: ms.id-0X.<secret>"]
    S1 -- "LoRa 922 MHz, SF8, BW 250k, CR 4/8, Sync 0xE3" --> G1 --> G0
  end

  subgraph WifiLeg["Jalur B: Stasiun Hujan Wi-Fi Mandiri (id-04, id-05)"]
    R1["Meteo Sense Rainfall (Loop Aktif + WDT)\n1. Baca I2C + ISR Tipping Bucket (0.3215 mm/tip, debounce 100ms)\n2. Simpan tipsToday ke EEPROM 0x57 (Dual A/B + CRC-8, reset 00:00 UTC)\n3. Push SensorRecord (36B + valid_mask) ke RAM Ring Buffer (720 slot / 12 jam)"]
    R2["Native WiFiClient HTTP/1.1 Keep-Alive (:80)\nPOST Batch <=10 record (kuras <=15/siklus)\nBody: { deviceId: 'id-04'|'id-05', records: [...] }\nHeader: X-Device-Key + User-Agent: MeteoSense-ESP32/7.1"]
    R1 --> R2
  end

  subgraph EdgeLayer["Layer Edge Cloudflare (jeris.web.id)"]
    CF["Worker: apimeteo-gateway (POST /v1/ingest)\n• nodemeteo.jeris.web.id (HTTP :80) & apimeteo.jeris.web.id (HTTPS :443)\n• Resolusi stationId (body.stationId|deviceId -> X-Device-Key prefix ms.<id>.)\n• Verifikasi SHA-256 constant-time (STATION_API_KEYS / Firestore private_device_keys, cache 5m)\n• Sanitasi rentang fisis tropis + pembulatan <=5 desimal + hitung dew (August-Roche-Magnus)"]
  end

  subgraph StorageLayer["Layer Database Firebase (staklimjerukagung)"]
    RTDB["Firebase RTDB (asia-southeast1)\n• /auto_weather_stat/{id}/data/{unix_sec} (Historis)\n• /auto_weather_stat/{id}/latest (+ rx_ts, guard <=10m)"]
    FS["Cloud Firestore\n• private_device_keys/{id} (keyHash + lastUsedAt throttle 10m)\n• device_runtime_status/{id} (heartbeat + fwVersion throttle 5m)\n• devices/{id}, sensor_calibration/{id}, correction_audit_logs\n• reanalysis_monthly (Validator id-11, terisolasi)"]
  end

  subgraph AppLayer["Layer Konsumsi Web, PWS, & Pemantauan"]
    API["Next.js API Routes (meteo.jeris.web.id)\n• GET /api/sensors (Runtime Cache 15-120s + Kalibrasi)\n• POST /api/sensors/batch-correct (Admin SDK Write + Audit)\n• POST /api/system/node-health (Cek offline >3m, volt, lonjakan T)\n• POST /api/pws/cron (Windy + Wunderground + Open-Meteo Gap-Fill)"]
    UI["Dashboard UI (/dashboard/*)\nBeranda, Perangkat, Peta GIS, Agromet, Meteorologi,\nKlimatologi, Kalibrasi, Basis Data, Koreksi Data, Laporan"]
    STAT["Worker: meteo-status (status.jeris.web.id)\nCron 5m -> Probe leaf RTDB + Firestore -> D1 Uptime 3-Jam"]
  end

  G0 -- "HTTP :80" --> CF
  R2 -- "HTTP :80" --> CF
  CF -- "1x Multi-Path PATCH /.json?print=silent" --> RTDB
  CF -- "ctx.waitUntil PATCH (throttled)" --> FS
  RTDB --> API
  FS --> API
  API --> UI
  FS -- "Direct Public/Auth Read (sebagian modul)" --> UI
  RTDB --> STAT
  FS --> STAT
```

---

## 3. Matriks Kontrak Antar-Repositori (*Cross-Repo Contract Matrix*)

### 3.1. Identitas & Penamaan Perangkat (`deviceId` / `NODE_ID`)

| ID Kanonik | Nama Stasiun / Peran | Definisi di Firmware Pengirim | Resolusi di `apimeteo-gateway` | Koleksi Firestore (`devices` & `private_device_keys`) | Path Firebase RTDB | Filter Dashboard (`lib/nodeRole.ts`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`id-01`** | Stasiun Agrometeorologi | `LoRa-Sender-Node`: `-D ID=1`, `-D NODE_AGRO` (`uint8_t id = 1`) → diterima `LoRa-Gateway` (`rx_id = 1`) | Dari prefix header `X-Device-Key`: `ms.id-01.<secret>` (`parseDeviceIdFromPrefixedKey`, `auth.ts`) | `docId = "id-01"`, `authToken = "id-01"` | `/auto_weather_stat/id-01/data/{ts}` | Fisik IoT (Tampil) |
| **`id-02`** | MetSen Meteorologi Lumbu *(Offline sejak Jul 2026)* | Slot LoRa `rx_id = 2` didukung Gateway (`rx_id >= 1 && rx_id <= 3`) | Prefix `ms.id-02.<secret>` atau `deviceId: "id-02"` | `docId` terdaftar di `devices` (`authToken = "id-02"`) | `/auto_weather_stat/id-02/data/{ts}` | Fisik IoT (Tampil, saat ini terdeteksi offline) |
| **`id-03`** | Stasiun Meteorologi LoRa | `LoRa-Sender-Node`: `-D ID=3`, `-D NODE_METEO` (`uint8_t id = 3`) → diterima `LoRa-Gateway` (`rx_id = 3`) | Dari prefix header `X-Device-Key`: `ms.id-03.<secret>` | `docId = "id-03"`, `authToken = "id-03"` | `/auto_weather_stat/id-03/data/{ts}` | Fisik IoT (Tampil) |
| **`id-04`** | AWS Riset 4 (Wi-Fi) | `Meteo Sense Rainfall`: `-D SENSOR_ID=4` → `snprintf("id-%02u", 4)` = `"id-04"` (`main.cpp:901-904`) | `body.deviceId = "id-04"` (cocok dengan prefix `ms.id-04.<secret>`) | `docId = "id-04"`, `authToken = "id-04"` | `/auto_weather_stat/id-04/data/{ts}` | Fisik IoT (Tampil) |
| **`id-05`** | AWS Riset 5 + Penakar Hujan | `Meteo Sense Rainfall`: `-D SENSOR_ID=5` → `"id-05"` *(catatan: unit lapangan yang belum di-OTA masih menulis via jalur legacy RTDB)* | `body.deviceId = "id-05"` + prefix `ms.id-05.<secret>` | `docId = "id-05"`, `authToken = "id-05"` | `/auto_weather_stat/id-05/data/{ts}` | Fisik IoT (Tampil) |
| **`id-11`** | Validator Reanalisis Kebumen *(Non-IoT)* | **Tidak ada di firmware** (dibangun `Meteo-Sense-Administrator` via GEE + EQM) | **Diblokir keras** (`REANALYSIS_BLOCKED_IDS` → HTTP `400 INVALID_STATION_ID`, `ingest.ts:552`) | Koleksi terpisah `reanalysis_monthly` (`_catalog` + `YYYY-MM`) | Diblokir di `/api/sensors/batch-correct` (`403`) | **Dikecualikan mutlak** (`isReanalysisNode()` === `true`) |
| **`gateway_1` / `gateway_2`** | Receiver LoRa (`MeteoSense-MainReceiver` / `MeteoSense-Riset`) | `HOSTNAME` & `FW_ENV` di `LoRa-Gateway/platformio.ini` (hanya muncul di UI lokal Gateway `/api/status`) | Tidak dikirim ke Worker (Gateway bertindak transparan menggunakan key masing-masing node `id-01`..`id-03`) | Tidak punya dokumen tersendiri di `devices` | Tidak punya path tersendiri di RTDB | Tidak dipantau terpisah di Dashboard cloud |

---

### 3.2. Matriks Skema Payload, Nama Field, Tipe Data, & Satuan Fisika

| Parameter | Radio LoRa (`LoRa-Sender-Node.cpp:133-155`) | Struct & JSON `LoRa-Gateway` (`src/main.cpp:97-105, 1041-1053`) | Struct & JSON `Meteo Sense Rainfall` (`TelemetryQueue.h:28`, `main.cpp:1118-1127`) | Validasi & Transformasi `apimeteo-gateway` (`workers/apimeteo/src/routes/ingest.ts:163-268`) | Key RTDB & Pembaca Dashboard (`FetchingSensorData.ts:19-60`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ID Stasiun** | `uint8_t id` (`1` atau `3`) | **Tidak ada di JSON body** (mengandalkan prefix `X-Device-Key`) | Top-level `"deviceId": "id-04"` / `"id-05"` | `stationId ?? deviceId ?? X-Station-Id ?? prefix key`; regex `^[a-zA-Z0-9_-]{2,32}$` | Path `/auto_weather_stat/{id}/data` |
| **Waktu Observasi** | Tidak ada (node tanpa RTC) | `"timestamp"` (`uint32_t`, detik Unix UTC dari DS3231/NTP Gateway dikurangi `driftMs/1000`) | `"timestamp"` (`uint32_t`, detik Unix UTC dari DS3231/NTP/Internal, `>= 1700000000`) | Terima `ts ?? timestamp` (auto-konversi ms `>= 1e12` ke detik); wajib integer `[1700000000, now + 86400]` (presisi detik apa adanya) | Key node `{unix_sec}` + field `"timestamp"` (detik di RTDB → dikali `1000` jadi **ms** di `SensorDate.timestamp`) |
| **Suhu Udara** | `int16_t temp` (`°C × 100`, `0` jika `NAN`) | `"temperature"` (`float`, `°C`, `null` jika `NaN/Inf`; filter Gateway `-50..80 °C`) | `"temperature"` (`float`, `°C`, **dihilangkan** jika bit `SENSOR_VALID_TEMP` = 0) | Rentang `5.0 .. 48.0 °C`, bulatkan maks `5` desimal (di luar batas: field dibuang) | `"temperature"` (`°C`) |
| **Kelembapan (RH)** | `uint16_t hum` (`% × 100`, `0` jika `NAN`) | `"humidity"` (`float`, `%`; filter Gateway `(0, 100]`) | `"humidity"` (`float`, `%`, dihilangkan jika tidak valid) | Rentang `15.0 .. 100.0 %` (nilai `(100, 102]` di-clamp ke `100.0`), maks `5` desimal | `"humidity"` (`%`) |
| **Tekanan Udara** | `uint32_t press` (`hPa × 100`; BMP280 `Pa/100`, MS5611 `hPa`, `0` jika `NAN`) | `"pressure"` (`float`, `hPa`; filter Gateway `800..1200 hPa`) | `"pressure"` (`float`, `hPa`, permukaan lokal QFE, dihilangkan jika tidak valid) | Rentang `900.0 .. 1040.0 hPa`, maks `5` desimal | `"pressure"` (`hPa`; dikonversi ke `inHg` di WU & `mbar` di Windy) |
| **Titik Embun** | Tidak dikirim | Dihitung lokal untuk CSV SD (`calculateDewPoint`), **tidak dikirim** di JSON HTTP | **Tidak dikirim** di JSON HTTP | **Dihitung otomatis di Worker** via August-Roche-Magnus (`17.625 / 243.04`), di-clamp `Td <= T`, maks `5` desimal (atau validasi `-5..45 °C` bila dikirim) | `"dew"` (`°C`; Dashboard juga membaca fallback legacy `dewpoint`) |
| **Curah Hujan Harian** | Tidak ada | `"rainfall": 0` *(selalu dikirim `0.0` karena field struct `StationData.RainFall` statis 0!)* | `"rainfall"` (`float`, `mm`, `tipsToday * 0.3215`, reset `00:00 UTC`; hanya dikirim bila `USE_RAINFALL` aktif) | Rentang `0 .. 500 mm`, maks `5` desimal | `"rainfall"` (`mm` kumulatif harian UTC; diproses `computeCumulativeRainDeltaStep`) |
| **Intensitas Hujan** | Tidak ada | `"rainrate": 0` *(selalu dikirim `0.0`)* | `"rainrate"` (`float`, `mm/jam`, `tipsPerHour[utcHour] * 0.3215`; hanya bila `USE_RAINFALL` aktif) | Rentang `0 .. 500 mm/jam`, maks `5` desimal | `"rainrate"` (`mm/jam`) |
| **Jumlah Tip** | Tidak ada | Tidak ada | `"tips"` (`uint32_t`, jumlah tip jam berjalan `tipsPerHour[utcHour]`; hanya bila `USE_RAINFALL` aktif) | `Math.round(tips)`, integer `0 .. 10000` (passthrough diagnostik) | `"tips"` (disimpan di RTDB, tidak dipakai agregasi UI utama) |
| **Tegangan Baterai** | `uint16_t volt` (`V × 100` dari MAX17048, `0` jika `NAN`) | `"volt"` (`float`, `V`; filter Gateway `2.5..5.5 V`) | `"volt"` (`float`, `V`; hanya dikirim bila `USE_MAX17048` aktif — aktif di `riset_5`, nonaktif di `riset_4`) | Rentang `2.5 .. 5.5 V`, maks `5` desimal | `"volt"` (`V`; dievaluasi `/api/system/node-health`) |
| **Intensitas Cahaya** | `uint32_t lux` (`lx × 100`, khusus `NODE_AGRO`) | `"lux"` (`float`, `lx`, hanya dikirim jika `nodeType == 2`) | Tidak ada | Rentang `0 .. 200000 lx`, maks `5` desimal | `"lux"` (`lx`; dikonversi `* 0.0079` W/m² untuk PWS bila ada) |
| **Suhu Tanah** | `int16_t temp_ds` (`°C × 100` dari DS18B20, `0` jika `NAN`, khusus `NODE_AGRO`) | `"soil_temp"` (`float`, `°C`, hanya dikirim jika `nodeType == 2`) | Tidak ada | Rentang `0 .. 70 °C`, maks `5` desimal | `"soil_temp"` (`°C`) |
| ** Angin (`wind_*`)** | Tidak ada sensor fisik | Tidak ada | Tidak ada | Mendukung `"wind_speed"`/`"windSpeed"` (`0..100 m/s`) & `"wind_dir"`/`"windDirection"` (`0..360°`) | `"wind_speed"` / `"windSpeed"` & `"wind_dir"` / `"windDirection"` (diisi Open-Meteo hanya saat relay ke Windy PWS) |
| **Kualitas Radio** | Dipancarkan fisik | `rssi` (`dBm`), `snr` (`dB`), `errorFrequency` (`Hz`) — **hanya ditulis ke MicroSD CSV**, tidak dikirim ke HTTP | `WiFi.RSSI()` — hanya di `/api/status` lokal | Tidak ada field `rssi`/`snr` di skema Worker | Tidak tersedia di RTDB / Dashboard |

---

### 3.3. Kontrak Endpoint, Protokol, Header, & Penanganan Kode Respons

| Aspek | `Meteo Sense Rainfall` (`src/main.cpp`) | `MeteoSense-LoRa-Gateway` (`src/main.cpp`) | `apimeteo-gateway` (`workers/apimeteo/src/`) | Status Kecocokan |
| :--- | :--- | :--- | :--- | :--- |
| **URL & Port Target** | `http://nodemeteo.jeris.web.id/v1/ingest` (TCP polos `:80`, `WiFiClient` Keep-Alive) | `CLOUDFLARE_INGEST_URL` → `http://nodemeteo.jeris.web.id/v1/ingest` (TCP `:80`, `HTTPClient`, `setReuse(false)`) | Menerima `POST /v1/ingest` di `nodemeteo.jeris.web.id` (HTTP `:80`, Configuration Rule Always HTTPS OFF) & `apimeteo.jeris.web.id` (HTTPS `:443`). Path lama `/api/ingest/telemetry` dinonaktifkan (`404`). | **Cocok 100%** |
| **Bentuk Body JSON** | Batch objek: `{"deviceId":"id-04","records":[{...}]}` (`1..10` record/POST, maks buffer `2304 B`) | Single objek datar: `{"timestamp":...,"temperature":...}` (`1` record/POST, buffer `384 B`) | Mendukung keduanya: `Array.isArray(body.records) ? body.records : [body]` (maks `32 KB`, maks `60` record/POST, `ingest.ts:503-514`) | **Cocok** (dengan catatan ketergantungan prefix key pada Gateway) |
| **Header Autentikasi** | `X-Device-Key: <ACTIVE_TELEMETRY_KEY>` | `X-Device-Key: <getCloudflareDeviceKey(nodeId)>` | `extractApiKey`: menerima `X-API-Key` (utama) atau `X-Device-Key` (alias kompatibel ESP32, `auth.ts`) | **Cocok 100%** |
| **Header `User-Agent`** | `MeteoSense-ESP32/7.1` (`main.cpp:581`) | Default `ESP32HTTPClient` (tidak diset custom) | Regex `/MeteoSense-ESP32\/([0-9A-Za-z._-]{1,24})/i` mengisi `fwVersion` di `device_runtime_status` (`ingest.ts:526`) | **Parsial** (Gateway tidak mengirim versi firmware) |
| **Respons Sukses** | Pop `batchCount` **hanya jika `200` atau `204`** (`main.cpp:1283`) | Sukses pada `200..299` (`main.cpp:1537`) | Mengembalikan HTTP **`200`** dengan body ringkas `{"ok":true,"data":{"saved":N}}` + header `X-Request-Id` | **Cocok 100%** |
| **Respons `400` / `422`** | Turunkan batch ke *single-record*; jika record tunggal ditolak **2×**, buang 1 record agar antrean tidak macet (`main.cpp:1313-1333`) | Langsung buang record dari spool tanpa failover Wi-Fi (`main.cpp:1554-1565`) | Mengembalikan HTTP **`400`** (`INVALID_JSON`, `INVALID_STATION_ID`, `INVALID_PAYLOAD`, `INVALID_TIMESTAMP`) | **Waspada:** `400` akibat salah konfigurasi akan membuang data di Gateway |
| **Respons `401` / `403`** | **Data ditahan aman** di `ramQueue`, hentikan siklus + *backoff* `60s` (`main.cpp:1303-1310`) | **Record dibuang** (`queueDropped++`) agar FIFO lintas-node tidak macet (`main.cpp:1566-1584`) | Mengembalikan HTTP **`401`** (`UNAUTHORIZED`) jika key salah/dicabut | **Perilaku berbeda** (Rainfall menahan, Gateway membuang dari cloud spool) |
| **Respons `429` / `5xx` / Timeout** | Data tetap di `ramQueue`, *exponential backoff* `5s..60s` (`NetGuard`) | Pindahkan paket *realtime* ke spool LittleFS + hitung kegagalan failover Wi-Fi (`MAX_FAIL_LIMIT = 5`) | Mengembalikan `502 UPSTREAM_ERROR` jika RTDB gagal / timeout `8s` | **Cocok 100%** |

---

### 3.4. Antrean (*Spooling*), *Idempotency*, & Ketahanan Data

1. **`Meteo Sense Rainfall` (`id-04`, `id-05`):**
   - **RAM Ring Buffer (`TelemetryQueue`):** `720` slot × `36 Byte` = `25.920 Byte` di BSS statis (`12 jam` pada interval 1 menit, **nol flash wear**). Saat penuh, menimpa data tertua dan menaikkan `droppedCount()`. Saat ESP32 *reset/power-loss*, isi RAM hilang, tetapi **akumulasi hujan harian (`tipsToday`) selamat** di EEPROM eksternal I2C `0x57` (Dual-Record A/B @ alamat `0` & `32` + `sequenceNumber` + CRC-8, disimpan tiap `5 menit` dengan *wear-leveling*).
   - **Pengurasan (*Drain*):** Maksimal `10` record per HTTP POST, maksimal `15` record per siklus loop di atas satu koneksi TCP Keep-Alive, jeda antar-siklus `3000 ms`.
2. **`MeteoSense-LoRa-Gateway` (`gateway_1`, `gateway_2`):**
   - **Tier 0 (Arsip Permanen):** Setiap paket LoRa ditulis lebih dulu ke MicroSD `/datalog/YYYYMMDD.csv` (*Storage-First*).
   - **Tier 1 (Online Direct):** Saat `INTERNET_OK` dan `!sdDownloadActive`, paket dikirim langsung lewat FreeRTOS queue (`6` slot) ke `cloudUploadTask` di Core 0 (**nol penulisan flash internal** saat internet normal).
   - **Tier 2 (Offline Staging):** Jika offline / queue penuh / timeout, masuk ke `ramSpoolBuffer` (`16` record) lalu di-flush secara batch ke LittleFS `/spool.bin` + `/spool.ptr` (atau setelah tertahan `5 menit`). Backlog dikuras tiap `3000 ms` dengan **mempertahankan `observationTimestamp` asli** saat paket LoRa diterima (`currentTs - driftMs/1000`).
3. **Idempotensi Backend & Interaksi Cache Dashboard:**
   - Worker menulis ke `/auto_weather_stat/{stationId}/data/{ts}` menggunakan HTTP `PATCH` di mana `{ts}` adalah Unix epoch detik integer → pengiriman ulang (*retry*) paket dengan `timestamp` yang sama bersifat **100% idempoten** (menimpa key detik yang sama tanpa menggandakan baris).
   - Guard *backfill* di Worker (`LATEST_BACKFILL_MAX_AGE_SECONDS = 600`, `ingest.ts:30,305`): paket *spool* yang usianya `> 10 menit` tetap masuk ke `/data/{ts}` historis tetapi **tidak menimpa** `/latest`.
   - Di Next.js, `/api/sensors` menerapkan cache bertingkat (`15s` pada `dashboard-latest`, `30s` pada `latest`/`metadata`, `120s` pada `range` hari berjalan, `3600s` pada `range` historis >24 jam). Jika sebuah node menguras *spool* offline yang berusia **lebih dari 24 jam**, data historis di Dashboard dapat tampak tertunda hingga `1 jam` kecuali dipanggil dengan `?refresh=true` atau invalidasi cache Admin (`POST /api/sensors`).

---

### 3.5. OTA, Versi Firmware, & Pemantauan Kesehatan Node

| Fitur | Implementasi di Firmware | Implementasi di Worker & Database | Implementasi di Dashboard & Status Page |
| :--- | :--- | :--- | :--- |
| **OTA Lokal (Wi-Fi)** | • `Rainfall`: `ArduinoOTA` (`AWS-V7-Riset-4/5`), diblokir otomatis saat baterai `POWER_CRITICAL` (`main.cpp:295`).<br>• `Gateway`: `ArduinoOTA` (`MeteoSense-MainReceiver` / `MeteoSense-Riset`).<br>• `Sender Node`: `ENABLE_LORA_OTA_TRIGGER` (default `0` di `platformio.ini`!). Bila `1`, node membuka jendela RX `800 ms` pasca-TX menunggu `"CMD:OTA"` dari Gateway (`GET http://<gw-ip>/trigger_ota?node=<id>`) lalu membalas `"OTA_READY_IP:<ip>"` dan aktif `ArduinoOTA` selama `3 menit`. | Tidak terlibat (OTA berjalan di LAN lokal via `espota`). | Tidak dikontrol dari web publik (dijalankan di jaringan lokal). |
| **Endpoint Diagnostik LAN** | `GET http://<ip>/api/status` tersedia di `Rainfall` (`main.cpp:2145`, mengembalikan queue, DNS, timing TCP/HTTP, EEPROM, RTC) dan `Gateway` (`main.cpp:2348`, mengembalikan `firmware`, `bus_mode`, `sd_ready`, `lora_rx_total`, `spool_count`, `cloud_dropped`). | Tidak diakses dari cloud (LAN privat). | Hanya untuk inspeksi teknisi di jaringan lokal. |
| **Heartbeat & `fwVersion`** | Hanya `Rainfall` yang menyertakan `User-Agent: MeteoSense-ESP32/7.1`. | Worker meng-update `device_runtime_status/{stationId}` maksimal 1× tiap `5 menit` (`lastTimestamp`, `lastSeenAt`, `fwVersion`, `lastTemp`, `lastVolt`, dll.). | Ditampilkan di dialog **"Kelola Kunci Ingest"** (`GET /api/admin/devices/[deviceId]/key` → `DeviceIngestKeyDialog.tsx`), serta dibaca `workers/status/src/checks.ts` (digabung `Math.max(rtdbTs, firestoreTs)`). |
| **Supervisor Kesehatan Node** | • `Sender Node`: *emergency sleep* `600s` jika `volt <= 3.20 V` (`LoRa-Sender-Node.cpp:401`).<br>• `Rainfall`: *adaptive batching* Eco/Critical jika `USE_MAX17048` aktif (`riset_5`). | Data `volt` & `temperature` tersimpan di RTDB `/data/{ts}`. | `POST /api/system/node-health` (`route.ts:154-255`) membaca **3 titik terakhir RTDB** (`/data?orderBy="$key"&limitToLast=3`):<br>• **Offline:** umur data `> 3 menit`<br>• **Baterai:** `low < 3.55 V`, `critical < 3.40 V` (atau `11.8 V` / `11.2 V` untuk sistem 12V)<br>• **Suhu:** `rapid_rise` (`+2.0 °C` dalam `<= 15m`), `high_warning >= 35 °C`, `extreme_high >= 37 °C`, `sensor_error` (`< 5` atau `> 50 °C`). |

---

## 4. Katalog *Mismatch*, Redundansi, & Risiko Integrasi

### MISMATCH-01 (TINGGI): Gateway Mengirim JSON Tanpa `deviceId` — Bergantung Mutlak pada Format Prefix `ms.<id>.<secret>`
- **Sisi Pengirim:** `MeteoSense-LoRa-Gateway/src/main.cpp:1041-1054` menyusun JSON datar `{"timestamp":..., "temperature":...}` tanpa key `"deviceId"`/`"stationId"` dan tanpa header `X-Device-Id`.
- **Sisi Penerima:** `Dashboard-Meteo-Sense/workers/apimeteo/src/routes/ingest.ts:522-542` mengekstrak `stationId` pada urutan fallback terakhir melalui `parseDeviceIdFromPrefixedKey(apiKey)` (mengharapkan prefix `ms.<deviceId>.<random>`).
- **Risiko:** Jika kunci stasiun di-override lewat secret `STATION_API_KEYS` dengan string custom yang tidak diawali `ms.id-0X.`, Worker menolak dengan HTTP `400 INVALID_STATION_ID`, dan Gateway (`src/main.cpp:1554-1565`) **langsung menghapus permanen** record tersebut dari spool LittleFS.
- **Rekomendasi:** Saat pembaruan firmware Gateway berikutnya, tambahkan `doc["deviceId"] = stationIdStr;` (mis. `snprintf(idBuf, sizeof(idBuf), "id-%02u", req.payload.nodeId)`) di `cloudUploadTask`.

### MISMATCH-02 (TINGGI): Gateway Mengirim `"rainfall": 0` & `"rainrate": 0` Palsu untuk Node LoRa Tanpa Penakar Hujan (`id-01`, `id-03`)
- **Sisi Pengirim:** `MeteoSense-LoRa-Gateway/src/main.cpp:146-162` memiliki field `RainFall` dan `RainRate` di `StationData` yang selalu bernilai `0.0f` (paket `NodeMeteo`/`NodeAgro` tidak membawa data hujan), namun `cloudUploadTask` (`src/main.cpp:1047-1048`) selalu menuliskan `setSafeJsonFloat(doc, "rainfall", req.payload.RainFall)` dan `"rainrate"`.
- **Sisi Penerima:**
  1. `apimeteo-gateway` (`ingest.ts:212-220`) menyimpan `"rainfall": 0, "rainrate": 0` ke RTDB untuk `id-01` & `id-03`.
  2. Modul relay PWS Windy (`lib/pws-sync/windyAdapter.ts`) memeriksa apakah sensor memiliki angka finit sebelum melakukan *gap-fill* Open-Meteo. Karena `0` adalah angka finit yang valid, `id-01` & `id-03` dianggap selalu melaporkan "tidak hujan (`0 mm`)" meskipun di lapangan sedang hujan deras, kecuali admin mengecualikan parameter `precip` secara manual di konfigurasi PWS!
- **Rekomendasi:** Hapus pengiriman `"rainfall"` dan `"rainrate"` di `MeteoSense-LoRa-Gateway` untuk `nodeType` yang tidak memiliki sensor hujan (sama seperti `Meteo Sense Rainfall` pada `esp32dev_riset_4` yang menonaktifkan `USE_RAINFALL` dan tidak menyertakan key hujan).

### MISMATCH-03 (TINGGI): Sentinel `0` saat Sensor Gagal pada Struct Biner LoRa Menyebabkan `soil_temp: 0 °C` Palsu atau Drop Paket Utuh
- **Sisi Pengirim:** `MeteoSense-LoRa-Sender-Node/src/LoRa-Sender-Node.cpp:447-463` mengonversi `isnan(x)` menjadi `0` pada integer *packed*.
- **Sisi Penerima:**
  1. Jika DS18B20 pada `id-01` (`NODE_AGRO`) putus/gagal baca (`DEVICE_DISCONNECTED_C` → `NAN` → `temp_ds = 0`), nilai `0.0 °C` **lolos** `isValidSensorData()` di Gateway (`src/main.cpp:1600-1606`) dan **lolos** filter `soil_temp >= 0 && soil_temp <= 70` di Cloudflare Worker (`ingest.ts:241-243`), sehingga tersimpan di RTDB sebagai suhu tanah beku **`0.0 °C`**.
  2. Sebaliknya, jika `MAX17048` (`volt`) atau `BMP280/MS5611` (`press`) gagal baca (`0`), `isValidSensorData()` di Gateway membuang **seluruh paket** (termasuk bacaan suhu/kelembapan SHT yang sebenarnya valid).
- **Rekomendasi:** Gunakan nilai sentinel eksplisit di luar rentang fisika pada struct LoRa (mis. `INT16_MIN` / `-32768` untuk signed dan `0xFFFF` / `0xFFFFFFFF` untuk unsigned) lalu konversi kembali ke `NAN` (`nullptr` / omit key) di Gateway.

### MISMATCH-04 (SEDANG): Dua Gateway LoRa Aktif Bersamaan (`gateway_1` + `gateway_2`) Menciptakan Duplikat Titik dengan Geser 1–2 Detik
- **Sisi Pengirim:** Baik `gateway_1` (PROD) maupun `gateway_2` (RISET) menerima pancaran radio LoRa yang sama dari `id-01` & `id-03`, memberi `timestamp` berdasarkan jam masing-masing, lalu mengunggah ke `/v1/ingest`.
- **Sisi Penerima:** Jika jam kedua gateway selisih `1` detik (mis. `1798500008` dan `1798500009`), RTDB menyimpan **2 record terpisah** berjarak 1 detik untuk 1 siklus observasi 60 detik (memengaruhi metrik `dt` dan pemeriksaan `rapid_rise` / jumlah sampel mentah).
- **Rekomendasi:** Pada `gateway_2` (`FW_ENV="RISET"`), sediakan flag compile-time (mis. `-D SHADOW_LISTEN_ONLY=1` untuk tetap menulis MicroSD tanpa upload ke produksi) atau bulatkan/quantize timestamp paket LoRa jika hanya untuk uji berdampingan.

### MISMATCH-05 (SEDANG): Node RTDB `/auto_weather_stat/{id}/latest` Ditulis Worker Tetapi Terkunci di `database.rules.json` & Belum Dipakai Dashboard
- **Sisi Penulis:** `workers/apimeteo/src/routes/ingest.ts:304-310` menulis snapshot terbaru + `rx_ts` ke `/auto_weather_stat/{stationId}/latest` setiap kali paket live masuk.
- **Sisi Pembaca & Rules:** `Dashboard-Meteo-Sense/database.rules.json:5-25` hanya membuka `".read": "true"` di dalam sub-node `/data` (bukan di `/latest`), sehingga pembaca REST publik (`lib/server/rtdbRestReader.ts`) tidak bisa membaca `/latest` tanpa token Admin dan tetap menjalankan query `orderBy="$key"&limitToLast=1` ke `/data`.
- **Rekomendasi:** Tambahkan `"latest": { ".read": "true", ".write": false }` di `database.rules.json` bila ingin mengoptimalkan pembacaan snapshot terbaru O(1) di masa depan.

### MISMATCH-06 (SEDANG): Hilangnya Diagnostik Radio (`RSSI`, `SNR`) & `fwVersion` untuk Stasiun LoRa (`id-01`..`id-03`) + Baterai `id-04` Selalu `unknown`
- **Detail:**
  1. Gateway mencatat `rssi`, `snr`, dan `errorFrequency` ke CSV MicroSD, tetapi tidak mengirimkannya ke `/v1/ingest`, dan tidak menyetel header `User-Agent: MeteoSense-Gateway/6.1.1`.
  2. Pada `Meteo Sense Rainfall/platformio.ini:24`, env `esp32dev_riset_4` (`id-04`) menonaktifkan `;-D USE_MAX17048`, sehingga `volt` tidak pernah dikirim dan `/api/system/node-health` selalu melaporkan `batteryStatus: "unknown"` untuk `id-04` (wajar bila bertenaga adaptor AC/USB, namun tidak dibedakan dari sensor baterai rusak di UI).
  3. Pada `MeteoSense-LoRa-Sender-Node/platformio.ini:33,51,69,89`, seluruh env menyetel `-D ENABLE_LORA_OTA_TRIGGER=0`, sehingga endpoint `/trigger_ota?node=<id>` di Gateway tidak akan direspons oleh Sender Node di lapangan kecuali firmware node di-build ulang dengan `ENABLE_LORA_OTA_TRIGGER=1`.

### MISMATCH-07 (RENDAH / LEGACY): Batas `rx_id` `1..3` di Gateway, Transisi `id-05` & `database.rules.json`, serta Kode Wunderground Legacy
- **Batas `rx_id` Gateway:** `MeteoSense-LoRa-Gateway/src/main.cpp:1666,1683,1700,1806` membatasi `rx_id >= 1 && rx_id <= 3` (meski array `stations[6]` disiapkan untuk `1..5`). Jika suatu saat ditambahkan node LoRa ke-4/ke-5, paketnya akan ditolak `BAD_NODE_ID` kecuali batas dinaikkan.
- **Transisi `database.rules.json`:** `Dashboard-Meteo-Sense/database.rules.json` kini telah dikunci `".write": false` di kode repo (karena koreksi data web sudah pindah ke Admin SDK `POST /api/sensors/batch-correct`). **Jangan deploy `database.rules.json` ke Firebase** sebelum seluruh unit ESP32 yang masih memakai library Mobizt + Email/Password langsung ke RTDB selesai di-OTA ke `nodemeteo.jeris.web.id/v1/ingest`.
- **Wunderground Legacy di Gateway:** `MeteoSense-LoRa-Gateway` masih menyimpan blok kode push langsung ke Weather Underground yang dinonaktifkan lewat `-D DISABLE_WUNDERGROUND` (`platformio.ini:19`). Pengiriman PWS produksi (Windy + Weather Underground) kini sepenuhnya terpusat di Vercel Cron (`POST /api/pws/cron`).

---

## 5. Daftar Periksa Dampak Perubahan (*Breaking-Change Impact Checklist*)

Sebelum melakukan perubahan di salah satu repositori, periksa ketergantungan lintas-repo berikut:

| Jika Anda Mengubah... | Wajib Cek & Sesuaikan di... |
| :--- | :--- |
| **Merotasi / Menerbitkan Ulang `X-Device-Key` di `/dashboard/perangkat`** | 1. Salin `plainKey` baru (`ms.id-0X.<secret>`) ke `src/Rahasia.h` pada `Meteo Sense Rainfall` (untuk `id-04`/`id-05`) atau `MeteoSense-LoRa-Gateway` (untuk `id-01`..`id-03`), lalu flash/OTA.<br>2. **Jangan gunakan format key tanpa prefix `ms.id-0X.`** selama Gateway belum mengirim field `deviceId` di JSON body.<br>3. Ingat cache key Worker `apimeteo-gateway` bertahan maks `5 menit` per isolate. |
| **Menambah / Mengubah Field Struct `NodeMeteo` atau `NodeAgro`** | **Wajib serentak (atomik)** di `MeteoSense-LoRa-Sender-Node/src/LoRa-Sender-Node.cpp` **dan** `MeteoSense-LoRa-Gateway/src/main.cpp`! Gateway membedakan tipe node murni dari **`sizeof(struct)`** (`11 Byte` vs `15 Byte`, `src/main.cpp:1663,1680`). Mengubah ukuran 1 byte saja di salah satu sisi akan membuat seluruh paket ditolak `SIZE_MISMATCH`. |
| **Mengubah Parameter Radio LoRa (`922 MHz`, `SF8`, `BW 250k`, `CR 4/8`, `SyncWord 0xE3`)** | Wajib identik di `MeteoSense-LoRa-Sender-Node`, `MeteoSense-LoRa-Gateway` (`gateway_1` & `gateway_2`), dan `Telegram-LoRa-Receiver-Node`. |
| **Menambah Variabel Sensor Baru (mis. `uv`, `wind_speed`, `rssi`)** | 1. Firmware pengirim (`Rainfall` / `Gateway`).<br>2. Allowlist sanitasi & tipe `SanitizedTelemetryRecord` di `workers/apimeteo/src/routes/ingest.ts` & `src/types.ts` (field yang tidak ada di `sanitizeTelemetryRecord` **otomatis dibuang** oleh Worker!).<br>3. Allowlist koreksi server di `app/api/sensors/batch-correct/route.ts` (`NUMERIC_FIELD_BOUNDS`).<br>4. Pemetaan `mapRawSensorSnapshot` di `lib/FetchingSensorData.ts` & reader REST `lib/server/rtdbRestReader.ts`. |
| **Mengubah Kalibrasi Penakar Hujan (`RAIN_MM_PER_TIP = 0.3215f`) atau Jam Reset Harian (`00:00 UTC`)** | `Meteo Sense Rainfall/platformio.ini` & `src/main.cpp` harus tetap menggunakan reset **`00:00 UTC` (`07:00 WIB`)** agar selaras dengan pendeteksi reset counter harian (`computeCumulativeRainDeltaStep` di `lib/rainCounterUtils.ts`) yang mengharapkan reset di sekitar jendela `00:00 UTC ±15 menit`. |
| **Men-deploy `database.rules.json` (`".write": false`)** | Pastikan: (1) Next.js terbaru sudah live di Vercel (`/api/sensors/batch-correct` aktif), dan (2) **tidak ada lagi** node ESP32 di lapangan yang menulis langsung ke RTDB memakai kredensial Firebase Auth user (Mobizt Email/Password). |
