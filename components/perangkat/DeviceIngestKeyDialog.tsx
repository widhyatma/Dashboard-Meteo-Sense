"use client"

import React, { useCallback, useEffect, useState } from "react"
import { auth } from "@/lib/ConfigFirebase"
import { useToast } from "@/hooks/use-toast"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Check,
  Copy,
  Key,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Terminal,
} from "lucide-react"

interface DeviceKeyPublicMeta {
  deviceId: string
  configured: boolean
  enabled: boolean
  keyPrefix: string | null
  createdAt: string | null
  rotatedAt: string | null
  revokedAt: string | null
  lastUsedAt: string | null
  updatedBy: string | null
}

interface DeviceRuntimeStatus {
  lastTimestamp?: number
  lastSeenAt?: string
  lastTemp?: number | null
  lastVolt?: number | null
  fwVersion?: string
}

interface DeviceIngestKeyDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  device: {
    id: string
    name: string
    authToken?: string
  } | null
}

const DEFAULT_ENDPOINT = "https://apimeteo.jeris.web.id/v1/ingest"

function formatWibDateTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${wib.getUTCFullYear()}-${pad(wib.getUTCMonth() + 1)}-${pad(wib.getUTCDate())} ${pad(wib.getUTCHours())}:${pad(wib.getUTCMinutes())} WIB`
}

export function DeviceIngestKeyDialog({
  open,
  onOpenChange,
  device,
}: DeviceIngestKeyDialogProps) {
  const { toast } = useToast()
  const stationId = device ? (device.authToken || device.id) : ""

  const [loading, setLoading] = useState(false)
  const [mutating, setMutating] = useState<"issue" | "revoke" | null>(null)
  const [endpoint, setEndpoint] = useState(DEFAULT_ENDPOINT)
  const [keyMeta, setKeyMeta] = useState<DeviceKeyPublicMeta | null>(null)
  const [runtimeStatus, setRuntimeStatus] = useState<DeviceRuntimeStatus | null>(null)
  const [plainKey, setPlainKey] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [isForbidden, setIsForbidden] = useState(false)
  const [confirmAction, setConfirmAction] = useState<"rotate" | "revoke" | null>(null)
  const [copiedField, setCopiedField] = useState<"station" | "endpoint" | "key" | "curl" | null>(null)
  const [showSnippet, setShowSnippet] = useState(false)

  const copyText = async (
    text: string,
    field: "station" | "endpoint" | "key" | "curl",
    label: string
  ) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedField(field)
      toast({ title: `${label} disalin` })
      window.setTimeout(() => setCopiedField(null), 2000)
    } catch {
      toast({ variant: "destructive", title: `Gagal menyalin ${label.toLowerCase()}` })
    }
  }

  const getAuthHeader = useCallback(async (): Promise<Record<string, string>> => {
    const user = auth.currentUser
    if (!user) throw new Error("Silakan login ulang untuk mengakses manajemen kunci.")
    const idToken = await user.getIdToken()
    return { Authorization: `Bearer ${idToken}` }
  }, [])

  const loadKeyStatus = useCallback(async () => {
    if (!stationId) return
    setLoading(true)
    setErrorMsg(null)
    setIsForbidden(false)
    try {
      const headers = await getAuthHeader()
      const res = await fetch(`/api/admin/devices/${encodeURIComponent(stationId)}/key`, {
        method: "GET",
        headers,
        cache: "no-store",
      })
      const json = await res.json().catch(() => ({}))
      if (res.status === 403) {
        setIsForbidden(true)
        setKeyMeta(null)
        return
      }
      if (!res.ok || !json.ok) {
        setErrorMsg(json.error || `Gagal memuat status kunci (HTTP ${res.status}).`)
        return
      }
      setEndpoint(json.endpoint || DEFAULT_ENDPOINT)
      setKeyMeta(json.key || null)
      setRuntimeStatus(json.runtimeStatus || null)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal memuat status kunci perangkat.")
    } finally {
      setLoading(false)
    }
  }, [getAuthHeader, stationId])

  useEffect(() => {
    if (open && stationId) {
      setPlainKey(null)
      setConfirmAction(null)
      setShowSnippet(false)
      loadKeyStatus()
    }
  }, [open, stationId, loadKeyStatus])

  const handleIssueOrRotate = async () => {
    if (!stationId) return
    setMutating("issue")
    setErrorMsg(null)
    try {
      const headers = await getAuthHeader()
      const res = await fetch(`/api/admin/devices/${encodeURIComponent(stationId)}/key`, {
        method: "POST",
        headers,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Gagal menerbitkan kunci (HTTP ${res.status}).`)
      }
      setPlainKey(json.plainKey || null)
      setKeyMeta(json.key || null)
      setEndpoint(json.endpoint || DEFAULT_ENDPOINT)
      setConfirmAction(null)
      setShowSnippet(true)
      toast({
        title: keyMeta?.configured ? "Device Key dirotasi" : "Device Key diterbitkan",
        description: "Salin kunci sekarang sebelum menutup dialog.",
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal menerbitkan Device Key."
      setErrorMsg(msg)
      toast({ variant: "destructive", title: "Operasi gagal", description: msg })
    } finally {
      setMutating(null)
    }
  }

  const handleRevoke = async () => {
    if (!stationId) return
    setMutating("revoke")
    setErrorMsg(null)
    try {
      const headers = await getAuthHeader()
      const res = await fetch(`/api/admin/devices/${encodeURIComponent(stationId)}/key`, {
        method: "DELETE",
        headers,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Gagal mencabut kunci (HTTP ${res.status}).`)
      }
      setPlainKey(null)
      setKeyMeta(json.key || null)
      setConfirmAction(null)
      toast({
        title: "Device Key dicabut",
        description: `Pengiriman telemetri untuk ${stationId} ke ApiMeteo Gateway telah dinonaktifkan.`,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal mencabut Device Key."
      setErrorMsg(msg)
      toast({ variant: "destructive", title: "Gagal mencabut kunci", description: msg })
    } finally {
      setMutating(null)
    }
  }

  const sampleCurl = `curl -X POST "${endpoint}" \\\n  -H "Content-Type: application/json" \\\n  -H "X-API-Key: ${plainKey || "<API_KEY>"}" \\\n  -d '{"stationId":"${stationId}","records":[{"ts":${Math.floor(Date.now() / 1000)},"temperature":28.5,"humidity":76.0,"pressure":1009.8,"rainfall":0,"rainrate":0,"volt":4.12}]}'`

  const isKeyActive = Boolean(keyMeta?.configured && keyMeta?.enabled)
  const isKeyRevoked = Boolean(keyMeta?.configured && !keyMeta?.enabled)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[540px] p-0 gap-0 overflow-hidden rounded-xl border border-slate-200 border-t-2 border-t-amber-500 dark:border-slate-800 dark:border-t-amber-500 bg-white dark:bg-slate-900">
        <DialogHeader className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-amber-50/40 dark:bg-amber-950/15 flex flex-row items-center gap-3 space-y-0 text-left">
          <span className="p-2 rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400 shrink-0">
            <Key className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
              Kunci Ingest & API — {device?.name || stationId}
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 dark:text-slate-400">
              Kelola kredensial pengiriman telemetri perangkat ke ApiMeteo Gateway (Cloudflare Workers)
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="px-5 py-4 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Station ID & Endpoint */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                ID Stasiun (Path RTDB)
              </div>
              <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
                <code className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {stationId || "—"}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0"
                  onClick={() => copyText(stationId, "station", "ID Stasiun")}
                  title="Salin ID Stasiun"
                >
                  {copiedField === "station" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-slate-500" />
                  )}
                </Button>
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Endpoint Ingest (POST)
              </div>
              <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
                <code className="text-[11px] font-mono text-slate-700 dark:text-slate-200 truncate" title={endpoint}>
                  {endpoint}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 shrink-0"
                  onClick={() => copyText(endpoint, "endpoint", "Endpoint Ingest")}
                  title="Salin Endpoint"
                >
                  {copiedField === "endpoint" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-slate-500" />
                  )}
                </Button>
              </div>
            </div>
          </div>

          {/* Device Key Status Card */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-3 bg-white dark:bg-slate-950/40">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                {isKeyActive ? (
                  <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                ) : isKeyRevoked ? (
                  <ShieldOff className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                )}
                <span>Status Device Key (`X-Device-Key`)</span>
              </div>

              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400" />
              ) : isKeyActive ? (
                <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 text-[11px]">
                  Aktif
                </Badge>
              ) : isKeyRevoked ? (
                <Badge className="bg-rose-100 text-rose-800 hover:bg-rose-100 dark:bg-rose-950 dark:text-rose-300 border border-rose-200 dark:border-rose-800 text-[11px]">
                  Dicabut
                </Badge>
              ) : !isForbidden ? (
                <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-300 border border-amber-200 dark:border-amber-800 text-[11px]">
                  Belum Diterbitkan
                </Badge>
              ) : null}
            </div>

            {isForbidden ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Hanya akun Administrator yang dapat menerbitkan, merotasi, atau mencabut Device Key.
              </p>
            ) : errorMsg ? (
              <div className="rounded-md bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
                {errorMsg}
              </div>
            ) : (
              <>
                {keyMeta?.configured && (
                  <dl className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                    <div className="rounded bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 border border-slate-100 dark:border-slate-800">
                      <dt className="text-slate-500 dark:text-slate-400">Prefix Kunci</dt>
                      <dd className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                        {keyMeta.keyPrefix || "—"}
                      </dd>
                    </div>
                    <div className="rounded bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 border border-slate-100 dark:border-slate-800">
                      <dt className="text-slate-500 dark:text-slate-400">Terakhir Dipakai</dt>
                      <dd className="font-mono text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                        {formatWibDateTime(keyMeta.lastUsedAt)}
                      </dd>
                    </div>
                  </dl>
                )}

                {runtimeStatus?.lastSeenAt && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/50 px-2.5 py-1.5 text-[11px] text-blue-800 dark:text-blue-200">
                    <span>Heartbeat Ingest: <strong>{formatWibDateTime(runtimeStatus.lastSeenAt)}</strong></span>
                    <span className="font-mono">
                      {runtimeStatus.lastTemp != null ? `${runtimeStatus.lastTemp}°C` : "—"}
                      {runtimeStatus.lastVolt != null ? ` · ${runtimeStatus.lastVolt}V` : ""}
                    </span>
                  </div>
                )}

                {/* One-time Plaintext Key Reveal */}
                {plainKey && (
                  <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                        Kunci Baru (Hanya Ditampilkan Sekali)
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-[11px] gap-1 bg-white dark:bg-slate-900"
                        onClick={() => copyText(plainKey, "key", "Device Key")}
                      >
                        {copiedField === "key" ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" />
                            Tersalin
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Salin Key
                          </>
                        )}
                      </Button>
                    </div>
                    <code className="block w-full rounded bg-white dark:bg-slate-950 border border-emerald-200 dark:border-emerald-900 px-2.5 py-2 text-xs font-mono break-all select-all text-slate-900 dark:text-slate-100">
                      {plainKey}
                    </code>
                    <p className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90">
                      Simpan di <code>Rahasia.h</code> firmware. Server hanya menyimpan hash SHA-256 sehingga kunci asli tidak bisa dibuka lagi setelah dialog ditutup.
                    </p>
                  </div>
                )}

                {/* Inline Confirmation Banner */}
                {confirmAction && (
                  <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2">
                    <p className="text-xs text-amber-900 dark:text-amber-200">
                      {confirmAction === "rotate"
                        ? `Rotasi akan langsung menonaktifkan kunci lama untuk ${stationId}. Perangkat harus diperbarui dengan kunci baru.`
                        : `Cabut kunci untuk ${stationId}? Semua request ingest ke ApiMeteo Gateway dengan kunci ini akan langsung ditolak (HTTP 401).`}
                    </p>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 text-xs"
                        disabled={mutating !== null}
                        onClick={() => setConfirmAction(null)}
                      >
                        Batal
                      </Button>
                      <Button
                        type="button"
                        variant={confirmAction === "revoke" ? "destructive" : "default"}
                        size="sm"
                        className="h-7 text-xs"
                        disabled={mutating !== null}
                        onClick={confirmAction === "rotate" ? handleIssueOrRotate : handleRevoke}
                      >
                        {mutating !== null && <Loader2 className="h-3 w-3 mr-1 animate-spin" />}
                        {confirmAction === "rotate" ? "Ya, Rotasi Key" : "Ya, Cabut Key"}
                      </Button>
                    </div>
                  </div>
                )}

                {/* Action Row */}
                {!confirmAction && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-xs text-slate-600 dark:text-slate-300 gap-1.5"
                      onClick={() => setShowSnippet((v) => !v)}
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      {showSnippet ? "Sembunyikan Contoh" : "Contoh Uji cURL"}
                    </Button>

                    <div className="flex items-center gap-2">
                      {isKeyActive && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs border-rose-200 text-rose-700 hover:bg-rose-50 dark:border-rose-900/70 dark:text-rose-300 dark:hover:bg-rose-950/40"
                          disabled={loading || mutating !== null}
                          onClick={() => setConfirmAction("revoke")}
                        >
                          <ShieldOff className="h-3.5 w-3.5 mr-1" />
                          Cabut Key
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        className="h-8 text-xs bg-blue-600 hover:bg-blue-700 text-white"
                        disabled={loading || mutating !== null}
                        onClick={() => {
                          if (isKeyActive) {
                            setConfirmAction("rotate")
                          } else {
                            handleIssueOrRotate()
                          }
                        }}
                      >
                        {mutating === "issue" ? (
                          <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5 mr-1" />
                        )}
                        {isKeyActive ? "Rotasi Key" : "Terbitkan Key"}
                      </Button>
                    </div>
                  </div>
                )}

                {/* Optional cURL / Firmware Test Snippet */}
                {showSnippet && (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Contoh POST Batch (Max 60 Record · X-API-Key / X-Device-Key)
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2 text-[11px] text-slate-300 hover:text-white hover:bg-slate-800 gap-1"
                        onClick={() => copyText(sampleCurl, "curl", "Perintah cURL")}
                      >
                        {copiedField === "curl" ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        Salin
                      </Button>
                    </div>
                    <pre className="text-[11px] font-mono overflow-x-auto whitespace-pre-wrap break-all text-emerald-300">
                      {sampleCurl}
                    </pre>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <DialogFooter className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex-row justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => onOpenChange(false)}
          >
            Tutup
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
