import type { EarthOpsState, GlobeEvent, TrackObservation } from "../types.ts"
import {
  clearLiveFlightOrigins,
  destinationPoint,
  makeGlobeEvent,
  recalibrateOrbit,
  registerFlightOrigin,
} from "./telemetry.ts"

const USGS_FEED_URL =
  "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson"
const NASA_EONET_FEED_URL =
  "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=16"
const ADSB_FEED_URL = "https://api.adsb.lol/v2/mil"
const ISS_FEED_URL = "https://api.wheretheiss.at/v1/satellites/25544"
const NOAA_KP_FEED_URL =
  "https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json"

const FEED_TIMEOUT_MS = 8000
const NASA_FEED_TIMEOUT_MS = 22000
const MAX_LIVE_QUAKES = 16
const MAX_LIVE_HAZARDS = 8
const MAX_LIVE_ADSB = 12
const MAX_NASA_TRACK_POINTS = 24
const MAX_NOAA_KP_HISTORY = 24
const ADSB_DEST_DIST_KM = 1800
const MAX_AGENT_LOG_ENTRIES = 60
const TOTAL_LIVE_FEEDS = 5

interface ParsedUsgsResult {
  totalCount: number
  quakes: GlobeEvent[]
}

interface ParsedHazardEntry {
  event: GlobeEvent
  badge: string
  shortTag: string
}

interface ParsedNasaResult {
  totalCount: number
  entries: ParsedHazardEntry[]
}

interface ParsedAdsbEntry {
  event: GlobeEvent
  callsign: string
  aircraftType: string
  origLat: number
  origLon: number
}

interface ParsedAdsbResult {
  totalAirborne: number
  entries: ParsedAdsbEntry[]
}

interface ParsedIssResult {
  latitude: number
  longitude: number
  altitudeKm: number
  velocityKms: number
  visibility: string
  footprintKm: number
}

interface ParsedNoaaResult {
  latestKp: number
  kpHistory: number[]
}

interface RawQuakeCandidate {
  id: string
  mag: number
  place: string
  timeMs: number
  tsunami: boolean
  lat: number
  lon: number
  depthKm: number
}

interface RawTrackPoint {
  lat: number
  lon: number
  magValue: number | null
  magUnit: string
  timeUtc: string
  timeMs: number | null
  order: number
}

interface RawNasaCandidate {
  id: string
  title: string
  categoryId: string
  categoryTitle: string
  badge: string
  codePrefix: string
  lat: number
  lon: number
  severity: number
  magnitudeValue: number | null
  magnitudeUnit: string
  dateStr: string
  trackPoints: TrackObservation[]
  observedValues: number[]
  order: number
}

interface RawAdsbCandidate {
  hex: string
  callsign: string
  aircraftType: string
  reg: string
  squawk: string | undefined
  lat: number
  lon: number
  altBaro: number
  gs: number
  track: number
}

/** Classifies a planetary geomagnetic Kp-index value into a NOAA space-weather label. */
export function classifyKp(kp: number): string {
  if (kp < 3.5) {
    return "QUIET"
  }
  if (kp < 5.0) {
    return "UNSETTLED"
  }
  if (kp < 6.0) {
    return "G1 MINOR"
  }
  if (kp < 7.0) {
    return "G2 MOD"
  }
  return "G3+ STORM"
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

function wrapLon(lon: number): number {
  let wrapped = (((lon + 180) % 360) + 360) % 360 - 180
  if (wrapped <= -180) wrapped += 360
  return wrapped
}

function twoDigits(n: number): string {
  return n < 10 ? `0${n}` : `${n}`
}

function formatUtcClock(now: Date): string {
  const hh = twoDigits(now.getUTCHours())
  const mm = twoDigits(now.getUTCMinutes())
  const ss = twoDigits(now.getUTCSeconds())
  return `${hh}:${mm}:${ss}`
}

function padRight(value: string, width: number): string {
  if (value.length >= width) {
    return value.slice(0, width)
  }
  return value + " ".repeat(width - value.length)
}

function formatSignedCoord(deg: number, width: number): string {
  const sign = deg < 0 ? "-" : "+"
  const abs = Math.abs(deg)
  const raw = `${sign}${abs.toFixed(1)}`
  if (raw.length >= width) {
    return raw.slice(0, width)
  }
  return " ".repeat(width - raw.length) + raw
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val)
}

function readFiniteNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val
  }
  if (typeof val === "string") {
    const trimmed = val.trim()
    if (trimmed.length === 0) {
      return null
    }
    const parsed = Number.parseFloat(trimmed)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }
  return null
}

function extractRegion(place: string): string {
  const trimmed = place.trim()
  if (trimmed.length === 0) {
    return "Global Seismic Zone"
  }
  const ofIdx = trimmed.toLowerCase().lastIndexOf(" of ")
  const base = ofIdx >= 0 ? trimmed.slice(ofIdx + 4).trim() : trimmed
  return base.length > 26 ? base.slice(0, 26).trim() : base
}

function extractCompactTag(region: string): string {
  const commaIdx = region.lastIndexOf(",")
  const candidate =
    commaIdx >= 0 && commaIdx + 1 < region.length
      ? region.slice(commaIdx + 1).trim()
      : region.trim()
  const cleaned = candidate.toUpperCase()
  return cleaned.length > 0 ? cleaned : "SEISMIC"
}

function buildSeismicWaveform(mag: number, seedVal: number): number[] {
  // 12-point realistic P-wave onset -> mainshock peak -> coda decay waveform
  const envelope = [0.14, 0.16, 0.2, 0.34, 0.58, 0.86, 1.0, 0.82, 0.62, 0.45, 0.32, 0.24]
  const out: number[] = []
  let s = (Math.abs(Math.round(seedVal * 1000)) ^ 0x9e3779b9) >>> 0
  for (let i = 0; i < envelope.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const jitter = (((s >>> 16) & 0xff) / 255 - 0.5) * 0.16
    const val = clamp(mag * envelope[i]! + jitter * mag * 0.35, 0.2, 9.8)
    out.push(Math.round(val * 100) / 100)
  }
  return out
}

