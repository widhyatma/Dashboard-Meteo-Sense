"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, ExternalLink, RefreshCw } from "lucide-react";

const SWAGGER_VERSION = "5.18.2";
const SWAGGER_CSS_URL = `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_VERSION}/swagger-ui.css`;
const SWAGGER_JS_URL = `https://cdn.jsdelivr.net/npm/swagger-ui-dist@${SWAGGER_VERSION}/swagger-ui-bundle.js`;
const DEFAULT_SPEC_URL = "https://apimeteo.jeris.web.id/doc/openapi.json";

declare global {
  interface Window {
    SwaggerUIBundle?: (config: Record<string, unknown>) => unknown;
  }
}

interface SwaggerApiDocsProps {
  specUrl?: string;
}

function ensureSwaggerCss(): void {
  if (document.getElementById("swagger-ui-dist-css")) return;
  const link = document.createElement("link");
  link.id = "swagger-ui-dist-css";
  link.rel = "stylesheet";
  link.href = SWAGGER_CSS_URL;
  link.crossOrigin = "anonymous";
  document.head.appendChild(link);
}

function loadSwaggerBundle(): Promise<void> {
  if (typeof window !== "undefined" && typeof window.SwaggerUIBundle === "function") {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const existing = document.getElementById("swagger-ui-dist-js") as HTMLScriptElement | null;
    if (existing) {
      if (typeof window.SwaggerUIBundle === "function") {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Gagal memuat skrip Swagger UI.")), {
        once: true,
      });
      return;
    }

    const script = document.createElement("script");
    script.id = "swagger-ui-dist-js";
    script.src = SWAGGER_JS_URL;
    script.async = true;
    script.crossOrigin = "anonymous";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Gagal memuat bundle Swagger UI dari CDN."));
    document.body.appendChild(script);
  });
}

