// lib/reports/dailyInfographicTemplate.tsx
// Universal (server + client) 1080x1350 Daily Weather Report infographic template and helpers.
// IMPORTANT: Keep free of "use client", Node.js built-ins, and browser-only globals so it works
// identically in both next/og ImageResponse (Satori) on the server and React DOM in the browser.

import React from "react";
import { APP_CONFIG } from "@/lib/appConfig";
import type { TelegramObservationMode } from "@/lib/telegramTypes";

export const DAILY_INFOGRAPHIC_WIDTH = 1080;
export const DAILY_INFOGRAPHIC_HEIGHT = 1350;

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

export interface RainfallCardStyle {
  gradient: string;
  shadow: string;
  subText: string;
  unitColor: string;
  iconStroke: string;
}

export function isFiniteNumber(val: number | null | undefined): val is number {
  return typeof val === "number" && Number.isFinite(val);
}

export function formatInfographicNumber(
  val: number | null | undefined,
  digits = 1
): string {
  return isFiniteNumber(val) ? val.toFixed(digits) : "—";
}

export function formatInfographicDelta(
  min: number | null | undefined,
  max: number | null | undefined,
  unit: string,
  digits = 1
): string | null {
  if (!isFiniteNumber(min) || !isFiniteNumber(max) || max < min) return null;
  return `Δ ${(max - min).toFixed(digits)} ${unit}`;
}

export function getDailyRainfallCategory(amount: number): string {
  const safeAmount = isFiniteNumber(amount) ? amount : 0;
  if (safeAmount <= 0) return "Tidak Ada Hujan";
  if (safeAmount <= 5) return "Hujan Sangat Ringan";
  if (safeAmount <= 20) return "Hujan Ringan";
  if (safeAmount <= 50) return "Hujan Sedang";
  if (safeAmount <= 100) return "Hujan Lebat";
  if (safeAmount <= 150) return "Hujan Sangat Lebat";
  return "Hujan Ekstrem";
}

export function getObservationWindowLabel(
  mode: TelegramObservationMode
): string {
  return mode === "utc"
    ? "00:00 – 24:00 UTC (07:00 – 07:00 WIB H+1)"
    : "00:00 – 23:59 WIB (Kalender Lokal)";
}

export function formatIndonesianDateLong(dateInput: string | Date): string {
  let dt: Date;
  if (typeof dateInput === "string") {
    const [y, m, d] = dateInput.split("-").map((n) => Number(n));
    dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  } else {
    dt = new Date(
      Date.UTC(
        dateInput.getFullYear(),
        dateInput.getMonth(),
        dateInput.getDate(),
        12,
        0,
        0
      )
    );
  }
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(dt);
}

export function getRainfallCardStyle(mm: number): RainfallCardStyle {
  const safeMm = isFiniteNumber(mm) ? mm : 0;
  if (safeMm < 0.5) {
    // Tidak hujan: slate-blue tenang namun tetap serasi dengan palet biru laporan
    return {
      gradient: "linear-gradient(95deg, #1e3a5f 0%, #334155 55%, #0f4c75 100%)",
      shadow: "0 12px 28px rgba(30, 58, 95, 0.22)",
      subText: "rgba(226, 232, 240, 0.90)",
      unitColor: "#bae6fd",
      iconStroke: "#cbd5e1",
    };
  }
  if (safeMm < 50) {
    // Hujan ringan - sedang: gradasi biru-indigo ikonik desain asli
    return {
      gradient: "linear-gradient(95deg, #2563eb 0%, #4f46e5 52%, #0369a1 100%)",
      shadow: "0 12px 28px rgba(37, 99, 235, 0.24)",
      subText: "rgba(186, 230, 253, 0.94)",
      unitColor: "#bae6fd",
      iconStroke: "#bae6fd",
    };
  }
  if (safeMm < 100) {
    // Hujan lebat (50 - 100 mm)
    return {
      gradient: "linear-gradient(95deg, #d97706 0%, #ea580c 52%, #c2410c 100%)",
      shadow: "0 12px 28px rgba(234, 88, 12, 0.26)",
      subText: "rgba(254, 243, 199, 0.94)",
      unitColor: "#fde68a",
      iconStroke: "#fef08a",
    };
  }
  // Hujan sangat lebat / ekstrem (>= 100 mm)
  return {
    gradient: "linear-gradient(95deg, #dc2626 0%, #be123c 52%, #9f1239 100%)",
    shadow: "0 12px 28px rgba(220, 38, 38, 0.28)",
    subText: "rgba(254, 205, 211, 0.94)",
    unitColor: "#fecdd3",
    iconStroke: "#fecdd3",
  };
}