function buildHazardWaveform(severity: number, seedVal: number): number[] {
  const envelope = [0.68, 0.72, 0.78, 0.84, 0.9, 0.96, 1.0, 0.97, 0.94, 0.91, 0.93, 0.96]
  const out: number[] = []
  let s = (Math.abs(Math.round(seedVal * 1000)) ^ 0x85ebca6b) >>> 0
  for (let i = 0; i < envelope.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const jitter = (((s >>> 16) & 0xff) / 255 - 0.5) * 0.14
    const val = clamp(severity * envelope[i]! + jitter * severity * 0.25, 1.0, 10.0)
    out.push(Math.round(val * 100) / 100)
  }
  return out
}

function classifyEonetCategory(
  rawTitle: string,
  rawId: string,
): { badge: string; codePrefix: string; baseSeverity: number } {
  const lower = `${rawId} ${rawTitle}`.toLowerCase()
  if (lower.includes("storm") || lower.includes("cyclone")) {
    return { badge: "STORM", codePrefix: "STM", baseSeverity: 8.4 }
  }
  if (lower.includes("volcan")) {
    return { badge: "VOLCANO", codePrefix: "VOL", baseSeverity: 7.8 }
  }
  if (lower.includes("fire")) {
    return { badge: "FIRE", codePrefix: "FIR", baseSeverity: 6.8 }
  }
  if (lower.includes("ice") || lower.includes("snow")) {
    return { badge: "ICE", codePrefix: "ICE", baseSeverity: 6.4 }
  }
  if (lower.includes("flood")) {
    return { badge: "FLOOD", codePrefix: "FLD", baseSeverity: 7.2 }
  }
  if (lower.includes("drought")) {
    return { badge: "DROUGHT", codePrefix: "DRT", baseSeverity: 6.0 }
  }
  if (lower.includes("dust") || lower.includes("haze")) {
    return { badge: "DUST", codePrefix: "DST", baseSeverity: 5.8 }
  }
  if (lower.includes("landslide")) {
    return { badge: "SLIDE", codePrefix: "SLD", baseSeverity: 6.6 }
  }
  if (lower.includes("temp")) {
    return { badge: "HEAT", codePrefix: "TMP", baseSeverity: 6.5 }
  }
  return { badge: "HAZARD", codePrefix: "HZD", baseSeverity: 6.2 }
}

function computeHazardSeverity(
  badge: string,
  baseSeverity: number,
  magValue: number | null,
): number {
  if (magValue === null || magValue <= 0) {
    return baseSeverity
  }
  if (badge === "STORM") {
    return Math.round(clamp(7.8 + magValue / 50, 8.0, 9.8) * 10) / 10
  }
  if (badge === "FIRE") {
    return Math.round(clamp(6.2 + Math.log10(magValue + 10) * 0.45, 6.4, 8.6) * 10) / 10
  }
  if (badge === "ICE") {
    return Math.round(clamp(6.0 + Math.log10(magValue + 10) * 0.35, 6.2, 8.2) * 10) / 10
  }
  return (
    Math.round(clamp(baseSeverity + Math.min(1.2, Math.log10(magValue + 1) * 0.3), 5.0, 9.5) * 10) /
    10
  )
}

function isGenericHazardWord(word: string): boolean {
  return (
    word === "TROPICAL" ||
    word === "CYCLONE" ||
    word === "HURRICANE" ||
    word === "TYPHOON" ||
    word === "SEVERE" ||
    word === "STORM" ||
    word === "WILDFIRE" ||
    word === "PRESCRIBED" ||
    word === "FIRE" ||
    word === "VOLCANO" ||
    word === "MOUNT" ||
    word === "ICEBERG" ||
    word === "THE" ||
    word === "OF" ||
    word === "RX" ||
    word === "NP" ||
    word === "SL" ||
    word === "TS"
  )
}

function cleanAlphaNumUpper(raw: string): string {
  let out = ""
  const upper = raw.toUpperCase()
  for (let i = 0; i < upper.length; i++) {
    const ch = upper.charCodeAt(i)
    const isDigit = ch >= 48 && ch <= 57
    const isLetter = ch >= 65 && ch <= 90
    if (isDigit || isLetter) {
      out += upper[i]!
    }
  }
  return out
}

function buildHazardCode(codePrefix: string, title: string, rawId: string): string {
  const lower = title.toLowerCase()
  let prefix = codePrefix
  if (lower.includes("cyclone")) {
    prefix = "CYC"
  } else if (lower.includes("hurricane")) {
    prefix = "HUR"
  } else if (lower.includes("typhoon")) {
    prefix = "TYP"
  }

  const head = title.split(",")[0] ?? title
  const words = head.split(" ")
  let token = ""
  for (let i = 0; i < words.length; i++) {
    const cleaned = cleanAlphaNumUpper(words[i]!)
    if (cleaned.length >= 3 && !isGenericHazardWord(cleaned)) {
      token = cleaned.slice(0, 4)
      break
    }
  }
  if (token.length === 0) {
    const cleanedId = cleanAlphaNumUpper(rawId)
    token = cleanedId.length >= 4 ? cleanedId.slice(cleanedId.length - 4) : cleanedId || "LIVE"
  }
  return `${prefix}-${token}`
}

function buildHazardShortTag(title: string, code: string): string {
  const lower = title.toLowerCase()
  const head = (title.split(",")[0] ?? title).trim()
  if (lower.startsWith("tropical cyclone ")) {
    const stormName = head.slice("tropical cyclone ".length).trim().toUpperCase()
    if (stormName.length > 0) {
      return `CYC ${stormName}`.slice(0, 8)
    }
  }
  const words = head.split(" ")
  for (let i = 0; i < words.length; i++) {
    const cleaned = cleanAlphaNumUpper(words[i]!)
    if (cleaned.length >= 3 && !isGenericHazardWord(cleaned)) {
      const nextRaw = i + 1 < words.length ? cleanAlphaNumUpper(words[i + 1]!) : ""
      const combined =
        nextRaw.length > 0 && nextRaw.length <= 2 ? `${cleaned} ${nextRaw}` : cleaned
      return combined.slice(0, 8)
    }
  }
  return code.slice(0, 8)
}