export default function SwaggerApiDocs({ specUrl = DEFAULT_SPEC_URL }: SwaggerApiDocsProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus("loading");
    setErrorMsg("");

    ensureSwaggerCss();

    loadSwaggerBundle()
      .then(() => {
        if (cancelled) return;
        const container = containerRef.current;
        if (!container || typeof window.SwaggerUIBundle !== "function") {
          throw new Error("SwaggerUIBundle tidak tersedia.");
        }

        container.innerHTML = "";
        window.SwaggerUIBundle({
          url: specUrl,
          domNode: container,
          deepLinking: true,
          docExpansion: "list",
          defaultModelsExpandDepth: 1,
          displayRequestDuration: true,
          filter: true,
          tryItOutEnabled: true,
          persistAuthorization: false,
          syntaxHighlight: {
            activate: true,
            theme: "agate",
          },
          onComplete: () => {
            if (!cancelled) setStatus("ready");
          },
          onFailure: () => {
            if (!cancelled) {
              setStatus("error");
              setErrorMsg("Gagal mengambil spesifikasi OpenAPI dari apimeteo.jeris.web.id.");
            }
          },
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus("error");
        setErrorMsg(err instanceof Error ? err.message : "Gagal menginisialisasi Swagger UI.");
      });

    return () => {
      cancelled = true;
    };
  }, [specUrl, reloadNonce]);

  return (
    <div className="swagger-meteo-shell rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 px-2.5 py-0.5 font-medium">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            OpenAPI 3.1.0
          </span>
          <code className="rounded bg-slate-200/70 dark:bg-slate-800 px-2 py-0.5 text-slate-800 dark:text-slate-200">
            https://apimeteo.jeris.web.id
          </code>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={specUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            openapi.json
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Muat Ulang
          </button>
        </div>
      </div>

      {status === "loading" && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500 dark:text-slate-400">
          <RefreshCw className="h-4 w-4 animate-spin" />
          Memuat Swagger UI &amp; spesifikasi OpenAPI...
        </div>
      )}

      {status === "error" && (
        <div className="m-6 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-4 text-sm text-rose-800 dark:text-rose-200">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Tidak dapat menampilkan Swagger UI</p>
              <p className="mt-1 text-xs opacity-90">{errorMsg}</p>
              <p className="mt-2 text-xs">
                Anda tetap dapat mengakses spesifikasi mentah di{" "}
                <a
                  href={specUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-medium"
                >
                  {specUrl}
                </a>
                .
              </p>
            </div>
          </div>
        </div>
      )}

      <div
        ref={containerRef}
        className={`p-2 sm:p-4 ${status === "error" ? "hidden" : ""}`}
      />

      <style jsx global>{`
        .swagger-meteo-shell .swagger-ui .topbar {
          display: none;
        }
        .swagger-meteo-shell .swagger-ui .info {
          margin: 16px 0 20px;
        }
        .swagger-meteo-shell .swagger-ui .scheme-container {
          box-shadow: none;
          border-top: 1px solid #e2e8f0;
          border-bottom: 1px solid #e2e8f0;
          background: #f8fafc;
          padding: 16px 0;
        }

        /* Dark mode overrides for Swagger UI 5.x */
        .dark .swagger-meteo-shell .swagger-ui,
        .dark .swagger-meteo-shell .swagger-ui .info .title,
        .dark .swagger-meteo-shell .swagger-ui .info p,
        .dark .swagger-meteo-shell .swagger-ui .info li,
        .dark .swagger-meteo-shell .swagger-ui .opblock-tag,
        .dark .swagger-meteo-shell .swagger-ui .opblock-tag small,
        .dark .swagger-meteo-shell .swagger-ui .opblock .opblock-summary-path,
        .dark .swagger-meteo-shell .swagger-ui .opblock .opblock-summary-description,
        .dark .swagger-meteo-shell .swagger-ui .opblock-description-wrapper p,
        .dark .swagger-meteo-shell .swagger-ui .responses-inner h4,
        .dark .swagger-meteo-shell .swagger-ui .responses-inner h5,
        .dark .swagger-meteo-shell .swagger-ui table thead tr th,
        .dark .swagger-meteo-shell .swagger-ui table thead tr td,
        .dark .swagger-meteo-shell .swagger-ui .parameter__name,
        .dark .swagger-meteo-shell .swagger-ui .parameter__type,
        .dark .swagger-meteo-shell .swagger-ui .response-col_status,
        .dark .swagger-meteo-shell .swagger-ui .response-col_description,
        .dark .swagger-meteo-shell .swagger-ui .response-col_links,
        .dark .swagger-meteo-shell .swagger-ui .tab li,
        .dark .swagger-meteo-shell .swagger-ui .model-title,
        .dark .swagger-meteo-shell .swagger-ui .model,
        .dark .swagger-meteo-shell .swagger-ui section.models h4,
        .dark .swagger-meteo-shell .swagger-ui .prop-type,
        .dark .swagger-meteo-shell .swagger-ui label,
        .dark .swagger-meteo-shell .swagger-ui .servers-title {
          color: #e2e8f0;
        }
        .dark .swagger-meteo-shell .swagger-ui .info a,
        .dark .swagger-meteo-shell .swagger-ui a.nostyle {
          color: #38bdf8;
        }
        .dark .swagger-meteo-shell .swagger-ui .scheme-container {
          background: #0f172a;
          border-color: #1e293b;
        }
        .dark .swagger-meteo-shell .swagger-ui .opblock-tag {
          border-bottom-color: #1e293b;
        }
        .dark .swagger-meteo-shell .swagger-ui .opblock-tag:hover {
          background: rgba(30, 41, 59, 0.5);
        }
        .dark .swagger-meteo-shell .swagger-ui .opblock .opblock-section-header {
          background: #0f172a;
          box-shadow: none;
          border-bottom: 1px solid #1e293b;
        }
        .dark .swagger-meteo-shell .swagger-ui .opblock .opblock-section-header h4 {
          color: #e2e8f0;
        }
        .dark .swagger-meteo-shell .swagger-ui section.models {
          border-color: #1e293b;
        }
        .dark .swagger-meteo-shell .swagger-ui section.models .model-container {
          background: #0f172a;
          border-color: #1e293b;
        }
        .dark .swagger-meteo-shell .swagger-ui .filter .operation-filter-input,
        .dark .swagger-meteo-shell .swagger-ui input[type="text"],
        .dark .swagger-meteo-shell .swagger-ui input[type="password"],
        .dark .swagger-meteo-shell .swagger-ui textarea,
        .dark .swagger-meteo-shell .swagger-ui select {
          background: #0f172a;
          color: #f8fafc;
          border-color: #334155;
        }
        .dark .swagger-meteo-shell .swagger-ui .btn {
          color: #e2e8f0;
          border-color: #475569;
          background: #1e293b;
        }
        .dark .swagger-meteo-shell .swagger-ui .btn.authorize {
          color: #6ee7b7;
          border-color: #10b981;
          background: rgba(16, 185, 129, 0.12);
        }
        .dark .swagger-meteo-shell .swagger-ui .btn.authorize svg {
          fill: #6ee7b7;
        }
        .dark .swagger-meteo-shell .swagger-ui .btn.execute {
          background: #0284c7;
          border-color: #38bdf8;
          color: #ffffff;
        }
        .dark .swagger-meteo-shell .swagger-ui .dialog-ux .modal-ux {
          background: #0f172a;
          border-color: #334155;
        }
        .dark .swagger-meteo-shell .swagger-ui .dialog-ux .modal-ux-header {
          border-bottom-color: #1e293b;
        }
        .dark .swagger-meteo-shell .swagger-ui .dialog-ux .modal-ux-header h3,
        .dark .swagger-meteo-shell .swagger-ui .dialog-ux .modal-ux-content h4,
        .dark .swagger-meteo-shell .swagger-ui .dialog-ux .modal-ux-content p {
          color: #e2e8f0;
        }
        .dark .swagger-meteo-shell .swagger-ui .arrow,
        .dark .swagger-meteo-shell .swagger-ui .expand-operation svg,
        .dark .swagger-meteo-shell .swagger-ui .model-toggle::after {
          fill: #94a3b8;
        }
        .dark .swagger-meteo-shell .swagger-ui .opblock-body pre.microlight {
          background: #020617 !important;
          color: #e2e8f0 !important;
          border: 1px solid #1e293b;
        }
      `}</style>
    </div>
  );
}
