import {
  collection,
  doc,
  getDocs,
  getDoc,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  limit,
  serverTimestamp,
  Timestamp,
} from "firebase/firestore";
import { db } from "@/lib/ConfigFirebase";

export type ForecastStatus = "draft" | "published" | "archived";

export interface ForecastRowData {
  time: string;
  conditionMain: string;
  probMain: string;
  conditionSub: string;
  probSub: string;
  temperature: number | "";
  temperatureError: number | "";
  humidity: number | "";
  humidityError: number | "";
  heatIndex: number | "";
  heatIndexError: number | "";
}

export interface Forecast {
  id?: string;
  deviceId: string;
  deviceName: string;
  latitude: number;
  longitude: number;
  createdAt?: Timestamp | Date | any;
  forecastDate: string; // YYYY-MM-DD
  forecasterId: string;
  forecasterName: string;
  forecastSource: string;
  notes: string;
  hourlyData: ForecastRowData[];
  status: ForecastStatus;
  version: number;
  parentForecastId?: string;
  engineVersion?: string;
}

const FORECASTS_COLLECTION = "forecasts";

/**
 * Membangun Document ID kronologis berbasis waktu pembuatan (WIB / UTC+7)
 * agar daftar dokumen di Firebase Console otomatis urut berdasarkan `createdAt`
 * sekaligus mempertahankan identitas stasiun dan versi prakiraan hari itu.
 * Contoh: `20261225_191732_id-05_v1`
 */
export function buildForecastDocId(
  createdAtDate: Date,
  deviceId: string,
  version: number
): string {
  const wibMs = createdAtDate.getTime() + 7 * 60 * 60 * 1000;
  const wib = new Date(wibMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  const datePart = `${wib.getUTCFullYear()}${pad(wib.getUTCMonth() + 1)}${pad(wib.getUTCDate())}`;
  const timePart = `${pad(wib.getUTCHours())}${pad(wib.getUTCMinutes())}${pad(wib.getUTCSeconds())}`;
  const safeDevice = (deviceId || "unknown").replace(/[^a-zA-Z0-9_-]/g, "");
  const safeVersion = Number.isFinite(version) && version >= 1 ? Math.floor(version) : 1;
  return `${datePart}_${timePart}_${safeDevice}_v${safeVersion}`;
}

export async function saveForecast(forecast: Omit<Forecast, "id" | "createdAt" | "version">): Promise<string> {
  const forecastsRef = collection(db, FORECASTS_COLLECTION);
  
  // Check for existing forecast for this device and date to determine version
  const q = query(
    forecastsRef,
    where("deviceId", "==", forecast.deviceId),
    where("forecastDate", "==", forecast.forecastDate),
    orderBy("createdAt", "desc")
  );

  const querySnapshot = await getDocs(q);
  let nextVersion = 1;
  let parentForecastId = null;

  if (!querySnapshot.empty) {
    const latestDoc = querySnapshot.docs[0];
    const latestData = latestDoc.data() as Forecast;
    nextVersion = (latestData.version || 1) + 1;
    parentForecastId = latestDoc.id;
  }

  const now = new Date();
  let docId = buildForecastDocId(now, forecast.deviceId, nextVersion);
  let docRef = doc(forecastsRef, docId);

  // Guard jika ada 2 penyimpanan pada detik yang sama
  const existing = await getDoc(docRef);
  if (existing.exists()) {
    docId = `${docId}_${String(now.getMilliseconds()).padStart(3, "0")}`;
    docRef = doc(forecastsRef, docId);
  }

  await setDoc(docRef, {
    ...forecast,
    version: nextVersion,
    parentForecastId: parentForecastId,
    createdAt: serverTimestamp(),
  });

  return docId;
}

export async function getForecastHistory(filters?: { deviceId?: string }): Promise<Forecast[]> {
  const forecastsRef = collection(db, FORECASTS_COLLECTION);
  
  let q = query(forecastsRef, orderBy("createdAt", "desc"), limit(50));
  
  if (filters?.deviceId && filters.deviceId !== "ALL") {
    q = query(forecastsRef, where("deviceId", "==", filters.deviceId), orderBy("createdAt", "desc"), limit(50));
  }

  const querySnapshot = await getDocs(q);
  const forecasts: Forecast[] = [];
  querySnapshot.forEach((doc) => {
    forecasts.push({ id: doc.id, ...doc.data() } as Forecast);
  });

  return forecasts;
}

export async function getForecastById(id: string): Promise<Forecast | null> {
  const docRef = doc(db, FORECASTS_COLLECTION, id);
  const docSnap = await getDoc(docRef);

  if (docSnap.exists()) {
    return { id: docSnap.id, ...docSnap.data() } as Forecast;
  } else {
    return null;
  }
}

export async function updateForecast(id: string, data: Partial<Forecast>): Promise<void> {
  const docRef = doc(db, FORECASTS_COLLECTION, id);
  await updateDoc(docRef, {
    ...data,
    updatedAt: serverTimestamp(),
  });
}

export async function updateForecastStatus(id: string, status: ForecastStatus): Promise<void> {
  const docRef = doc(db, FORECASTS_COLLECTION, id);
  await updateDoc(docRef, {
    status,
    updatedAt: serverTimestamp(),
  });
}

export async function deleteForecast(id: string): Promise<void> {
  const docRef = doc(db, FORECASTS_COLLECTION, id);
  await deleteDoc(docRef);
}