function formatHazardRegion(title: string, lat: number, lon: number, categoryTitle: string): string {
  const commaIdx = title.indexOf(",")
  if (commaIdx >= 0 && commaIdx + 1 < title.length) {
    const tail = title.slice(commaIdx + 1).trim()
    if (tail.length > 0) {
      return tail.length > 26 ? tail.slice(0, 26).trim() : tail
    }
  }
  if (lat < -50) {
    return "Southern Ocean"
  }
  if (lat > 60) {
    return "Arctic Basin"
  }
  if (lon > 100 || lon < -100) {
    return lat >= 0 ? "North Pacific" : "South Pacific"
  }
  if (lon >= -100 && lon < -15) {
    return lat >= 0 ? "North Atlantic" : "South Atlantic"
  }
  if (lon >= 30 && lon <= 100 && lat < 30) {
    return "Indian Ocean"
  }
  return categoryTitle.length > 26 ? categoryTitle.slice(0, 26).trim() : categoryTitle
}

function normalizeMetricUnit(rawUnit: string): string {
  const trimmed = rawUnit.trim()
  if (trimmed.length === 0) {
    return ""
  }
  const lower = trimmed.toLowerCase()
  if (lower === "kts" || lower === "kt") {
    return "kt"
  }
  return trimmed
}

function formatHazardMetricLabel(
  badge: string,
  magValue: number | null,
  magUnit: string,
): string {
  if (magValue !== null && magValue > 0) {
    const unitLower = magUnit.trim().toLowerCase()
    const rounded = Math.round(magValue)
    if (unitLower === "kts" || unitLower === "kt") {
      return `${badge} · ${rounded}kt`
    }
    if (unitLower === "acres") {
      const compact = rounded >= 10000 ? `${Math.round(rounded / 1000)}k ac` : `${rounded}ac`
      return `${badge} · ${compact}`
    }
    if (unitLower.length > 0) {
      const shortUnit = magUnit.trim().slice(0, 4)
      return `${badge} · ${rounded}${shortUnit}`
    }
  }
  return `${badge} · ACTIVE`
}

function buildFlightSpeedWaveform(gs: number, seedVal: number): number[] {
  const envelope = [0.95, 0.96, 0.98, 0.99, 1.0, 1.01, 1.02, 1.01, 0.99, 1.0, 1.01, 1.0]
  const out: number[] = []
  let s = (Math.abs(Math.round(seedVal * 1000)) ^ 0xc2b2ae35) >>> 0
  for (let i = 0; i < envelope.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const jitter = (((s >>> 16) & 0xff) / 255 - 0.5) * 14
    const val = clamp(gs * envelope[i]! + jitter, 110, 720)
    out.push(Math.round(val * 10) / 10)
  }
  return out
}

function classifyAdsbRegion(lat: number, lon: number): string {
  if (lat >= 24 && lat <= 55 && lon >= -130 && lon < -100) {
    return "CONUS West"
  }
  if (lat >= 24 && lat <= 55 && lon >= -100 && lon <= -65) {
    return "CONUS East"
  }
  if (lat > 55 && lon >= -170 && lon <= -50) {
    return "North America"
  }
  if (lat >= -60 && lat < 24 && lon >= -115 && lon <= -30) {
    return "Americas"
  }
  if (lat >= 35 && lat <= 72 && lon >= -12 && lon <= 40) {
    return "Europe"
  }
  if (lat >= 12 && lat < 38 && lon > 30 && lon <= 65) {
    return "Middle East"
  }
  if (lat >= -38 && lat < 35 && lon >= -20 && lon <= 52) {
    return "Africa / Med"
  }
  if (lat >= 18 && lat <= 58 && lon >= 100 && lon <= 155) {
    return "East Asia"
  }
  if (lat >= -50 && lat < 18 && lon >= 100 && lon <= 180) {
    return "Oceania"
  }
  if (lon > 140 || lon < -130) {
    return lat >= 0 ? "North Pacific" : "South Pacific"
  }
  if (lon > -65 && lon < -12) {
    return lat >= 0 ? "North Atlantic" : "South Atlantic"
  }
  return "Eurasia"
}

function classifyAdsbSector(lon: number): number {
  // 5 longitudinal bands for US West, US East/Atlantic, Europe/Africa, Middle East/Asia, East Asia/Pacific
  if (lon < -100) {
    return 0
  }
  if (lon < -30) {
    return 1
  }
  if (lon < 35) {
    return 2
  }
  if (lon < 105) {
    return 3
  }
  return 4
}

function isFlagshipCommercialFlight(id: string): boolean {
  return (
    id === "flight-ual875" ||
    id === "flight-baw117" ||
    id === "flight-sia22" ||
    id === "flight-qfa1"
  )
}

function formatHeading3(deg: number): string {
  const normalized = ((Math.round(deg) % 360) + 360) % 360
  if (normalized < 10) {
    return `00${normalized}`
  }
  if (normalized < 100) {
    return `0${normalized}`
  }
  return `${normalized}`
}

async function fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController()
  const timerId = setTimeout(() => {
    controller.abort()
  }, timeoutMs)
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "EARTH-OPS/4.0",
      },
    })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }
    const data: unknown = await response.json()
    return data
  } finally {
    clearTimeout(timerId)
  }
}

