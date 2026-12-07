import { runChunkedAwsQcPipeline } from "../pipeline";
import {
  AwsQcConfig,
  AwsQcPipelineResult,
  AwsQcReferenceInput,
  AwsRawRecord,
} from "../types";
import type { AwsQcWorkerMessage, AwsQcWorkerRequest } from "./awsQc.worker";

let sharedWorker: Worker | null = null;
let nextRequestId = 1;

interface PendingJob {
  resolve: (out: { result: AwsQcPipelineResult; fromCache: boolean; usedWorker: boolean }) => void;
  reject: (err: Error) => void;
  onProgress?: (pct: number, label: string) => void;
}

const pendingJobs = new Map<number, PendingJob>();

function getOrCreateWorker(): Worker | null {
  if (typeof window === "undefined" || typeof Worker === "undefined") {
    return null;
  }
  if (sharedWorker) return sharedWorker;
  try {
    const worker = new Worker(new URL("./awsQc.worker.ts", import.meta.url));
    worker.onmessage = (ev: MessageEvent<AwsQcWorkerMessage>) => {
      const msg = ev.data;
      const job = pendingJobs.get(msg.requestId);
      if (!job) return;
      if (msg.type === "progress") {
        job.onProgress?.(msg.pct, msg.label);
      } else if (msg.type === "result") {
        pendingJobs.delete(msg.requestId);
        job.resolve({ result: msg.result, fromCache: msg.fromCache, usedWorker: true });
      } else if (msg.type === "error") {
        pendingJobs.delete(msg.requestId);
        job.reject(new Error(msg.error));
      }
    };
    worker.onerror = (err) => {
      const message = err?.message || "Web Worker execution error";
      Array.from(pendingJobs.entries()).forEach(([id, job]) => {
        pendingJobs.delete(id);
        job.reject(new Error(message));
      });
      sharedWorker = null;
    };
    sharedWorker = worker;
    return sharedWorker;
  } catch {
    return null;
  }
}

export interface RunWorkerQcOptions {
  chunkDays?: number;
  useCache?: boolean;
  onProgress?: (pct: number, label: string) => void;
}

/**
 * Runs AWS QC pipeline inside a dedicated Web Worker (with IndexedDB chunk cache)
 * and falls back transparently to synchronous execution in non-Worker environments.
 */
export async function runAwsQcInWorker(
  rawRecords: AwsRawRecord[],
  refInput: AwsQcReferenceInput,
  config: AwsQcConfig,
  options: RunWorkerQcOptions = {}
): Promise<{ result: AwsQcPipelineResult; fromCache: boolean; usedWorker: boolean }> {
  const worker = getOrCreateWorker();
  if (!worker) {
    const result = runChunkedAwsQcPipeline(rawRecords, refInput, config, {
      chunkDays: options.chunkDays ?? 7,
      onProgress: options.onProgress,
    });
    return { result, fromCache: false, usedWorker: false };
  }

  const requestId = nextRequestId++;
  const payload: AwsQcWorkerRequest = {
    requestId,
    rawRecords,
    refInput,
    config,
    chunkDays: options.chunkDays ?? 7,
    useCache: options.useCache ?? true,
  };

  return new Promise((resolve, reject) => {
    pendingJobs.set(requestId, {
      resolve,
      reject,
      onProgress: options.onProgress,
    });
    worker.postMessage(payload);
  });
}

export function disposeAwsQcWorker(): void {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
  pendingJobs.clear();
}
