// lib/server/telegramDailyReportImage.tsx
// Server-only TypeScript PNG generator (1080x1350) replicating LaporanHarian.tsx via next/og ImageResponse.

import fs from "node:fs";
import path from "node:path";
import React from "react";
import { ImageResponse } from "next/og";
import { APP_CONFIG } from "@/lib/appConfig";
import type { TelegramObservationMode } from "@/lib/telegramTypes";

export interface DailyInfographicImagePayload {
  sensorId: string;
  sensorName: string;
  dateDisplay: string; // e.g. "22 Desember 2026"
  observationMode: TelegramObservationMode;
  temperatureMin: number | null;
  temperatureAvg: number | null;
  temperatureMax: number | null;
  humidityMin: number | null;
  humidityAvg: number | null;
  humidityMax: number | null;
  pressureMin: number | null;
  pressureAvg: number | null;
  pressureMax: number | null;
  rainfallTot: number;
  rainfallCategory: string;
}

interface LoadedFontSpec {
  name: string;
  data: ArrayBuffer;
  weight: 400 | 600 | 700 | 800;
  style: "normal";
}

let cachedLogoDataUri: string | null | undefined = undefined;
let cachedFonts: LoadedFontSpec[] | null = null;

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error("lib/server/telegramDailyReportImage hanya boleh dijalankan di server.");
  }
}

function toArrayBuffer(buf: Buffer): ArrayBuffer {
  const ab = new ArrayBuffer(buf.byteLength);
  new Uint8Array(ab).set(buf);
  return ab;
}

function loadLogoDataUri(): string | null {
  if (cachedLogoDataUri !== undefined) return cachedLogoDataUri;
  const logoPath = path.join(process.cwd(), "public", "img", "logo-og.png");
  try {
    if (fs.existsSync(logoPath)) {
      const buf = fs.readFileSync(logoPath);
      cachedLogoDataUri = `data:image/png;base64,${buf.toString("base64")}`;
      return cachedLogoDataUri;
    }
  } catch (err) {
    console.warn("[telegramDailyReportImage] Failed loading logo-og.png:", err);
  }
  cachedLogoDataUri = null;
  return null;
}

function loadFonts(): LoadedFontSpec[] {
  if (cachedFonts !== null) return cachedFonts;
  const fontDir = path.join(process.cwd(), "lib", "server", "fonts");
  const weights: Array<400 | 600 | 700 | 800> = [400, 600, 700, 800];
  const loaded: LoadedFontSpec[] = [];

  for (const weight of weights) {
    const filePath = path.join(fontDir, `PlusJakartaSans-${weight}.ttf`);
    try {
      if (fs.existsSync(filePath)) {
        const buf = fs.readFileSync(filePath);
        loaded.push({
          name: "PlusJakartaSans",
          data: toArrayBuffer(buf),
          weight,
          style: "normal",
        });
      }
    } catch (err) {
      console.warn(`[telegramDailyReportImage] Failed loading font weight ${weight}:`, err);
    }
  }

  cachedFonts = loaded;
  return loaded;
}

function fmtNum(val: number | null | undefined, digits = 1): string {
  return typeof val === "number" && Number.isFinite(val) ? val.toFixed(digits) : "—";
}

function StatRow({
  min,
  avg,
  max,
  unit,
  labelColor,
  valColorMin,
  valColorAvg,
  valColorMax,
  avgFontSize = 54,
  sideFontSize = 36,
}: {
  min: number | null;
  avg: number | null;
  max: number | null;
  unit: string;
  labelColor: string;
  valColorMin: string;
  valColorAvg: string;
  valColorMax: string;
  avgFontSize?: number;
  sideFontSize?: number;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: "stretch",
        gap: "18px",
        width: "100%",
        marginTop: "12px",
      }}
    >
      {/* Minimum */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          flex: 1,
          backgroundColor: "rgba(255, 255, 255, 0.72)",
          border: "1.5px solid rgba(255, 255, 255, 0.92)",
          borderRadius: "20px",
          padding: "18px 12px",
        }}
      >
        <div
          style={{
            fontSize: "13px",
            fontWeight: 800,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            color: labelColor,
          }}
        >
          MINIMUM
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "baseline",
            marginTop: "6px",
            color: valColorMin,
          }}
        >
          <span style={{ fontSize: `${sideFontSize}px`, fontWeight: 800, lineHeight: 1 }}>
            {fmtNum(min, 1)}
          </span>
          <span
            style={{
              fontSize: "15px",
              fontWeight: 700,
              marginLeft: "4px",
              opacity: 0.85,
            }}
          >
            {unit}
          </span>
        </div>
      </div>

      {/* Average (Highlighted Center) */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          flex: 1.15,
          backgroundColor: "#ffffff",
          border: "2px solid #ffffff",
          borderRadius: "22px",
          padding: "22px 14px",
          boxShadow: "0 8px 24px rgba(15, 23, 42, 0.06)",
        }}
      >
        <div
          style={{
            fontSize: "14px",
            fontWeight: 800,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            color: labelColor,
          }}
        >
          RATA-RATA
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "baseline",
            marginTop: "4px",
            color: valColorAvg,
          }}
        >
          <span style={{ fontSize: `${avgFontSize}px`, fontWeight: 800, lineHeight: 1 }}>
            {fmtNum(avg, 1)}
          </span>
          <span
            style={{
              fontSize: "18px",
              fontWeight: 700,
              marginLeft: "5px",
              opacity: 0.85,
            }}
          >
            {unit}
          </span>
        </div>
      </div>

      {/* Maximum */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          flex: 1,
          backgroundColor: "rgba(255, 255, 255, 0.72)",
          border: "1.5px solid rgba(255, 255, 255, 0.92)",
          borderRadius: "20px",
          padding: "18px 12px",
        }}
      >
        <div
          style={{
            fontSize: "13px",
            fontWeight: 800,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            color: labelColor,
          }}
        >
          MAKSIMUM
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "baseline",
            marginTop: "6px",
            color: valColorMax,
          }}
        >
          <span style={{ fontSize: `${sideFontSize}px`, fontWeight: 800, lineHeight: 1 }}>
            {fmtNum(max, 1)}
          </span>
          <span
            style={{
              fontSize: "15px",
              fontWeight: 700,
              marginLeft: "4px",
              opacity: 0.85,
            }}
          >
            {unit}
          </span>
        </div>
      </div>
    </div>
  );
}