function parseUsgsPayload(payload: unknown): ParsedUsgsResult {
  if (!isRecord(payload)) {
    throw new Error("Invalid USGS GeoJSON payload")
  }
  const rawFeatures = payload["features"]
  if (!Array.isArray(rawFeatures)) {
    throw new Error("Missing USGS features array")
  }

  const candidates: RawQuakeCandidate[] = []
  for (let i = 0; i < rawFeatures.length; i++) {
    const item: unknown = rawFeatures[i]
    if (!isRecord(item)) {
      continue
    }
    const props = item["properties"]
    const geom = item["geometry"]
    if (!isRecord(props) || !isRecord(geom)) {
      continue
    }
    const coords = geom["coordinates"]
    if (!Array.isArray(coords) || coords.length < 3) {
      continue
    }
    const lon = coords[0]
    const lat = coords[1]
    const depthRaw = coords[2]
    const mag = props["mag"]
    if (
      typeof lon !== "number" ||
      typeof lat !== "number" ||
      typeof depthRaw !== "number" ||
      typeof mag !== "number"
    ) {
      continue
    }
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      !Number.isFinite(depthRaw) ||
      !Number.isFinite(mag)
    ) {
      continue
    }
    if (mag < 2.5 || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      continue
    }
    const rawPlace = props["place"]
    const place =
      typeof rawPlace === "string" && rawPlace.trim().length > 0
        ? rawPlace.trim()
        : "Uncharted Seismic Zone"
    const rawId = item["id"]
    const id = typeof rawId === "string" && rawId.length > 0 ? rawId : `q${i}`
    const rawTime = props["time"]
    const timeMs = typeof rawTime === "number" && Number.isFinite(rawTime) ? rawTime : 0
    const tsunamiVal = props["tsunami"]
    const tsunami = Boolean(tsunamiVal)

    candidates.push({
      id,
      mag,
      place,
      timeMs,
      tsunami,
      lat,
      lon,
      depthKm: Math.max(0, depthRaw),
    })
  }

  candidates.sort((a, b) => {
    if (b.mag !== a.mag) {
      return b.mag - a.mag
    }
    return b.timeMs - a.timeMs
  })

  const limit = Math.min(MAX_LIVE_QUAKES, candidates.length)
  const quakes: GlobeEvent[] = []
  for (let i = 0; i < limit; i++) {
    const q = candidates[i]!
    const region = extractRegion(q.place)
    const shortRegion = region.length > 18 ? region.slice(0, 18).trim() : region
    const depthRounded = Math.round(q.depthKm)
    const depthDetail = Math.round(q.depthKm * 10) / 10
    const code = `M${q.mag.toFixed(1)}`
    quakes.push(
      makeGlobeEvent({
        id: `quake-usgs-${q.id}`,
        category: "quake",
        code,
        name: `${code} ${shortRegion.toUpperCase()}`,
        region,
        lat: q.lat,
        lon: q.lon,
        altKm: 0,
        severity: q.mag,
        metricLabel: `${code} · ${depthRounded}km`,
        detail: `USGS LIVE · ${q.place} · depth ${depthDetail}km`,
        liveSource: true,
        tsunami: q.tsunami,
        metricUnit: "Mw",
        history: buildSeismicWaveform(q.mag, q.lat * 31 + q.lon * 17 + i),
      }),
    )
  }

  return {
    totalCount: rawFeatures.length,
    quakes,
  }
}

function parseNasaEonetPayload(payload: unknown): ParsedNasaResult {
  if (!isRecord(payload)) {
    throw new Error("Invalid NASA EONET payload")
  }
  const rawEvents = payload["events"]
  if (!Array.isArray(rawEvents)) {
    throw new Error("Missing NASA EONET events array")
  }

  const candidates: RawNasaCandidate[] = []
  for (let i = 0; i < rawEvents.length; i++) {
    const item: unknown = rawEvents[i]
    if (!isRecord(item)) {
      continue
    }
    const rawId = item["id"]
    const rawTitle = item["title"]
    const rawGeom = item["geometry"]
    if (
      typeof rawTitle !== "string" ||
      rawTitle.trim().length === 0 ||
      !Array.isArray(rawGeom) ||
      rawGeom.length === 0
    ) {
      continue
    }

    const rawObs: RawTrackPoint[] = []

    for (let gIdx = 0; gIdx < rawGeom.length; gIdx++) {
      const geomEntry: unknown = rawGeom[gIdx]
      if (!isRecord(geomEntry)) {
        continue
      }
      const coords = geomEntry["coordinates"]
      if (!Array.isArray(coords) || coords.length < 2) {
        continue
      }
      const rawLon = coords[0]
      const rawLat = coords[1]
      if (typeof rawLon !== "number" || typeof rawLat !== "number") {
        continue
      }
      if (!Number.isFinite(rawLon) || !Number.isFinite(rawLat)) {
        continue
      }
      if (rawLat < -90 || rawLat > 90 || rawLon < -180 || rawLon > 180) {
        continue
      }
      const gLon = wrapLon(rawLon)
      const gLat = clamp(rawLat, -90, 90)
      const gMag = readFiniteNumber(geomEntry["magnitudeValue"])
      const rawUnit = geomEntry["magnitudeUnit"]
      const gUnit = typeof rawUnit === "string" ? rawUnit.trim() : ""
      const rawDate = geomEntry["date"]
      const gDate = typeof rawDate === "string" ? rawDate.trim() : ""
      const parsedMs = gDate.length > 0 ? Date.parse(gDate) : Number.NaN
      rawObs.push({
        lat: gLat,
        lon: gLon,
        magValue: gMag,
        magUnit: gUnit,
        timeUtc: gDate,
        timeMs: Number.isFinite(parsedMs) ? parsedMs : null,
        order: gIdx,
      })
    }

    if (rawObs.length === 0) {
      continue
    }

    rawObs.sort((a, b) => {
      if (a.timeMs !== null && b.timeMs !== null && a.timeMs !== b.timeMs) {
        return a.timeMs - b.timeMs
      }
      return a.order - b.order
    })

    const startObs =
      rawObs.length > MAX_NASA_TRACK_POINTS ? rawObs.length - MAX_NASA_TRACK_POINTS : 0
    const recentObs = startObs > 0 ? rawObs.slice(startObs) : rawObs
    const trackPoints: TrackObservation[] = []
    const observedValues: number[] = []
    let latestMagValue: number | null = null
    let latestMagUnit = ""
    for (let oIdx = 0; oIdx < recentObs.length; oIdx++) {
      const obs = recentObs[oIdx]!
      trackPoints.push({
        lat: obs.lat,
        lon: obs.lon,
        value: obs.magValue ?? 0,
        timeUtc: obs.timeUtc,
      })
      if (obs.magValue !== null && obs.magValue > 0) {
        observedValues.push(Math.round(obs.magValue * 100) / 100)
        latestMagValue = obs.magValue
      }
      if (obs.magUnit.length > 0) {
        latestMagUnit = obs.magUnit
      }
    }

    const latest = recentObs[recentObs.length - 1]!
    const lat = latest.lat
    const lon = latest.lon
    const magValue = latest.magValue ?? latestMagValue
    const magUnit = latest.magUnit.length > 0 ? latest.magUnit : latestMagUnit
    const dateStr = latest.timeUtc

    let categoryId = ""
    let categoryTitle = "Natural Hazard"
    const rawCategories = item["categories"]
    if (Array.isArray(rawCategories) && rawCategories.length > 0) {
      const firstCat: unknown = rawCategories[0]
      if (isRecord(firstCat)) {
        const cId = firstCat["id"]
        const cTitle = firstCat["title"]
        if (typeof cId === "string") {
          categoryId = cId
        }
        if (typeof cTitle === "string" && cTitle.trim().length > 0) {
          categoryTitle = cTitle.trim()
        }
      }
    }

    const id = typeof rawId === "string" && rawId.trim().length > 0 ? rawId.trim() : `eonet-${i}`
    const title = rawTitle.trim()
    const classified = classifyEonetCategory(categoryTitle, categoryId)
    const severity = computeHazardSeverity(classified.badge, classified.baseSeverity, magValue)

    candidates.push({
      id,
      title,
      categoryId,
      categoryTitle,
      badge: classified.badge,
      codePrefix: classified.codePrefix,
      lat,
      lon,
      severity,
      magnitudeValue: magValue,
      magnitudeUnit: magUnit,
      dateStr,
      trackPoints,
      observedValues,
      order: i,
    })
  }

  candidates.sort((a, b) => {
    if (b.severity !== a.severity) {
      return b.severity - a.severity
    }
    return a.order - b.order
  })

  const limit = Math.min(MAX_LIVE_HAZARDS, candidates.length)
  const entries: ParsedHazardEntry[] = []
  for (let i = 0; i < limit; i++) {
    const c = candidates[i]!
    const code = buildHazardCode(c.codePrefix, c.title, c.id)
    const titleHead = (c.title.split(",")[0] ?? c.title).trim()
    const upperName = titleHead.toUpperCase()
    const name = upperName.length > 26 ? upperName.slice(0, 26).trim() : upperName
    const region = formatHazardRegion(c.title, c.lat, c.lon, c.categoryTitle)
    const metricLabel = formatHazardMetricLabel(c.badge, c.magnitudeValue, c.magnitudeUnit)
    const detail = `NASA EONET LIVE · ${c.categoryTitle} · ${c.title}`
    const shortTag = buildHazardShortTag(c.title, code)
    const geomUnit = normalizeMetricUnit(c.magnitudeUnit)
    const hasRealHistory = c.trackPoints.length >= 2 && c.observedValues.length >= 2
    const history = hasRealHistory
      ? c.observedValues
      : buildHazardWaveform(c.severity, c.lat * 29 + c.lon * 13 + i)
    const metricUnit = hasRealHistory
      ? geomUnit.length > 0
        ? geomUnit
        : "kt"
      : geomUnit.length > 0
        ? geomUnit
        : c.badge === "STORM"
          ? "kt"
          : undefined

    entries.push({
      badge: c.badge,
      shortTag,
      event: makeGlobeEvent({
        id: `hazard-nasa-${c.id}`,
        category: "hazard",
        code,
        name,
        region,
        lat: c.lat,
        lon: c.lon,
        altKm: 0,
        severity: c.severity,
        metricLabel,
        detail,
        liveSource: true,
        trackPoints: c.trackPoints.length > 0 ? c.trackPoints : undefined,
        metricUnit,
        history,
      }),
    })
  }

  return {
    totalCount: rawEvents.length,
    entries,
  }
}

