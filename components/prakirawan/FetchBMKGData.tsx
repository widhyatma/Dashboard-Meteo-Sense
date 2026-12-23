"use client"

import { useEffect, useState, useMemo } from "react"
import { Check, ChevronsUpDown } from "lucide-react"
import { fetchBMKGData, BMKGOutputData } from "@/lib/FetchingBMKGPrediction"
import { resolveBmkgWeatherDesc } from "@/lib/bmkgWeatherCodes"
import { KEBUMEN_VILLAGES } from "@/lib/kebumen-villages"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"

type Props = {
  className?: string
  limit?: number
}

interface NormalizedForecast {
  key: string
  timestamp: number
  analysisDate?: string
  weatherDesc: string
  image: string
  suhu: number | null
  kelembapan: number | null
  derajatAngin: number | null
  arahAnginKode?: string
  kecepatanAngin: number | null
  curahHujan: number | null
  visualKm: number | null
  visualText?: string | null
  tutupanAwan: number | null
}

const DEFAULT_VILLAGE_CODE = "33.05.05.2009" // Jerukagung
const TIMEZONE = "Asia/Jakarta"

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null
  const n = typeof value === "number" ? value : Number(value)
  return Number.isFinite(n) ? n : null
}

function normalizeIconUrl(rawUrl?: string): string {
  if (!rawUrl) return ""
  try {
    return new URL(rawUrl).toString()
  } catch {
    return encodeURI(rawUrl)
  }
}

// Prioritaskan ISO UTC (datetime) agar akurat di semua zona waktu perangkat.
// Jika hanya ada local_datetime tanpa offset, anggap sebagai WIB (+07:00).
function parseDateValue(utcOrIso?: string, localDateTime?: string): number {
  if (utcOrIso) {
    const normalizedUtc = utcOrIso.includes("T") ? utcOrIso : utcOrIso.replace(" ", "T")
    const withZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(normalizedUtc)
      ? normalizedUtc
      : `${normalizedUtc}Z`
    const parsed = Date.parse(withZone)
    if (!Number.isNaN(parsed)) return parsed
  }

  if (localDateTime) {
    const normalizedLocal = localDateTime.includes("T")
      ? localDateTime
      : localDateTime.replace(" ", "T")
    const withWib = /(?:Z|[+-]\d{2}:?\d{2})$/.test(normalizedLocal)
      ? normalizedLocal
      : `${normalizedLocal}+07:00`
    const parsed = Date.parse(withWib)
    if (!Number.isNaN(parsed)) return parsed
  }

  return NaN
}

function formatNumber(value: number | null, decimals = 0): string | null {
  if (value === null || !Number.isFinite(value)) return null
  return decimals <= 0 ? String(Math.round(value)) : value.toFixed(decimals)
}

function formatMetric(value: number | null, unit: string, decimals = 0): string {
  const formatted = formatNumber(value, decimals)
  return formatted === null ? "—" : `${formatted}${unit}`
}

function normalizeDeg(deg?: number | null): number | null {
  if (typeof deg !== "number" || !Number.isFinite(deg)) return null
  return ((deg % 360) + 360) % 360
}

function degFromWdString(wd?: string): number | null {
  const map: Record<string, number> = {
    N: 0, NNE: 22.5, NE: 45, ENE: 67.5,
    E: 90, ESE: 112.5, SE: 135, SSE: 157.5,
    S: 180, SSW: 202.5, SW: 225, WSW: 247.5,
    W: 270, WNW: 292.5, NW: 315, NNW: 337.5,
  }
  if (!wd) return null
  const key = wd.trim().toUpperCase()
  return key in map ? map[key] : null
}

function degreesToCompass(deg?: number | null): string {
  const d = normalizeDeg(deg)
  if (d === null) return "—"
  const dirs = [
    "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
  ]
  return dirs[Math.round(d / 22.5) % 16]
}

function formatAnalysisDate(raw?: string): string | null {
  if (!raw) return null
  const ts = parseDateValue(raw)
  if (Number.isNaN(ts)) return raw
  return new Date(ts).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIMEZONE,
  }) + " WIB"
}