export async function renderDailyWeatherInfographicPng(
  payload: DailyInfographicImagePayload
): Promise<Buffer> {
  assertServerSide();

  const logoDataUri = loadLogoDataUri();
  const fonts = loadFonts();
  const windowLabel =
    payload.observationMode === "utc"
      ? "00:00 – 24:00 UTC (07:00 – 07:00 WIB H+1)"
      : "00:00 – 23:59 WIB (Kalender Lokal)";

  const element = (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "1080px",
        height: "1350px",
        backgroundColor: "#ffffff",
        color: "#1e293b",
        padding: "64px 72px 54px 72px",
        fontFamily: fonts.length > 0 ? "PlusJakartaSans, sans-serif" : "sans-serif",
      }}
    >
      {/* 1. Header Section */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          width: "100%",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: "20px",
          }}
        >
          {logoDataUri ? (
            <img
              src={logoDataUri}
              width={72}
              height={72}
              style={{
                width: "72px",
                height: "72px",
                objectFit: "contain",
              }}
            />
          ) : null}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
            }}
          >
            <div
              style={{
                fontSize: "36px",
                fontWeight: 800,
                letterSpacing: "0.12em",
                color: "#1e293b",
                textTransform: "uppercase",
                lineHeight: 1.05,
              }}
            >
              JERUKAGUNG METEOROLOGI
            </div>
            <div
              style={{
                fontSize: "15px",
                fontWeight: 600,
                letterSpacing: "0.24em",
                color: "#64748b",
                textTransform: "uppercase",
                marginTop: "6px",
              }}
            >
              AUTOMATIC WEATHER STATION
            </div>
          </div>
        </div>

        {/* Gradient accent bar */}
        <div
          style={{
            width: "110px",
            height: "5px",
            borderRadius: "9999px",
            backgroundImage: "linear-gradient(90deg, #fb923c, #38bdf8, #3b82f6)",
            marginTop: "28px",
            marginBottom: "24px",
          }}
        />

        <div
          style={{
            fontSize: "22px",
            fontWeight: 700,
            letterSpacing: "0.2em",
            color: "#94a3b8",
            textTransform: "uppercase",
          }}
        >
          DAILY WEATHER REPORT
        </div>

        <div
          style={{
            fontSize: "58px",
            fontWeight: 800,
            color: "#0284c7",
            marginTop: "10px",
            letterSpacing: "0.02em",
            lineHeight: 1.1,
          }}
        >
          {payload.dateDisplay}
        </div>

        <div
          style={{
            fontSize: "17px",
            fontWeight: 600,
            color: "#64748b",
            marginTop: "10px",
            letterSpacing: "0.03em",
          }}
        >
          {windowLabel}
        </div>
      </div>

      {/* 2. Main Content Stack */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "22px",
          width: "100%",
        }}
      >
        {/* Temperature Card */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: "100%",
            backgroundImage:
              "linear-gradient(90deg, #fff7ed 0%, #fffbeb 50%, #fff1f2 100%)",
            border: "1.5px solid #ffedd5",
            borderRadius: "28px",
            padding: "22px 26px 24px 26px",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              gap: "10px",
            }}
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#f97316"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z" />
            </svg>
            <span
              style={{
                fontSize: "14px",
                fontWeight: 800,
                letterSpacing: "0.14em",
                textTransform: "uppercase",
                color: "#c2410c",
              }}
            >
              TEMPERATURE
            </span>
          </div>
          <StatRow
            min={payload.temperatureMin}
            avg={payload.temperatureAvg}
            max={payload.temperatureMax}
            unit="°C"
            labelColor="#ea580c"
            valColorMin="#2563eb"
            valColorAvg="#7c2d12"
            valColorMax="#dc2626"
            avgFontSize={52}
            sideFontSize={36}
          />
        </div>

        {/* Relative Humidity Card */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: "100%",
            backgroundImage:
              "linear-gradient(90deg, #f0f9ff 0%, #eff6ff 50%, #eef2ff 100%)",
            border: "1.5px solid #dbeafe",
            borderRadius: "28px",
            padding: "22px 26px 24px 26px",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              gap: "10px",
            }}
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#0ea5e9"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z" />
              <path d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97" />
            </svg>
            <span
              style={{
                fontSize: "14px",
                fontWeight: 800,
                letterSpacing: "0.14em",
                textTransform: "uppercase",
                color: "#0369a1",
              }}
            >
              RELATIVE HUMIDITY
            </span>
          </div>
          <StatRow
            min={payload.humidityMin}
            avg={payload.humidityAvg}
            max={payload.humidityMax}
            unit="%"
            labelColor="#0284c7"
            valColorMin="#d97706"
            valColorAvg="#0c4a6e"
            valColorMax="#059669"
            avgFontSize={52}
            sideFontSize={36}
          />
        </div>

        {/* Atmospheric Pressure Card */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: "100%",
            backgroundImage:
              "linear-gradient(90deg, #f8fafc 0%, #faf5ff 50%, #f5f3ff 100%)",
            border: "1.5px solid #f3e8ff",
            borderRadius: "28px",
            padding: "22px 26px 24px 26px",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              gap: "10px",
            }}
          >
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#a855f7"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="m12 14 4-4" />
              <path d="M3.34 19a10 10 0 1 1 17.32 0" />
            </svg>
            <span
              style={{
                fontSize: "14px",
                fontWeight: 800,
                letterSpacing: "0.14em",
                textTransform: "uppercase",
                color: "#7e22ce",
              }}
            >
              ATMOSPHERIC PRESSURE
            </span>
          </div>
          <StatRow
            min={payload.pressureMin}
            avg={payload.pressureAvg}
            max={payload.pressureMax}
            unit="hPa"
            labelColor="#9333ea"
            valColorMin="#475569"
            valColorAvg="#581c87"
            valColorMax="#4f46e5"
            avgFontSize={44}
            sideFontSize={30}
          />
        </div>

        {/* Daily Total Rainfall Bottom Card */}
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
            backgroundImage:
              "linear-gradient(90deg, #2563eb 0%, #4f46e5 52%, #0369a1 100%)",
            borderRadius: "28px",
            padding: "26px 32px",
            color: "#ffffff",
            boxShadow: "0 12px 28px rgba(37, 99, 235, 0.22)",
          }}
        >
          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              gap: "18px",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: "62px",
                height: "62px",
                borderRadius: "18px",
                backgroundColor: "rgba(255, 255, 255, 0.14)",
                border: "1.5px solid rgba(255, 255, 255, 0.24)",
              }}
            >
              <svg
                width="34"
                height="34"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#bae6fd"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
                <path d="M16 14v6" />
                <path d="M8 14v6" />
                <path d="M12 16v6" />
              </svg>
            </div>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
              }}
            >
              <div
                style={{
                  fontSize: "14px",
                  fontWeight: 700,
                  letterSpacing: "0.14em",
                  textTransform: "uppercase",
                  color: "rgba(186, 230, 253, 0.92)",
                }}
              >
                DAILY TOTAL RAINFALL
              </div>
              <div
                style={{
                  fontSize: "20px",
                  fontWeight: 700,
                  color: "#ffffff",
                  marginTop: "4px",
                }}
              >
                {payload.rainfallCategory}
              </div>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "baseline",
            }}
          >
            <span style={{ fontSize: "56px", fontWeight: 800, lineHeight: 1 }}>
              {fmtNum(payload.rainfallTot, 1)}
            </span>
            <span
              style={{
                fontSize: "22px",
                fontWeight: 700,
                color: "#bae6fd",
                marginLeft: "8px",
              }}
            >
              mm
            </span>
          </div>
        </div>
      </div>

      {/* 3. Footer Section */}
      <div
        style={{
          display: "flex",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          width: "100%",
          borderTop: "1.5px solid #e2e8f0",
          paddingTop: "22px",
          fontSize: "14px",
          fontWeight: 700,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: "#64748b",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: "8px",
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#64748b"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
            <circle cx="12" cy="10" r="3" />
          </svg>
          <span>
            STASIUN: {payload.sensorName} ({payload.sensorId})
          </span>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: "8px",
            color: "#94a3b8",
          }}
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#94a3b8"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
          </svg>
          <span>
            {APP_CONFIG.name} {APP_CONFIG.version}
          </span>
        </div>
      </div>
    </div>
  );

  const response = new ImageResponse(element, {
    width: 1080,
    height: 1350,
    fonts: fonts.length > 0 ? fonts : undefined,
  });

  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}
