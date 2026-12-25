"use client";

import React from "react";

export interface PrintChartSeries {
  name: string;
  color: string;
  values: Array<number | null | undefined>;
  dashed?: boolean;
  strokeWidth?: number;
  fillArea?: boolean;
}

/**
 * Crisp static SVG Multi-Series Line Chart dedicated to A4 printed reports.
 * Zero ECharts animation delay, zero dataZoom scrollbars, 100% immune to Dark Mode.
 */
export function PrintLineChart({
  title,
  unit,
  labels,
  series,
  width = 450,
  height = 175,
  yMinOverride,
  yMaxOverride,
  accentBg = "#f8fafc",
  accentTitle = "#0f172a",
  decimals = 1,
}: {
  title: string;
  unit: string;
  labels: string[];
  series: PrintChartSeries[];
  width?: number;
  height?: number;
  yMinOverride?: number;
  yMaxOverride?: number;
  accentBg?: string;
  accentTitle?: string;
  decimals?: number;
}) {
  const allVals = series
    .flatMap((s) => s.values)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));

  let minVal = yMinOverride ?? (allVals.length > 0 ? Math.min(...allVals) : 0);
  let maxVal = yMaxOverride ?? (allVals.length > 0 ? Math.max(...allVals) : 10);

  if (maxVal <= minVal) {
    maxVal = minVal + 1;
  } else if (yMinOverride === undefined && yMaxOverride === undefined) {
    const pad = (maxVal - minVal) * 0.12;
    minVal = minVal - pad;
    maxVal = maxVal + pad;
  }

  const padLeft = 40;
  const padRight = 14;
  const padTop = 10;
  const padBottom = 22;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = maxVal - t * (maxVal - minVal);
    const y = padTop + t * plotH;
    return { val, y };
  });

  const n = Math.max(1, labels.length);
  const xAt = (idx: number) => (n <= 1 ? padLeft + plotW / 2 : padLeft + (idx / (n - 1)) * plotW);
  const yAt = (v: number) => {
    const clamped = Math.max(minVal, Math.min(maxVal, v));
    return padTop + ((maxVal - clamped) / (maxVal - minVal)) * plotH;
  };

  // Pick evenly spaced X-axis ticks (max 7 labels)
  const maxXTicks = Math.min(n, 7);
  const xTickIndices: number[] = [];
  if (n <= maxXTicks) {
    for (let i = 0; i < n; i++) xTickIndices.push(i);
  } else {
    for (let i = 0; i < maxXTicks; i++) {
      xTickIndices.push(Math.round((i * (n - 1)) / (maxXTicks - 1)));
    }
  }

  return (
    <div
      className="border border-slate-200 rounded-lg overflow-hidden bg-white flex flex-col"
      style={{ backgroundColor: "#ffffff" }}
    >
      <div
        className="px-3 py-1.5 border-b border-slate-200 flex items-center justify-between gap-2"
        style={{ backgroundColor: accentBg }}
      >
        <span className="text-[11px] font-extrabold tracking-tight" style={{ color: accentTitle }}>
          {title} ({unit})
        </span>
        <div className="flex items-center gap-2.5 flex-wrap justify-end">
          {series.map((s) => (
            <span key={s.name} className="inline-flex items-center gap-1 text-[9.5px] font-semibold text-slate-600">
              <span
                className="inline-block w-2.5 h-0.5 rounded-full"
                style={{
                  backgroundColor: s.color,
                  borderTop: s.dashed ? `2px dashed ${s.color}` : undefined,
                }}
              />
              {s.name}
            </span>
          ))}
        </div>
      </div>

      <div className="px-1.5 pt-1.5 pb-1 bg-white">
        {allVals.length === 0 ? (
          <div
            className="flex items-center justify-center text-[11px] text-slate-400"
            style={{ height: `${height}px` }}
          >
            Tidak ada data numerik untuk ditampilkan
          </div>
        ) : (
          <svg
            viewBox={`0 0 ${width} ${height}`}
            width="100%"
            height={height}
            className="block overflow-visible"
          >
            {/* Horizontal Grid Lines + Y Labels */}
            {yTicks.map((tick, i) => (
              <g key={i}>
                <line
                  x1={padLeft}
                  y1={tick.y}
                  x2={width - padRight}
                  y2={tick.y}
                  stroke={i === yTicks.length - 1 ? "#cbd5e1" : "#e2e8f0"}
                  strokeWidth={i === yTicks.length - 1 ? 1 : 0.75}
                  strokeDasharray={i === yTicks.length - 1 ? undefined : "3 3"}
                />
                <text
                  x={padLeft - 5}
                  y={tick.y + 3}
                  textAnchor="end"
                  fontSize="9"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fill="#64748b"
                >
                  {tick.val.toFixed(decimals)}
                </text>
              </g>
            ))}

            {/* X-axis tick labels */}
            {xTickIndices.map((idx) => (
              <text
                key={idx}
                x={xAt(idx)}
                y={height - 5}
                textAnchor={idx === 0 ? "start" : idx === n - 1 ? "end" : "middle"}
                fontSize="8.5"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fill="#64748b"
              >
                {labels[idx]}
              </text>
            ))}

            {/* Series Paths */}
            {series.map((s) => {
              const segments: Array<Array<{ x: number; y: number }>> = [];
              let current: Array<{ x: number; y: number }> = [];
              s.values.forEach((v, idx) => {
                if (typeof v === "number" && Number.isFinite(v)) {
                  current.push({ x: xAt(idx), y: yAt(v) });
                } else if (current.length > 0) {
                  segments.push(current);
                  current = [];
                }
              });
              if (current.length > 0) segments.push(current);

              return (
                <g key={s.name}>
                  {segments.map((seg, segIdx) => {
                    const lineD = seg.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
                    const areaD =
                      s.fillArea && seg.length > 1
                        ? `${lineD} L${seg[seg.length - 1].x.toFixed(1)},${(padTop + plotH).toFixed(1)} L${seg[0].x.toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
                        : null;

                    return (
                      <g key={segIdx}>
                        {areaD && <path d={areaD} fill={s.color} fillOpacity={0.09} />}
                        <path
                          d={lineD}
                          fill="none"
                          stroke={s.color}
                          strokeWidth={s.strokeWidth ?? 1.8}
                          strokeDasharray={s.dashed ? "4 3" : undefined}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                        {n <= 15 &&
                          seg.map((p, ptIdx) => (
                            <circle key={ptIdx} cx={p.x} cy={p.y} r={2.3} fill={s.color} stroke="#ffffff" strokeWidth={0.8} />
                          ))}
                      </g>
                    );
                  })}
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </div>
  );
}

/**
 * Crisp static SVG Bar / Combo Rainfall Chart (daily bars + optional cumulative line).
 */
export function PrintRainBarChart({
  title,
  labels,
  values,
  showCumulative = false,
  width = 450,
  height = 175,
  barColor = "#0284c7",
  cumColor = "#7c3aed",
  accentBg = "#f0f9ff",
  accentTitle = "#0369a1",
}: {
  title: string;
  labels: string[];
  values: number[];
  showCumulative?: boolean;
  width?: number;
  height?: number;
  barColor?: string;
  cumColor?: string;
  accentBg?: string;
  accentTitle?: string;
}) {
  const safeVals = values.map((v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0));
  const maxBar = Math.max(1, ...safeVals);
  const yBarMax = maxBar <= 5 ? Math.ceil(maxBar) : Math.ceil((maxBar * 1.15) / 5) * 5;

  const cumVals: number[] = [];
  let running = 0;
  for (const v of safeVals) {
    running += v;
    cumVals.push(Number(running.toFixed(2)));
  }
  const maxCum = Math.max(1, ...cumVals);
  const yCumMax = maxCum <= 10 ? Math.ceil(maxCum) : Math.ceil((maxCum * 1.1) / 10) * 10;

  const padLeft = 36;
  const padRight = showCumulative ? 40 : 12;
  const padTop = 10;
  const padBottom = 22;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const n = Math.max(1, labels.length);
  const slotW = plotW / n;
  const barW = Math.max(3, Math.min(22, slotW * 0.66));

  const yTicks = [0, 0.25, 0.5, 0.75, 1];
  const maxXTicks = Math.min(n, 8);
  const xTickIndices: number[] = [];
  if (n <= maxXTicks) {
    for (let i = 0; i < n; i++) xTickIndices.push(i);
  } else {
    for (let i = 0; i < maxXTicks; i++) {
      xTickIndices.push(Math.round((i * (n - 1)) / (maxXTicks - 1)));
    }
  }

  const cumLineD =
    showCumulative && cumVals.length > 0
      ? cumVals
          .map((v, idx) => {
            const cx = padLeft + idx * slotW + slotW / 2;
            const cy = padTop + ((yCumMax - v) / yCumMax) * plotH;
            return `${idx === 0 ? "M" : "L"}${cx.toFixed(1)},${cy.toFixed(1)}`;
          })
          .join(" ")
      : "";

  return (
    <div
      className="border border-slate-200 rounded-lg overflow-hidden bg-white flex flex-col"
      style={{ backgroundColor: "#ffffff" }}
    >
      <div
        className="px-3 py-1.5 border-b border-slate-200 flex items-center justify-between gap-2"
        style={{ backgroundColor: accentBg }}
      >
        <span className="text-[11px] font-extrabold tracking-tight" style={{ color: accentTitle }}>
          {title} (mm)
        </span>
        <div className="flex items-center gap-2.5">
          <span className="inline-flex items-center gap-1 text-[9.5px] font-semibold text-slate-600">
            <span className="inline-block w-2.5 h-2 rounded-[1px]" style={{ backgroundColor: barColor }} />
            Hujan
          </span>
          {showCumulative && (
            <span className="inline-flex items-center gap-1 text-[9.5px] font-semibold text-slate-600">
              <span className="inline-block w-2.5 h-0.5 rounded-full" style={{ backgroundColor: cumColor }} />
              Akumulasi
            </span>
          )}
        </div>
      </div>

      <div className="px-1.5 pt-1.5 pb-1 bg-white">
        <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height} className="block overflow-visible">
          {yTicks.map((t, idx) => {
            const y = padTop + t * plotH;
            const leftVal = yBarMax * (1 - t);
            const rightVal = yCumMax * (1 - t);
            return (
              <g key={idx}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke={idx === yTicks.length - 1 ? "#cbd5e1" : "#e2e8f0"}
                  strokeWidth={idx === yTicks.length - 1 ? 1 : 0.75}
                  strokeDasharray={idx === yTicks.length - 1 ? undefined : "3 3"}
                />
                <text
                  x={padLeft - 5}
                  y={y + 3}
                  textAnchor="end"
                  fontSize="9"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fill="#64748b"
                >
                  {leftVal.toFixed(yBarMax < 5 ? 1 : 0)}
                </text>
                {showCumulative && (
                  <text
                    x={width - padRight + 5}
                    y={y + 3}
                    textAnchor="start"
                    fontSize="9"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fill={cumColor}
                  >
                    {rightVal.toFixed(0)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Bars */}
          {safeVals.map((v, idx) => {
            const h = (v / yBarMax) * plotH;
            const x = padLeft + idx * slotW + (slotW - barW) / 2;
            const y = padTop + plotH - h;
            return (
              <rect
                key={idx}
                x={x}
                y={y}
                width={barW}
                height={Math.max(0, h)}
                rx={1.5}
                fill={v > 0 ? barColor : "#e2e8f0"}
              />
            );
          })}

          {/* Cumulative Line */}
          {showCumulative && cumLineD && (
            <path
              d={cumLineD}
              fill="none"
              stroke={cumColor}
              strokeWidth={1.8}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          )}

          {/* X-axis tick labels */}
          {xTickIndices.map((idx) => {
            const cx = padLeft + idx * slotW + slotW / 2;
            return (
              <text
                key={idx}
                x={cx}
                y={height - 5}
                textAnchor="middle"
                fontSize="8.5"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fill="#64748b"
              >
                {labels[idx]}
              </text>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