function parseAdsbPayload(payload: unknown): ParsedAdsbResult {
  if (!isRecord(payload)) {
    throw new Error("Invalid ADS-B payload")
  }
  const rawAc = payload["ac"]
  if (!Array.isArray(rawAc)) {
    throw new Error("Missing ADS-B ac array")
  }

  let totalAirborne = 0
  const byCallsign = new Map<string, RawAdsbCandidate>()

  for (let i = 0; i < rawAc.length; i++) {
    const item: unknown = rawAc[i]
    if (!isRecord(item)) {
      continue
    }
    const rawLat = item["lat"]
    const rawLon = item["lon"]
    const rawAlt = item["alt_baro"]
    const rawGs = item["gs"]
    const rawTrack = item["track"]
    const rawFlight = item["flight"]
    if (
      typeof rawLat !== "number" ||
      typeof rawLon !== "number" ||
      typeof rawAlt !== "number" ||
      typeof rawGs !== "number" ||
      typeof rawTrack !== "number" ||
      typeof rawFlight !== "string"
    ) {
      continue
    }
    if (
      !Number.isFinite(rawLat) ||
      !Number.isFinite(rawLon) ||
      !Number.isFinite(rawAlt) ||
      !Number.isFinite(rawGs) ||
      !Number.isFinite(rawTrack)
    ) {
      continue
    }
    if (
      rawLat < -90 ||
      rawLat > 90 ||
      rawLon < -180 ||
      rawLon > 180 ||
      rawAlt < 4000 ||
      rawGs < 120 ||
      rawTrack < 0 ||
      rawTrack > 360
    ) {
      continue
    }
    const callsign = rawFlight.trim().toUpperCase()
    if (callsign.length < 2 || callsign.length > 8) {
      continue
    }
    let validCallsign = true
    let hasLetterOrDigit = false
    for (let c = 0; c < callsign.length; c++) {
      const code = callsign.charCodeAt(c)
      const isDigit = code >= 48 && code <= 57
      const isUpper = code >= 65 && code <= 90
      if (isDigit || isUpper) {
        hasLetterOrDigit = true
      } else if (code !== 45) {
        validCallsign = false
        break
      }
    }
    if (!validCallsign || !hasLetterOrDigit) {
      continue
    }

    totalAirborne += 1

    const rawHex = item["hex"]
    const hex =
      typeof rawHex === "string" && rawHex.trim().length > 0
        ? rawHex.trim().toLowerCase()
        : `ac${i}`
    const rawType = item["t"]
    const aircraftType =
      typeof rawType === "string" && rawType.trim().length > 0
        ? rawType.trim().toUpperCase()
        : "MIL"
    const rawReg = item["r"]
    const reg = typeof rawReg === "string" ? rawReg.trim().toUpperCase() : ""
    const rawSquawk = item["squawk"]
    const squawk =
      typeof rawSquawk === "string" && rawSquawk.trim().length > 0
        ? rawSquawk.trim()
        : undefined

    const candidate: RawAdsbCandidate = {
      hex,
      callsign,
      aircraftType,
      reg,
      squawk,
      lat: clamp(rawLat, -89.9, 89.9),
      lon: wrapLon(rawLon),
      altBaro: rawAlt,
      gs: rawGs,
      track: rawTrack === 360 ? 0 : rawTrack,
    }

    const existing = byCallsign.get(callsign)
    if (existing === undefined || candidate.gs > existing.gs) {
      byCallsign.set(callsign, candidate)
    }
  }

  const buckets: RawAdsbCandidate[][] = [[], [], [], [], []]
  byCallsign.forEach((candidate) => {
    const sector = classifyAdsbSector(candidate.lon)
    buckets[sector]!.push(candidate)
  })

  for (let b = 0; b < buckets.length; b++) {
    buckets[b]!.sort((a, c) => {
      if (c.gs !== a.gs) {
        return c.gs - a.gs
      }
      return c.altBaro - a.altBaro
    })
  }

  const selected: RawAdsbCandidate[] = []
  const cursors: number[] = [0, 0, 0, 0, 0]
  while (selected.length < MAX_LIVE_ADSB) {
    let pickedAny = false
    for (let b = 0; b < buckets.length && selected.length < MAX_LIVE_ADSB; b++) {
      const idx = cursors[b]!
      const bucket = buckets[b]!
      if (idx < bucket.length) {
        selected.push(bucket[idx]!)
        cursors[b] = idx + 1
        pickedAny = true
      }
    }
    if (!pickedAny) {
      break
    }
  }

  const entries: ParsedAdsbEntry[] = []
  for (let i = 0; i < selected.length; i++) {
    const c = selected[i]!
    const dest = destinationPoint(c.lat, c.lon, c.track, ADSB_DEST_DIST_KM)
    const backBearing = (c.track + 180) % 360
    const backDistKm = (ADSB_DEST_DIST_KM * 0.05) / 0.95
    const orig = destinationPoint(c.lat, c.lon, backBearing, backDistKm)
    const fl = Math.round(c.altBaro / 100)
    const gsRounded = Math.round(c.gs)
    const altKm = c.altBaro * 0.0003048
    const hdgStr = formatHeading3(c.track)
    const regPart = c.reg.length > 0 ? ` ${c.reg}` : ""
    const sqPart = c.squawk !== undefined ? ` · SQK ${c.squawk}` : ""
    const region = classifyAdsbRegion(c.lat, c.lon)

    entries.push({
      callsign: c.callsign,
      aircraftType: c.aircraftType,
      origLat: orig.lat,
      origLon: orig.lon,
      event: makeGlobeEvent({
        id: `adsb-${c.hex}`,
        category: "flight",
        code: c.callsign,
        name: `${c.callsign} (${c.aircraftType})`,
        region,
        lat: c.lat,
        lon: c.lon,
        altKm,
        severity: c.gs,
        metricLabel: `FL${fl} · ${gsRounded}kt`,
        detail: `ADS-B MIL LIVE · ${c.aircraftType}${regPart} · HDG ${hdgStr}°${sqPart} · ${Math.round(c.altBaro)}ft`,
        destLat: dest.lat,
        destLon: dest.lon,
        destCode: `HDG${hdgStr}`,
        progress: 0.05,
        speed: c.gs / 32000,
        liveSource: true,
        headingDeg: c.track,
        aircraftType: c.aircraftType,
        squawk: c.squawk,
        metricUnit: "kt",
        history: buildFlightSpeedWaveform(c.gs, c.lat * 23 + c.lon * 19 + i),
      }),
    })
  }

  return {
    totalAirborne,
    entries,
  }
}

