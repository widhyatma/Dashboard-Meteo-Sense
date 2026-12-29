"use client"

import { useEffect, useRef, useState, useMemo } from "react"
import { Plus_Jakarta_Sans } from "next/font/google"
import {
  FileImage,
  FileType,
  Printer,
  CalendarIcon,
  Clock,
  Thermometer,
  Droplets,
  Gauge,
  CloudRain,
  Loader2,
  LayoutDashboard,
  Eye,
  CheckCircle2,
  AlertCircle,
} from "lucide-react"
import { format, subDays } from "date-fns"
import { id } from "date-fns/locale"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { useToast } from "@/hooks/use-toast"
import { auth } from "@/lib/ConfigFirebase"
import { formatYMD, WeatherRecord, aggregateDaily, aggregateDailyUTC } from "@/lib/weatherUtils"
import {
  downloadBlob,
  loadCanvasFromImageBlob,
  generateCanvasFromDOM,
  exportAsPNG,
  exportAsPDF,
  printCanvas,
} from "@/lib/exportUtils"
import { fetchSensorDataByDateRange } from "@/lib/apiClient"
import { ERA5CorrectionPanel } from "./ERA5CorrectionPanel"
import { CorrectionOffsets, applyCorrectionToDailyRecords } from "@/lib/reanalysis/era5Correction"
import { ReportPublicationCard } from "./ReportPublicationCard"
import {
  DAILY_INFOGRAPHIC_HEIGHT,
  DAILY_INFOGRAPHIC_WIDTH,
  DailyWeatherInfographicTemplate,
  formatIndonesianDateLong,
  formatInfographicDelta,
  getDailyRainfallCategory,
  type DailyInfographicImagePayload,
} from "@/lib/reports/dailyInfographicTemplate"

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "600", "700", "800"],
  display: "swap",
})

interface LaporanHarianProps {
  sensorId: string
  sensorName: string
  displayName: string
}

function getYesterday(): Date {
  return subDays(new Date(), 1)
}

function toNullableFinite(val: number | null | undefined): number | null {
  return typeof val === "number" && Number.isFinite(val) ? val : null
}

function getRainfallBadgeClasses(mm: number): string {
  if (mm < 0.5) {
    return "bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
  }
  if (mm < 50) {
    return "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800"
  }
  if (mm < 100) {
    return "bg-amber-50 text-amber-700 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800"
  }
  return "bg-rose-50 text-rose-700 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800"
}