function mapRawItemToForecast(raw: Record<string, any>, fallbackIndex: number): NormalizedForecast {
  const rawDeg = toFiniteNumber(raw.derajatAngin ?? raw.wd_deg)
  const fallbackDeg = degFromWdString(raw.asalAngin ?? raw.wd ?? raw.arahAngin)
  const rawVisual = toFiniteNumber(raw.visual ?? raw.vs)
  // Jika nilai vs berasal dari API mentah BMKG dalam meter (mis. 10000), konversi ke km
  const visualKm = rawVisual !== null && rawVisual > 100 ? rawVisual / 1000 : rawVisual

  const timestamp = parseDateValue(
    raw.datetime ?? raw.utc_datetime,
    raw.local_datetime ?? raw.tanggal,
  )

  const resolvedDesc = resolveBmkgWeatherDesc(
    raw.kodeCuaca ?? raw.weather,
    raw.weather_desc,
    raw.weather_desc_en,
  )

  return {
    key: String(raw.datetime || raw.utc_datetime || raw.local_datetime || raw.tanggal || fallbackIndex),
    timestamp,
    analysisDate: raw.analysis_date,
    weatherDesc: resolvedDesc.id,
    image: normalizeIconUrl(raw.image),
    suhu: toFiniteNumber(raw.suhu ?? raw.t),
    kelembapan: toFiniteNumber(raw.kelembapan ?? raw.hu),
    derajatAngin: rawDeg ?? fallbackDeg,
    arahAnginKode: raw.asalAngin ?? raw.wd,
    kecepatanAngin: toFiniteNumber(raw.kecepatanAngin ?? raw.ws),
    curahHujan: toFiniteNumber(raw.curahHujan ?? raw.tp),
    visualKm,
    visualText: raw.visualText ?? raw.vs_text ?? null,
    tutupanAwan: toFiniteNumber(raw.tutupanAwan ?? raw.tcc),
  }
}

function extractRawItems(input: any): Record<string, any>[] {
  if (!input) return []

  // Format BFF /api/bmkg versi baru ({ hourly: [...] })
  if (Array.isArray(input.hourly)) {
    return input.hourly
  }

  // Format array hasil mapping BMKGOutputData[] atau raw flat array
  if (Array.isArray(input)) {
    const flat = input.flat(Infinity)
    if (flat.some((item) => item && Array.isArray(item.cuaca))) {
      return flat.flatMap((grp) => (Array.isArray(grp?.cuaca) ? grp.cuaca.flat(Infinity) : []))
    }
    return flat.filter((item) => item && typeof item === "object")
  }

  // Format mentah BMKG ({ data: [{ lokasi, cuaca: [[...]] }] })
  if (Array.isArray(input.data)) {
    return input.data
      .flat(Infinity)
      .flatMap((grp: any) => (Array.isArray(grp?.cuaca) ? grp.cuaca.flat(Infinity) : []))
  }

  return []
}

function normalizeBMKGResponse(input: unknown): NormalizedForecast[] {
  return extractRawItems(input).map((item, idx) => mapRawItemToForecast(item, idx))
}

function WindDirectionIndicator({ deg }: { deg: number | null }) {
  const d = normalizeDeg(deg)
  return (
    <div className="relative h-6 w-6 shrink-0" title={d !== null ? `Angin dari ${Math.round(d)}° (${degreesToCompass(d)})` : "Arah angin tidak tersedia"}>
      <svg viewBox="0 0 24 24" className="absolute inset-0" aria-label="Arah angin">
        <circle cx="12" cy="12" r="11" className="stroke-muted-foreground/40" strokeWidth="1" fill="none" />
        <line x1="12" y1="2" x2="12" y2="4" className="stroke-muted-foreground/60" strokeWidth="1" />
        {d !== null ? (
          <g transform={`rotate(${d} 12 12)`}>
            <line x1="12" y1="12" x2="12" y2="5" className="stroke-primary" strokeWidth="2" strokeLinecap="round" />
            <path d="M12 4 L10.5 6.5 L13.5 6.5 Z" className="fill-primary" />
          </g>
        ) : (
          <circle cx="12" cy="12" r="2" className="fill-muted-foreground/50" />
        )}
      </svg>
    </div>
  )
}

