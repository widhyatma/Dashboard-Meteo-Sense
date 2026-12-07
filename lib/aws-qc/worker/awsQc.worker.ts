import { runChunkedAwsQcPipeline } from "../pipeline";
import { buildChunkCacheKey, getCachedChunk, setCachedChunk } from "../chunkCache";
import {
  AwsQcConfig,
  AwsQcPipelineResult,
  AwsQcReferenceInput,
  AwsRawRecord,
} from "../types";

export interface AwsQcWorkerRequest {
  requestId: number;
  rawRecords: AwsRawRecord[];
  refInput: AwsQcReferenceInput;
  config: AwsQcConfig;
  chunkDays?: number;
  useCache?: boolean;
}

export type AwsQcWorkerMessage =
  | { type: "progress"; requestId: number; pct: number; label: string }
  | { type: "result"; requestId: number; result: AwsQcPipelineResult; fromCache: boolean }
  | { type: "error"; requestId: number; error: string };

const workerScope = self as unknown as {
  onmessage: ((ev: MessageEvent<AwsQcWorkerRequest>) => void) | null;
  postMessage: (msg: AwsQcWorkerMessage) => void;
};

workerScope.onmessage = async (event: MessageEvent<AwsQcWorkerRequest>) => {
  const { requestId, rawRecords, refInput, config, chunkDays = 7, useCache = true } = event.data;
  try {
    const startMs = rawRecords.length > 0 ? rawRecords[0].timestampMs : 0;
    const endMs = rawRecords.length > 0 ? rawRecords[rawRecords.length - 1].timestampMs : 0;
    const cfgSig = `${config.elevationM ?? 25}_${config.thetaHighC ?? 0.8}_${config.thetaLowC ?? "auto"}_${config.pressureDriftThresholdHpa ?? 0.6}_${refInput.neighborRecords?.length ?? 0}_${refInput.era5Records?.length ?? 0}`;
    const cacheKey = buildChunkCacheKey(
      config.stationId || "aws",
      startMs,
      endMs,
      rawRecords.length,
      cfgSig
    );

    if (useCache && rawRecords.length > 0) {
      const cached = await getCachedChunk<AwsQcPipelineResult>(cacheKey);
      if (cached) {
        workerScope.postMessage({
          type: "progress",
          requestId,
          pct: 100,
          label: "Memuat dari cache lokal",
        });
        workerScope.postMessage({
          type: "result",
          requestId,
          result: cached,
          fromCache: true,
        });
        return;
      }
    }

    const result = runChunkedAwsQcPipeline(rawRecords, refInput, config, {
      chunkDays,
      onProgress: (pct, label) => {
        workerScope.postMessage({ type: "progress", requestId, pct, label });
      },
    });

    if (useCache && rawRecords.length > 0) {
      const isHistorical = Date.now() - endMs > 7 * 86400_000;
      await setCachedChunk(cacheKey, result, isHistorical ? 24 * 3600_000 : 15 * 60_000);
    }

    workerScope.postMessage({
      type: "result",
      requestId,
      result,
      fromCache: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    workerScope.postMessage({ type: "error", requestId, error: message });
  }
};