function parseIssPayload(payload: unknown): ParsedIssResult {
  if (!isRecord(payload)) {
    throw new Error("Invalid ISS payload")
  }
  const lat = readFiniteNumber(payload["latitude"])
  const lon = readFiniteNumber(payload["longitude"])
  const alt = readFiniteNumber(payload["altitude"])
  const velKmh = readFiniteNumber(payload["velocity"])
  if (lat === null || lon === null || alt === null || velKmh === null) {
    throw new Error("Missing numeric ISS telemetry fields")
  }
  const rawVis = payload["visibility"]
  const visLower = typeof rawVis === "string" ? rawVis.trim().toLowerCase() : "daylight"
  const visibility = visLower === "eclipsed" ? "ECLIPSED" : "DAYLIGHT"
  const rawFootprint = readFiniteNumber(payload["footprint"])
  const footprintKm =
    rawFootprint !== null && rawFootprint > 0 ? Math.round(rawFootprint) : 2200

  return {
    latitude: clamp(lat, -90, 90),
    longitude: wrapLon(lon),
    altitudeKm: Math.round(alt * 10) / 10,
    velocityKms: velKmh / 3600,
    visibility,
    footprintKm,
  }
}

function parseNoaaKpPayload(payload: unknown): ParsedNoaaResult {
  if (!Array.isArray(payload) || payload.length === 0) {
    throw new Error("Invalid NOAA Kp payload")
  }

  const allValid: number[] = []
  for (let i = 0; i < payload.length; i++) {
    const entry: unknown = payload[i]
    let kpVal: number | null = null
    if (Array.isArray(entry) && entry.length >= 2) {
      kpVal = readFiniteNumber(entry[1])
    } else if (isRecord(entry)) {
      const rawKp = entry["Kp"] ?? entry["kp"] ?? entry["kp_index"]
      kpVal = readFiniteNumber(rawKp)
    }
    if (kpVal !== null && kpVal >= 0 && kpVal <= 9) {
      allValid.push(Math.round(kpVal * 100) / 100)
    }
  }

  if (allValid.length === 0) {
    throw new Error("No valid Kp entry found")
  }

  const startIdx = allValid.length > MAX_NOAA_KP_HISTORY ? allValid.length - MAX_NOAA_KP_HISTORY : 0
  const kpHistory = allValid.slice(startIdx)
  const latestKp = kpHistory[kpHistory.length - 1]!

  return {
    latestKp,
    kpHistory,
  }
}

function appendLogLine(state: EarthOpsState, line: string, kind: number): void {
  const nextIdx = state.logLines.length
  if (nextIdx >= state.logKinds.length) {
    const nextCapacity = Math.max(1024, state.logKinds.length * 2)
    const grown = new Uint8Array(nextCapacity)
    grown.set(state.logKinds)
    state.logKinds = grown
  }
  state.logKinds[nextIdx] = kind
  state.logLines.push(line)
  state.totalIngested += 1
}

