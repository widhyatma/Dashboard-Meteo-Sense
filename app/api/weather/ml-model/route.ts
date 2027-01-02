// app/api/weather/ml-model/route.ts
import { NextResponse } from "next/server";
import { requireAdminAuth } from "@/lib/server/requireAdminAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type MLNowcastModelId =
  | "xgboost_hurdle"
  | "xgboost_hurdle_pretrain"
  | "lstm_hurdle"
  | "lstm_hurdle_pretrain"
  | "lstm_bayesian";

export interface MLModelTrainRequest {
  action: "train";
  model?: MLNowcastModelId;
  stationId?: string;
}

export type PrecipSourceId =
  | "open_meteo_hourly"
  | "weathernext3_local"
  | "pardig_nrt"
  | "aws_local";

export interface MLModelPredictRequest {
  action: "predict";
  model?: MLNowcastModelId;
  stationId?: string;
  lat?: number;
  lon?: number;
  location_label?: string;
  locationLabel?: string;
  precip_source?: PrecipSourceId;
  precipSource?: PrecipSourceId;
  gap_bridge_mode?: "auto_bridge" | "strict_no_bridge";
  gapBridgeMode?: "auto_bridge" | "strict_no_bridge";
  useLiveStation?: boolean;
  horizonHours?: number;
  features?: {
    temperature?: number;
    humidity?: number;
    pressure?: number;
    wind_speed?: number;
    dew_point?: number;
    vpd?: number;
    apparent_temp?: number;
    temp_change_3h?: number;
    pressure_change_3h?: number;
    rain_accum_3h?: number;
    sin_hour?: number;
    cos_hour?: number;
    sin_month?: number;
    cos_month?: number;
  };
}

export interface MLModelOptimizeRequest {
  action: "optimize";
  stationId?: string;
  nTrials?: number;
  horizonHours?: number;
}

export type MLModelRequestPayload =
  | MLModelTrainRequest
  | MLModelPredictRequest
  | MLModelOptimizeRequest;

const INTENSITY_CLASSES = [
  "Nihil / Berawan (<0,5 mm/jam)",
  "Hujan Ringan (0,5 – 5 mm/jam)",
  "Hujan Sedang (5 – 20 mm/jam)",
  "Hujan Lebat (>20 mm/jam)",
];

const FEATURE_NAMES = [
  "humidity",
  "pressure_change_3h",
  "rain_accum_3h",
  "dew_point",
  "temperature",
  "dewpoint_depression",
  "wind_speed",
  "temp_change_3h",
  "sin_hour_wib",
  "cos_hour_wib",
];

function resolvePythonMlBaseUrl(): string | null {
  const explicit = process.env.PYTHON_ML_SERVICE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");
  return null;
}

export async function GET() {
  const pythonServiceUrl = resolvePythonMlBaseUrl();
  let pythonBackendOnline = false;
  let pythonModels: any[] = [];
  let precipSources: any[] = [];
  let locationPresets: any[] = [];

  if (pythonServiceUrl) {
    try {
      const res = await fetch(`${pythonServiceUrl}/models`, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const data = await res.json();
        pythonBackendOnline = true;
        pythonModels = data?.models || [];
        precipSources = data?.precipSources || [];
        locationPresets = data?.locationPresets || [];
      }
    } catch {
      pythonBackendOnline = false;
    }
  }

  return NextResponse.json({
    status: pythonBackendOnline ? "online" : "unavailable",
    service: "Layanan Inferensi & Evaluasi Nowcasting",
    supportedModels: [
      "xgboost_hurdle",
      "xgboost_hurdle_pretrain",
      "lstm_hurdle",
      "lstm_hurdle_pretrain",
      "lstm_bayesian",
    ],
    supportedActions: ["train", "predict", "optimize"],
    features: FEATURE_NAMES,
    classes: INTENSITY_CLASSES,
    pythonEndpointConfigured: Boolean(pythonServiceUrl),
    pythonBackendOnline,
    pythonModels,
    precipSources,
    locationPresets,
  });
}

export async function POST(request: Request) {
  const authResult = await requireAdminAuth(request, {
    forbiddenMessage: "Hanya Admin yang diizinkan menjalankan inferensi atau optimasi model ML.",
  });
  if (!authResult.ok) {
    return authResult.response;
  }

  try {
    const body = (await request.json()) as MLModelRequestPayload;
    const action = body?.action;

    if (!action || !["train", "predict", "optimize"].includes(action)) {
      return NextResponse.json(
        {
          status: "invalid_parameter",
          error: "Parameter 'action' wajib bernilai 'train', 'predict', atau 'optimize'.",
        },
        { status: 400 }
      );
    }

    const pythonServiceUrl = resolvePythonMlBaseUrl();
    if (!pythonServiceUrl) {
      return NextResponse.json(
        {
          status: "unavailable",
          evaluationStatus: "unavailable",
          engineSource: "unavailable",
          accuracy: null,
          bestLossRmse: null,
          skillScore: null,
          metrics: null,
          error:
            "Layanan inferensi dan evaluasi model belum dikonfigurasi. Tidak ada metrik simulasi yang dihasilkan.",
        },
        { status: 503 }
      );
    }

    try {
      const pyRes = await fetch(`${pythonServiceUrl}/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(25000),
      });

      const pyData = await pyRes.json().catch(() => null);
      if (pyRes.status === 422 && pyData) {
        return NextResponse.json(pyData, { status: 422 });
      }
      if (!pyRes.ok || !pyData) {
        return NextResponse.json(
          {
            status: "unavailable",
            evaluationStatus: "unavailable",
            engineSource: "unavailable",
            accuracy: null,
            bestLossRmse: null,
            skillScore: null,
            metrics: null,
            error: pyData?.error || "Layanan inferensi model mengembalikan galat.",
          },
          { status: pyRes.status >= 400 && pyRes.status < 500 ? pyRes.status : 503 }
        );
      }

      return NextResponse.json({
        ...pyData,
        engineSource: pyData.engineSource || "python_real_model",
      });
    } catch {
      return NextResponse.json(
        {
          status: "unavailable",
          evaluationStatus: "unavailable",
          engineSource: "unavailable",
          accuracy: null,
          bestLossRmse: null,
          skillScore: null,
          metrics: null,
          error:
            "Layanan inferensi model sedang tidak merespons. Periksa koneksi layanan analitik lalu coba lagi.",
        },
        { status: 503 }
      );
    }
  } catch {
    return NextResponse.json(
      {
        status: "invalid_parameter",
        error: "Format permintaan JSON tidak valid.",
      },
      { status: 400 }
    );
  }
}