export default function LaporanHarian({ sensorId, sensorName }: LaporanHarianProps) {
  const { toast } = useToast()
  const [selectedDate, setSelectedDate] = useState<Date>(() => getYesterday())
  const [observationMode, setObservationMode] = useState<"utc" | "calendar">("utc")
  const [viewMode, setViewMode] = useState<"web" | "print">("web")
  const [loading, setLoading] = useState(false)
  const [rawRecords, setRawRecords] = useState<WeatherRecord[]>([])
  const [isExporting, setIsExporting] = useState(false)
  const reportId = "harian-print-area"

  // --- ERA5 Calibration & Correction State ---
  const [offsets, setOffsets] = useState<CorrectionOffsets>({
    tempOffset: 0,
    humOffset: 0,
    pressOffset: 0,
    enabled: false,
  })

  // Responsive preview scale for 1080x1350 infographic
  const [scale, setScale] = useState(1)
  const containerRef = useRef<HTMLDivElement>(null)

  // Effective Corrected Records
  const correctedRecords = useMemo(() => {
    return applyCorrectionToDailyRecords(rawRecords, offsets)
  }, [rawRecords, offsets])

  const dayRecord = useMemo(() => {
    return correctedRecords.length > 0 ? correctedRecords[0] : null
  }, [correctedRecords])

  // Canonical 1080x1350 infographic payload (shared 1:1 with Telegram daily report)
  const infographicPayload = useMemo<DailyInfographicImagePayload | null>(() => {
    if (!dayRecord || !selectedDate) return null
    const rainTot = toNullableFinite(dayRecord.rainfallTot) ?? 0
    return {
      sensorId,
      sensorName,
      dateDisplay: formatIndonesianDateLong(selectedDate),
      observationMode,
      temperatureMin: toNullableFinite(dayRecord.temperatureMin),
      temperatureAvg: toNullableFinite(dayRecord.temperatureAvg),
      temperatureMax: toNullableFinite(dayRecord.temperatureMax),
      humidityMin: toNullableFinite(dayRecord.humidityMin),
      humidityAvg: toNullableFinite(dayRecord.humidityAvg),
      humidityMax: toNullableFinite(dayRecord.humidityMax),
      pressureMin: toNullableFinite(dayRecord.pressureMin),
      pressureAvg: toNullableFinite(dayRecord.pressureAvg),
      pressureMax: toNullableFinite(dayRecord.pressureMax),
      rainfallTot: rainTot,
      rainfallCategory: getDailyRainfallCategory(rainTot),
    }
  }, [dayRecord, selectedDate, observationMode, sensorId, sensorName])

  const publicationCaption = useMemo(() => {
    if (!infographicPayload) return ""
    const dateFormatted = infographicPayload.dateDisplay.toUpperCase()
    const windowLabel =
      infographicPayload.observationMode === "utc"
        ? "00:00 – 24:00 UTC / 07:00 – 07:00 WIB (+1)"
        : "00:00 – 23:59 WIB (Kalender Lokal)"
    const rainText = `${infographicPayload.rainfallTot.toFixed(1)} mm (${
      infographicPayload.rainfallTot <= 0
        ? "Tidak ada hujan"
        : infographicPayload.rainfallCategory
    })`
    const tempAvg =
      infographicPayload.temperatureAvg !== null
        ? `${infographicPayload.temperatureAvg.toFixed(1)}°C`
        : "—"
    const tempMin =
      infographicPayload.temperatureMin !== null
        ? `${infographicPayload.temperatureMin.toFixed(1)}°C`
        : "—"
    const tempMax =
      infographicPayload.temperatureMax !== null
        ? `${infographicPayload.temperatureMax.toFixed(1)}°C`
        : "—"
    const humAvg =
      infographicPayload.humidityAvg !== null
        ? `${infographicPayload.humidityAvg.toFixed(1)}%`
        : "—"
    const humMin =
      infographicPayload.humidityMin !== null
        ? `${infographicPayload.humidityMin.toFixed(1)}%`
        : "—"
    const humMax =
      infographicPayload.humidityMax !== null
        ? `${infographicPayload.humidityMax.toFixed(1)}%`
        : "—"
    const pressAvg =
      infographicPayload.pressureAvg !== null
        ? `${infographicPayload.pressureAvg.toFixed(1)} hPa`
        : "—"
    const pressMin =
      infographicPayload.pressureMin !== null
        ? `${infographicPayload.pressureMin.toFixed(1)} hPa`
        : "—"
    const pressMax =
      infographicPayload.pressureMax !== null
        ? `${infographicPayload.pressureMax.toFixed(1)} hPa`
        : "—"

    return `LAPORAN CUACA HARIAN (${dateFormatted})
Stasiun: ${infographicPayload.sensorName} (${infographicPayload.sensorId})
Periode: ${windowLabel}
Curah Hujan: ${rainText}
Suhu Udara Rata-Rata: ${tempAvg} (Min: ${tempMin}, Maks: ${tempMax})
Kelembapan Udara Rata-Rata: ${humAvg} (Min: ${humMin}, Maks: ${humMax})
Tekanan Udara Rata-Rata: ${pressAvg} (Min: ${pressMin}, Maks: ${pressMax})`
  }, [infographicPayload])

  useEffect(() => {
    if (viewMode !== "print") return

    const updateScale = () => {
      if (!containerRef.current) return
      const parentWidth = containerRef.current.clientWidth || DAILY_INFOGRAPHIC_WIDTH
      const newScale = Math.min(parentWidth / DAILY_INFOGRAPHIC_WIDTH, 1)
      setScale(newScale > 0 ? newScale : 1)
    }

    updateScale()

    let observer: ResizeObserver | null = null
    if (typeof ResizeObserver !== "undefined" && containerRef.current) {
      observer = new ResizeObserver(updateScale)
      observer.observe(containerRef.current)
    }
    window.addEventListener("resize", updateScale)

    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", updateScale)
    }
  }, [viewMode, dayRecord])

  const buildExportFilename = () => {
    const modeSuffix = observationMode === "utc" ? "UTC" : "WIB"
    const safeId = sensorId.replace(/[^a-zA-Z0-9_-]/g, "_")
    const safeName = sensorName
      .trim()
      .replace(/\s+/g, "_")
      .replace(/[^a-zA-Z0-9_-]/g, "")
    const stationSlug =
      safeName && safeName.toLowerCase() !== safeId.toLowerCase()
        ? `${safeId}_${safeName}`
        : safeId
    return `Infografis_Harian_${stationSlug}_${formatYMD(selectedDate)}_${modeSuffix}`
  }

  const handleExport = async (type: "pdf" | "png" | "print") => {
    if (!infographicPayload) return
    setIsExporting(true)
    toast({
      title: "Memproses Laporan...",
      description: "Sedang merender infografis resolusi 1080×1350.",
    })

    const filename = buildExportFilename()

    try {
      // Primary path: render via server next/og ImageResponse so output is byte-identical to Telegram
      await auth.authStateReady()
      const idToken = await auth.currentUser?.getIdToken()
      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (idToken) {
        headers.Authorization = `Bearer ${idToken}`
      }

      const response = await fetch("/api/weather/daily-report/image", {
        method: "POST",
        headers,
        body: JSON.stringify(infographicPayload),
      })

      const contentType = response.headers.get("content-type") || ""
      if (response.ok && contentType.includes("image/png")) {
        const pngBlob = await response.blob()
        if (type === "png") {
          downloadBlob(pngBlob, `${filename}.png`)
        } else {
          const canvas = await loadCanvasFromImageBlob(pngBlob)
          if (type === "pdf") exportAsPDF([canvas], filename, "portrait")
          else printCanvas(canvas, "portrait")
        }
        toast({ title: "Berhasil", description: "Laporan siap diunduh/dicetak." })
        return
      }

      throw new Error(`HTTP ${response.status}`)
    } catch (serverErr) {
      console.warn(
        "[LaporanHarian] Server PNG export unavailable, falling back to DOM capture:",
        serverErr
      )
      try {
        const canvas = await generateCanvasFromDOM(reportId)
        if (!canvas) {
          toast({
            variant: "destructive",
            title: "Error",
            description: "Gagal membuat gambar dari laporan.",
          })
          return
        }
        if (type === "png") exportAsPNG(canvas, filename)
        else if (type === "pdf") exportAsPDF([canvas], filename, "portrait")
        else printCanvas(canvas, "portrait")
        toast({ title: "Berhasil", description: "Laporan siap diunduh/dicetak." })
      } catch (fallbackErr) {
        console.error("[LaporanHarian] Fallback DOM export failed:", fallbackErr)
        toast({
          variant: "destructive",
          title: "Error",
          description: "Gagal mengekspor laporan harian.",
        })
      }
    } finally {
      setIsExporting(false)
    }
  }

  const generateReport = async (
    date: Date,
    mode: "utc" | "calendar" = observationMode
  ) => {
    if (!sensorId) {
      toast({
        title: "Peringatan",
        description: "Pilih sensor terlebih dahulu",
        variant: "destructive",
      })
      return
    }
    setLoading(true)
    setRawRecords([])
    try {
      let startMs: number
      let endMs: number

      if (mode === "utc") {
        // Standar Sinoptik UTC (00:00:00Z – 23:59:59Z / 07:00 – 07:00 WIB H+1)
        startMs = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0)
        endMs = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999)
      } else {
        const start = new Date(date)
        start.setHours(0, 0, 0, 0)
        const end = new Date(date)
        end.setHours(23, 59, 59, 999)
        startMs = start.getTime()
        endMs = end.getTime()
      }

      const raw = await fetchSensorDataByDateRange(sensorId, startMs, endMs)

      if (!raw || raw.length === 0) {
        toast({ title: "Informasi", description: "Tidak ada data untuk tanggal tersebut" })
        setLoading(false)
        return
      }

      const records = mode === "utc" ? aggregateDailyUTC(raw) : aggregateDaily(raw)
      setRawRecords(records)
    } catch (err) {
      console.error(err)
      toast({
        title: "Error",
        description: "Gagal memuat laporan harian",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!sensorId) return
    generateReport(selectedDate, observationMode)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sensorId, observationMode])

  const nowWib = new Date(Date.now() + 7 * 3600_000)
  const isAfter7am = nowWib.getUTCHours() >= 7
  const isYesterdaySelected = formatYMD(selectedDate) === formatYMD(getYesterday())
  const selectedDateStr = format(selectedDate, "yyyy-MM-dd")

  const tempDelta = infographicPayload
    ? formatInfographicDelta(
        infographicPayload.temperatureMin,
        infographicPayload.temperatureMax,
        "°C",
        1
      )
    : null
  const humDelta = infographicPayload
    ? formatInfographicDelta(
        infographicPayload.humidityMin,
        infographicPayload.humidityMax,
        "%",
        1
      )
    : null
  const pressDelta = infographicPayload
    ? formatInfographicDelta(
        infographicPayload.pressureMin,
        infographicPayload.pressureMax,
        "hPa",
        1
      )
    : null

  return (
    <div className="space-y-6">
      {/* --- CONTROL TOOLBAR --- */}
      <Card className="no-print shadow-sm border-slate-200 dark:border-slate-800">
        <CardContent className="p-4 space-y-3.5">
          {/* Baris 1: Judul & Mode Switcher (Full-Width) */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2 flex-wrap">
              <label className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2 whitespace-nowrap">
                <CalendarIcon className="w-4 h-4 text-blue-600 shrink-0" />
                Tanggal Pengamatan
              </label>
              {isYesterdaySelected && isAfter7am && (
                <Badge
                  variant="outline"
                  className="text-xs text-amber-600 border-amber-400 gap-1 bg-amber-500/5 whitespace-nowrap"
                >
                  <Clock className="h-3 w-3" /> Siap cetak (≥ 07:00 WIB)
                </Badge>
              )}
            </div>

            {/* Observation Standard & View Mode Toggle */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg border border-slate-200/80 dark:border-slate-700">
                <Button
                  variant={observationMode === "utc" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setObservationMode("utc")}
                  className={cn(
                    "h-7 text-xs px-2.5 font-medium whitespace-nowrap",
                    observationMode === "utc" &&
                      "bg-white dark:bg-slate-900 text-sky-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                  )}
                  title="00:00 – 24:00 UTC (07:00 – 07:00 WIB H+1) Standar Sinoptik UTC"
                >
                  UTC (Sinoptik)
                </Button>
                <Button
                  variant={observationMode === "calendar" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setObservationMode("calendar")}
                  className={cn(
                    "h-7 text-xs px-2.5 font-medium whitespace-nowrap",
                    observationMode === "calendar" &&
                      "bg-white dark:bg-slate-900 text-blue-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                  )}
                  title="00:00 – 23:59 WIB (Hari Kalender Lokal)"
                >
                  Localtime (WIB)
                </Button>
              </div>

              {/* View Mode Toggle */}
              <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-lg border border-slate-200/80 dark:border-slate-700">
                <Button
                  variant={viewMode === "web" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("web")}
                  className={cn(
                    "h-7 text-xs px-3 font-medium whitespace-nowrap",
                    viewMode === "web" &&
                      "bg-white dark:bg-slate-900 text-blue-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                  )}
                >
                  <LayoutDashboard className="w-3.5 h-3.5 mr-1.5" />
                  Dashboard Web
                </Button>
                <Button
                  variant={viewMode === "print" ? "default" : "ghost"}
                  size="sm"
                  onClick={() => setViewMode("print")}
                  className={cn(
                    "h-7 text-xs px-3 font-medium whitespace-nowrap",
                    viewMode === "print" &&
                      "bg-white dark:bg-slate-900 text-indigo-600 shadow-sm hover:bg-white dark:hover:bg-slate-900"
                  )}
                >
                  <Eye className="w-3.5 h-3.5 mr-1.5" />
                  Pratinjau Infografis
                </Button>
              </div>
            </div>
          </div>

          {/* Baris 2: Pemilih Tanggal (Kiri) & Tombol Ekspor (Kanan) — sejajar h-9 */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    variant="outline"
                    className={cn(
                      "w-full sm:w-[240px] h-9 justify-start text-left font-normal text-xs sm:text-sm",
                      !selectedDate && "text-muted-foreground"
                    )}
                  >
                    <CalendarIcon className="mr-2 h-4 w-4 shrink-0" />
                    <span className="truncate">
                      {selectedDate ? (
                        format(selectedDate, "EEEE, dd MMMM yyyy", { locale: id })
                      ) : (
                        <span>Pilih Tanggal</span>
                      )}
                    </span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent
                  className="w-auto p-0 max-w-[calc(100vw-1.5rem)] shadow-2xl rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
                  align="start"
                >
                  <Calendar
                    initialFocus
                    mode="single"
                    selected={selectedDate}
                    onSelect={(d) => {
                      if (d) {
                        setSelectedDate(d)
                        generateReport(d)
                      }
                    }}
                    disabled={(d) => d > new Date()}
                    locale={id}
                  />
                </PopoverContent>
              </Popover>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const y = getYesterday()
                  setSelectedDate(y)
                  generateReport(y)
                }}
                className="h-9 text-xs px-3 whitespace-nowrap"
              >
                Kemarin
              </Button>
              <Button
                onClick={() => generateReport(selectedDate)}
                disabled={loading}
                size="sm"
                className="h-9 bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center justify-center gap-1.5 text-xs px-3.5 whitespace-nowrap"
              >
                {loading ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Memproses...</span>
                  </>
                ) : (
                  "Proses Laporan"
                )}
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleExport("png")}
                disabled={!infographicPayload || isExporting}
                className="font-medium h-9 text-xs px-3 flex-1 sm:flex-none whitespace-nowrap"
              >
                {isExporting ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-green-600" />
                ) : (
                  <FileImage className="mr-1.5 h-3.5 w-3.5 text-green-600" />
                )}
                PNG
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handleExport("pdf")}
                disabled={!infographicPayload || isExporting}
                className="font-medium h-9 text-xs px-3 flex-1 sm:flex-none whitespace-nowrap"
              >
                <FileType className="mr-1.5 h-3.5 w-3.5 text-red-600" /> PDF
              </Button>
              <Button
                className="bg-slate-800 hover:bg-slate-900 text-white h-9 font-medium text-xs px-3.5 flex-1 sm:flex-none whitespace-nowrap"
                size="sm"
                onClick={() => handleExport("print")}
                disabled={!infographicPayload || isExporting}
              >
                <Printer className="mr-1.5 h-3.5 w-3.5" /> Cetak
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* --- PANEL VALIDASI & KOREKSI ERA5 --- */}
      <ERA5CorrectionPanel
        sensorId={sensorId}
        sensorName={sensorName}
        startDate={selectedDateStr}
        endDate={selectedDateStr}
        rawAwsData={rawRecords}
        offsets={offsets}
        onOffsetsChange={setOffsets}
      />

      {loading && (
        <div className="h-[300px] w-full flex flex-col items-center justify-center gap-3 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 text-slate-500 shadow-sm">
          <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
          <p className="text-sm font-semibold tracking-wide animate-pulse">
            Sedang memproses laporan harian...
          </p>
        </div>
      )}

      {/* --- EMPTY STATE --- */}
      {!loading && !infographicPayload && (
        <Card className="border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-900/40">
          <CardContent className="py-12 px-6 flex flex-col items-center justify-center text-center gap-3">
            <AlertCircle className="h-8 w-8 text-slate-400" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                Belum ada data observasi untuk {formatIndonesianDateLong(selectedDate)}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pilih tanggal lain atau muat laporan pengamatan hari kemarin.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const y = getYesterday()
                setSelectedDate(y)
                generateReport(y)
              }}
              className="mt-1 text-xs"
            >
              Buka Tanggal Kemarin
            </Button>
          </CardContent>
        </Card>
      )}

      {/* --- VIEW MODE 1: DASHBOARD WEB INTERAKTIF --- */}
      {viewMode === "web" && !loading && infographicPayload && (
        <div className="space-y-6">
          {offsets.enabled && (
            <div className="flex items-center gap-2 p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg text-xs text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                <strong>Mode Kalibrasi Aktif:</strong> Laporan harian telah disesuaikan
                dengan offset koreksi ERA5-Land (Suhu:{" "}
                {offsets.tempOffset > 0 ? "+" : ""}
                {offsets.tempOffset}°C, Kelembapan:{" "}
                {offsets.humOffset > 0 ? "+" : ""}
                {offsets.humOffset}%, Tekanan:{" "}
                {offsets.pressOffset > 0 ? "+" : ""}
                {offsets.pressOffset} hPa).
              </span>
            </div>
          )}

          {/* Social Media / Publication Summary Caption */}
          <ReportPublicationCard
            title="Ringkasan Teks Publikasi Media Sosial"
            subtitle="Salin ringkasan laporan cuaca harian 24 jam dengan satu klik."
            text={publicationCaption}
          />

          {/* Hero Grid 4 Metrics (aligned with infographic metrics & diurnal delta) */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Suhu */}
            <Card className="border-orange-100 dark:border-orange-950/60 bg-gradient-to-br from-orange-50/50 via-white to-white dark:from-slate-900 dark:to-slate-800">
              <CardContent className="p-4 space-y-2">
                <div className="flex justify-between items-center text-xs font-semibold text-orange-700 dark:text-orange-400">
                  <span className="flex items-center gap-1.5">
                    <Thermometer className="w-4 h-4 text-orange-500" /> Suhu Udara
                  </span>
                  <Badge
                    variant="outline"
                    className="text-[10px] bg-orange-50 text-orange-700 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-800"
                  >
                    {tempDelta ?? "24 Jam"}
                  </Badge>
                </div>
                <div className="text-3xl font-black text-slate-900 dark:text-slate-100">
                  {infographicPayload.temperatureAvg !== null
                    ? infographicPayload.temperatureAvg.toFixed(1)
                    : "—"}{" "}
                  <span className="text-sm font-normal text-slate-500">°C</span>
                </div>
                <div className="flex justify-between text-xs text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <span>
                    Maks:{" "}
                    <strong className="text-red-600 dark:text-red-400">
                      {infographicPayload.temperatureMax !== null
                        ? `${infographicPayload.temperatureMax.toFixed(1)}°C`
                        : "—"}
                    </strong>
                  </span>
                  <span>
                    Min:{" "}
                    <strong className="text-blue-600 dark:text-blue-400">
                      {infographicPayload.temperatureMin !== null
                        ? `${infographicPayload.temperatureMin.toFixed(1)}°C`
                        : "—"}
                    </strong>
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* Kelembapan */}
            <Card className="border-blue-100 dark:border-blue-950/60 bg-gradient-to-br from-blue-50/50 via-white to-white dark:from-slate-900 dark:to-slate-800">
              <CardContent className="p-4 space-y-2">
                <div className="flex justify-between items-center text-xs font-semibold text-blue-700 dark:text-sky-400">
                  <span className="flex items-center gap-1.5">
                    <Droplets className="w-4 h-4 text-blue-500" /> Kelembapan
                  </span>
                  <Badge
                    variant="outline"
                    className="text-[10px] bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-sky-300 dark:border-blue-800"
                  >
                    {humDelta ?? "24 Jam"}
                  </Badge>
                </div>
                <div className="text-3xl font-black text-slate-900 dark:text-slate-100">
                  {infographicPayload.humidityAvg !== null
                    ? infographicPayload.humidityAvg.toFixed(1)
                    : "—"}{" "}
                  <span className="text-sm font-normal text-slate-500">%</span>
                </div>
                <div className="flex justify-between text-xs text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <span>
                    Maks:{" "}
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      {infographicPayload.humidityMax !== null
                        ? `${infographicPayload.humidityMax.toFixed(1)}%`
                        : "—"}
                    </strong>
                  </span>
                  <span>
                    Min:{" "}
                    <strong className="text-amber-600 dark:text-amber-400">
                      {infographicPayload.humidityMin !== null
                        ? `${infographicPayload.humidityMin.toFixed(1)}%`
                        : "—"}
                    </strong>
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* Tekanan */}
            <Card className="border-violet-100 dark:border-violet-950/60 bg-gradient-to-br from-violet-50/50 via-white to-white dark:from-slate-900 dark:to-slate-800">
              <CardContent className="p-4 space-y-2">
                <div className="flex justify-between items-center text-xs font-semibold text-violet-700 dark:text-violet-400">
                  <span className="flex items-center gap-1.5">
                    <Gauge className="w-4 h-4 text-violet-500" /> Tekanan Barometrik
                  </span>
                  <Badge
                    variant="outline"
                    className="text-[10px] bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800"
                  >
                    {pressDelta ?? "24 Jam"}
                  </Badge>
                </div>
                <div className="text-3xl font-black text-slate-900 dark:text-slate-100">
                  {infographicPayload.pressureAvg !== null
                    ? infographicPayload.pressureAvg.toFixed(1)
                    : "—"}{" "}
                  <span className="text-sm font-normal text-slate-500">hPa</span>
                </div>
                <div className="flex justify-between text-xs text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <span>
                    Maks:{" "}
                    <strong className="text-violet-600 dark:text-violet-400">
                      {infographicPayload.pressureMax !== null
                        ? `${infographicPayload.pressureMax.toFixed(1)} hPa`
                        : "—"}
                    </strong>
                  </span>
                  <span>
                    Min:{" "}
                    <strong className="text-slate-600 dark:text-slate-400">
                      {infographicPayload.pressureMin !== null
                        ? `${infographicPayload.pressureMin.toFixed(1)} hPa`
                        : "—"}
                    </strong>
                  </span>
                </div>
              </CardContent>
            </Card>

            {/* Curah Hujan */}
            <Card className="border-sky-100 dark:border-sky-950/60 bg-gradient-to-br from-sky-50/50 via-white to-white dark:from-slate-900 dark:to-slate-800">
              <CardContent className="p-4 space-y-2">
                <div className="flex justify-between items-center text-xs font-semibold text-sky-700 dark:text-sky-400">
                  <span className="flex items-center gap-1.5">
                    <CloudRain className="w-4 h-4 text-sky-500" /> Curah Hujan
                  </span>
                  <Badge
                    variant="outline"
                    className={cn(
                      "text-[10px]",
                      getRainfallBadgeClasses(infographicPayload.rainfallTot)
                    )}
                  >
                    {infographicPayload.rainfallCategory}
                  </Badge>
                </div>
                <div className="text-3xl font-black text-sky-600 dark:text-sky-400">
                  {infographicPayload.rainfallTot.toFixed(1)}{" "}
                  <span className="text-sm font-normal text-slate-500">mm</span>
                </div>
                <div className="text-xs text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800">
                  Akumulasi{" "}
                  <strong className="text-slate-700 dark:text-slate-300">
                    {observationMode === "utc" ? "24 Jam UTC" : "24 Jam WIB"}
                  </strong>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* --- VIEW MODE 2: PRATINJAU POSTER INFOGRAFIS LENGKAP (1:1 SAMA DENGAN TELEGRAM) --- */}
      {viewMode === "print" && !loading && infographicPayload && (
        <div className="w-full flex flex-col items-center p-4 sm:p-6 bg-slate-100 dark:bg-slate-950 rounded-[28px] border border-slate-200/85 dark:border-slate-800 shadow-inner">
          <div
            ref={containerRef}
            className="w-full max-w-[1080px] flex justify-center items-start overflow-hidden"
          >
            <div
              className="rounded-[24px] overflow-hidden shadow-2xl border border-slate-200/90 dark:border-slate-800 bg-white shrink-0"
              style={{
                width: `${Math.round(DAILY_INFOGRAPHIC_WIDTH * scale)}px`,
                height: `${Math.round(DAILY_INFOGRAPHIC_HEIGHT * scale)}px`,
              }}
            >
              <div
                style={{
                  width: `${DAILY_INFOGRAPHIC_WIDTH}px`,
                  height: `${DAILY_INFOGRAPHIC_HEIGHT}px`,
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                }}
              >
                <DailyWeatherInfographicTemplate
                  id={reportId}
                  payload={infographicPayload}
                  logoSrc="/img/logo.webp"
                  fontFamily={plusJakartaSans.style.fontFamily}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Single off-screen unscaled mount for offline DOM fallback when in web view */}
      {viewMode === "web" && !loading && infographicPayload && (
        <div
          aria-hidden="true"
          className="fixed -left-[9999px] top-0 pointer-events-none opacity-0"
        >
          <DailyWeatherInfographicTemplate
            id={reportId}
            payload={infographicPayload}
            logoSrc="/img/logo.webp"
            fontFamily={plusJakartaSans.style.fontFamily}
          />
        </div>
      )}
    </div>
  )
}
