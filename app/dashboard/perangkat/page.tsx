"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { fetchAllDevices, addDevice, updateDevice, deleteDevice, generateDeviceToken, Device } from "@/lib/FetchingDevice"
import { filterPhysicalDevices } from "@/lib/nodeRole"
import { fetchDeviceLocation } from "@/lib/FetchingLocation"
import { fetchSensorMetadata } from "@/lib/apiClient"
import { useToast } from "@/hooks/use-toast"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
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
  MapPin, Calendar, Key, Edit, Trash2, AlertTriangle, Copy, Plus, HardDrive, ChevronRight, ShieldCheck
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
    <Card className={`flex flex-col justify-between rounded-xl border border-slate-200 border-t-2 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs hover:border-slate-300 dark:hover:border-slate-700 transition-colors overflow-hidden ${
      isOnline
        ? "border-t-emerald-500 dark:border-t-emerald-500"
        : "border-t-rose-500 dark:border-t-rose-500"
    }`}>
      <CardHeader className={`pb-3 border-b border-slate-100 dark:border-slate-800/80 ${
        isOnline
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

          <div className={`col-span-2 flex items-center justify-between px-2.5 py-2 rounded-lg border ${
            device.authToken
              ? "bg-emerald-50/50 border-emerald-200/70 dark:bg-emerald-950/20 dark:border-emerald-900/50"
              : "bg-amber-50/50 border-amber-200/70 dark:bg-amber-950/20 dark:border-amber-900/50"
          }`}>
            <span className="text-[11px] text-slate-600 dark:text-slate-300 flex items-center gap-1.5 font-medium">
              <ShieldCheck className={`h-3.5 w-3.5 ${device.authToken ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`} /> Autentikasi API
            </span>
            <span
              className={`text-[11px] font-semibold ${
                device.authToken ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"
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
              onClick={() => onGenerateToken(device.authToken ? device.id : "")}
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

// AddDeviceDialog Component
function AddDeviceDialog({ open, onOpenChange, onAddDevice, onTokenGenerated, trigger }: {
  open: boolean,
  onOpenChange: (open: boolean) => void,
  onAddDevice: (newDevice: Omit<Device, "id" | "authToken" | "registrationDate" | "userId"> & { authToken?: string, customId?: string }) => Promise<Device>,
  onTokenGenerated: (token: string) => void,
  trigger?: React.ReactNode
}) {
  const [newDevice, setNewDevice] = useState({
    name: "",
    location: "",
    latitude: "",
    longitude: "",
    tokenMode: "auto", // "auto" | "manual"
    manualToken: "",
    idMode: "auto", // "auto" | "manual"
    manualId: "",
  })
  const handleAdd = async () => {
    const deviceToAdd: any = {
      name: newDevice.name,
      location: newDevice.location,
      coordinates: {
        lat: parseFloat(newDevice.latitude) || 0,
        lng: parseFloat(newDevice.longitude) || 0,
      },
    }
    if (newDevice.tokenMode === "manual" && newDevice.manualToken) {
      deviceToAdd.authToken = newDevice.manualToken
    }
    if (newDevice.idMode === "manual" && newDevice.manualId) {
      deviceToAdd.customId = newDevice.manualId
    }
    const addedDevice = await onAddDevice(deviceToAdd)
    if (addedDevice && addedDevice.authToken) {
      onTokenGenerated(addedDevice.authToken)
    }
  }
  const handleDetectLocation = async () => {
    try {
      const coords = await fetchDeviceLocation()
      setNewDevice({
        ...newDevice,
        latitude: coords.lat.toString(),
        longitude: coords.lng.toString(),
      })
    } catch (err) {
      alert("Gagal mengambil lokasi perangkat: " + (err as Error).message)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="dark:bg-gray-900">
        <DialogHeader>
          <DialogTitle className="dark:text-gray-100">Tambah Stasiun Cuaca Baru</DialogTitle>
          <DialogDescription className="dark:text-gray-400">Tambahkan stasiun monitoring baru ke jaringan Anda</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4 text-gray-800 dark:text-gray-300">
          <div className="grid gap-2">
            <Label htmlFor="name">Nama Stasiun</Label>
            <Input id="name" placeholder="Nama Stasiun" value={newDevice.name} onChange={(e) => setNewDevice({ ...newDevice, name: e.target.value })} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="location">Lokasi</Label>
            <Input id="location" placeholder="Lokasi Stasiun" value={newDevice.location} onChange={(e) => setNewDevice({ ...newDevice, location: e.target.value })} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <div className="grid gap-2">
              <Label htmlFor="latitude">Latitude</Label>
              <Input id="latitude" placeholder="Garis Lintang" type="number" value={newDevice.latitude} onChange={(e) => setNewDevice({ ...newDevice, latitude: e.target.value })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="longitude">Longitude</Label>
              <Input id="longitude" placeholder="Garis Bujur" type="number" value={newDevice.longitude} onChange={(e) => setNewDevice({ ...newDevice, longitude: e.target.value })} />
            </div>
          </div>
          <Button type="button" variant="secondary" className="w-full mb-2 bg-yellow-100 text-yellow-800 hover:bg-yellow-200 dark:bg-yellow-900/50 dark:text-yellow-300 dark:hover:bg-yellow-900" onClick={handleDetectLocation}>
            Deteksi Lokasi Otomatis
          </Button>
          {/* DeviceRef mode selection */}
          <div className="grid gap-2">
            <Label>ID Perangkat (deviceRef)</Label>
            <div className="flex gap-4">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="idMode"
                  value="auto"
                  checked={newDevice.idMode === "auto"}
                  onChange={() => setNewDevice({ ...newDevice, idMode: "auto" })}
                />
                <span>Otomatis</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="idMode"
                  value="manual"
                  checked={newDevice.idMode === "manual"}
                  onChange={() => setNewDevice({ ...newDevice, idMode: "manual" })}
                />
                <span>Manual</span>
              </label>
            </div>
            {newDevice.idMode === "manual" && (
              <Input
                id="manualId"
                placeholder="Masukkan ID perangkat"
                className="mt-2"
                value={newDevice.manualId}
                onChange={(e) => setNewDevice({ ...newDevice, manualId: e.target.value })}
              />
            )}
          </div>
          {/* Token mode selection */}
          <div className="grid gap-2">
            <Label>Token Perangkat</Label>
            <div className="flex gap-4">
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="tokenMode"
                  value="auto"
                  checked={newDevice.tokenMode === "auto"}
                  onChange={() => setNewDevice({ ...newDevice, tokenMode: "auto" })}
                />
                <span>Otomatis</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="tokenMode"
                  value="manual"
                  checked={newDevice.tokenMode === "manual"}
                  onChange={() => setNewDevice({ ...newDevice, tokenMode: "manual" })}
                />
                <span>Manual</span>
              </label>
            </div>
            {newDevice.tokenMode === "manual" && (
              <Input
                id="manualToken"
                placeholder="Masukkan token perangkat"
                className="mt-2"
                value={newDevice.manualToken}
                onChange={(e) => setNewDevice({ ...newDevice, manualToken: e.target.value })}
              />
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" className="text-gray-800 dark:text-gray-400" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button variant="default" className="bg-blue-600 hover:bg-blue-600/50 text-white" onClick={handleAdd}>Tambah Perangkat</Button>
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
  if (!device) return null
  const handleDetectLocation = async () => {
    try {
      const coords = await fetchDeviceLocation()
      setEditingDevice({
        ...device,
        coordinates: {
          ...device.coordinates,
          lat: coords.lat,
          lng: coords.lng,
        },
      })
    } catch (err) {
      alert("Gagal mengambil lokasi perangkat: " + (err as Error).message)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="dark:bg-gray-900">
        <DialogHeader>
          <DialogTitle className="dark:text-gray-100">Edit Perangkat</DialogTitle>
          <DialogDescription className="dark:text-gray-400">Perbarui informasi perangkat, pengaturan, dan metadata</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4 text-gray-800 dark:text-gray-300">
          <div className="grid gap-2">
            <Label htmlFor="edit-name">Nama Stasiun</Label>
            <Input id="edit-name" value={device.name} onChange={(e) => setEditingDevice({ ...device, name: e.target.value })} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="edit-location">Lokasi</Label>
            <Input id="edit-location" value={device.location} onChange={(e) => setEditingDevice({ ...device, location: e.target.value })} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-lat">Latitude</Label>
              <Input id="edit-lat" type="number" step="0.0001" value={device.coordinates.lat} onChange={(e) => setEditingDevice({ ...device, coordinates: { ...device.coordinates, lat: Number.parseFloat(e.target.value) } })} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-lng">Longitude</Label>
              <Input id="edit-lng" type="number" step="0.0001" value={device.coordinates.lng} onChange={(e) => setEditingDevice({ ...device, coordinates: { ...device.coordinates, lng: Number.parseFloat(e.target.value) } })} />
            </div>
          </div>
          <Button type="button" variant="secondary" className="w-full mb-2 bg-yellow-100 text-yellow-800 hover:bg-yellow-200 dark:bg-yellow-900/50 dark:text-yellow-300 dark:hover:bg-yellow-900" onClick={handleDetectLocation}>
            Deteksi Lokasi Otomatis
          </Button>
        </div>
        <DialogFooter>
          <Button variant="outline" className="text-gray-800 dark:text-gray-400" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button variant="default" className="bg-blue-600 hover:bg-blue-600/50 text-white" onClick={onEditDevice}>Simpan</Button>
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
      <DialogContent className="dark:bg-gray-900">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-6 w-6 text-red-500" />
            <DialogTitle className="dark:text-gray-100">Konfirmasi Penghapusan</DialogTitle>
          </div>
          <DialogDescription className="dark:text-gray-400">
            Apakah Anda yakin ingin menghapus perangkat <strong>{deviceName || "ini"}</strong>? Tindakan ini tidak dapat dibatalkan.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Batal</Button>
          <Button variant="destructive" onClick={() => { onConfirm(); onOpenChange(false) }}>Hapus</Button>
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
  const copyTokenToClipboard = () => {
    navigator.clipboard.writeText(token)
    toast({
      title: "Disalin",
      description: "Token perangkat disalin ke clipboard!",
    })
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="dark:bg-gray-900">
        <DialogHeader>
          <DialogTitle className="dark:text-gray-100">Token Perangkat</DialogTitle>
          <DialogDescription className="dark:text-gray-400">Gunakan token ini untuk mengautentikasi perangkat IoT Anda</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="p-4 bg-blue-50 dark:bg-blue-900/50 rounded-lg">
            <div className="flex items-center justify-between">
              <code className="text-sm font-mono break-all text-blue-700 dark:text-blue-300">{token}</code>
              <Button variant="outline" size="sm" onClick={copyTokenToClipboard} className="ml-2 bg-blue-100 text-blue-700 hover:bg-blue-200 dark:bg-blue-800 dark:text-blue-200 dark:hover:bg-blue-700">
                <Copy className="h-4 w-4" />
              </Button>
            </div>
          </div>
          <div className="text-sm text-blue-500 dark:text-blue-400">
            <p>Simpan token ini dengan aman. Token ini tidak akan kedaluwarsa.</p>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)}>Tutup</Button>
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

  // Replace with actual userId from auth/session
  // const userId = "demo-user-id"

  useEffect(() => {
    // Ambil uid dari Firebase Auth
    const unsubscribe = auth.onAuthStateChanged((user) => {
      setUid(user ? user.uid : null)
    })
    return () => unsubscribe()
  }, [])

  useEffect(() => {
    const loadDevices = async () => {
      if (!uid) return
      setLoading(true)
      const fetched = filterPhysicalDevices(await fetchAllDevices(uid)) // Kecualikan node validator reanalisis (id-11)
      // Ambil status Telemetry untuk setiap device
      const devicesWithStatus = await Promise.all(
        (fetched as Device[]).map(async (device) => {
          let TelemetryStatus: "online" | "offline" = "offline"
          try {
            // Use device.authToken if available, otherwise fall back to device.id
            const token = device.authToken || device.id;
            const meta = await fetchSensorMetadata(token)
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
      throw new Error("User not authenticated");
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
        <div className="flex flex-col items-center justify-center text-center p-16 mt-10 border-2 border-dashed rounded-lg bg-gray-50 dark:bg-gray-800/50 dark:border-gray-700 max-w-2xl mx-auto">
          <HardDrive className="h-16 w-16 text-gray-400 dark:text-gray-500 mb-6" />
          <h2 className="text-2xl font-semibold text-gray-700 dark:text-gray-200">Belum Ada Perangkat di Sistem</h2>
          <p className="text-gray-500 dark:text-gray-400 mt-2 mb-6 max-w-md">Mulai dengan menambahkan perangkat monitoring pertama Anda untuk melihat data cuaca secara real-time.</p>
          <Button
            className="px-6 py-3 rounded-lg flex items-center text-base"
            onClick={() => setShowAddDialog(true)}
          >
            <Plus className="h-5 w-5 mr-2" />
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