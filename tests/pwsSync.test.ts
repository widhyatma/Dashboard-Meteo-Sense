import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildWundergroundDashboardUrl,
  DEFAULT_WUNDERGROUND_BIAS,
  isZeroFallbackAllowedParam,
  sanitizePwsBias,
  sanitizeZeroFallbackParams,
  toPwsStatusCode,
} from "../lib/pws-sync/clientTypes";
import {
  decryptSecret,
  encryptSecret,
  parseEncryptionKeyHex,
  verifyBearerSecretTimingSafe,
} from "../lib/pws-sync/crypto";
import {
  applyZeroFallbackToObservation,
  celsiusToFahrenheit,
  computeDewPointC,
  formatDateUtcForPws,
  hpaToInHg,
  kelvinToCelsius,
  luxToSolarWm2,
  mmToInches,
  msToMph,
  normalizeWindDirDeg,
  pascalToHpa,
  redactPwsSecrets,
} from "../lib/pws-sync/unitConverters";
import {
  buildOpenMeteoForecastUrl,
  createOpenMeteoRunCache,
  parseOpenMeteoResponse,
  selectCurrentUtcHourlyUv,
} from "../lib/pws-sync/openMeteo";
import {
  buildWindyUpdateRequest,
  fetchWindyApiJson,
  fetchWindyStationsWithDetails,
  inspectWindyObservationVariables,
  mergeWindyObservationWithOpenMeteo,
  normalizeWindyObservationSeries,
  parseRetryAfterIso,
  sendObservationToWindy,
} from "../lib/pws-sync/windyAdapter";
import {
  applyWundergroundBias,
  buildWundergroundQueryParams,
  buildWundergroundRequestUrl,
  inspectWundergroundObservationVariables,
  sendObservationToWunderground,
  WUNDERGROUND_SOFTWARE_TYPE,
} from "../lib/pws-sync/wundergroundAdapter";
import {
  createStationOnWindy,
  deleteStationOnWindy,
  rotatePasswordOnWindy,
  updateStationOnWindy,
} from "../lib/pws-sync/windyManagement";

const TEST_HEX_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("PWS Sync Crypto (AES-256-GCM & Timing-Safe Bearer)", () => {
  it("memvalidasi panjang kunci tepat 32 byte (64 karakter hex)", () => {
    const buf = parseEncryptionKeyHex(TEST_HEX_KEY);
    assert.equal(buf.length, 32);

    assert.throws(() => parseEncryptionKeyHex("abcd"));
    assert.throws(() => parseEncryptionKeyHex("z".repeat(64)));
  });

  it("melakukan round-trip encrypt/decrypt dan menggunakan IV acak per simpan", () => {
    const secret = "WindySuperSecret!@#123";
    const enc1 = encryptSecret(secret, TEST_HEX_KEY);
    const enc2 = encryptSecret(secret, TEST_HEX_KEY);

    assert.notEqual(enc1, enc2);
    assert.match(enc1, /^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);

    assert.equal(decryptSecret(enc1, TEST_HEX_KEY), secret);
    assert.equal(decryptSecret(enc2, TEST_HEX_KEY), secret);
  });

  it("menolak authTag korup atau ciphertext yang dimodifikasi", () => {
    const enc = encryptSecret("MySecretKey", TEST_HEX_KEY);
    const parts = enc.split(":");
    const corruptedTag = `${parts[2].slice(0, 30)}${parts[2].endsWith("00") ? "ff" : "00"}`;
    const tampered = `${parts[0]}:${parts[1]}:${corruptedTag}:${parts[3]}`;

    assert.throws(() => decryptSecret(tampered, TEST_HEX_KEY));
    assert.throws(() => decryptSecret("v2:bad:format:here", TEST_HEX_KEY));
  });

  it("memverifikasi Bearer token secara aman untuk cronjob", () => {
    assert.equal(verifyBearerSecretTimingSafe("Bearer cron-secret-99", "cron-secret-99"), true);
    assert.equal(verifyBearerSecretTimingSafe("Bearer cron-secret-98", "cron-secret-99"), false);
    assert.equal(verifyBearerSecretTimingSafe("Bearer short", "cron-secret-99"), false);
    assert.equal(verifyBearerSecretTimingSafe("Basic abc", "abc"), false);
    assert.equal(verifyBearerSecretTimingSafe(null, "abc"), false);
  });
});