function pushSystemAgentLog(state: EarthOpsState, summary: string): void {
  state.agentLog.push({
    id: state.nextLogId,
    timeSec: Math.round((state.elapsedMs / 1000) * 10) / 10,
    source: "system",
    summary,
  })
  state.nextLogId += 1
  if (state.agentLog.length > MAX_AGENT_LOG_ENTRIES) {
    state.agentLog.splice(0, state.agentLog.length - MAX_AGENT_LOG_ENTRIES)
  }
}

/**
 * Fetches live planetary telemetry in parallel from USGS Earthquakes, NASA EONET Active Natural
 * Events, Live Military/Gov ADS-B Transponders (adsb.lol), WhereTheISS.at (ISS Zarya), and
 * NOAA SWPC Space Weather Kp-Index, updating `state` in place with independent fault isolation.
 */
export async function syncLiveTelemetry(
  state: EarthOpsState,
  onUpdate?: () => void,
): Promise<void> {
  state.liveFeeds.status = "syncing"
  onUpdate?.()

  let usgsResult: ParsedUsgsResult | null = null
  let nasaResult: ParsedNasaResult | null = null
  let adsbResult: ParsedAdsbResult | null = null
  let issResult: ParsedIssResult | null = null
  let noaaResult: ParsedNoaaResult | null = null

  const usgsTask = fetchJsonWithTimeout(USGS_FEED_URL, FEED_TIMEOUT_MS)
    .then((data) => {
      usgsResult = parseUsgsPayload(data)
    })
    .catch(() => {
      usgsResult = null
    })

  const nasaTask = fetchJsonWithTimeout(NASA_EONET_FEED_URL, NASA_FEED_TIMEOUT_MS)
    .then((data) => {
      nasaResult = parseNasaEonetPayload(data)
    })
    .catch(() => {
      nasaResult = null
    })

  const adsbTask = fetchJsonWithTimeout(ADSB_FEED_URL, FEED_TIMEOUT_MS)
    .then((data) => {
      adsbResult = parseAdsbPayload(data)
    })
    .catch(() => {
      adsbResult = null
    })

  const issTask = fetchJsonWithTimeout(ISS_FEED_URL, FEED_TIMEOUT_MS)
    .then((data) => {
      issResult = parseIssPayload(data)
    })
    .catch(() => {
      issResult = null
    })

  const noaaTask = fetchJsonWithTimeout(NOAA_KP_FEED_URL, FEED_TIMEOUT_MS)
    .then((data) => {
      noaaResult = parseNoaaKpPayload(data)
    })
    .catch(() => {
      noaaResult = null
    })

  await Promise.all([usgsTask, nasaTask, adsbTask, issTask, noaaTask])

  const now = new Date()
  const nowUtcSec =
    now.getUTCHours() * 3600 +
    now.getUTCMinutes() * 60 +
    now.getUTCSeconds() +
    now.getUTCMilliseconds() / 1000
  state.utcOffsetSec = nowUtcSec - state.elapsedMs / 1000
  const clockStr = formatUtcClock(now)

  const usgsOk = usgsResult !== null
  const nasaOk = nasaResult !== null
  const adsbOk = adsbResult !== null
  const issOk = issResult !== null
  const noaaOk = noaaResult !== null

  state.liveFeeds.usgsLive = usgsOk
  state.liveFeeds.nasaLive = nasaOk
  state.liveFeeds.adsbLive = adsbOk
  state.liveFeeds.issLive = issOk
  state.liveFeeds.noaaLive = noaaOk

  let okCount = 0
  const failedFeeds: string[] = []
  const summaryParts: string[] = []

  if (usgsResult !== null) {
    const usgs: ParsedUsgsResult = usgsResult
    okCount += 1
    state.liveFeeds.usgsCount = usgs.totalCount
    if (usgs.quakes.length > 0) {
      const nonQuakes: GlobeEvent[] = []
      for (let i = 0; i < state.events.length; i++) {
        const ev = state.events[i]!
        if (ev.category !== "quake") {
          nonQuakes.push(ev)
        }
      }
      state.events.splice(0, state.events.length, ...usgs.quakes, ...nonQuakes)

      let selectedFound = false
      for (let i = 0; i < state.events.length; i++) {
        if (state.events[i]!.id === state.selectedEventId) {
          selectedFound = true
          break
        }
      }
      if (!selectedFound) {
        state.selectedEventId = usgs.quakes[0]!.id
      }

      for (let i = 0; i < usgs.quakes.length; i++) {
        const q = usgs.quakes[i]!
        const tag = padRight(extractCompactTag(q.region), 6)
        const latStr = formatSignedCoord(q.lat, 5)
        const lonStr = formatSignedCoord(q.lon, 6)
        const depthPart = (q.metricLabel.split("·")[1]?.trim() ?? "10km").slice(0, 5)
        const line = `${clockStr} [LIVE USGS] ${q.code} ${tag} ${latStr} ${lonStr} ${depthPart}`
        appendLogLine(state, line, 0)
      }
    }
    summaryParts.push(`${usgs.totalCount} USGS`)
  }

  if (nasaResult !== null) {
    const nasa: ParsedNasaResult = nasaResult
    okCount += 1
    state.liveFeeds.nasaCount = nasa.totalCount
    if (nasa.entries.length > 0) {
      const liveHazards: GlobeEvent[] = []
      for (let i = 0; i < nasa.entries.length; i++) {
        liveHazards.push(nasa.entries[i]!.event)
      }

      const quakesFirst: GlobeEvent[] = []
      const othersAfter: GlobeEvent[] = []
      for (let i = 0; i < state.events.length; i++) {
        const ev = state.events[i]!
        if (ev.category === "quake") {
          quakesFirst.push(ev)
        } else if (ev.category !== "hazard") {
          othersAfter.push(ev)
        }
      }
      state.events.splice(
        0,
        state.events.length,
        ...quakesFirst,
        ...liveHazards,
        ...othersAfter,
      )

      let selectedFound = false
      for (let i = 0; i < state.events.length; i++) {
        if (state.events[i]!.id === state.selectedEventId) {
          selectedFound = true
          break
        }
      }
      if (!selectedFound) {
        state.selectedEventId = liveHazards[0]!.id
      }

      for (let i = 0; i < nasa.entries.length; i++) {
        const entry = nasa.entries[i]!
        const badgeStr = padRight(entry.badge, 7)
        const tagStr = padRight(entry.shortTag, 8)
        const latStr = formatSignedCoord(entry.event.lat, 5)
        const lonStr = formatSignedCoord(entry.event.lon, 6)
        const line = `${clockStr} [LIVE NASA] ${badgeStr} ${tagStr} ${latStr} ${lonStr}`
        appendLogLine(state, line, 4)
      }
    }
    summaryParts.push(`${nasa.totalCount} NASA`)
  }

  if (adsbResult !== null) {
    const adsb: ParsedAdsbResult = adsbResult
    okCount += 1
    state.liveFeeds.adsbCount = adsb.totalAirborne
    if (adsb.entries.length > 0) {
      clearLiveFlightOrigins()
      const liveAdsbEvents: GlobeEvent[] = []
      for (let i = 0; i < adsb.entries.length; i++) {
        const entry = adsb.entries[i]!
        registerFlightOrigin(entry.event.id, entry.origLat, entry.origLon)
        liveAdsbEvents.push(entry.event)
      }

      const beforeFlights: GlobeEvent[] = []
      const flagshipFlights: GlobeEvent[] = []
      const afterFlights: GlobeEvent[] = []
      for (let i = 0; i < state.events.length; i++) {
        const ev = state.events[i]!
        if (ev.category === "quake" || ev.category === "hazard") {
          beforeFlights.push(ev)
        } else if (ev.category === "flight") {
          if (isFlagshipCommercialFlight(ev.id)) {
            flagshipFlights.push(ev)
          }
        } else {
          afterFlights.push(ev)
        }
      }

      state.events.splice(
        0,
        state.events.length,
        ...beforeFlights,
        ...flagshipFlights,
        ...liveAdsbEvents,
        ...afterFlights,
      )

      let selectedFound = false
      for (let i = 0; i < state.events.length; i++) {
        if (state.events[i]!.id === state.selectedEventId) {
          selectedFound = true
          break
        }
      }
      if (!selectedFound) {
        state.selectedEventId = liveAdsbEvents[0]!.id
      }

      for (let i = 0; i < adsb.entries.length; i++) {
        const entry = adsb.entries[i]!
        const csStr = padRight(entry.callsign, 8)
        const typeStr = padRight(entry.aircraftType, 4)
        const latStr = formatSignedCoord(entry.event.lat, 5)
        const lonStr = formatSignedCoord(entry.event.lon, 6)
        const line = `${clockStr} [LIVE ADSB] ${csStr} ${typeStr} ${latStr} ${lonStr}`
        appendLogLine(state, line, 1)
      }
    }
    summaryParts.push(`${adsb.totalAirborne} ADS-B`)
  }

  if (issResult !== null) {
    const issFix: ParsedIssResult = issResult
    okCount += 1
    state.liveFeeds.issLive = true
    state.liveFeeds.issVisibility = issFix.visibility
    for (let i = 0; i < state.events.length; i++) {
      const ev = state.events[i]!
      if (ev.id === "orbit-iss") {
        const altRounded = Math.round(issFix.altitudeKm)
        ev.lat = issFix.latitude
        ev.lon = issFix.longitude
        ev.altKm = issFix.altitudeKm
        ev.speed = issFix.velocityKms
        ev.severity = Math.round(issFix.velocityKms * 100) / 10
        ev.region = `LEO ${altRounded}km`
        ev.metricLabel = `${altRounded}km · ${issFix.velocityKms.toFixed(2)}km/s`
        ev.detail = `ISS LIVE GPS · ${issFix.visibility} · footprint ${issFix.footprintKm}km · inc 51.6°`
        ev.visibility = issFix.visibility
        ev.footprintKm = issFix.footprintKm
        ev.liveSource = true
        ev.metricUnit = "km/s"
        ev.progress = recalibrateOrbit(
          ev.id,
          issFix.latitude,
          issFix.longitude,
          state.elapsedMs / 1000,
          ev.inclinationDeg,
          ev.periodSec,
        )
        if (state.camera.trackingId === ev.id) {
          state.camera.lat = clamp(ev.lat, -85, 85)
          state.camera.lon = wrapLon(ev.lon)
        }
        break
      }
    }
    summaryParts.push(`ISS ${Math.round(issFix.altitudeKm)}km`)
  }

  if (noaaResult !== null) {
    const noaa: ParsedNoaaResult = noaaResult
    okCount += 1
    state.liveFeeds.kpIndex = noaa.latestKp
    state.liveFeeds.kpLabel = classifyKp(noaa.latestKp)
    if (noaa.kpHistory.length > 0) {
      state.liveFeeds.kpHistory = noaa.kpHistory
    }
    summaryParts.push(`Kp ${noaa.latestKp.toFixed(2)}`)
  }

  if (!usgsOk) {
    failedFeeds.push("USGS unavailable")
  }
  if (!nasaOk) {
    failedFeeds.push("NASA unavailable")
  }
  if (!adsbOk) {
    failedFeeds.push("ADSB unavailable")
  }
  if (!issOk) {
    failedFeeds.push("ISS unavailable")
  }
  if (!noaaOk) {
    failedFeeds.push("NOAA unavailable")
  }

  state.liveFeeds.feedsOk = okCount
  state.liveFeeds.feedsTotal = TOTAL_LIVE_FEEDS
  state.liveFeeds.status =
    okCount === TOTAL_LIVE_FEEDS ? "live" : okCount > 0 ? "partial" : "simulated"
  state.liveFeeds.lastSyncUtc = `${clockStr} UTC`
  state.liveFeeds.lastError = failedFeeds.length > 0 ? failedFeeds.join(" · ") : ""

  const summary =
    summaryParts.length > 0
      ? `LIVE SYNC: ${summaryParts.join(" · ")}`
      : `LIVE SYNC: offline fallback (${state.liveFeeds.lastError})`
  pushSystemAgentLog(state, summary)

  onUpdate?.()
}
