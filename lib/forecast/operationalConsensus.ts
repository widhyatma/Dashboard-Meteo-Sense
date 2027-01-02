export type WeatherCondition =
  | "Cerah"
  | "Cerah Berawan"
  | "Berawan"
  | "Hujan Ringan"
  | "Hujan Sedang"
  | "Hujan Lebat"
  | "Badai Petir"
  | "Kabut"
  | "Angin Kencang"

const TARGET_HOURS = ["07:00", "10:00", "13:00", "16:00", "19:00"]

// --- HELPER: WMO CODE & PRECIPITATION TRANSLATOR ---
function translateModelToCondition(
  code: number,
  precip: number | null,
  rainProb: number | null = null
): WeatherCondition | null {
  // Badai Petir (WMO 95: Thunderstorm, 96/99: Thunderstorm with hail)
  if (code >= 95 && code <= 99) {
    return "Badai Petir"
  }
  // Hujan Lebat (WMO 65: Heavy continuous rain, 82: Violent rain showers, atau presipitasi >= 5.0 mm/jam)
  if (code === 65 || code === 82 || code === 77 || code === 85 || code === 86 || (precip !== null && precip >= 5.0)) {
    return "Hujan Lebat"
  }
  // Hujan Sedang (WMO 63: Moderate continuous rain, 81: Moderate rain showers, atau presipitasi 1.0 - 5.0 mm/jam)
  if (code === 63 || code === 81 || (code >= 61 && code <= 64) || (precip !== null && precip >= 1.0 && precip < 5.0)) {
    return "Hujan Sedang"
  }
  // Hujan Ringan (WMO 51-57: Gerimis/Drizzle, 61: Hujan ringan, 80: Rain showers ringan, presipitasi 0.05 - 1.0 mm/jam, atau POP >= 60% jika ada presipitasi)
  if (
    (code >= 51 && code <= 57) ||
    code === 61 ||
    code === 80 ||
    (precip !== null && precip > 0.05 && precip < 1.0) ||
    (rainProb !== null && rainProb >= 60 && precip !== null && precip > 0)
  ) {
    return "Hujan Ringan"
  }
  // Kabut (WMO 45, 48)
  if (code === 45 || code === 48) {
    return "Kabut"
  }
  // Cerah (WMO 0)
  if (code === 0) {
    return "Cerah"
  }
  // Cerah Berawan (WMO 1, 2)
  if (code === 1 || code === 2) {
    return "Cerah Berawan"
  }
  // Berawan (WMO 3)
  if (code === 3) {
    return "Berawan"
  }

  return null
}

// NOAA Heat Index (Celsius output) with Physical Validity Safeguards
function calculateHeatIndexCelsius(tempC: number, rh: number): number {
  // Heat Index hanya terdefinisi dan valid secara fisis pada kondisi hangat (T >= 26.7°C / 80°F, RH >= 40%)
  if (tempC < 26.7 || rh < 40) {
    return Math.round(tempC)
  }

  const tF = (tempC * 9) / 5 + 32
  const hiF =
    -42.379 +
    2.04901523 * tF +
    10.14333127 * rh -
    0.22475541 * tF * rh -
    0.00683783 * tF * tF -
    0.05481717 * rh * rh +
    0.00122874 * tF * tF * rh +
    0.00085282 * tF * rh * rh -
    0.00000199 * tF * tF * rh * rh

  const hiC = ((hiF - 32) * 5) / 9
  // Suhu terasa (apparent temperature) dalam kondisi lembap tidak boleh lebih rendah dari suhu bola kering
  return Math.round(Math.max(tempC, hiC))
}

interface SingleModelPrediction {
  modelId: string
  modelName: string
  condition: WeatherCondition
  temperature: number | null
  humidity: number | null
  precipitation: number | null
  rainProb: number | null
}