describe("PWS Unit Converters & Secret Redaction", () => {
  it("mengonversi satuan metrik, Imperial, Kelvin/Pa, dan Lux dengan presisi konsisten", () => {
    assert.equal(celsiusToFahrenheit(25), 77);
    assert.equal(kelvinToCelsius(298.15), 25);
    assert.equal(pascalToHpa(101325), 1013.25);
    assert.equal(hpaToInHg(1013.25), 29.921);
    assert.equal(mmToInches(25.4), 1);
    assert.equal(msToMph(10), 22.37);
    assert.equal(luxToSolarWm2(12670), 100);
    assert.equal(normalizeWindDirDeg(365), 5);
    assert.equal(normalizeWindDirDeg(-10), 350);

    const dew = computeDewPointC(30, 70);
    assert.ok(dew !== undefined && dew > 23 && dew < 25);
    assert.equal(formatDateUtcForPws(Date.UTC(2026, 11, 10, 13, 5, 9)), "2026-12-10 13:05:09");
  });

  it("menyamarkan password dan API key pada teks log/error", () => {
    const raw =
      "GET https://weatherstation.wunderground.com/weatherstation/updateweatherstation.php?ID=IKEBUM1&PASSWORD=superSecret123&tempf=80 Bearer myToken99";
    const masked = redactPwsSecrets(raw, ["superSecret123", "myToken99"]);
    assert.equal(masked.includes("superSecret123"), false);
    assert.equal(masked.includes("myToken99"), false);
    assert.ok(masked.includes("PASSWORD=[REDACTED]"));
    assert.ok(masked.includes("Bearer [REDACTED]"));
  });
});

