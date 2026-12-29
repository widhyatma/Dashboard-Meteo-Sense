// app/api/weather/daily-report/image/route.ts
// Stateless Node.js API route rendering the canonical 1080x1350 Daily Weather Report PNG via next/og ImageResponse.

import { NextResponse } from "next/server";
import { z } from "zod";
import { isReanalysisNode } from "@/lib/nodeRole";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";
import {
  getDailyRainfallCategory,
  type DailyInfographicImagePayload,
} from "@/lib/reports/dailyInfographicTemplate";
import { renderDailyWeatherInfographicPng } from "@/lib/server/telegramDailyReportImage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const nullableFiniteMetric = (min: number, max: number) =>
  z.number().finite().min(min).max(max).nullable();

const dailyInfographicPayloadSchema = z.object({
  sensorId: z.string().trim().min(1).max(40),
  sensorName: z.string().trim().min(1).max(100),
  dateDisplay: z.string().trim().min(1).max(60),
  observationMode: z.enum(["utc", "calendar"]),
  temperatureMin: nullableFiniteMetric(-50, 80),
  temperatureAvg: nullableFiniteMetric(-50, 80),
  temperatureMax: nullableFiniteMetric(-50, 80),
  humidityMin: nullableFiniteMetric(0, 100),
  humidityAvg: nullableFiniteMetric(0, 100),
  humidityMax: nullableFiniteMetric(0, 100),
  pressureMin: nullableFiniteMetric(700, 1200),
  pressureAvg: nullableFiniteMetric(700, 1200),
  pressureMax: nullableFiniteMetric(700, 1200),
  rainfallTot: z.number().finite().min(0).max(2000),
  rainfallCategory: z.string().trim().min(1).max(60).optional(),
});

export async function POST(request: Request) {
  const authResult = await requireAdminAuth(request, {
    forbiddenMessage: "Hanya Admin yang diizinkan merender infografis laporan harian.",
  });
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json(
        { ok: false, error: "Payload JSON tidak valid." },
        { status: 400 }
      );
    }

    const parsed = dailyInfographicPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: "Parameter infografis harian tidak valid.",
          issues: parsed.error.issues.map((issue) => ({
            path: issue.path.join("."),
            message: issue.message,
          })),
        },
        { status: 400 }
      );
    }

    if (isReanalysisNode(parsed.data.sensorId)) {
      return NextResponse.json(
        {
          ok: false,
          error: "Node reanalisis tidak diperbolehkan untuk laporan stasiun fisik.",
        },
        { status: 400 }
      );
    }

    const payload: DailyInfographicImagePayload = {
      ...parsed.data,
      rainfallCategory:
        parsed.data.rainfallCategory ||
        getDailyRainfallCategory(parsed.data.rainfallTot),
    };

    const pngBuffer = await renderDailyWeatherInfographicPng(payload);

    return new Response(new Uint8Array(pngBuffer), {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Content-Length": String(pngBuffer.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[POST /api/weather/daily-report/image] Render error:", error);
    return NextResponse.json(
      { ok: false, error: "Gagal merender gambar infografis laporan harian." },
      { status: 500 }
    );
  }
}