export default function BMKGNowcasting({ className, limit = 6 }: Props) {
  const [data, setData] = useState<NormalizedForecast[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selectedVillage, setSelectedVillage] = useState(DEFAULT_VILLAGE_CODE)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)

    fetchBMKGData(selectedVillage)
      .then((res: BMKGOutputData[] | unknown) => {
        if (cancelled) return
        if (!res || typeof res !== "object") {
          setData([])
          setError("Lokasi tidak ditemukan atau data tidak valid.")
          return
        }
        setData(normalizeBMKGResponse(res))
      })
      .catch((e: unknown) => {
        if (cancelled) return
        setData([])
        setError(e instanceof Error ? e.message : "Gagal memuat data BMKG.")
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [selectedVillage])

  const items = useMemo(() => {
    const sorted = [...data].sort((a, b) => {
      if (Number.isNaN(a.timestamp) || Number.isNaN(b.timestamp)) return 0
      return a.timestamp - b.timestamp
    })

    // Prioritaskan prakiraan yang belum lewat (toleransi 3 jam terakhir)
    const cutoff = Date.now() - 3 * 60 * 60 * 1000
    const upcoming = sorted.filter((item) => !Number.isNaN(item.timestamp) && item.timestamp >= cutoff)
    const source = upcoming.length > 0 ? upcoming : sorted

    return source.slice(0, limit)
  }, [data, limit])

  const currentVillageName = useMemo(
    () => KEBUMEN_VILLAGES.find((d) => d.code === selectedVillage)?.name ?? "Pilih Desa...",
    [selectedVillage],
  )

  const analysisLabel = useMemo(
    () => formatAnalysisDate(data[0]?.analysisDate),
    [data],
  )

  return (
    <section className={className}>
      <div className="mb-3 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">
            Prakiraan BMKG: {currentVillageName}
          </h2>
          {analysisLabel ? (
            <span className="text-xs text-muted-foreground">
              Analisis: {analysisLabel}
            </span>
          ) : null}
        </div>

        <div className="w-full sm:w-72">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                role="combobox"
                aria-expanded={open}
                className="w-full justify-between"
              >
                <span className="truncate">{currentVillageName}</span>
                <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[--radix-popover-trigger-width] p-0">
              <Command>
                <CommandInput placeholder="Cari desa..." />
                <CommandEmpty>Desa tidak ditemukan.</CommandEmpty>
                <CommandGroup className="max-h-64 overflow-y-auto">
                  {KEBUMEN_VILLAGES.map((village) => (
                    <CommandItem
                      key={village.code}
                      value={`${village.name} ${village.code}`}
                      onSelect={() => {
                        setSelectedVillage(village.code)
                        setOpen(false)
                      }}
                    >
                      <Check
                        className={cn(
                          "mr-2 h-4 w-4",
                          selectedVillage === village.code ? "opacity-100" : "opacity-0",
                        )}
                      />
                      {village.name}
                    </CommandItem>
                  ))}
                </CommandGroup>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {Array.from({ length: limit }).map((_, idx) => (
            <div key={idx} className="h-56 animate-pulse rounded-lg border bg-muted/40 p-3" />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-lg border border-red-200 bg-red-50/50 p-4 text-sm text-red-600 dark:border-red-900 dark:bg-red-950/30 dark:text-red-400">
          Error: {error}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-lg border p-4 text-sm">
          Tidak ada data prakiraan tersedia untuk {currentVillageName}.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 min-[380px]:grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
          {items.map((item) => {
            const hasValidDate = !Number.isNaN(item.timestamp)
            const dateObj = hasValidDate ? new Date(item.timestamp) : null
            const visibilityLabel =
              item.visualText ?? formatMetric(item.visualKm, " km", 1)

            return (
              <div
                key={item.key}
                className="flex flex-col items-center justify-between gap-2 rounded-lg border bg-card p-3 text-center text-sm shadow-sm"
              >
                <div>
                  <div className="font-semibold">
                    {dateObj
                      ? dateObj.toLocaleTimeString("id-ID", {
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: TIMEZONE,
                        })
                      : "—"}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {dateObj
                      ? dateObj.toLocaleDateString("id-ID", {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                          timeZone: TIMEZONE,
                        })
                      : "—"}
                  </div>
                </div>

                <div className="text-sm font-bold leading-tight">{item.weatherDesc}</div>

                {item.image ? (
                  <img
                    src={item.image}
                    alt={item.weatherDesc}
                    width={48}
                    height={48}
                    loading="lazy"
                    className="h-12 w-12 object-contain"
                    title={item.weatherDesc}
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center text-xs text-muted-foreground">
                    —
                  </div>
                )}

                <div className="text-base font-bold">
                  {formatMetric(item.suhu, "°C")} / {formatMetric(item.kelembapan, "%")}
                </div>

                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <WindDirectionIndicator deg={item.derajatAngin} />
                  <span>{item.arahAnginKode || degreesToCompass(item.derajatAngin)}</span>
                  <span>{formatMetric(item.kecepatanAngin, " km/j", 1)}</span>
                </div>

                <div className="flex w-full flex-col gap-0.5 border-t border-slate-100 pt-1.5 text-xs text-muted-foreground dark:border-slate-800">
                  {item.curahHujan !== null ? (
                    <div className="flex justify-between">
                      <span>Curah Hujan:</span>
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        {formatMetric(item.curahHujan, " mm", 1)}
                      </span>
                    </div>
                  ) : null}
                  <div className="flex justify-between">
                    <span>Visibilitas:</span>
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {visibilityLabel}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Tutupan Awan:</span>
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {formatMetric(item.tutupanAwan, "%")}
                    </span>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}