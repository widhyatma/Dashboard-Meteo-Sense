// lib/server/telegramDailyReportImage.tsx
// Server-only TypeScript PNG generator (1080x1350) rendering DailyWeatherInfographicTemplate via next/og ImageResponse.

import fs from "node:fs";
import path from "node:path";
import React from "react";
import { ImageResponse } from "next/og";
import {
  DAILY_INFOGRAPHIC_HEIGHT,
  DAILY_INFOGRAPHIC_WIDTH,
  DailyWeatherInfographicTemplate,
  type DailyInfographicImagePayload,
} from "@/lib/reports/dailyInfographicTemplate";

export type { DailyInfographicImagePayload };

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
    throw new Error(
      "lib/server/telegramDailyReportImage hanya boleh dijalankan di server."
    );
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
      console.warn(
        `[telegramDailyReportImage] Failed loading font weight ${weight}:`,
        err
      );
    }
  }

  cachedFonts = loaded;
  return loaded;
}

export async function renderDailyWeatherInfographicPng(
  payload: DailyInfographicImagePayload
): Promise<Buffer> {
  assertServerSide();

  const logoDataUri = loadLogoDataUri();
  const fonts = loadFonts();

  const response = new ImageResponse(
    (
      <DailyWeatherInfographicTemplate
        payload={payload}
        logoSrc={logoDataUri}
        fontFamily={
          fonts.length > 0 ? "PlusJakartaSans, sans-serif" : "sans-serif"
        }
      />
    ),
    {
      width: DAILY_INFOGRAPHIC_WIDTH,
      height: DAILY_INFOGRAPHIC_HEIGHT,
      fonts: fonts.length > 0 ? fonts : undefined,
    }
  );

  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}