function calculateMultiModelConsensus(predictions: SingleModelPrediction[]) {
  const valid = predictions.filter((p) => p.condition)
  const total = valid.length

  if (total === 0) {
    return {
      conditionMain: null, probMain: null, conditionSub: null, probSub: null,
      temperature: null, temperatureError: null, humidity: null, humidityError: null,
      heatIndex: null, heatIndexError: null,
      breakdown: [],
    }
  }

  // 1. Frekuensi Kondisi Cuaca Tiap Model
  const freqMap: Record<string, { count: number; models: string[] }> = {}
  for (const pred of valid) {
    if (!freqMap[pred.condition]) {
      freqMap[pred.condition] = { count: 0, models: [] }
    }
    freqMap[pred.condition].count += 1
    freqMap[pred.condition].models.push(pred.modelName)
  }

  // Helper prob rounding ke kelipatan 10 standar (10, 20, 30, ..., 100)
  const toStandardProb = (count: number, totalModels: number): string => {
    if (count <= 0 || totalModels <= 0) return ""
    const exact = (count / totalModels) * 100
    const rounded = Math.min(100, Math.max(10, Math.round(exact / 10) * 10))
    return rounded.toString()
  }

  const sortedVotes = Object.entries(freqMap)
    .map(([condition, data]) => ({
      condition: condition as WeatherCondition,
      count: data.count,
      percentage: Math.round((data.count / total) * 100),
      models: data.models,
    }))
    .sort((a, b) => b.count - a.count)

  // Kondisi Utama (Peringkat 1 dari Ensemble)
  const mainVote = sortedVotes[0]
  const conditionMain = mainVote.condition
  const probMain = toStandardProb(mainVote.count, total)

  // Kondisi Kedua / Tambahan (Peringkat 2 dari Ensemble jika ada suara alternatif)
  let conditionSub: WeatherCondition | "" = ""
  let probSub = ""

  if (sortedVotes.length > 1 && sortedVotes[1].count > 0) {
    conditionSub = sortedVotes[1].condition
    probSub = toStandardProb(sortedVotes[1].count, total)
  }

  // 2. Mean Suhu & Margin Error Dinamis (Robust Multi-Model Spread via Standard Deviation)
  const temps = valid
    .map((p) => p.temperature)
    .filter((t): t is number => typeof t === "number" && !isNaN(t))

  let avgTemp: number | null = null
  let tempError: number | null = null

  if (temps.length > 0) {
    const mean = temps.reduce((a, b) => a + b, 0) / temps.length
    avgTemp = Math.round(mean)
    const variance = temps.reduce((sum, t) => sum + Math.pow(t - mean, 2), 0) / temps.length
    const stdDev = Math.sqrt(variance)
    tempError = Math.min(5, Math.round(stdDev))
  }

  // 3. Mean Kelembapan & Margin Error Dinamis (Physical Clamping 0-100% & Diurnal Saturation)
  const hums = valid
    .map((p) => p.humidity)
    .filter((h): h is number => typeof h === "number" && !isNaN(h))

  let avgHum: number | null = null
  let humError: number | null = null

  if (hums.length > 0) {
    const mean = hums.reduce((a, b) => a + b, 0) / hums.length
    avgHum = Math.min(100, Math.max(0, Math.round(mean)))
    const variance = hums.reduce((sum, h) => sum + Math.pow(h - mean, 2), 0) / hums.length
    const stdDev = Math.sqrt(variance)
    let rawError = Math.round(stdDev)

    // Diurnal Saturation Consistency (AGENTS.md): saat mendekati jenuh (RH >= 90%), error menyempit ke <= 5%
    if (avgHum >= 90) {
      rawError = Math.min(rawError, 5)
    }

    // Absolute Physical Boundaries: rentang (RH ± err) mutlak tidak boleh menembus 0% atau 100%
    const maxAllowedSpread = Math.min(100 - avgHum, avgHum)
    humError = Math.min(10, rawError, maxAllowedSpread)
  }

  // 4. Indeks Panas & Error
  let hi: number | null = null
  let hiError: number | null = null

  if (typeof avgTemp === "number" && typeof avgHum === "number") {
    hi = calculateHeatIndexCelsius(avgTemp, avgHum)
    hiError = Math.round((typeof tempError === "number" ? tempError : 2) * 1.2)
  }

  return {
    conditionMain,
    probMain,
    conditionSub,
    probSub,
    temperature: avgTemp,
    temperatureError: tempError,
    humidity: avgHum,
    humidityError: humError,
    heatIndex: hi,
    heatIndexError: hiError,
    breakdown: sortedVotes,
  }
}

export function buildOperationalConsensus(
  hourly: Record<string, unknown[]>,
  targetDateStr: string,
  usedModels: readonly { id: string; name: string }[],
) {
  const times = Array.isArray(hourly.time) ? hourly.time : []

  // Satu suara hanya untuk satu model dengan waktu berlaku yang tepat.
  return TARGET_HOURS.map((targetTime) => {
    const stamp = `${targetDateStr}T${targetTime}`
    const idx = times.findIndex(t => t === stamp || t === stamp + ":00")
    const modelPredictions: SingleModelPrediction[] = []
    if (idx >= 0) {
      for (const m of usedModels) {
        const read = (key: string): number | null => {
          const value = hourly[`${key}_${m.id}`]?.[idx] ??
            (m.id === "ecmwf_aifs025_single" ? hourly[`${key}_ecmwf_aifs025`]?.[idx] : null)
          return typeof value === "number" && Number.isFinite(value) ? value : null
        }
        const code = read("weather_code")
        const temperature = read("temperature_2m")
        if (code === null || temperature === null || !Number.isInteger(code) || code < 0 || code > 99) continue
        const precipitation = read("precipitation")
        const rainProb = read("precipitation_probability")
        const condition = translateModelToCondition(code, precipitation, rainProb)
        if (!condition) continue
        modelPredictions.push({
          modelId: m.id, modelName: m.name, condition, temperature,
          humidity: read("relative_humidity_2m"), precipitation, rainProb,
        })
      }
    }

    const consensus = calculateMultiModelConsensus(modelPredictions)

    return {
      time: targetTime,
      status: modelPredictions.length ? "available" : "unavailable",
      conditionMain: consensus.conditionMain,
      probMain: consensus.probMain,
      conditionSub: consensus.conditionSub,
      probSub: consensus.probSub,
      temperature: consensus.temperature,
      temperatureError: consensus.temperatureError,
      humidity: consensus.humidity,
      humidityError: consensus.humidityError,
      heatIndex: consensus.heatIndex,
      heatIndexError: consensus.heatIndexError,
      modelPredictions,
      votingBreakdown: consensus.breakdown,
    }
  })
}
