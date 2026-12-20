import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit as fsLimit,
  orderBy,
  query,
  setDoc,
} from "firebase/firestore";
import { db } from "@/lib/ConfigFirebase";

export interface LogEvent {
  id: string;
  type: "alert" | "connection" | "disconnection" | "configuration" | "threshold";
  message: string;
  severity: "high" | "medium" | "low";
  timestamp: Date;
  device: string;
  deviceId: string;
  userId: string;
}

export interface LogFilters {
  searchTerm?: string;
  type?: string;
  severity?: string;
  dateRange?: string;
}

const USER_LOGS_ROOT = "user_logs";
const USER_LOGS_SUB = "events";

function eventsCollectionRef(userId: string) {
  return collection(db, USER_LOGS_ROOT, userId, USER_LOGS_SUB);
}

export async function fetchLogs(userId: string, limitCount = 100): Promise<LogEvent[]> {
  if (!userId) return [];
  try {
    const safeLimit = Math.min(500, Math.max(1, limitCount));
    const logsQuery = query(
      eventsCollectionRef(userId),
      orderBy("timestamp", "desc"),
      fsLimit(safeLimit)
    );
    const snapshot = await getDocs(logsQuery);
    if (snapshot.empty) {
      return [];
    }

    return snapshot.docs.map((docSnap) => {
      const data = docSnap.data();
      const rawTs = data.timestamp;
      const tsMs =
        typeof rawTs === "number" && Number.isFinite(rawTs)
          ? rawTs
          : rawTs?.toMillis
            ? rawTs.toMillis()
            : Number(docSnap.id) || Date.now();

      return {
        id: docSnap.id,
        type: (data.type || "alert") as LogEvent["type"],
        message: String(data.message || ""),
        severity: (data.severity || "low") as LogEvent["severity"],
        timestamp: new Date(tsMs),
        device: String(data.device || data.deviceId || ""),
        deviceId: String(data.deviceId || ""),
        userId: String(data.userId || userId),
      };
    });
  } catch (error) {
    console.error("Error fetching logs from Firestore:", error);
    return [];
  }
}

export async function fetchFilteredLogs(userId: string, filters: LogFilters): Promise<LogEvent[]> {
  try {
    const allLogs = await fetchLogs(userId, 500);
    let filteredLogs = allLogs;

    if (filters.searchTerm) {
      const searchTerm = filters.searchTerm.toLowerCase();
      filteredLogs = filteredLogs.filter(
        (log) =>
          log.message.toLowerCase().includes(searchTerm) ||
          log.device.toLowerCase().includes(searchTerm)
      );
    }

    if (filters.type) {
      filteredLogs = filteredLogs.filter((log) => log.type === filters.type);
    }

    if (filters.severity) {
      filteredLogs = filteredLogs.filter((log) => log.severity === filters.severity);
    }

    if (filters.dateRange) {
      const now = new Date();
      let startDate: Date;

      switch (filters.dateRange) {
        case "today":
          startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
          break;
        case "week":
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          break;
        case "month":
          startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
          break;
        default:
          startDate = new Date(0);
      }

      filteredLogs = filteredLogs.filter((log) => log.timestamp >= startDate);
    }

    return filteredLogs;
  } catch (error) {
    console.error("Error filtering logs from Firestore:", error);
    return [];
  }
}

export async function fetchRecentAlerts(userId: string, limitCount = 5): Promise<LogEvent[]> {
  try {
    // 1 single-field ordered query (no composite index required on Standard Edition)
    const allLogs = await fetchLogs(userId, 50);
    return allLogs
      .filter((log) => log.type === "alert" || log.severity === "high")
      .slice(0, limitCount);
  } catch (error) {
    console.error("Error fetching recent alerts from Firestore:", error);
    return [];
  }
}

export async function addLogEvent(
  userId: string,
  deviceId: string,
  type: LogEvent["type"],
  message: string,
  severity: LogEvent["severity"],
  deviceName: string
): Promise<void> {
  try {
    const timestamp = Date.now();
    const docRef = doc(db, USER_LOGS_ROOT, userId, USER_LOGS_SUB, String(timestamp));
    await setDoc(docRef, {
      deviceId,
      type,
      message: String(message).slice(0, 1000),
      severity,
      timestamp,
      device: String(deviceName).slice(0, 120),
      userId,
    });
  } catch (error) {
    console.error("Error adding log event to Firestore:", error);
    throw error;
  }
}

export async function deleteLogEvent(userId: string, logId: string): Promise<void> {
  try {
    const docRef = doc(db, USER_LOGS_ROOT, userId, USER_LOGS_SUB, logId);
    await deleteDoc(docRef);
  } catch (error) {
    console.error("Error deleting log event from Firestore:", error);
    throw error;
  }
}
