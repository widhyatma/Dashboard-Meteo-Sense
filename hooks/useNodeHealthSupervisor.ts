"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { isReanalysisNode } from "@/lib/nodeRole";
import type { NodeHealthReport } from "@/lib/nodeHealthTypes";

interface UseNodeHealthSupervisorOptions {
  enabled?: boolean;
  intervalMs?: number; // default: 120,000 (2 minutes)
  notifyToast?: boolean;
}

export function useNodeHealthSupervisor(options: UseNodeHealthSupervisorOptions = {}) {
  const { enabled = true, intervalMs = 120000, notifyToast = true } = options;
  const { user, profile, loading } = useAuth();
  const { toast } = useToast();
  const isAdmin = !loading && Boolean(user) && profile?.role === "Admin";

  const [reports, setReports] = useState<NodeHealthReport[]>([]);
  const [lastChecked, setLastChecked] = useState<Date | null>(null);
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Track already notified alert keys to avoid spamming the user on every interval tick
  const notifiedKeysRef = useRef<Set<string>>(new Set());
  const lastCheckTimeRef = useRef<number>(0);

  const runHealthCheck = useCallback(async () => {
    if (!user?.uid || !enabled || !isAdmin) return;

    // Skip if page is hidden in background
    if (typeof document !== "undefined" && document.visibilityState !== "visible") {
      return;
    }

    setIsChecking(true);
    setError(null);

    try {
      const idToken = await user.getIdToken();
      const res = await fetch("/api/system/node-health", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ userId: user.uid }),
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: Gagal memuat status kesehatan node`);
      }

      const data = await res.json();
      const rawReports: NodeHealthReport[] = Array.isArray(data.reports) ? data.reports : [];
      const fetchedReports = rawReports.filter((item) => !isReanalysisNode(item.deviceId));

      setReports(fetchedReports);
      const now = new Date();
      setLastChecked(now);
      lastCheckTimeRef.current = now.getTime();

      // Trigger user-facing Toast for new alerts
      if (notifyToast) {
        fetchedReports.forEach((item) => {
          if (!item.alert) return;

          const alertKey = `${item.deviceId}_${item.alert.type}`;
          if (!notifiedKeysRef.current.has(alertKey)) {
            notifiedKeysRef.current.add(alertKey);

            if (item.alert.type === "offline") {
              toast({
                title: `Stasiun Offline: ${item.deviceName}`,
                description: item.alert.message,
                variant: "destructive",
              });
            } else if (item.alert.type === "battery_critical") {
              toast({
                title: `Baterai Kritis: ${item.deviceName}`,
                description: item.alert.message,
                variant: "destructive",
              });
            } else if (item.alert.type === "battery_low") {
              toast({
                title: `Baterai Lemah: ${item.deviceName}`,
                description: item.alert.message,
              });
            } else if (item.alert.type === "temp_extreme_high") {
              toast({
                title: `Bahaya Panas Ekstrem: ${item.deviceName}`,
                description: item.alert.message,
                variant: "destructive",
              });
            } else if (item.alert.type === "temp_rapid_rise") {
              toast({
                title: `Lonjakan Suhu Cepat: ${item.deviceName}`,
                description: item.alert.message,
                variant: item.alert.severity === "high" ? "destructive" : "default",
              });
            } else if (item.alert.type === "temp_sensor_error") {
              toast({
                title: `Anomali Sensor Suhu: ${item.deviceName}`,
                description: item.alert.message,
                variant: "destructive",
              });
            } else if (item.alert.type === "temp_high_warning") {
              toast({
                title: `Waspada Suhu Tinggi: ${item.deviceName}`,
                description: item.alert.message,
              });
            } else if (item.alert.type === "temp_extreme_low") {
              toast({
                title: `Anomali Suhu Dingin: ${item.deviceName}`,
                description: item.alert.message,
              });
            }
          }
        });

        // Clean up resolved alerts from notified set
        fetchedReports.forEach((item) => {
          if (item.status === "online") {
            notifiedKeysRef.current.delete(`${item.deviceId}_offline`);
          }
          if (item.batteryStatus === "normal") {
            notifiedKeysRef.current.delete(`${item.deviceId}_battery_low`);
            notifiedKeysRef.current.delete(`${item.deviceId}_battery_critical`);
          }
          if (item.tempStatus === "normal") {
            notifiedKeysRef.current.delete(`${item.deviceId}_temp_rapid_rise`);
            notifiedKeysRef.current.delete(`${item.deviceId}_temp_extreme_high`);
            notifiedKeysRef.current.delete(`${item.deviceId}_temp_high_warning`);
            notifiedKeysRef.current.delete(`${item.deviceId}_temp_sensor_error`);
            notifiedKeysRef.current.delete(`${item.deviceId}_temp_extreme_low`);
          }
        });
      }
    } catch (err: any) {
      console.warn("[NodeHealthSupervisor] Error checking health:", err);
      setError(err.message || "Gagal memeriksa kesehatan stasiun");
    } finally {
      setIsChecking(false);
    }
  }, [user, isAdmin, enabled, notifyToast, toast]);

  // Initial check and periodic interval
  useEffect(() => {
    if (!user?.uid || !enabled || !isAdmin) return;

    // Initial check on mount
    runHealthCheck();

    // Periodic runner interval
    const intervalId = setInterval(runHealthCheck, intervalMs);

    // Listen to tab visibility: if user returns to tab after > intervalMs, run immediately
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        const timeSinceLast = Date.now() - lastCheckTimeRef.current;
        if (timeSinceLast >= intervalMs * 0.75) {
          runHealthCheck();
        }
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [user?.uid, enabled, isAdmin, intervalMs, runHealthCheck]);

  const offlineNodes = reports.filter((r) => r.status === "offline");
  const lowBatteryNodes = reports.filter((r) => r.batteryStatus === "low" || r.batteryStatus === "critical");
  const criticalBatteryNodes = reports.filter((r) => r.batteryStatus === "critical");
  const abnormalTempNodes = reports.filter((r) => r.tempStatus && r.tempStatus !== "normal");
  const rapidRiseNodes = reports.filter((r) => r.tempStatus === "rapid_rise");
  const extremeTempNodes = reports.filter(
    (r) => r.tempStatus === "extreme_high" || r.tempStatus === "high_warning" || r.tempStatus === "sensor_error"
  );

  return {
    reports,
    offlineNodes,
    lowBatteryNodes,
    criticalBatteryNodes,
    abnormalTempNodes,
    rapidRiseNodes,
    extremeTempNodes,
    lastChecked,
    isChecking,
    error,
    triggerCheck: runHealthCheck,
  };
}
