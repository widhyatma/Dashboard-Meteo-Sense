import {
  collection,
  doc,
  getDocs,
  updateDoc,
  deleteDoc,
  query,
  where,
  serverTimestamp,
  getDoc,
  setDoc,
  Timestamp, 
} from "firebase/firestore"
import { db } from "@/lib/ConfigFirebase"
import { addLogEvent, LogEvent } from "@/lib/FetchingLogs"
import type { NodeType, ReanalysisNodeMetadata } from "@/lib/nodeRole"

export interface Device {
  id: string
  name: string
  location: string
  registrationDate: string
  coordinates: {
    lat: number
    lng: number
  }
  userId: string
  authToken?: string
  nodeType?: NodeType
  hiddenFromDashboard?: boolean
  reanalysisMeta?: ReanalysisNodeMetadata
}

export interface DeviceToken {
  token: string
  deviceId: string
}

// Generate a unique 10-character ID
const generateUniqueId = () => {
  return Math.random().toString(36).substring(2, 12)
}

// Helper function to format date
const formatDate = (date: Date) => {
  return date.toLocaleString("id-ID", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
}

export function formatRegistrationDate(raw: unknown): string {
  if (raw == null) return "—"

  let parsed: Date | null = null
  if (raw instanceof Timestamp) {
    parsed = raw.toDate()
  } else if (typeof (raw as { toDate?: unknown }).toDate === "function") {
    parsed = (raw as { toDate: () => Date }).toDate()
  } else if (raw instanceof Date) {
    parsed = raw
  } else if (typeof raw === "number" && Number.isFinite(raw)) {
    parsed = new Date(raw < 1e12 ? raw * 1000 : raw)
  } else if (typeof raw === "object") {
    const obj = raw as { seconds?: unknown; _seconds?: unknown }
    const sec = typeof obj.seconds === "number" ? obj.seconds : typeof obj._seconds === "number" ? obj._seconds : null
    if (sec !== null && Number.isFinite(sec)) {
      parsed = new Date(sec * 1000)
    }
  } else if (typeof raw === "string") {
    const trimmed = raw.trim()
    if (!trimmed) return "—"
    const d = new Date(trimmed)
    if (!Number.isNaN(d.getTime())) {
      parsed = d
    } else {
      return trimmed
    }
  }

  if (!parsed || Number.isNaN(parsed.getTime())) return "—"
  return formatDate(parsed)
}

export async function fetchAllDevices(userId: string): Promise<Device[]> {
  try {
    const devicesRef = collection(db, "devices")
    const q = query(devicesRef)
    const querySnapshot = await getDocs(q)

    const devices: Device[] = []
    querySnapshot.forEach((doc) => {
      const data = doc.data()

      const registrationDate = formatRegistrationDate(data.registrationDate ?? data.createdAt)

      devices.push({
        id: doc.id,
        name: data.name,
        location: data.location,
        registrationDate: registrationDate,
        coordinates: data.coordinates || { lat: 0.0, lng: 0.0 },
        userId: data.userId,
        authToken: data.authToken,
        nodeType: data.nodeType,
        hiddenFromDashboard: data.hiddenFromDashboard,
        reanalysisMeta: data.reanalysisMeta,
      })
    })

    return devices
  } catch (error) {
    console.error("Error fetching devices:", error)
    return []
  }
}

export async function fetchDevice(deviceId: string): Promise<Device | null> {
  try {
    const deviceRef = doc(db, "devices", deviceId)
    const docSnap = await getDoc(deviceRef)

    if (!docSnap.exists()) {
      console.warn(`Device ${deviceId} not found.`)
      return null
    }

    const data = docSnap.data()

    const registrationDate = formatRegistrationDate(data.registrationDate ?? data.createdAt)

    return {
      id: docSnap.id,
      name: data.name,
      location: data.location,
      registrationDate: registrationDate,
      coordinates: data.coordinates || { lat: 0.0, lng: 0.0 },
      userId: data.userId,
      authToken: data.authToken,
      nodeType: data.nodeType,
      hiddenFromDashboard: data.hiddenFromDashboard,
      reanalysisMeta: data.reanalysisMeta,
    }
  } catch (error) {
    console.error(`Error fetching device ${deviceId}:`, error)
    return null
  }
}

export async function addDevice(
  deviceData: Omit<Device, "id" | "authToken" | "registrationDate"> & { authToken?: string, customId?: string },
): Promise<Device> {
  try {
    const timestamp = serverTimestamp()
    const newId = deviceData.customId ? deviceData.customId : generateUniqueId()

    const token = deviceData.authToken ? deviceData.authToken : newId

    const deviceRef = doc(db, "devices", newId)

    const newDeviceData = {
      ...deviceData,
      id: newId,
      createdAt: timestamp,
      updatedAt: timestamp,
      registrationDate: new Date(),
      authToken: token,
    }

    // Use setDoc with the custom or auto ID
    await setDoc(deviceRef, newDeviceData)

    const newDevice: Device = {
      id: newId,
      ...deviceData,
      registrationDate: formatDate(new Date()),
      authToken: token,
    }

    // Log device creation
    await addLogEvent(deviceData.userId, newId, "configuration", "Device created", "low", newDevice.name)

    return newDevice
  } catch (error) {
    console.error("Error adding device:", error)
    throw error
  }
}

export async function updateDevice(
  deviceId: string,
  deviceData: Partial<Omit<Device, "id">>,
): Promise<Device | null> {
  try {
    const deviceRef = doc(db, "devices", deviceId)
    await updateDoc(deviceRef, {
      ...deviceData,
      updatedAt: serverTimestamp(),
    })

    const docSnap = await getDoc(deviceRef)
    if (!docSnap.exists()) {
      return null
    }
    const updatedData = docSnap.data() as Device

    // Log device update
    await addLogEvent(updatedData.userId, deviceId, "configuration", "Device updated", "low", updatedData.name)

    return { ...updatedData, id: deviceId }
  } catch (error) {
    console.error("Error updating device:", error)
    return null
  }
}

export async function deleteDevice(deviceId: string): Promise<boolean> {
  try {
    const deviceRef = doc(db, "devices", deviceId)
    const deviceSnap = await getDoc(deviceRef)
    if (!deviceSnap.exists()) {
      return false
    }
    const device = deviceSnap.data() as Device

    await deleteDoc(deviceRef)

    // Log device deletion
    await addLogEvent(device.userId, deviceId, "configuration", "Device deleted", "medium", device.name)

    return true
  } catch (error) {
    console.error("Error deleting device:", error)
    return false
  }
}

export async function generateDeviceToken(deviceId: string): Promise<DeviceToken | null> {
  try {
    const deviceRef = doc(db, "devices", deviceId)
    const deviceSnap = await getDoc(deviceRef)
    if (!deviceSnap.exists()) {
      return null
    }
    const device = deviceSnap.data() as Device

    // For simplicity, we'll just return the existing token (which is the device ID).
    // If a new token is needed, generate it and update the document.
    const token = device.authToken || device.id

    // Log token generation
    await addLogEvent(device.userId, deviceId, "configuration", "Authentication token retrieved", "low", device.name)

    return { token, deviceId }
  } catch (error) {
    console.error("Error generating device token:", error)
    throw error
  }
}