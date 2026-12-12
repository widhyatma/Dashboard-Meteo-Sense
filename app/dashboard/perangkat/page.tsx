// app/dashboard/perangkat/page.tsx
"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { fetchAllDevices, addDevice, updateDevice, deleteDevice, generateDeviceToken, Device } from "@/lib/FetchingDevice"
import { filterPhysicalDevices } from "@/lib/nodeRole"
import { fetchDeviceLocation } from "@/lib/FetchingLocation"
import { fetchSensorMetadata } from "@/lib/apiClient"
import { useToast } from "@/hooks/use-toast"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  MapPin,
  Calendar,
  Key,
  Edit,
  Trash2,
  AlertTriangle,
  Copy,
  Check,
  Plus,
  HardDrive,
  ChevronRight,
  ShieldCheck,
  LocateFixed,
  Loader2,
} from "lucide-react"
import { auth } from "@/lib/ConfigFirebase"
import { PageHeaderBanner } from "@/components/ui/PageHeaderBanner"

// DeviceCard Component (Matte Operational Card)
function DeviceCard({ device, onEdit, onDelete, onGenerateToken }: {
  device: Device & { TelemetryStatus?: "online" | "offline" },
  onEdit: (device: Device) => void,
  onDelete: (device: { id: string; name: string }) => void,
  onGenerateToken: (id: string) => void
}) {
  const isOnline = device.TelemetryStatus === "online"

  return (
    <Card className={`flex flex-col justify-between rounded-xl border border-slate-200 border-t-2 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs hover:border-slate-300 dark:hover:border-slate-700 transition-colors overflow-hidden ${isOnline
        ? "border-t-emerald-500 dark:border-t-emerald-500"
        : "border-t-rose-500 dark:border-t-rose-500"
      }`}>
      <CardHeader className={`pb-3 border-b border-slate-100 dark:border-slate-800/80 ${isOnline
          ? "bg-emerald-50/35 dark:bg-emerald-950/15"
          : "bg-rose-50/35 dark:bg-rose-950/15"
        }`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link
              href={`/dashboard/perangkat/${device.id}`}
              className="group inline-flex items-center gap-1 text-base font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
            >
              <span className="truncate">{device.name}</span>
              <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-blue-500 group-hover:translate-x-0.5 transition-all shrink-0" />
            </Link>
            <div className="mt-1 inline-flex items-center rounded bg-white/80 dark:bg-slate-800/90 border border-slate-200/70 dark:border-slate-700/70 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 truncate">
              ID: {device.id}
            </div>
          </div>

          <Badge
            variant="outline"
            className={
              isOnline
                ? "shrink-0 gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 font-medium"
                : "shrink-0 gap-1.5 border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 font-medium"
            }
          >
            <span className={`h-1.5 w-1.5 rounded-full ${isOnline ? "bg-emerald-500" : "bg-rose-500"}`} />
            {isOnline ? "Online" : "Offline"}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-3 text-xs">
          <div className="col-span-2 min-w-0 flex items-start gap-2.5">
            <span className="p-1.5 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/50 dark:text-blue-400 shrink-0 mt-0.5">
              <MapPin className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Lokasi Stasiun</dt>
              <dd className="mt-0.5 font-medium text-slate-800 dark:text-slate-200 truncate" title={device.location}>
                {device.location || "—"}
              </dd>
            </div>
          </div>

          <div className="min-w-0 rounded-lg bg-sky-50/50 dark:bg-sky-950/20 border border-sky-100 dark:border-sky-900/40 px-2.5 py-2">
            <dt className="text-[11px] font-medium text-sky-700 dark:text-sky-400">Koordinat</dt>
            <dd className="mt-0.5 font-mono tabular-nums text-slate-800 dark:text-slate-200 truncate">
              {device.coordinates.lat.toFixed(4)}, {device.coordinates.lng.toFixed(4)}
            </dd>
          </div>

          <div className="min-w-0 rounded-lg bg-indigo-50/50 dark:bg-indigo-950/20 border border-indigo-100 dark:border-indigo-900/40 px-2.5 py-2">
            <dt className="text-[11px] font-medium text-indigo-700 dark:text-indigo-400 flex items-center gap-1">
              <Calendar className="h-3 w-3 shrink-0" /> Registrasi
            </dt>
            <dd className="mt-0.5 tabular-nums text-slate-800 dark:text-slate-200 truncate">
              {device.registrationDate || "—"}
            </dd>
          </div>

          <div className={`col-span-2 flex items-center justify-between px-2.5 py-2 rounded-lg border ${device.authToken
              ? "bg-emerald-50/50 border-emerald-200/70 dark:bg-emerald-950/20 dark:border-emerald-900/50"
              : "bg-amber-50/50 border-amber-200/70 dark:bg-amber-950/20 dark:border-amber-900/50"
            }`}>
            <span className="text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-1.5 font-medium">
              <ShieldCheck className={`h-3.5 w-3.5 ${device.authToken ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`} /> Autentikasi API
            </span>
            <span
              className={`text-[11px] font-semibold ${device.authToken ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"
                }`}
            >
              {device.authToken ? "Token Terpasang" : "Belum Diterbitkan"}
            </span>
          </div>
        </dl>

        <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
          <Button
            variant="outline"
            size="sm"
            asChild
            className="h-8 text-xs font-medium border-blue-200 bg-blue-50/70 text-blue-700 hover:bg-blue-100 hover:text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/50"
          >
            <Link href={`/dashboard/perangkat/${device.id}`}>Detail</Link>
          </Button>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => onEdit(device)}>
              <Edit className="h-3 w-3 mr-1 text-slate-500 dark:text-slate-400" /> Edit
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs border-amber-200/80 text-amber-800 hover:bg-amber-50 dark:border-amber-900/60 dark:text-amber-300 dark:hover:bg-amber-950/40"
              onClick={() => onGenerateToken(device.id)}
            >
              <Key className="h-3 w-3 mr-1" /> Token
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              aria-label={`Hapus ${device.name}`}
              title={`Hapus ${device.name}`}
              onClick={() => onDelete({ id: device.id, name: device.name })}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

// Segmented Mode Toggle (Auto / Manual)
function ModeToggle({
  value,
  onChange,
  label,
}: {
  value: "auto" | "manual"
  onChange: (val: "auto" | "manual") => void
  label: string
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex items-center rounded-md bg-slate-100 p-0.5 text-[11px] font-medium dark:bg-slate-800"
    >
      {(["auto", "manual"] as const).map((mode) => (
        <button
          key={mode}
          type="button"
          onClick={() => onChange(mode)}
          className={`rounded px-2.5 py-1 transition-colors ${value === mode
              ? "bg-white text-blue-700 shadow-2xs dark:bg-slate-900 dark:text-blue-400"
              : "text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
            }`}
        >
          {mode === "auto" ? "Otomatis" : "Manual"}
        </button>
      ))}
    </div>
  )
}

const INITIAL_NEW_DEVICE = {
  name: "",
  location: "",
  latitude: "",
  longitude: "",
  tokenMode: "auto" as "auto" | "manual",
  manualToken: "",
  idMode: "auto" as "auto" | "manual",
  manualId: "",
}

// AddDeviceDialog Component
function AddDeviceDialog({ open, onOpenChange, onAddDevice, onTokenGenerated, trigger }: {
  open: boolean,
  onOpenChange: (open: boolean) => void,
  onAddDevice: (newDevice: Omit<Device, "id" | "authToken" | "registrationDate" | "userId"> & { authToken?: string, customId?: string }) => Promise<Device>,
  onTokenGenerated: (token: string) => void,
  trigger?: React.ReactNode
}) {
  const { toast } = useToast()
  const [newDevice, setNewDevice] = useState(INITIAL_NEW_DEVICE)
  const [submitting, setSubmitting] = useState(false)
  const [locating, setLocating] = useState(false)

  useEffect(() => {
    if (!open) setNewDevice(INITIAL_NEW_DEVICE)
  }, [open])

  const handleAdd = async () => {
    if (!newDevice.name.trim()) return
    setSubmitting(true)
    try {
      const deviceToAdd: Omit<Device, "id" | "authToken" | "registrationDate" | "userId"> & {
        authToken?: string
        customId?: string
      } = {
        name: newDevice.name.trim(),
        location: newDevice.location.trim(),
        coordinates: {
          lat: parseFloat(newDevice.latitude) || 0,
          lng: parseFloat(newDevice.longitude) || 0,
        },
      }
      if (newDevice.tokenMode === "manual" && newDevice.manualToken.trim()) {
        deviceToAdd.authToken = newDevice.manualToken.trim()
      }
      if (newDevice.idMode === "manual" && newDevice.manualId.trim()) {
        deviceToAdd.customId = newDevice.manualId.trim()
      }
      const addedDevice = await onAddDevice(deviceToAdd)
      if (addedDevice?.authToken) {
        onTokenGenerated(addedDevice.authToken)
      }
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal menambah perangkat",
        description: (err as Error).message,
      })
    } finally {
      setSubmitting(false)
    }
  }

  const handleDetectLocation = async () => {
    setLocating(true)
    try {
      const coords = await fetchDeviceLocation()
      setNewDevice((prev) => ({
        ...prev,
        latitude: coords.lat.toFixed(6),
        longitude: coords.lng.toFixed(6),
      }))
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal mendeteksi lokasi",
        description: (err as Error).message,
      })
    } finally {
      setLocating(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-[460px] p-0 gap-0 overflow-hidden rounded-xl border border-slate-200 border-t-2 border-t-blue-500 dark:border-slate-800 dark:border-t-blue-500 bg-white dark:bg-slate-900">
        <DialogHeader className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-row items-center gap-3 space-y-0 text-left">
          <span className="p-2 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 shrink-0">
            <Plus className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Tambah Perangkat
            </DialogTitle>
            <DialogDescription className="sr-only">
              Formulir penambahan stasiun cuaca baru
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="px-5 py-4 space-y-4">
          <div className="grid gap-1.5">
            <Label htmlFor="add-name" className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Nama Stasiun
            </Label>
            <Input
              id="add-name"
              placeholder="Contoh: AWS Riset 04"
              className="h-9 text-sm"
              value={newDevice.name}
              onChange={(e) => setNewDevice({ ...newDevice, name: e.target.value })}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="add-location" className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Lokasi
            </Label>
            <Input
              id="add-location"
              placeholder="Kecamatan, Kabupaten"
              className="h-9 text-sm"
              value={newDevice.location}
              onChange={(e) => setNewDevice({ ...newDevice, location: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Koordinat
              </Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={locating}
                onClick={handleDetectLocation}
                className="h-6 px-2 gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/50"
              >
                {locating ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <LocateFixed className="h-3 w-3" />
                )}
                Deteksi GPS
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Input
                id="add-lat"
                aria-label="Latitude"
                placeholder="Latitude"
                type="number"
                step="any"
                className="h-9 text-sm font-mono tabular-nums"
                value={newDevice.latitude}
                onChange={(e) => setNewDevice({ ...newDevice, latitude: e.target.value })}
              />
              <Input
                id="add-lng"
                aria-label="Longitude"
                placeholder="Longitude"
                type="number"
                step="any"
                className="h-9 text-sm font-mono tabular-nums"
                value={newDevice.longitude}
                onChange={(e) => setNewDevice({ ...newDevice, longitude: e.target.value })}
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  ID Perangkat
                </Label>
                <ModeToggle
                  label="Mode ID Perangkat"
                  value={newDevice.idMode}
                  onChange={(mode) => setNewDevice({ ...newDevice, idMode: mode })}
                />
              </div>
              {newDevice.idMode === "manual" && (
                <Input
                  id="manualId"
                  placeholder="id-06"
                  className="h-9 text-sm font-mono"
                  value={newDevice.manualId}
                  onChange={(e) => setNewDevice({ ...newDevice, manualId: e.target.value })}
                />
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Token API
                </Label>
                <ModeToggle
                  label="Mode Token API"
                  value={newDevice.tokenMode}
                  onChange={(mode) => setNewDevice({ ...newDevice, tokenMode: mode })}
                />
              </div>
              {newDevice.tokenMode === "manual" && (
                <Input
                  id="manualToken"
                  placeholder="Masukkan token"
                  className="h-9 text-sm font-mono"
                  value={newDevice.manualToken}
                  onChange={(e) => setNewDevice({ ...newDevice, manualToken: e.target.value })}
                />
              )}
            </div>
          </div>
        </div>

        <DialogFooter className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex-row justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => onOpenChange(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={submitting || !newDevice.name.trim()}
            className="h-8 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white"
            onClick={handleAdd}
          >
            {submitting ? "Menyimpan..." : "Simpan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// EditDeviceDialog Component
function EditDeviceDialog({ open, onOpenChange, device, onEditDevice, setEditingDevice }: {
  open: boolean,
  onOpenChange: (open: boolean) => void,
  device: Device | null,
  onEditDevice: () => Promise<void>,
  setEditingDevice: (device: Device | null) => void
}) {
  const { toast } = useToast()
  const [latInput, setLatInput] = useState("")
  const [lngInput, setLngInput] = useState("")
  const [saving, setSaving] = useState(false)
  const [locating, setLocating] = useState(false)

  useEffect(() => {
    if (device && open) {
      setLatInput(String(device.coordinates.lat ?? ""))
      setLngInput(String(device.coordinates.lng ?? ""))
    }
  }, [device?.id, open])

  if (!device) return null

  const handleLatChange = (val: string) => {
    setLatInput(val)
    const parsed = Number.parseFloat(val)
    if (Number.isFinite(parsed)) {
      setEditingDevice({ ...device, coordinates: { ...device.coordinates, lat: parsed } })
    }
  }

  const handleLngChange = (val: string) => {
    setLngInput(val)
    const parsed = Number.parseFloat(val)
    if (Number.isFinite(parsed)) {
      setEditingDevice({ ...device, coordinates: { ...device.coordinates, lng: parsed } })
    }
  }

  const handleDetectLocation = async () => {
    setLocating(true)
    try {
      const coords = await fetchDeviceLocation()
      setLatInput(coords.lat.toFixed(6))
      setLngInput(coords.lng.toFixed(6))
      setEditingDevice({
        ...device,
        coordinates: {
          ...device.coordinates,
          lat: coords.lat,
          lng: coords.lng,
        },
      })
    } catch (err) {
      toast({
        variant: "destructive",
        title: "Gagal mendeteksi lokasi",
        description: (err as Error).message,
      })
    } finally {
      setLocating(false)
    }
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      await onEditDevice()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px] p-0 gap-0 overflow-hidden rounded-xl border border-slate-200 border-t-2 border-t-blue-500 dark:border-slate-800 dark:border-t-blue-500 bg-white dark:bg-slate-900">
        <DialogHeader className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-row items-center gap-3 space-y-0 text-left">
          <span className="p-2 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 shrink-0">
            <Edit className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Edit Perangkat
            </DialogTitle>
            <DialogDescription className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
              ID: {device.id}
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="px-5 py-4 space-y-4">
          <div className="grid gap-1.5">
            <Label htmlFor="edit-name" className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Nama Stasiun
            </Label>
            <Input
              id="edit-name"
              className="h-9 text-sm"
              value={device.name}
              onChange={(e) => setEditingDevice({ ...device, name: e.target.value })}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="edit-location" className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Lokasi
            </Label>
            <Input
              id="edit-location"
              className="h-9 text-sm"
              value={device.location}
              onChange={(e) => setEditingDevice({ ...device, location: e.target.value })}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Koordinat
              </Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={locating}
                onClick={handleDetectLocation}
                className="h-6 px-2 gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/50"
              >
                {locating ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <LocateFixed className="h-3 w-3" />
                )}
                Deteksi GPS
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Input
                id="edit-lat"
                aria-label="Latitude"
                type="number"
                step="any"
                className="h-9 text-sm font-mono tabular-nums"
                value={latInput}
                onChange={(e) => handleLatChange(e.target.value)}
              />
              <Input
                id="edit-lng"
                aria-label="Longitude"
                type="number"
                step="any"
                className="h-9 text-sm font-mono tabular-nums"
                value={lngInput}
                onChange={(e) => handleLngChange(e.target.value)}
              />
            </div>
          </div>
        </div>

        <DialogFooter className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex-row justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => onOpenChange(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || !device.name.trim()}
            className="h-8 text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white"
            onClick={handleSave}
          >
            {saving ? "Menyimpan..." : "Simpan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// DeleteConfirmationDialog Component
function DeleteConfirmationDialog({ open, onOpenChange, onConfirm, deviceName }: {
  open: boolean,
  onOpenChange: (open: boolean) => void,
  onConfirm: () => void,
  deviceName?: string | null
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[400px] p-0 gap-0 overflow-hidden rounded-xl border border-slate-200 border-t-2 border-t-rose-500 dark:border-slate-800 dark:border-t-rose-500 bg-white dark:bg-slate-900">
        <DialogHeader className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-rose-50/40 dark:bg-rose-950/15 flex flex-row items-center gap-3 space-y-0 text-left">
          <span className="p-2 rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400 shrink-0">
            <AlertTriangle className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Hapus Perangkat
            </DialogTitle>
            <DialogDescription className="sr-only">
              Konfirmasi penghapusan perangkat
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="px-5 py-4 text-sm text-slate-600 dark:text-slate-300">
          Hapus permanen{" "}
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {deviceName || "perangkat ini"}
          </span>
          ? Tindakan ini tidak dapat dibatalkan.
        </div>

        <DialogFooter className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex-row justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => onOpenChange(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            className="h-8 text-xs font-semibold bg-rose-600 hover:bg-rose-700"
            onClick={() => { onConfirm(); onOpenChange(false) }}
          >
            Hapus
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// DeviceTokenDialog Component
function DeviceTokenDialog({ open, onOpenChange, token }: {
  open: boolean,
  onOpenChange: (open: boolean) => void,
  token: string
}) {
  const { toast } = useToast()
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open) setCopied(false)
  }, [open])

  const copyTokenToClipboard = async () => {
    try {
      await navigator.clipboard.writeText(token)
      setCopied(true)
      toast({
        title: "Token disalin",
        description: "Siap ditempel ke konfigurasi perangkat.",
      })
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast({
        variant: "destructive",
        title: "Gagal menyalin token",
      })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px] p-0 gap-0 overflow-hidden rounded-xl border border-slate-200 border-t-2 border-t-amber-500 dark:border-slate-800 dark:border-t-amber-500 bg-white dark:bg-slate-900">
        <DialogHeader className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 bg-amber-50/40 dark:bg-amber-950/15 flex flex-row items-center gap-3 space-y-0 text-left">
          <span className="p-2 rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400 shrink-0">
            <Key className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <DialogTitle className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Token API Perangkat
            </DialogTitle>
            <DialogDescription className="sr-only">
              Salin token autentikasi API perangkat
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="px-5 py-4 space-y-3">
          <div className="flex items-center justify-between gap-2 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70">
            <code className="text-xs font-mono break-all text-slate-900 dark:text-slate-100 select-all">
              {token}
            </code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={copyTokenToClipboard}
              className="h-8 px-2.5 shrink-0 gap-1.5 text-xs"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  Tersalin
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Salin
                </>
              )}
            </Button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Simpan di konfigurasi firmware. Token aktif tanpa masa kedaluwarsa.
          </p>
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

// Main Page Component
export default function PerangkatPage() {
  const [devices, setDevices] = useState<(Device & { TelemetryStatus?: "online" | "offline" })[]>([])
  const [loading, setLoading] = useState(true)
  const [showAddDialog, setShowAddDialog] = useState(false)
  const [showEditDialog, setShowEditDialog] = useState(false)
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [showTokenDialog, setShowTokenDialog] = useState(false)
  const [editingDevice, setEditingDevice] = useState<Device | null>(null)
  const [deletingDevice, setDeletingDevice] = useState<{ id: string; name: string } | null>(null)
  const [token, setToken] = useState<string>("")
  const [uid, setUid] = useState<string | null>(null)

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((user) => {
      setUid(user ? user.uid : null)
    })
    return () => unsubscribe()
  }, [])

  useEffect(() => {
    const loadDevices = async () => {
      if (!uid) return
      setLoading(true)
      const fetched = filterPhysicalDevices(await fetchAllDevices(uid))
      const devicesWithStatus = await Promise.all(
        (fetched as Device[]).map(async (device) => {
          let TelemetryStatus: "online" | "offline" = "offline"
          try {
            const sensorToken = device.authToken || device.id
            const meta = await fetchSensorMetadata(sensorToken)
            TelemetryStatus = meta.TelemetryStatus
          } catch {
            TelemetryStatus = "offline"
          }
          return { ...device, TelemetryStatus }
        })
      )
      setDevices(devicesWithStatus)
      setLoading(false)
    }
    loadDevices()
  }, [uid])

  const handleAddDevice = async (newDevice: Omit<Device, "id" | "authToken" | "registrationDate" | "userId"> & { authToken?: string, customId?: string }) => {
    if (!uid) {
      throw new Error("User not authenticated")
    }
    const added = await addDevice({ ...newDevice, userId: uid })
    setDevices((prev) => [...prev, added as Device])
    setShowAddDialog(false)
    return added
  }

  const handleEditDevice = async () => {
    if (!editingDevice) return
    const updated = await updateDevice(editingDevice.id, editingDevice)
    if (updated) {
      setDevices((prev) =>
        prev.map((d) => (d.id === updated.id ? { ...d, ...updated } : d))
      )
    }
    setShowEditDialog(false)
    setEditingDevice(null)
  }

  const handleDeleteDevice = async () => {
    if (!deletingDevice) return
    const success = await deleteDevice(deletingDevice.id)
    if (success) {
      setDevices((prev) => prev.filter((d) => d.id !== deletingDevice.id))
    }
    setShowDeleteDialog(false)
    setDeletingDevice(null)
  }

  const handleGenerateToken = async (id: string) => {
    const result = await generateDeviceToken(id)
    if (result) {
      setDevices((prev) =>
        prev.map((d) => (d.id === id ? { ...d, authToken: result.token } : d))
      )
      setToken(result.token)
      setShowTokenDialog(true)
    }
  }

  return (
    <div className="space-y-6">
      {/* Unified Single Header Banner */}
      <PageHeaderBanner
        gradient="blue"
        icon={HardDrive}
        title="Pengelolaan Perangkat"
        subtitle="Konfigurasi stasiun sensor cuaca, token autentikasi API, dan pemantauan status konektivitas perangkat"
        actions={
          <AddDeviceDialog
            open={showAddDialog}
            onOpenChange={setShowAddDialog}
            onAddDevice={handleAddDevice}
            onTokenGenerated={(token) => { setToken(token); setShowTokenDialog(true) }}
            trigger={
              <Button
                className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs h-8 font-semibold shadow-sm"
                onClick={() => setShowAddDialog(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Tambah Perangkat</span>
              </Button>
            }
          />
        }
      />

      {loading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Card key={i} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex items-start justify-between">
                <div className="space-y-1.5">
                  <Skeleton className="h-5 w-40" />
                  <Skeleton className="h-3 w-20" />
                </div>
                <Skeleton className="h-6 w-16 rounded-full" />
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2">
                <Skeleton className="h-8 w-full col-span-2" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
              <div className="flex justify-between pt-2">
                <Skeleton className="h-8 w-16" />
                <Skeleton className="h-8 w-36" />
              </div>
            </Card>
          ))}
        </div>
      ) : devices.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {devices.map((device) => (
            <DeviceCard
              key={device.id}
              device={device}
              onEdit={(d) => { setEditingDevice(d); setShowEditDialog(true) }}
              onDelete={(d) => { setDeletingDevice(d); setShowDeleteDialog(true) }}
              onGenerateToken={handleGenerateToken}
            />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center text-center p-16 mt-10 border-2 border-dashed rounded-lg bg-slate-50 dark:bg-slate-900/50 dark:border-slate-800 max-w-2xl mx-auto">
          <HardDrive className="h-14 w-14 text-slate-400 dark:text-slate-500 mb-4" />
          <h2 className="text-xl font-semibold text-slate-800 dark:text-slate-200">Belum Ada Perangkat</h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5 mb-5 max-w-sm">
            Tambahkan stasiun pertama untuk mulai memantau telemetri.
          </p>
          <Button
            size="sm"
            className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
            onClick={() => setShowAddDialog(true)}
          >
            <Plus className="h-4 w-4" />
            Tambah Perangkat
          </Button>
        </div>
      )}

      <EditDeviceDialog
        open={showEditDialog}
        onOpenChange={setShowEditDialog}
        device={editingDevice}
        onEditDevice={handleEditDevice}
        setEditingDevice={setEditingDevice}
      />

      <DeleteConfirmationDialog
        open={showDeleteDialog}
        onOpenChange={setShowDeleteDialog}
        onConfirm={handleDeleteDevice}
        deviceName={deletingDevice?.name}
      />

      <DeviceTokenDialog
        open={showTokenDialog}
        onOpenChange={setShowTokenDialog}
        token={token}
      />
    </div>
  )
}