function CardHeader({
  icon,
  title,
  titleColor,
  delta,
  deltaBg,
  deltaColor,
  deltaBorder,
}: {
  icon: React.ReactNode;
  title: string;
  titleColor: string;
  delta: string | null;
  deltaBg: string;
  deltaColor: string;
  deltaBorder: string;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        width: "100%",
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
        {icon}
        <span
          style={{
            fontSize: "16px",
            fontWeight: 800,
            letterSpacing: "0.14em",
            textTransform: "uppercase",
            color: titleColor,
          }}
        >
          {title}
        </span>
      </div>

      {delta ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            backgroundColor: deltaBg,
            border: `1px solid ${deltaBorder}`,
            borderRadius: "9999px",
            padding: "4px 12px",
            fontSize: "14px",
            fontWeight: 700,
            color: deltaColor,
            letterSpacing: "0.02em",
          }}
        >
          {delta}
        </div>
      ) : null}
    </div>
  );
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
  avgBorderColor,
  avgFontSize = 56,
  sideFontSize = 38,
}: {
  min: number | null;
  avg: number | null;
  max: number | null;
  unit: string;
  labelColor: string;
  valColorMin: string;
  valColorAvg: string;
  valColorMax: string;
  avgBorderColor: string;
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
        marginTop: "14px",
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
          backgroundColor: "rgba(255, 255, 255, 0.78)",
          border: "1px solid rgba(255, 255, 255, 0.96)",
          borderRadius: "20px",
          padding: "18px 12px",
        }}
      >
        <div
          style={{
            fontSize: "15px",
            fontWeight: 800,
            letterSpacing: "0.12em",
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
            marginTop: "8px",
            color: valColorMin,
          }}
        >
          <span
            style={{
              fontSize: `${sideFontSize}px`,
              fontWeight: 800,
              lineHeight: 1,
            }}
          >
            {formatInfographicNumber(min, 1)}
          </span>
          <span
            style={{
              fontSize: "17px",
              fontWeight: 700,
              marginLeft: "5px",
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
          flex: 1.18,
          backgroundColor: "#ffffff",
          border: `2px solid ${avgBorderColor}`,
          borderRadius: "22px",
          padding: "22px 14px",
          boxShadow: "0 10px 24px rgba(15, 23, 42, 0.07)",
        }}
      >
        <div
          style={{
            fontSize: "15px",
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
            marginTop: "6px",
            color: valColorAvg,
          }}
        >
          <span
            style={{
              fontSize: `${avgFontSize}px`,
              fontWeight: 800,
              lineHeight: 1,
            }}
          >
            {formatInfographicNumber(avg, 1)}
          </span>
          <span
            style={{
              fontSize: "20px",
              fontWeight: 700,
              marginLeft: "6px",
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
          backgroundColor: "rgba(255, 255, 255, 0.78)",
          border: "1px solid rgba(255, 255, 255, 0.96)",
          borderRadius: "20px",
          padding: "18px 12px",
        }}
      >
        <div
          style={{
            fontSize: "15px",
            fontWeight: 800,
            letterSpacing: "0.12em",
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
            marginTop: "8px",
            color: valColorMax,
          }}
        >
          <span
            style={{
              fontSize: `${sideFontSize}px`,
              fontWeight: 800,
              lineHeight: 1,
            }}
          >
            {formatInfographicNumber(max, 1)}
          </span>
          <span
            style={{
              fontSize: "17px",
              fontWeight: 700,
              marginLeft: "5px",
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

export interface DailyWeatherInfographicTemplateProps {
  payload: DailyInfographicImagePayload;
  logoSrc: string | null;
  fontFamily?: string;
  id?: string;
}

export function DailyWeatherInfographicTemplate({
  payload,
  logoSrc,
  fontFamily = "PlusJakartaSans, sans-serif",
  id,
}: DailyWeatherInfographicTemplateProps) {
  const rainStyle = getRainfallCardStyle(payload.rainfallTot);
  const windowLabel = getObservationWindowLabel(payload.observationMode);
  const isDataUri = Boolean(logoSrc && logoSrc.startsWith("data:"));

  return (
    <div
      id={id}
      style={{
        display: "flex",
        flexDirection: "column",
        width: `${DAILY_INFOGRAPHIC_WIDTH}px`,
        height: `${DAILY_INFOGRAPHIC_HEIGHT}px`,
        boxSizing: "border-box",
        backgroundColor: "#ffffff",
        color: "#1e293b",
        fontFamily,
      }}
    >
      {/* Subtle Top Edge Accent Bar */}
      <div
        style={{
          width: "100%",
          height: "8px",
          backgroundImage:
            "linear-gradient(90deg, #fb923c 0%, #38bdf8 50%, #3b82f6 100%)",
        }}
      />

      {/* Main Canvas Inner Wrapper */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          flex: 1,
          width: "100%",
          boxSizing: "border-box",
          padding: "48px 66px 46px 66px",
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
            {logoSrc ? (
              <img
                src={logoSrc}
                alt="Logo Jerukagung Meteorologi"
                crossOrigin={isDataUri ? undefined : "anonymous"}
                width={70}
                height={70}
                style={{
                  width: "70px",
                  height: "70px",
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
                  fontSize: "35px",
                  fontWeight: 800,
                  letterSpacing: "0.11em",
                  color: "#0f172a",
                  textTransform: "uppercase",
                  lineHeight: 1.05,
                }}
              >
                JERUKAGUNG METEOROLOGI
              </div>
              <div
                style={{
                  fontSize: "15px",
                  fontWeight: 700,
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
              width: "120px",
              height: "5px",
              borderRadius: "9999px",
              backgroundImage:
                "linear-gradient(90deg, #fb923c, #38bdf8, #3b82f6)",
              marginTop: "24px",
              marginBottom: "20px",
            }}
          />

          <div
            style={{
              fontSize: "20px",
              fontWeight: 700,
              letterSpacing: "0.22em",
              color: "#64748b",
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
              marginTop: "8px",
              letterSpacing: "0.01em",
              lineHeight: 1.1,
            }}
          >
            {payload.dateDisplay}
          </div>

          {/* Clean Pill Badge for Observation Window */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              backgroundColor: "#f8fafc",
              border: "1px solid #e2e8f0",
              borderRadius: "9999px",
              padding: "6px 18px",
              fontSize: "16px",
              fontWeight: 600,
              color: "#475569",
              marginTop: "12px",
              letterSpacing: "0.02em",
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
            gap: "20px",
            width: "100%",
          }}
        >
          {/* Temperature Card */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              width: "100%",
              boxSizing: "border-box",
              backgroundImage:
                "linear-gradient(90deg, #fff7ed 0%, #fffbeb 50%, #fff1f2 100%)",
              border: "2px solid #ffedd5",
              borderRadius: "28px",
              padding: "20px 26px 22px 26px",
            }}
          >
            <CardHeader
              icon={
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#f97316"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z" />
                </svg>
              }
              title="TEMPERATURE"
              titleColor="#c2410c"
              delta={formatInfographicDelta(
                payload.temperatureMin,
                payload.temperatureMax,
                "°C",
                1
              )}
              deltaBg="rgba(255, 255, 255, 0.80)"
              deltaColor="#c2410c"
              deltaBorder="#fed7aa"
            />
            <StatRow
              min={payload.temperatureMin}
              avg={payload.temperatureAvg}
              max={payload.temperatureMax}
              unit="°C"
              labelColor="#ea580c"
              valColorMin="#2563eb"
              valColorAvg="#7c2d12"
              valColorMax="#dc2626"
              avgBorderColor="#fed7aa"
              avgFontSize={54}
              sideFontSize={38}
            />
          </div>

          {/* Relative Humidity Card */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              width: "100%",
              boxSizing: "border-box",
              backgroundImage:
                "linear-gradient(90deg, #f0f9ff 0%, #eff6ff 50%, #eef2ff 100%)",
              border: "2px solid #dbeafe",
              borderRadius: "28px",
              padding: "20px 26px 22px 26px",
            }}
          >
            <CardHeader
              icon={
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#0ea5e9"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z" />
                  <path d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97" />
                </svg>
              }
              title="RELATIVE HUMIDITY"
              titleColor="#0369a1"
              delta={formatInfographicDelta(
                payload.humidityMin,
                payload.humidityMax,
                "%",
                1
              )}
              deltaBg="rgba(255, 255, 255, 0.80)"
              deltaColor="#0369a1"
              deltaBorder="#bae6fd"
            />
            <StatRow
              min={payload.humidityMin}
              avg={payload.humidityAvg}
              max={payload.humidityMax}
              unit="%"
              labelColor="#0284c7"
              valColorMin="#b45309"
              valColorAvg="#0c4a6e"
              valColorMax="#047857"
              avgBorderColor="#bae6fd"
              avgFontSize={54}
              sideFontSize={38}
            />
          </div>

          {/* Atmospheric Pressure Card */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              width: "100%",
              boxSizing: "border-box",
              backgroundImage:
                "linear-gradient(90deg, #f8fafc 0%, #faf5ff 50%, #f5f3ff 100%)",
              border: "2px solid #ede9fe",
              borderRadius: "28px",
              padding: "20px 26px 22px 26px",
            }}
          >
            <CardHeader
              icon={
                <svg
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#9333ea"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="m12 14 4-4" />
                  <path d="M3.34 19a10 10 0 1 1 17.32 0" />
                </svg>
              }
              title="ATMOSPHERIC PRESSURE"
              titleColor="#7e22ce"
              delta={formatInfographicDelta(
                payload.pressureMin,
                payload.pressureMax,
                "hPa",
                1
              )}
              deltaBg="rgba(255, 255, 255, 0.80)"
              deltaColor="#7e22ce"
              deltaBorder="#ddd6fe"
            />
            <StatRow
              min={payload.pressureMin}
              avg={payload.pressureAvg}
              max={payload.pressureMax}
              unit="hPa"
              labelColor="#9333ea"
              valColorMin="#475569"
              valColorAvg="#581c87"
              valColorMax="#4f46e5"
              avgBorderColor="#ddd6fe"
              avgFontSize={46}
              sideFontSize={32}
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
              boxSizing: "border-box",
              backgroundImage: rainStyle.gradient,
              borderRadius: "28px",
              padding: "26px 32px",
              color: "#ffffff",
              boxShadow: rainStyle.shadow,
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
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: "66px",
                  height: "66px",
                  borderRadius: "20px",
                  backgroundColor: "rgba(255, 255, 255, 0.14)",
                  border: "1px solid rgba(255, 255, 255, 0.28)",
                }}
              >
                <svg
                  width="36"
                  height="36"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke={rainStyle.iconStroke}
                  strokeWidth="2.2"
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
                  alignItems: "flex-start",
                }}
              >
                <div
                  style={{
                    fontSize: "15px",
                    fontWeight: 700,
                    letterSpacing: "0.14em",
                    textTransform: "uppercase",
                    color: rainStyle.subText,
                  }}
                >
                  DAILY TOTAL RAINFALL
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    backgroundColor: "rgba(255, 255, 255, 0.16)",
                    border: "1px solid rgba(255, 255, 255, 0.24)",
                    borderRadius: "9999px",
                    padding: "4px 14px",
                    fontSize: "19px",
                    fontWeight: 700,
                    color: "#ffffff",
                    marginTop: "8px",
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
              <span
                style={{ fontSize: "62px", fontWeight: 800, lineHeight: 1 }}
              >
                {formatInfographicNumber(payload.rainfallTot, 1)}
              </span>
              <span
                style={{
                  fontSize: "24px",
                  fontWeight: 700,
                  color: rainStyle.unitColor,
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
            borderTop: "2px solid #e2e8f0",
            paddingTop: "20px",
            fontSize: "15px",
            fontWeight: 700,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            color: "#475569",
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
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#0284c7"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
              <circle cx="12" cy="10" r="3" />
            </svg>
            <span>{`STASIUN: ${payload.sensorName} (${payload.sensorId})`}</span>
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              gap: "8px",
              color: "#64748b",
            }}
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="#64748b"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />
              <path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5" />
              <circle cx="12" cy="12" r="2" />
              <path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5" />
              <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19" />
            </svg>
            <span>{`${APP_CONFIG.name} ${APP_CONFIG.version}`}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
