export const MAGNUS_A = 17.625;
export const MAGNUS_B = 243.04;
export const MAGNUS_E0 = 6.112;

/** WMO August-Roche-Magnus saturation vapor pressure e_s(T) in hPa. */
export function saturationVaporPressureHpa(tempC: number): number {
  if (!Number.isFinite(tempC)) return NaN;
  return MAGNUS_E0 * Math.exp((MAGNUS_A * tempC) / (MAGNUS_B + tempC));
}

/** Enforces thermodynamic constraint Td <= T. */
export function enforceDewPointBound(tempC: number, dewC: number): number {
  if (!Number.isFinite(tempC) || !Number.isFinite(dewC)) return NaN;
  return Math.min(dewC, tempC);
}

/** Recalculates RH (%) from clean T and Td via WMO Magnus, clamped to [minRh, maxRh]. */
export function recalculateRhMagnus(
  tempCleanC: number,
  dewCleanC: number,
  minRh: number = 10,
  maxRh: number = 100
): number {
  if (!Number.isFinite(tempCleanC) || !Number.isFinite(dewCleanC)) return NaN;
  const clampedDew = enforceDewPointBound(tempCleanC, dewCleanC);
  const esT = saturationVaporPressureHpa(tempCleanC);
  const esTd = saturationVaporPressureHpa(clampedDew);
  if (!Number.isFinite(esT) || !Number.isFinite(esTd) || esT <= 1e-9) return maxRh;
  const rh = (esTd / esT) * 100;
  return Math.min(maxRh, Math.max(minRh, rh));
}

/** Derives dew point Td (C) from validated T (C) and RH (%) via inverse WMO Magnus. */
export function dewPointFromTempRhMagnus(tempC: number, rhPct: number): number | null {
  if (!Number.isFinite(tempC) || !Number.isFinite(rhPct)) return null;
  if (rhPct < 1 || rhPct > 100) return null;
  const rhSafe = Math.min(100, Math.max(1, rhPct));
  const gamma = Math.log(rhSafe / 100) + (MAGNUS_A * tempC) / (MAGNUS_B + tempC);
  const denom = MAGNUS_A - gamma;
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-9) return null;
  const td = (MAGNUS_B * gamma) / denom;
  return Number.isFinite(td) ? enforceDewPointBound(tempC, td) : null;
}

/** Standard ISA barometric pressure (hPa) at station elevation z (meters). */
export function standardBarometricPressureHpa(elevationM: number): number {
  const z = Number.isFinite(elevationM) ? Math.max(-200, Math.min(6000, elevationM)) : 25;
  return 1013.25 * Math.pow(1 - 2.25577e-5 * z, 5.25588);
}

/** Elevation-adjusted physical bounds [minHpa, maxHpa] for station barometric pressure. */
export function elevationPressureBounds(
  elevationM: number = 25,
  tolHpa: number = 45
): [number, number] {
  const pStd = standardBarometricPressureHpa(elevationM);
  const tol = Number.isFinite(tolHpa) && tolHpa > 0 ? tolHpa : 45;
  return [
    Number(Math.max(450, pStd - tol).toFixed(2)),
    Number(Math.min(1085, pStd + tol).toFixed(2)),
  ];
}