describe("Windy Stations API v2.0 Adapter", () => {
  it("membangun query Windy dengan ts detik, mbar (tanpa pressure), dan sanitasi NaN/null", () => {
    const tsMs = 1765368000500; // POSIX seconds = 1765368000
    const { url, queryParams } = buildWindyUpdateRequest(
      "windy-st-01",
      {
        timestampMs: tsMs,
        temperatureC: 28.4,
        humidityPct: 78,
        dewPointC: Number.NaN,
        pressureHpa: 1009.8,
        rain60mMm: 2.5,
        windSpeedMs: 3.4,
        windGustMs: undefined,
        windDirDeg: 185,
        solarRadiationWm2: 512.4,
        uvIndex: undefined,
      },
      {
        stationType: "Meteo Sense LoRa",
        excludedParams: ["winddir"],
      }
    );

    assert.equal(queryParams.id, "windy-st-01");
    assert.equal(queryParams.ts, "1765368000");
    assert.equal(queryParams.temp, "28.4");
    assert.equal(queryParams.humidity, "78");
    assert.equal(queryParams.mbar, "1009.8");
    assert.equal("pressure" in queryParams, false);
    assert.equal(queryParams.precip, "2.5");
    assert.equal(queryParams.wind, "3.4");
    assert.equal("gust" in queryParams, false);
    assert.equal("uv" in queryParams, false);
    assert.equal("winddir" in queryParams, false);
    assert.ok(Number(queryParams.dewpoint) > 23); // Dihitung otomatis via Magnus
    assert.equal(queryParams.stationtype, "Meteo Sense LoRa");
    assert.equal(queryParams.softwaretype, "MeteoSense");
    assert.equal(url.includes("PASSWORD"), false);
  });

  it("menginspeksi 14 variabel resmi Windy API v2.0 dengan status ready/missing/excluded", () => {
    const vars = inspectWindyObservationVariables({
      stationId: "f0ac6862",
      stationType: "Meteo Sense LoRa",
      excludedParams: ["wind", "softwaretype"],
      rawValues: {
        temperature: 29.2,
        dew: null,
        humidity: 80,
        pressure: 1010.5,
        windSpeed: 2.4,
        windGust: null,
        windDir: 180,
        rainfall: 0.4,
        rainrate: 0,
        rain60mMm: 0.4,
        rainDailyMm: 1.2,
        lux: 12670,
        solarRadiation: null,
        uvIndex: null,
      },
      observation: {
        timestampMs: 1765368000000,
        temperatureC: 29.2,
        dewPointC: 25.4,
        humidityPct: 80,
        pressureHpa: 1010.5,
        windSpeedMs: 2.4,
        windDirDeg: 180,
        rain60mMm: 0.4,
        rainDailyMm: 1.2,
        solarRadiationWm2: 100,
      },
    });

    assert.equal(vars.length, 14);
    const byParam = new Map(vars.map((v) => [v.param, v]));
    assert.equal(byParam.get("temp")?.status, "ready");
    assert.equal(byParam.get("wind")?.status, "excluded");
    assert.equal(byParam.get("softwaretype")?.status, "excluded");
    assert.equal(byParam.get("uv")?.status, "missing");
    assert.equal(byParam.get("stationtype")?.convertedValue, "Meteo Sense LoRa");
    assert.equal(byParam.get("solarradiation")?.convertedValue, 100);
    assert.equal(byParam.get("id")?.togglable, false);
    assert.equal(byParam.get("ts")?.togglable, false);
  });

  it("menormalisasi seri GET /api/v2/observation dari Kelvin dan Pascal", () => {
    const normalized = normalizeWindyObservationSeries({
      ts: [1765368000000],
      temp: [300.15],
      dew_point: [295.15],
      rh: [75],
      pressure: [101000],
      wind: [2.5],
      precip_1h: [1.2],
    });
    assert.equal(normalized.length, 1);
    assert.equal(normalized[0].tempC, 27);
    assert.equal(normalized[0].dewPointC, 22);
    assert.equal(normalized[0].pressureHpa, 1010);
    assert.equal(normalized[0].precip1hMm, 1.2);
  });

  it("menangani status HTTP 200, 409 (duplicate), 429 (rate-limit), dan error tanpa bocor password", async () => {
    const originalFetch = globalThis.fetch;
    const obs = {
      timestampMs: 1765368000000,
      temperatureC: 27.5,
      humidityPct: 80,
    };

    try {
      // 200 synced + cek header Authorization: Bearer
      let seenAuthHeader = "";
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenAuthHeader = (init?.headers as Record<string, string>)?.Authorization || "";
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch;

      const okRes = await sendObservationToWindy({
        stationId: "w-1",
        password: "secretWindyPass",
        observation: obs,
      });
      assert.equal(seenAuthHeader, "Bearer secretWindyPass");
      assert.equal(okRes.status, "synced");

      // 409 -> skipped
      globalThis.fetch = (async () => new Response("duplicate", { status: 409 })) as typeof fetch;
      const dupRes = await sendObservationToWindy({
        stationId: "w-1",
        password: "secretWindyPass",
        observation: obs,
      });
      assert.equal(dupRes.status, "skipped");
      assert.equal(dupRes.httpStatus, 409);

      // 429 -> skipped + retryAfter
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ retry_after: "2026-12-10T14:00:00Z" }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        })) as typeof fetch;
      const rateRes = await sendObservationToWindy({
        stationId: "w-1",
        password: "secretWindyPass",
        observation: obs,
      });
      assert.equal(rateRes.status, "skipped");
      assert.equal(rateRes.httpStatus, 429);
      assert.equal(rateRes.retryAfter, "2026-12-10T14:00:00.000Z");

      // 401 -> failed + redacted
      globalThis.fetch = (async () =>
        new Response("Invalid token secretWindyPass", { status: 401 })) as typeof fetch;
      const failRes = await sendObservationToWindy({
        stationId: "w-1",
        password: "secretWindyPass",
        observation: obs,
      });
      assert.equal(failRes.status, "failed");
      assert.equal(failRes.message.includes("secretWindyPass"), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("mem-parse retry_after dalam detik relatif maupun epoch", () => {
    const baseNow = Date.parse("2026-12-10T13:00:00.000Z");
    assert.equal(parseRetryAfterIso(300, baseNow), "2026-12-10T13:05:00.000Z");
    assert.equal(
      parseRetryAfterIso("2026-12-10T13:10:00Z", baseNow),
      "2026-12-10T13:10:00.000Z"
    );
  });

  it("melakukan fallback ?key= saat windy-api-key mendapat 401/403 tanpa bocor API key", async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; headerKey?: string }> = [];

    try {
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const hdrs = (init?.headers || {}) as Record<string, string>;
        calls.push({ url, headerKey: hdrs["windy-api-key"] });
        if (calls.length === 1) {
          return new Response("Forbidden", { status: 403 });
        }
        return new Response(JSON.stringify([{ id: "st-1", name: "Jerukagung" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch;

      const okRes = await fetchWindyApiJson<Array<{ id: string }>>("/api/v2/pws", "windyApiKeySecret99");
      assert.equal(okRes.ok, true);
      assert.equal(calls.length, 2);
      assert.equal(calls[0].headerKey, "windyApiKeySecret99");
      assert.equal(calls[1].url.includes("key=windyApiKeySecret99"), true);

      // Uji ketika keduanya gagal -> API key disamarkan
      calls.length = 0;
      globalThis.fetch = (async () =>
        new Response("Bad key windyApiKeySecret99", { status: 401 })) as typeof fetch;
      const failRes = await fetchWindyApiJson("/api/v2/pws", "windyApiKeySecret99");
      assert.equal(failRes.ok, false);
      assert.equal(failRes.detail?.includes("windyApiKeySecret99"), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("mengambil daftar stasiun dan detail password secara paralel dengan Promise.allSettled", async () => {
    const originalFetch = globalThis.fetch;

    try {
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v2/pws")) {
          return new Response(
            JSON.stringify([
              { id: "st-1", name: "Stasiun 1", lat: -7.6, lon: 109.6, elev_m: 15, is_online: true },
              { id: "st-2", name: "Stasiun 2", lat: -7.7, lon: 109.7, elev_m: 20, is_online: false },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.endsWith("/api/v2/pws/st-1")) {
          return new Response(
            JSON.stringify({
              id: "st-1",
              name: "Stasiun 1 Detail",
              password: "pwStationOne!",
              lat: -7.6,
              lon: 109.6,
              elev_m: 15,
              is_online: true,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const res = await fetchWindyStationsWithDetails("windyApiKeySecret99");
      assert.equal(res.ok, true);
      assert.equal(res.stations.length, 2);
      assert.equal(res.detailSuccessCount, 1);
      assert.equal(res.detailFailedCount, 1);
      assert.equal(res.passwordFetchedCount, 1);
      assert.equal(res.stations[0].password, "pwStationOne!");
      assert.equal(res.stations[0].name, "Stasiun 1 Detail");
      assert.equal(res.stations[1].password, "");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("Weather Underground PWS Adapter", () => {
  it("membangun query WU dengan konversi Imperial lengkap dan sanitasi NaN", () => {
    const params = buildWundergroundQueryParams("IKEBUM1", {
      timestampMs: Date.UTC(2026, 11, 10, 12, 30, 0),
      temperatureC: 25,
      dewPointC: 20,
      humidityPct: 74.6,
      pressureHpa: 1013.25,
      rain60mMm: 12.7,
      rainDailyMm: 25.4,
      windSpeedMs: 5,
      windGustMs: Number.NaN,
      windDirDeg: 180,
      uvIndex: 6.2,
      solarRadiationWm2: 450,
    });

    assert.equal(params.ID, "IKEBUM1");
    assert.equal(params.dateutc, "2026-12-10 12:30:00");
    assert.equal(params.action, "updateraw");
    assert.equal(params.softwaretype, WUNDERGROUND_SOFTWARE_TYPE);
    assert.equal(params.tempf, "77");
    assert.equal(params.dewptf, "68");
    assert.equal(params.humidity, "75");
    assert.equal(params.baromin, "29.921");
    assert.equal(params.rainin, "0.5");
    assert.equal(params.dailyrainin, "1");
    assert.equal(params.windspeedmph, "11.18");
    assert.equal("windgustmph" in params, false);
    assert.equal(params.winddir, "180");
    assert.equal(params.UV, "6.2");
    assert.equal(params.solarradiation, "450");

    const fullUrl = buildWundergroundRequestUrl("IKEBUM1", "wuSecretKey!", {
      timestampMs: Date.UTC(2026, 11, 10, 12, 30, 0),
      temperatureC: 25,
    });
    assert.ok(fullUrl.includes("PASSWORD=wuSecretKey%21"));
  });

  it("memvalidasi respons 'success' dan menyamarkan password saat gagal", async () => {
    const originalFetch = globalThis.fetch;
    const obs = { timestampMs: Date.UTC(2026, 11, 10, 12, 30, 0), temperatureC: 26 };

    try {
      globalThis.fetch = (async () => new Response("success\n", { status: 200 })) as typeof fetch;
      const okRes = await sendObservationToWunderground({
        stationId: "IKEBUM1",
        password: "wuSecret99",
        observation: obs,
      });
      assert.equal(okRes.status, "synced");

      globalThis.fetch = (async () =>
        new Response("INVALIDPASSWORD wuSecret99", { status: 200 })) as typeof fetch;
      const badRes = await sendObservationToWunderground({
        stationId: "IKEBUM1",
        password: "wuSecret99",
        observation: obs,
      });
      assert.equal(badRes.status, "failed");
      assert.equal(badRes.message.includes("wuSecret99"), false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("menerapkan applyBias (clamp RH 0..100 & dew <= temp), soiltempf, dan solarradiation = lux * 0.0079", () => {
    const biasedObs = applyWundergroundBias(
      {
        timestampMs: Date.UTC(2026, 11, 10, 12, 30, 0),
        temperatureC: 25, // misal sudah dikalibrasi global
        humidityPct: 90,
        pressureHpa: 1005,
        dewPointC: 23,
        rawTelemetry: {
          temperatureC: 30,
          humidityPct: 101,
          pressureHpa: 1008,
          dewPointC: 29,
        },
        soilTempC: 25,
        rawLux: 10000,
        hasDirectSolarRadiation: false,
      },
      {
        applyBias: true,
        bias: DEFAULT_WUNDERGROUND_BIAS,
      }
    );

    assert.equal(biasedObs.temperatureC, 28.568);
    assert.equal(biasedObs.humidityPct, 97.98);
    assert.equal(biasedObs.pressureHpa, 1010.051);
    assert.equal(biasedObs.dewPointC, 27.044);

    // Clamp RH batas atas 100 & batas bawah 0
    const clampedHigh = applyWundergroundBias(
      { timestampMs: Date.UTC(2026, 11, 10, 12, 30, 0), temperatureC: 25, humidityPct: 98 },
      { applyBias: true, bias: { temp: 0, humi: 10, pres: 0, dew: 0 } }
    );
    assert.equal(clampedHigh.humidityPct, 100);

    const clampedLow = applyWundergroundBias(
      { timestampMs: Date.UTC(2026, 11, 10, 12, 30, 0), temperatureC: 25, humidityPct: 2 },
      { applyBias: true, bias: { temp: 0, humi: -10, pres: 0, dew: 0 } }
    );
    assert.equal(clampedLow.humidityPct, 0);

    // Query params agro: soiltempf & lux * 0.0079
    const params = buildWundergroundQueryParams(
      "IKEBUM2",
      {
        timestampMs: Date.UTC(2026, 11, 10, 12, 30, 0),
        temperatureC: 30,
        humidityPct: 80,
        pressureHpa: 1010,
        dewPointC: 26,
        soilTempC: 25,
        rawLux: 10000,
        hasDirectSolarRadiation: false,
      },
      {
        applyBias: true,
        bias: DEFAULT_WUNDERGROUND_BIAS,
      }
    );

    assert.equal(params.ID, "IKEBUM2");
    assert.equal(params.softwaretype, "MeteoSenseDashboard");
    assert.equal(params.soiltempf, "77");
    assert.equal(params.solarradiation, "79");
    assert.equal(params.tempf, String(celsiusToFahrenheit(30 + DEFAULT_WUNDERGROUND_BIAS.temp)));
    assert.equal(
      params.baromin,
      String(hpaToInHg(1010 + DEFAULT_WUNDERGROUND_BIAS.pres))
    );

    assert.deepEqual(sanitizePwsBias(DEFAULT_WUNDERGROUND_BIAS), DEFAULT_WUNDERGROUND_BIAS);
    assert.equal(toPwsStatusCode("synced"), "OK");
    assert.equal(toPwsStatusCode("failed"), "ERROR");
    assert.equal(toPwsStatusCode("skipped"), "SKIPPED");
    assert.equal(
      buildWundergroundDashboardUrl("IKEBUM5"),
      "https://www.wunderground.com/dashboard/pws/IKEBUM5"
    );
  });
});

describe("Windy Stations API v2.0 2-Way Management", () => {
  it("memvalidasi wajib ada agl_wind atau agl_temp dan memanggil create/update/rotate/delete", async () => {
    const prevKey = process.env.WINDY_API_KEY;
    const originalFetch = globalThis.fetch;
    process.env.WINDY_API_KEY = "testWindyMgmtKeySecret";

    try {
      const invalidCreate = await createStationOnWindy({
        name: "Invalid Station",
        share_option: "public",
        lat: -7.7,
        lon: 109.6,
        elev_m: 15,
      });
      assert.equal(invalidCreate.ok, false);
      assert.equal(invalidCreate.status, 400);

      const requests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method || "GET";
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
        requests.push({ method, url, body });

        if (method === "POST" && url.endsWith("/api/v2/pws")) {
          return new Response(
            JSON.stringify({
              id: "newWin123",
              password: "newWindyPasswordSecret",
              name: body?.name,
              share_option: "public",
              lat: -7.7,
              lon: 109.6,
              elev_m: 15,
              is_online: false,
            }),
            { status: 201, headers: { "Content-Type": "application/json" } }
          );
        }

        if (method === "PUT" && url.endsWith("/api/v2/pws/newWin123")) {
          return new Response(
            JSON.stringify({ id: "newWin123", name: body?.name }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        if (method === "POST" && url.endsWith("/api/v2/pws/newWin123/password")) {
          return new Response(
            JSON.stringify({ id: "newWin123", password: "rotatedPassword999" }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        if (method === "DELETE" && url.endsWith("/api/v2/pws/newWin123")) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }

        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const created = await createStationOnWindy({
        name: "MetSen Baru",
        share_option: "public",
        enabled: true,
        lat: -7.7,
        lon: 109.6,
        elev_m: 15,
        agl_temp: 2,
      });
      assert.equal(created.ok, true);
      assert.equal(created.data?.id, "newWin123");
      assert.equal(created.data?.password, "newWindyPasswordSecret");

      const updated = await updateStationOnWindy("newWin123", {
        name: "MetSen Baru Edited",
        share_option: "private",
        enabled: true,
        lat: -7.71,
        lon: 109.61,
        elev_m: 20,
        agl_wind: 3,
        operator_logo: "https://stations.windy.com/media/logo.png",
      });
      assert.equal(updated.ok, true);
      assert.equal(requests[1].body?.share_option, "only_windy");
      assert.equal(requests[1].body?.enabled, false);
      assert.equal(requests[1].body?.operator_logo, "https://stations.windy.com/media/logo.png");

      const rotated = await rotatePasswordOnWindy("newWin123", 32);
      assert.equal(rotated.ok, true);
      assert.equal(rotated.data?.password, "rotatedPassword999");

      const deleted = await deleteStationOnWindy("newWin123");
      assert.equal(deleted.ok, true);
      assert.equal(requests.length, 4);
      assert.equal(requests[2].body?.length, 32);
    } finally {
      globalThis.fetch = originalFetch;
      if (prevKey === undefined) delete process.env.WINDY_API_KEY;
      else process.env.WINDY_API_KEY = prevKey;
    }
  });
});

describe("PWS Selective Zero-Fallback (zeroFallbackParams & Prioritas excludedParams)", () => {
  it("mensanitasi zeroFallbackParams: hanya terima numerik valid bernilai 0, tolak tekanan & protokol", () => {
    const sanitized = sanitizeZeroFallbackParams([
      "precip",
      "rainin",
      "dailyrainin",
      "solarradiation",
      "uv",
      "UV",
      "wind",
      "gust",
      "winddir",
      "windspeedmph",
      "windgustmph",
      // Harus ditolak / diabaikan:
      "mbar",
      "pressure",
      "baromin",
      "id",
      "ts",
      "stationtype",
      "softwaretype",
      "temp",
      "dewpoint",
      "humidity",
      "precip", // duplikat
    ]);

    assert.deepEqual(sanitized, [
      "precip",
      "rainin",
      "dailyrainin",
      "uv",
      "UV",
      "wind",
      "gust",
      "winddir",
      "windspeedmph",
      "windgustmph",
    ]);

    assert.equal(isZeroFallbackAllowedParam("precip"), true);
    assert.equal(isZeroFallbackAllowedParam("rainin"), true);
    assert.equal(isZeroFallbackAllowedParam("solarradiation"), false);
    assert.equal(isZeroFallbackAllowedParam("mbar"), false);
    assert.equal(isZeroFallbackAllowedParam("baromin"), false);
    assert.equal(isZeroFallbackAllowedParam("id"), false);
    assert.equal(isZeroFallbackAllowedParam("ts"), false);
    assert.equal(isZeroFallbackAllowedParam("stationtype"), false);
    assert.equal(isZeroFallbackAllowedParam("softwaretype"), false);
  });

  it("applyZeroFallbackToObservation mengisi 0 saat sensor kosong, menjaga nilai asli sensor, dan kalah dari excludedParams", () => {
    const obs = {
      timestampMs: 1765368000000,
      temperatureC: 28,
      pressureHpa: undefined,
      rain60mMm: undefined, // kosong -> harus jadi 0 karena precip masuk zeroFallbackParams
      windSpeedMs: 3.6, // ada angkanya -> harus tetap 3.6 (bukan 0)
      windGustMs: Number.NaN, // NaN & tidak masuk zeroFallback -> tetap undefined
      uvIndex: undefined, // masuk both excludedParams & zeroFallbackParams -> excluded menang (undefined)
      solarRadiationWm2: undefined, // kosong & masuk zeroFallback -> 0
    };

    const resolvedWindy = applyZeroFallbackToObservation(obs, {
      provider: "windy",
      excludedParams: ["uv"],
      zeroFallbackParams: ["precip", "wind", "uv", "solarradiation", "mbar"],
    });

    assert.equal(resolvedWindy.rain60mMm, 0);
    assert.equal(resolvedWindy.windSpeedMs, 3.6);
    assert.equal(resolvedWindy.windGustMs, undefined);
    assert.equal(resolvedWindy.uvIndex, undefined); // excludedParams menang atas zeroFallbackParams
    assert.equal(resolvedWindy.solarRadiationWm2, undefined); // solarradiation tidak boleh di-fallback 0
    assert.equal(resolvedWindy.pressureHpa, undefined); // mbar tidak boleh di-fallback 0
  });

  it("buildWindyUpdateRequest & inspectWindyObservationVariables membedakan ready vs zero_fallback vs excluded", () => {
    const obs = {
      timestampMs: 1765368000000,
      temperatureC: 27.5,
      humidityPct: 82,
      pressureHpa: undefined, // tidak boleh pernah jadi 0 meski disisipkan ke zeroFallbackParams
      rain60mMm: undefined,
      windSpeedMs: 4.2,
      uvIndex: undefined,
      solarRadiationWm2: undefined,
    };

    const { queryParams } = buildWindyUpdateRequest("windy-id-01", obs, {
      excludedParams: ["solarradiation"],
      zeroFallbackParams: ["precip", "wind", "solarradiation", "mbar"],
    });

    assert.equal(queryParams.precip, "0"); // kosong + zeroFallback -> 0
    assert.equal(queryParams.wind, "4.2"); // nilai asli sensor dipertahankan
    assert.equal("solarradiation" in queryParams, false); // excludedParams mengalahkan zeroFallbackParams
    assert.equal("uv" in queryParams, false); // missing tanpa zeroFallback
    assert.equal("mbar" in queryParams, false); // tekanan tidak pernah fallback 0

    const inspected = inspectWindyObservationVariables({
      stationId: "windy-id-01",
      stationType: "Meteo Sense",
      excludedParams: ["solarradiation"],
      zeroFallbackParams: ["precip", "wind", "solarradiation", "mbar"],
      rawValues: {
        temperature: 27.5,
        dew: null,
        humidity: 82,
        pressure: null,
        windSpeed: 4.2,
        windGust: null,
        windDir: null,
        rainfall: null,
        rainrate: null,
        rain60mMm: null,
        rainDailyMm: null,
        lux: null,
        solarRadiation: null,
        uvIndex: null,
      },
      observation: obs,
    });

    const byParam = new Map(inspected.map((item) => [item.param, item]));
    assert.equal(byParam.get("precip")?.status, "zero_fallback");
    assert.equal(byParam.get("precip")?.convertedValue, 0);
    assert.equal(byParam.get("wind")?.status, "ready");
    assert.equal(byParam.get("wind")?.convertedValue, 4.2);
    assert.equal(byParam.get("solarradiation")?.status, "excluded");
    assert.equal(byParam.get("uv")?.status, "missing");
    assert.equal(byParam.get("mbar")?.status, "missing");
    assert.equal(byParam.get("mbar")?.zeroFallbackAllowed, false);
    assert.equal(byParam.get("stationtype")?.zeroFallbackAllowed, false);
  });

  it("buildWundergroundQueryParams & inspectWundergroundObservationVariables mendukung zeroFallbackParams & prioritas excludedParams", () => {
    const obs = {
      timestampMs: Date.UTC(2026, 11, 10, 12, 0, 0),
      temperatureC: 26,
      pressureHpa: undefined,
      rain60mMm: undefined,
      rainDailyMm: 5.08, // 0.2 inch nyata
      uvIndex: undefined,
      solarRadiationWm2: undefined,
    };

    const query = buildWundergroundQueryParams("IKEBUM6", obs, {
      excludedParams: ["UV"],
      zeroFallbackParams: ["rainin", "dailyrainin", "UV", "solarradiation", "baromin"],
    });

    assert.equal(query.rainin, "0"); // kosong + zeroFallback -> 0
    assert.equal(query.dailyrainin, "0.2"); // nilai sensor asli dipertahankan
    assert.equal("solarradiation" in query, false); // solarradiation tidak boleh fallback 0
    assert.equal("UV" in query, false); // excludedParams menang
    assert.equal("baromin" in query, false); // tekanan tidak pernah fallback 0

    const inspected = inspectWundergroundObservationVariables({
      stationId: "IKEBUM6",
      excludedParams: ["UV"],
      zeroFallbackParams: ["rainin", "dailyrainin", "UV", "baromin"],
      rawValues: null,
      observation: obs,
    });
    const byParam = new Map(inspected.map((item) => [item.param, item]));
    assert.equal(byParam.get("rainin")?.status, "zero_fallback");
    assert.equal(byParam.get("rainin")?.convertedValue, 0);
    assert.equal(byParam.get("dailyrainin")?.status, "ready");
    assert.equal(byParam.get("dailyrainin")?.convertedValue, 0.2);
    assert.equal(byParam.get("UV")?.status, "excluded");
    assert.equal(byParam.get("baromin")?.zeroFallbackAllowed, false);
  });
});

describe("Windy Open-Meteo Gap-Fill Enrichment", () => {
  it("membangun URL Open-Meteo dengan wind_speed_unit=ms dan uv_index di hourly (bukan current)", () => {
    const urlStr = buildOpenMeteoForecastUrl(-7.7365, 109.6459);
    const parsed = new URL(urlStr);
    assert.equal(parsed.origin + parsed.pathname, "https://api.open-meteo.com/v1/forecast");
    assert.equal(parsed.searchParams.get("wind_speed_unit"), "ms");
    assert.equal(parsed.searchParams.get("timezone"), "UTC");
    assert.equal(parsed.searchParams.get("forecast_days"), "1");
    assert.equal(parsed.searchParams.get("hourly"), "uv_index");
    const currentParam = parsed.searchParams.get("current") || "";
    assert.equal(currentParam.includes("uv_index"), false);
    assert.equal(currentParam.includes("wind_speed_10m"), true);
    assert.equal(currentParam.includes("surface_pressure"), true);
    assert.equal(currentParam.includes("pressure_msl"), true);
    assert.equal(currentParam.includes("shortwave_radiation"), true);
  });

  it("memilih hourly.uv_index sesuai jam UTC berjalan dan melakukan deduplikasi cache per koordinat", async () => {
    const nowMs = Date.UTC(2026, 11, 27, 6, 35, 0); // 2026-12-27 06:35 UTC
    const mockBody = {
      latitude: -7.75,
      longitude: 109.625,
      current: {
        time: "2026-12-27T06:30",
        temperature_2m: 31.4,
        relative_humidity_2m: 72,
        dew_point_2m: 25.8,
        surface_pressure: 1007.2,
        pressure_msl: 1009.4,
        precipitation: 0.4,
        wind_speed_10m: 3.6,
        wind_direction_10m: 245,
        wind_gusts_10m: 6.1,
        shortwave_radiation: 512.5,
      },
      hourly: {
        time: ["2026-12-27T05:00", "2026-12-27T06:00", "2026-12-27T07:00"],
        uv_index: [7.2, 8.9, 6.4],
      },
    };

    assert.equal(selectCurrentUtcHourlyUv(mockBody.hourly, nowMs), 8.9);

    const parsed = parseOpenMeteoResponse(mockBody, { latitude: -7.7365, longitude: 109.6459 }, nowMs);
    assert.ok(parsed);
    assert.equal(parsed.windSpeedMs, 3.6);
    assert.equal(parsed.windGustMs, 6.1);
    assert.equal(parsed.windDirDeg, 245);
    assert.equal(parsed.solarRadiationWm2, 512.5);
    assert.equal(parsed.uvIndex, 8.9);

    let fetchCount = 0;
    const cache = createOpenMeteoRunCache({
      fetchImpl: (async () => {
        fetchCount++;
        return new Response(JSON.stringify(mockBody), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch,
    });

    // Dua stasiun di koordinat sangat berdekatan (identik pada 3 desimal) -> cukup 1x fetch
    const [r1, r2] = await Promise.all([
      cache.getForCoordinates(-7.73651, 109.64592, nowMs),
      cache.getForCoordinates(-7.73649, 109.64589, nowMs),
    ]);
    assert.equal(fetchCount, 1);
    assert.equal(cache.size(), 1);
    assert.equal(r1.ok, true);
    assert.equal(r2.data?.uvIndex, 8.9);
  });

  it("memprioritaskan sensor fisik, melengkapi field kosong dari Open-Meteo, dan tetap graceful saat Open-Meteo gagal", () => {
    const sensorObs = {
      timestampMs: Date.UTC(2026, 11, 27, 6, 30, 0),
      temperatureC: 32.15,
      humidityPct: 76.4,
      dewPointC: 27.42,
      pressureHpa: 1008.75,
      rain60mMm: undefined,
      windSpeedMs: undefined,
      windDirDeg: undefined,
      windGustMs: undefined,
      uvIndex: undefined,
    };

    const omSnapshot = {
      latitude: -7.7365,
      longitude: 109.6459,
      fetchedAt: "2026-12-27T06:30:00.000Z",
      observedTimeUtc: "2026-12-27T06:30",
      temperatureC: 29.0, // harus KALAH dari sensor (32.15)
      humidityPct: 60.0, // harus KALAH dari sensor (76.4)
      dewPointC: 20.0, // harus KALAH dari sensor (27.42)
      surfacePressureHpa: 1005.0, // harus KALAH dari sensor (1008.75)
      pressureMslHpa: 1009.0,
      precipitationMm: 0.2,
      windSpeedMs: 3.45, // m/s
      windDirDeg: 215,
      windGustMs: 5.8, // m/s
      solarRadiationWm2: 485.3, // W/m²
      uvIndex: 7.5,
    };

    const merged = mergeWindyObservationWithOpenMeteo(sensorObs, omSnapshot, {
      excludedParams: ["precip"],
    });

    assert.deepEqual(merged.fromSensor, ["temp", "humidity", "dewpoint", "mbar"]);
    assert.deepEqual(merged.filledFromOpenMeteo, [
      "wind",
      "winddir",
      "gust",
      "uv",
      "solarradiation",
    ]);

    const req = buildWindyUpdateRequest("windy04", merged.observation, {
      stationType: "Meteo Sense LoRa",
      excludedParams: ["precip"],
    });

    assert.equal(req.queryParams.temp, "32.15");
    assert.equal(req.queryParams.humidity, "76.4");
    assert.equal(req.queryParams.dewpoint, "27.42");
    assert.equal(req.queryParams.mbar, "1008.75");
    assert.equal("pressure" in req.queryParams, false); // tetap memakai mbar (hPa)
    assert.equal(req.queryParams.wind, "3.45"); // m/s
    assert.equal(req.queryParams.winddir, "215");
    assert.equal(req.queryParams.gust, "5.8"); // m/s
    assert.equal(req.queryParams.uv, "7.5");
    assert.equal(req.queryParams.solarradiation, "485.3"); // W/m² dari Open-Meteo
    assert.equal("precip" in req.queryParams, false); // excludedParams dihormati

    // Fallback mbar hanya memakai surface_pressure, tidak pernah pressure_msl
    const noSurfacePress = mergeWindyObservationWithOpenMeteo(
      { ...sensorObs, pressureHpa: undefined },
      { ...omSnapshot, surfacePressureHpa: undefined, pressureMslHpa: 1011.2 }
    );
    assert.equal(noSurfacePress.observation.pressureHpa, undefined);
    assert.equal(noSurfacePress.filledFromOpenMeteo.includes("mbar"), false);

    // Graceful degradation saat Open-Meteo null/error -> sensor tetap terkirim
    const degraded = mergeWindyObservationWithOpenMeteo(sensorObs, null);
    assert.deepEqual(degraded.fromSensor, ["temp", "humidity", "dewpoint", "mbar"]);
    assert.deepEqual(degraded.filledFromOpenMeteo, []);
    const degradedReq = buildWindyUpdateRequest("windy04", degraded.observation);
    assert.equal(degradedReq.queryParams.temp, "32.15");
    assert.equal(degradedReq.queryParams.mbar, "1008.75");

    // Dry-Run inspector menampilkan status "open_meteo"
    const inspected = inspectWindyObservationVariables({
      stationId: "windy04",
      excludedParams: ["precip"],
      openMeteo: omSnapshot,
      enrichWithOpenMeteo: true,
      rawValues: {
        temperature: 32.15,
        humidity: 76.4,
        dew: 27.42,
        pressure: 1008.75,
      },
      observation: sensorObs,
    });
    const byParam = new Map(inspected.map((i) => [i.param, i]));
    assert.equal(byParam.get("temp")?.status, "ready");
    assert.equal(byParam.get("wind")?.status, "open_meteo");
    assert.equal(byParam.get("wind")?.sourceField, "Open-Meteo (model)");
    assert.equal(byParam.get("wind")?.convertedValue, 3.45);
    assert.equal(byParam.get("uv")?.status, "open_meteo");
    assert.equal(byParam.get("solarradiation")?.status, "open_meteo");
    assert.equal(byParam.get("solarradiation")?.convertedValue, 485.3);
    assert.equal(byParam.get("precip")?.status, "excluded");
  });
});
