export type NodeAlertType =
  | "offline"
  | "battery_low"
  | "battery_critical"
  | "temp_rapid_rise"
  | "temp_high_warning"
  | "temp_extreme_high"
  | "temp_extreme_low"
  | "temp_sensor_error";

export interface NodeHealthReport {
  deviceId: string;
  deviceName: string;
  location: string;
  status: "online" | "offline";
  lastUpdate: number | null;
  volt: number | null;
  batteryStatus: "normal" | "low" | "critical" | "unknown";
  offlineDurationMinutes: number | null;
  temperature: number | null;
  tempRiseDelta: number | null;
  tempRiseIntervalMinutes: number | null;
  tempStatus:
    | "normal"
    | "rapid_rise"
    | "high_warning"
    | "extreme_high"
    | "extreme_low"
    | "sensor_error";
  alert?: {
    type: NodeAlertType;
    severity: "high" | "medium";
    message: string;
  };
}
