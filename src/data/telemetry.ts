import type { EventCategory, GlobeEvent, TrackObservation } from "../types.ts"

export interface GlobeEventInit {
  id: string
  category: EventCategory
  code: string
  name: string
  region: string
  lat: number
  lon: number
  altKm: number
  severity: number
  metricLabel: string
  detail: string
  destLat?: number | undefined
  destLon?: number | undefined
  destCode?: string | undefined
  progress?: number | undefined
  speed?: number | undefined
  inclinationDeg?: number | undefined
  periodSec?: number | undefined
  liveSource?: boolean | undefined
  tsunami?: boolean | undefined
  visibility?: string | undefined
  footprintKm?: number | undefined
  headingDeg?: number | undefined
  aircraftType?: string | undefined
  squawk?: string | undefined
  trackPoints?: TrackObservation[] | undefined
  metricUnit?: string | undefined
  history: number[]
}

/**
 * Constructs a `GlobeEvent` with all 28 properties in the exact interface order from `types.ts`
 * so every event shares one monomorphic hidden class (zero SC6014 warnings).
 */
export function makeGlobeEvent(init: GlobeEventInit): GlobeEvent {
  return {
    id: init.id,
    category: init.category,
    code: init.code,
    name: init.name,
    region: init.region,
    lat: init.lat,
    lon: init.lon,
    altKm: init.altKm,
    severity: init.severity,
    metricLabel: init.metricLabel,
    detail: init.detail,
    destLat: init.destLat,
    destLon: init.destLon,
    destCode: init.destCode,
    progress: init.progress,
    speed: init.speed,
    inclinationDeg: init.inclinationDeg,
    periodSec: init.periodSec,
    liveSource: init.liveSource,
    tsunami: init.tsunami,
    visibility: init.visibility,
    footprintKm: init.footprintKm,
    headingDeg: init.headingDeg,
    aircraftType: init.aircraftType,
    squawk: init.squawk,
    trackPoints: init.trackPoints,
    metricUnit: init.metricUnit,
    history: init.history,
  }
}

const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI
const TWO_PI = Math.PI * 2
const EARTH_RADIUS_KM = 6371
const EARTH_ROT_DEG_PER_SEC = 360 / 86164
const ORBIT_TIME_SCALE = 15

/** Deterministic seeded PRNG (mulberry32) returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Great-circle surface distance in kilometers between two lat/lon coordinates (degrees). */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD
  const dLon = (lon2 - lon1) * DEG_TO_RAD
  const rLat1 = lat1 * DEG_TO_RAD
  const rLat2 = lat2 * DEG_TO_RAD
  const sinDLat = Math.sin(dLat * 0.5)
  const sinDLon = Math.sin(dLon * 0.5)
  const a = sinDLat * sinDLat + Math.cos(rLat1) * Math.cos(rLat2) * sinDLon * sinDLon
  const clamped = a < 0 ? 0 : a > 1 ? 1 : a
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped))
}

function formatIntWithCommas(n: number): string {
  const rounded = Math.round(n)
  const neg = rounded < 0
  const digits = String(Math.abs(rounded))
  let out = ""
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) {
      out += ","
    }
    out += digits[i]!
  }
  return neg ? `-${out}` : out
}

export interface GeodesicMetrics {
  distKm: number
  distNm: number
  flightHours: number
  fiberMs: number
  label: string
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`
}

/** Computes great-circle distance, nautical miles, Mach 0.84 flight time, and 1-way optical-fiber latency estimate between two events. */
export function geodesicMetrics(a: GlobeEvent, b: GlobeEvent): GeodesicMetrics {
  const distKm = haversineKm(a.lat, a.lon, b.lat, b.lon)
  const distNm = distKm / 1.852
  const flightHours = distKm / 905
  const fiberMs = Math.round(((distKm / 200) * 1.05) * 10) / 10
  const totalMinutes = Math.round(flightHours * 60)
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60
  const label = `${formatIntWithCommas(distKm)} km · ${hours}h ${pad2(mins)}m · ~${fiberMs.toFixed(1)}ms 1-way`
  return {
    distKm,
    distNm,
    flightHours,
    fiberMs,
    label,
  }
}

/** Formats the compact globe geodesic badge using the exact same `geodesicMetrics` values as the inspector. */
export function formatCompactGeodesicBadge(a: GlobeEvent, b: GlobeEvent): string {
  const metrics = geodesicMetrics(a, b)
  const totalMinutes = Math.round(metrics.flightHours * 60)
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60
  return `⟷ ${formatIntWithCommas(metrics.distKm)} km · ${hours}h${pad2(mins)}m · ~${metrics.fiberMs.toFixed(1)}ms`
}

/** Projects a forward destination coordinate along an initial compass bearing (degrees) and surface distance (km). */
export function destinationPoint(
  lat: number,
  lon: number,
  bearingDeg: number,
  distKm: number,
): { lat: number; lon: number } {
  const lat1 = clamp(lat, -89.999, 89.999) * DEG_TO_RAD
  const lon1 = lon * DEG_TO_RAD
  const brng = bearingDeg * DEG_TO_RAD
  const angDist = distKm / EARTH_RADIUS_KM
  const sinLat1 = Math.sin(lat1)
  const cosLat1 = Math.cos(lat1)
  const sinAng = Math.sin(angDist)
  const cosAng = Math.cos(angDist)

  const sinLat2 = clamp(sinLat1 * cosAng + cosLat1 * sinAng * Math.cos(brng), -1, 1)
  const lat2 = Math.asin(sinLat2)
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(brng) * sinAng * cosLat1,
      cosAng - sinLat1 * sinLat2,
    )
  return {
    lat: clamp(lat2 * RAD_TO_DEG, -89.9, 89.9),
    lon: wrapLon(lon2 * RAD_TO_DEG),
  }
}

function wrapLon(lon: number): number {
  let wrapped = (((lon + 180) % 360) + 360) % 360 - 180
  if (wrapped <= -180) wrapped += 360
  return wrapped
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

interface LatLonPoint {
  lat: number
  lon: number
}

function slerpLatLon(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
  t: number,
): LatLonPoint {
  const rLat1 = lat1 * DEG_TO_RAD
  const rLon1 = lon1 * DEG_TO_RAD
  const rLat2 = lat2 * DEG_TO_RAD
  const rLon2 = lon2 * DEG_TO_RAD

  const c1 = Math.cos(rLat1)
  const ax = c1 * Math.sin(rLon1)
  const ay = Math.sin(rLat1)
  const az = c1 * Math.cos(rLon1)

  const c2 = Math.cos(rLat2)
  const bx = c2 * Math.sin(rLon2)
  const by = Math.sin(rLat2)
  const bz = c2 * Math.cos(rLon2)

  const dot = clamp(ax * bx + ay * by + az * bz, -1, 1)
  const omega = Math.acos(dot)
  if (omega < 1e-6) {
    return { lat: lat1, lon: lon1 }
  }
  const sinOmega = Math.sin(omega)
  let px = 0
  let py = 0
  let pz = 0
  if (sinOmega < 1e-5) {
    px = ax * (1 - t) + bx * t
    py = ay * (1 - t) + by * t + 0.01 * Math.sin(Math.PI * t)
    pz = az * (1 - t) + bz * t
    const len = Math.hypot(px, py, pz) || 1
    px /= len
    py /= len
    pz /= len
  } else {
    const w1 = Math.sin((1 - t) * omega) / sinOmega
    const w2 = Math.sin(t * omega) / sinOmega
    px = w1 * ax + w2 * bx
    py = w1 * ay + w2 * by
    pz = w1 * az + w2 * bz
  }

  return {
    lat: Math.asin(clamp(py, -1, 1)) * RAD_TO_DEG,
    lon: wrapLon(Math.atan2(px, pz) * RAD_TO_DEG),
  }
}

interface QuakeSpec {
  id: string
  code: string
  name: string
  region: string
  lat: number
  lon: number
  mag: number
  depthKm: number
  tag: string
}

interface HazardSpec {
  id: string
  code: string
  name: string
  region: string
  lat: number
  lon: number
  severity: number
  metricLabel: string
  detail: string
  tag: string
  suffix: string
}

interface FlightSpec {
  id: string
  code: string
  name: string
  region: string
  origCode: string
  origLat: number
  origLon: number
  destCode: string
  destLat: number
  destLon: number
  altKm: number
  knots: number
  progress0: number
  routeRate: number
}

interface OrbitSpec {
  id: string
  code: string
  name: string
  region: string
  altKm: number
  velKms: number
  inclinationDeg: number
  periodSec: number
  raanDeg: number
  phase0Rad: number
  tag: string
}

interface CableSpec {
  id: string
  code: string
  name: string
  region: string
  lat: number
  lon: number
  destLat: number
  destLon: number
  destCode: string
  tbps: number
  latencyMs: number
  routeLabel: string
}

const QUAKE_SPECS: readonly QuakeSpec[] = [
  { id: "quake-honshu", code: "M7.1", name: "M7.1 HONSHU TRENCH", region: "Japan", lat: 38.3, lon: 142.4, mag: 7.1, depthKm: 24, tag: "HONSHU" },
  { id: "quake-atacama", code: "M6.4", name: "M6.4 ATACAMA FAULT", region: "Chile", lat: -23.4, lon: -70.4, mag: 6.4, depthKm: 28, tag: "ATACAMA" },
  { id: "quake-aleutian", code: "M6.1", name: "M6.1 ALEUTIAN ARC", region: "Alaska", lat: 52.1, lon: -171.8, mag: 6.1, depthKm: 35, tag: "ALEUTIAN" },
  { id: "quake-kamchatka", code: "M5.9", name: "M5.9 KAMCHATKA", region: "Far East Russia", lat: 53.0, lon: 160.2, mag: 5.9, depthKm: 41, tag: "KAMCHATKA" },
  { id: "quake-kermadec", code: "M5.7", name: "M5.7 KERMADEC", region: "South Pacific", lat: -30.2, lon: -177.8, mag: 5.7, depthKm: 52, tag: "KERMADEC" },
  { id: "quake-aegean", code: "M5.5", name: "M5.5 AEGEAN SEA", region: "Greece/Turkey", lat: 37.9, lon: 26.8, mag: 5.5, depthKm: 14, tag: "AEGEAN" },
  { id: "quake-sumatra", code: "M5.3", name: "M5.3 SUMATRA", region: "Indonesia", lat: -1.4, lon: 99.6, mag: 5.3, depthKm: 30, tag: "SUMATRA" },
  { id: "quake-cascadia", code: "M5.1", name: "M5.1 CASCADIA", region: "Pacific NW", lat: 44.6, lon: -124.8, mag: 5.1, depthKm: 18, tag: "CASCADIA" },
  { id: "quake-reykjanes", code: "M4.9", name: "M4.9 REYKJANES", region: "Iceland", lat: 63.9, lon: -22.4, mag: 4.9, depthKm: 6, tag: "REYKJANES" },
  { id: "quake-mindanao", code: "M4.8", name: "M4.8 MINDANAO", region: "Philippines", lat: 7.6, lon: 126.8, mag: 4.8, depthKm: 44, tag: "MINDANAO" },
  { id: "quake-hindukush", code: "M4.6", name: "M4.6 HINDU KUSH", region: "Afghanistan", lat: 36.5, lon: 70.9, mag: 4.6, depthKm: 185, tag: "HINDUKUSH" },
  { id: "quake-taiwan", code: "M4.5", name: "M4.5 TAIWAN STRAIT", region: "Taiwan", lat: 23.9, lon: 121.6, mag: 4.5, depthKm: 19, tag: "TAIWAN" },
  { id: "quake-baja", code: "M4.4", name: "M4.4 BAJA CALIFORNIA", region: "Mexico", lat: 27.8, lon: -112.6, mag: 4.4, depthKm: 11, tag: "BAJA-CAL" },
  { id: "quake-sanandreas", code: "M4.2", name: "M4.2 SAN ANDREAS", region: "California", lat: 36.0, lon: -120.5, mag: 4.2, depthKm: 9, tag: "SANDREAS" },
]

const HAZARD_SPECS: readonly HazardSpec[] = [
  { id: "hazard-cyc-yani", code: "CYC-YANI", name: "TROPICAL CYCLONE YANI", region: "Coral Sea", lat: -16.8, lon: 154.2, severity: 8.6, metricLabel: "STORM · CAT 4", detail: "NASA EONET · Severe Storm · Tropical Cyclone Yani (135kt)", tag: "CYCLONE YANI", suffix: "CAT4" },
  { id: "hazard-vol-etna", code: "VOL-ETNA", name: "MOUNT ETNA ERUPTION", region: "Sicily, Italy", lat: 37.75, lon: 14.99, severity: 7.8, metricLabel: "VOLCANO · ACTIVE", detail: "NASA EONET · Volcano · Mount Etna effusive lava eruption", tag: "VOLCANO ETNA", suffix: "ERUPT" },
  { id: "hazard-vol-kila", code: "VOL-KILA", name: "KILAUEA THERMAL VENT", region: "Hawaii, USA", lat: 19.41, lon: -155.28, severity: 7.4, metricLabel: "VOLCANO · VENT", detail: "NASA EONET · Volcano · Kilauea summit thermal vent plume", tag: "VOLCANO KILA", suffix: "VENT" },
  { id: "hazard-fire-cal", code: "FIRE-CAL", name: "SIERRA WILDFIRE COMPLEX", region: "California, USA", lat: 38.6, lon: -120.2, severity: 7.1, metricLabel: "FIRE · 42k ac", detail: "NASA EONET · Wildfire · Sierra Nevada thermal anomaly", tag: "WILDFIRE CAL", suffix: "42kAC" },
  { id: "hazard-vol-saku", code: "VOL-SAKU", name: "SAKURAJIMA ASH PLUME", region: "Kyushu, Japan", lat: 31.59, lon: 130.66, severity: 6.9, metricLabel: "VOLCANO · ASH", detail: "NASA EONET · Volcano · Sakurajima volcanic ash advisory", tag: "VOLCANO SAKU", suffix: "PLUME" },
  { id: "hazard-ice-a23a", code: "ICE-A23A", name: "MEGA-ICEBERG A23A", region: "Scotia Sea", lat: -58.4, lon: -44.2, severity: 6.2, metricLabel: "ICE · 3800km²", detail: "NASA EONET · Sea Ice · Tabular mega-iceberg A23a drift", tag: "ICEBERG A23A", suffix: "DRIFT" },
]

const FLIGHT_SPECS: readonly FlightSpec[] = [
  { id: "flight-ual875", code: "UAL875", name: "UAL875 SFO→HND", region: "North Pacific", origCode: "SFO", origLat: 37.62, origLon: -122.38, destCode: "HND", destLat: 35.55, destLon: 139.78, altKm: 11.6, knots: 492, progress0: 0.44, routeRate: 0.0085 },
  { id: "flight-baw117", code: "BAW117", name: "BAW117 LHR→JFK", region: "North Atlantic", origCode: "LHR", origLat: 51.47, origLon: -0.45, destCode: "JFK", destLat: 40.64, destLon: -73.78, altKm: 11.3, knots: 484, progress0: 0.58, routeRate: 0.0105 },
  { id: "flight-sia22", code: "SIA22", name: "SIA22 SIN→JFK", region: "Polar / Pacific", origCode: "SIN", origLat: 1.36, origLon: 103.99, destCode: "JFK", destLat: 40.64, destLon: -73.78, altKm: 12.2, knots: 508, progress0: 0.31, routeRate: 0.0062 },
  { id: "flight-qfa1", code: "QFA1", name: "QFA1 SYD→LHR", region: "Eurasia Corridor", origCode: "SYD", origLat: -33.95, origLon: 151.18, destCode: "LHR", destLat: 51.47, destLon: -0.45, altKm: 11.9, knots: 502, progress0: 0.49, routeRate: 0.0058 },
  { id: "flight-uae215", code: "UAE215", name: "UAE215 DXB→LAX", region: "Transpolar", origCode: "DXB", origLat: 25.25, origLon: 55.36, destCode: "LAX", destLat: 33.94, destLon: -118.41, altKm: 11.8, knots: 510, progress0: 0.36, routeRate: 0.0068 },
  { id: "flight-afr454", code: "AFR454", name: "AFR454 CDG→GRU", region: "South Atlantic", origCode: "CDG", origLat: 49.01, origLon: 2.55, destCode: "GRU", destLat: -23.43, destLon: -46.47, altKm: 11.0, knots: 488, progress0: 0.52, routeRate: 0.0082 },
  { id: "flight-ana108", code: "ANA108", name: "ANA108 HND→SFO", region: "North Pacific", origCode: "HND", origLat: 35.55, origLon: 139.78, destCode: "SFO", destLat: 37.62, destLon: -122.38, altKm: 11.5, knots: 524, progress0: 0.27, routeRate: 0.0092 },
  { id: "flight-dlh716", code: "DLH716", name: "DLH716 FRA→HND", region: "Siberia / Asia", origCode: "FRA", origLat: 50.03, origLon: 8.57, destCode: "HND", destLat: 35.55, destLon: 139.78, altKm: 11.4, knots: 496, progress0: 0.64, routeRate: 0.0079 },
  { id: "flight-saa203", code: "SAA203", name: "SAA203 JNB→LHR", region: "Africa / Europe", origCode: "JNB", origLat: -26.14, origLon: 28.25, destCode: "LHR", destLat: 51.47, destLon: -0.45, altKm: 11.2, knots: 486, progress0: 0.41, routeRate: 0.0081 },
  { id: "flight-aal73", code: "AAL73", name: "AAL73 LAX→SYD", region: "South Pacific", origCode: "LAX", origLat: 33.94, origLon: -118.41, destCode: "SYD", destLat: -33.95, destLon: 151.18, altKm: 11.7, knots: 498, progress0: 0.68, routeRate: 0.0072 },
  { id: "flight-cpa888", code: "CPA888", name: "CPA888 HKG→YVR", region: "North Pacific", origCode: "HKG", origLat: 22.31, origLon: 113.92, destCode: "YVR", destLat: 49.19, destLon: -123.18, altKm: 11.6, knots: 512, progress0: 0.33, routeRate: 0.0076 },
  { id: "flight-eth500", code: "ETH500", name: "ETH500 ADD→IAD", region: "Transatlantic", origCode: "ADD", origLat: 8.98, origLon: 38.80, destCode: "IAD", destLat: 38.95, destLon: -77.46, altKm: 10.9, knots: 480, progress0: 0.55, routeRate: 0.0074 },
]

const ORBIT_SPECS: readonly OrbitSpec[] = [
  { id: "orbit-iss", code: "ISS", name: "ISS (ZARYA)", region: "LEO 420km", altKm: 420, velKms: 7.66, inclinationDeg: 51.6, periodSec: 5570, raanDeg: 104.5, phase0Rad: 0.82, tag: "ISS-ZARYA" },
  { id: "orbit-css", code: "CSS", name: "TIANGONG CSS", region: "LEO 400km", altKm: 400, velKms: 7.68, inclinationDeg: 41.5, periodSec: 5540, raanDeg: 36.0, phase0Rad: 1.95, tag: "TIANGONG-CSS" },
  { id: "orbit-hst", code: "HST", name: "HUBBLE HST", region: "LEO 535km", altKm: 535, velKms: 7.59, inclinationDeg: 28.5, periodSec: 5720, raanDeg: -95.0, phase0Rad: 0.45, tag: "HUBBLE-HST" },
  { id: "orbit-starlink", code: "SL-4102", name: "STARLINK-4102", region: "LEO 550km", altKm: 550, velKms: 7.58, inclinationDeg: 53.2, periodSec: 5740, raanDeg: -22.0, phase0Rad: 2.65, tag: "STARLINK-4102" },
  { id: "orbit-noaa20", code: "NOAA-20", name: "NOAA-20", region: "Polar Sun-Sync", altKm: 824, velKms: 7.44, inclinationDeg: 98.7, periodSec: 6080, raanDeg: 15.0, phase0Rad: 1.15, tag: "NOAA-20" },
  { id: "orbit-sentinel6", code: "SEN-6", name: "SENTINEL-6", region: "MEO Altimetry", altKm: 1336, velKms: 7.18, inclinationDeg: 66.0, periodSec: 6740, raanDeg: -145.0, phase0Rad: 4.10, tag: "SENTINEL-6" },
]

const CABLE_SPECS: readonly CableSpec[] = [
  { id: "cable-marea", code: "MAREA", name: "MAREA (NYC↔MAD)", region: "North Atlantic", lat: 36.85, lon: -75.98, destLat: 43.38, destLon: -2.99, destCode: "MAD", tbps: 200, latencyMs: 64, routeLabel: "NYC↔MAD" },
  { id: "cable-faster", code: "FASTER", name: "FASTER (PDX↔TYO)", region: "North Pacific", lat: 43.12, lon: -124.41, destLat: 34.97, destLon: 139.95, destCode: "TYO", tbps: 60, latencyMs: 98, routeLabel: "PDX↔TYO" },
  { id: "cable-2africa", code: "2AFRICA", name: "2AFRICA (LON↔CPT)", region: "East/West Africa", lat: 50.83, lon: -4.55, destLat: -33.92, destLon: 18.42, destCode: "CPT", tbps: 180, latencyMs: 138, routeLabel: "LON↔CPT" },
  { id: "cable-seamewe6", code: "SMW-6", name: "SEA-ME-WE 6 (MRS↔SIN)", region: "Med / Indian Ocean", lat: 43.30, lon: 5.37, destLat: 1.30, destLon: 103.63, destCode: "SIN", tbps: 126, latencyMs: 142, routeLabel: "MRS↔SIN" },
  { id: "cable-southerncross", code: "SX-NEXT", name: "SOUTHERN CROSS (SYD↔LAX)", region: "South Pacific", lat: -33.87, lon: 151.21, destLat: 33.77, destLon: -118.41, destCode: "LAX", tbps: 72, latencyMs: 146, routeLabel: "SYD↔LAX" },
  { id: "cable-ellalink", code: "ELLA", name: "ELLA-LINK (LIS↔FOR)", region: "South Atlantic", lat: 37.95, lon: -8.87, destLat: -3.72, destLon: -38.54, destCode: "FOR", tbps: 100, latencyMs: 61, routeLabel: "LIS↔FOR" },
  { id: "cable-jupiter", code: "JUPITER", name: "JUPITER (LAX↔MNL)", region: "Transpacific", lat: 33.86, lon: -118.40, destLat: 14.11, destLon: 122.95, destCode: "MNL", tbps: 60, latencyMs: 134, routeLabel: "LAX↔MNL" },
  { id: "cable-dunant", code: "DUNANT", name: "DUNANT (VA↔FR)", region: "North Atlantic", lat: 39.40, lon: -71.20, destLat: 46.50, destLon: -1.80, destCode: "FR", tbps: 250, latencyMs: 59, routeLabel: "VA↔FR" },
  { id: "cable-peace", code: "PEACE", name: "PEACE (MRS↔KHI)", region: "Med / Arabian Sea", lat: 38.12, lon: 13.36, destLat: 24.86, destLon: 67.01, destCode: "KHI", tbps: 96, latencyMs: 88, routeLabel: "MRS↔KHI" },
  { id: "cable-curie", code: "CURIE", name: "CURIE (LAX↔SCL)", region: "East Pacific", lat: 32.55, lon: -117.15, destLat: -33.05, destLon: -71.62, destCode: "SCL", tbps: 72, latencyMs: 118, routeLabel: "LAX↔SCL" },
]

interface OrbitCalibration {
  inclinationDeg: number
  periodSec: number
  raanDeg: number
  phase0Rad: number
}

const liveOrbitCalibrations = new Map<string, OrbitCalibration>()

function computeOrbitPositionFromParams(
  inclinationDeg: number,
  periodSec: number,
  raanDeg: number,
  phase0Rad: number,
  totalSec: number,
): LatLonPoint & { progress: number } {
  const incRad = inclinationDeg * DEG_TO_RAD
  const simSec = totalSec * ORBIT_TIME_SCALE
  const phase = phase0Rad + (TWO_PI * simSec) / periodSec
  const latRad = Math.asin(clamp(Math.sin(incRad) * Math.sin(phase), -1, 1))
  const lonOrb = Math.atan2(Math.cos(incRad) * Math.sin(phase), Math.cos(phase))
  const lonDeg = wrapLon(raanDeg + lonOrb * RAD_TO_DEG - EARTH_ROT_DEG_PER_SEC * simSec)
  const normPhase = (((phase / TWO_PI) % 1) + 1) % 1
  return {
    lat: latRad * RAD_TO_DEG,
    lon: lonDeg,
    progress: normPhase,
  }
}

function computeOrbitPosition(spec: OrbitSpec, totalSec: number): LatLonPoint & { progress: number } {
  return computeOrbitPositionFromParams(
    spec.inclinationDeg,
    spec.periodSec,
    spec.raanDeg,
    spec.phase0Rad,
    totalSec,
  )
}

/**
 * Recalibrates an orbital target's Keplerian phase and RAAN so smooth 60fps propagation
 * continues accurately from a live GPS fix `(lat, lon)` at simulation time `totalSec`.
 * Returns the normalized orbital phase in `[0, 1)`.
 */
export function recalibrateOrbit(
  id: string,
  lat: number,
  lon: number,
  totalSec: number,
  inclinationDeg?: number,
  periodSec?: number,
): number {
  let baseSpec: OrbitSpec | null = null
  for (let i = 0; i < ORBIT_SPECS.length; i++) {
    const spec = ORBIT_SPECS[i]!
    if (spec.id === id) {
      baseSpec = spec
      break
    }
  }
  const baseInc = inclinationDeg ?? baseSpec?.inclinationDeg ?? 51.6
  const effInc = Math.max(baseInc, Math.min(89.5, Math.abs(lat) + 0.05))
  const effPeriod = periodSec ?? baseSpec?.periodSec ?? 5570
  const incRad = effInc * DEG_TO_RAD
  const latRad = clamp(lat, -89.5, 89.5) * DEG_TO_RAD
  const sinInc = Math.sin(incRad)
  const sinPhase = sinInc > 1e-6 ? clamp(Math.sin(latRad) / sinInc, -1, 1) : 0
  const phase = Math.asin(sinPhase)
  const simSec = totalSec * ORBIT_TIME_SCALE
  const phase0Rad = phase - (TWO_PI * simSec) / effPeriod
  const lonOrb = Math.atan2(Math.cos(incRad) * Math.sin(phase), Math.cos(phase))
  const raanDeg = wrapLon(lon - lonOrb * RAD_TO_DEG + EARTH_ROT_DEG_PER_SEC * simSec)

  liveOrbitCalibrations.set(id, {
    inclinationDeg: effInc,
    periodSec: effPeriod,
    raanDeg,
    phase0Rad,
  })

  return (((phase / TWO_PI) % 1) + 1) % 1
}

function buildHistory(rng: () => number, base: number, spread: number): number[] {
  const values: number[] = []
  let current = base
  for (let i = 0; i < 12; i++) {
    const delta = (rng() - 0.48) * spread
    current = Math.max(0.05, current + delta)
    values.push(Math.round(current * 100) / 100)
  }
  return values
}

const liveFlightOrigins = new Map<string, LatLonPoint>()

/** Clears registered live ADS-B flight origin points before refreshing the ADS-B feed. */
export function clearLiveFlightOrigins(): void {
  liveFlightOrigins.clear()
}

/** Registers a live ADS-B flight origin coordinate so great-circle stepping moves linearly along heading. */
export function registerFlightOrigin(id: string, lat: number, lon: number): void {
  liveFlightOrigins.set(id, { lat, lon })
}

/** Returns origin coordinates [lat, lon] for a known flight event id, or null. */
export function getFlightOrigin(id: string): readonly [number, number] | null {
  const liveOrigin = liveFlightOrigins.get(id)
  if (liveOrigin !== undefined) {
    return [liveOrigin.lat, liveOrigin.lon]
  }
  for (let i = 0; i < FLIGHT_SPECS.length; i++) {
    const spec = FLIGHT_SPECS[i]!
    if (spec.id === id) {
      return [spec.origLat, spec.origLon]
    }
  }
  return null
}

/** Generates 48 geographically accurate live globe targets (14 quakes, 6 hazards, 12 flights, 6 orbits, 10 cables). */
export function createInitialGlobeEvents(seed: number): GlobeEvent[] {
  liveOrbitCalibrations.clear()
  liveFlightOrigins.clear()
  const rng = mulberry32(seed)
  const events: GlobeEvent[] = []

  for (let i = 0; i < QUAKE_SPECS.length; i++) {
    const q = QUAKE_SPECS[i]!
    events.push(
      makeGlobeEvent({
        id: q.id,
        category: "quake",
        code: q.code,
        name: q.name,
        region: q.region,
        lat: q.lat,
        lon: q.lon,
        altKm: 0,
        severity: q.mag,
        metricLabel: `M${q.mag.toFixed(1)} · ${q.depthKm}km`,
        detail: `USGS seismic trigger · depth ${q.depthKm} km · Mw ${q.mag.toFixed(1)}`,
        tsunami: false,
        metricUnit: "Mw",
        history: buildHistory(rng, q.mag, 0.45),
      }),
    )
  }

  for (let i = 0; i < HAZARD_SPECS.length; i++) {
    const h = HAZARD_SPECS[i]!
    events.push(
      makeGlobeEvent({
        id: h.id,
        category: "hazard",
        code: h.code,
        name: h.name,
        region: h.region,
        lat: h.lat,
        lon: h.lon,
        altKm: 0,
        severity: h.severity,
        metricLabel: h.metricLabel,
        detail: h.detail,
        metricUnit: h.metricLabel.startsWith("STORM") ? "kt" : undefined,
        history: buildHistory(rng, h.severity, 0.35),
      }),
    )
  }

  for (let i = 0; i < FLIGHT_SPECS.length; i++) {
    const f = FLIGHT_SPECS[i]!
    const pos = slerpLatLon(f.origLat, f.origLon, f.destLat, f.destLon, f.progress0)
    const fl = Math.round((f.altKm * 3280.84) / 100)
    events.push(
      makeGlobeEvent({
        id: f.id,
        category: "flight",
        code: f.code,
        name: f.name,
        region: f.region,
        lat: pos.lat,
        lon: pos.lon,
        altKm: f.altKm,
        severity: f.knots,
        metricLabel: `FL${fl} · ${f.knots}kt`,
        detail: `ADS-B Mode-S · ${f.origCode}→${f.destCode} · alt ${f.altKm.toFixed(1)} km`,
        destLat: f.destLat,
        destLon: f.destLon,
        destCode: f.destCode,
        progress: f.progress0,
        speed: f.routeRate,
        metricUnit: "kt",
        history: buildHistory(rng, f.knots, 18),
      }),
    )
  }

  for (let i = 0; i < ORBIT_SPECS.length; i++) {
    const o = ORBIT_SPECS[i]!
    const pos = computeOrbitPosition(o, 0)
    events.push(
      makeGlobeEvent({
        id: o.id,
        category: "orbit",
        code: o.code,
        name: o.name,
        region: o.region,
        lat: pos.lat,
        lon: pos.lon,
        altKm: o.altKm,
        severity: Math.round(o.velKms * 100) / 10,
        metricLabel: `${o.altKm}km · ${o.velKms.toFixed(2)}km/s`,
        detail: `NORAD TLE · inc ${o.inclinationDeg.toFixed(1)}° · period ${Math.round(o.periodSec / 60)}m`,
        progress: pos.progress,
        speed: o.velKms,
        inclinationDeg: o.inclinationDeg,
        periodSec: o.periodSec,
        visibility: o.id === "orbit-iss" ? "DAYLIGHT" : undefined,
        footprintKm: o.id === "orbit-iss" ? 2200 : undefined,
        metricUnit: "km/s",
        history: buildHistory(rng, o.velKms * 10, 1.4),
      }),
    )
  }

  for (let i = 0; i < CABLE_SPECS.length; i++) {
    const c = CABLE_SPECS[i]!
    events.push(
      makeGlobeEvent({
        id: c.id,
        category: "cable",
        code: c.code,
        name: c.name,
        region: c.region,
        lat: c.lat,
        lon: c.lon,
        altKm: 0,
        severity: c.tbps * 1000,
        metricLabel: `${c.tbps}Tbps · ${c.latencyMs}ms`,
        detail: `Subsea DWDM · ${c.routeLabel} · BGP healthy (${c.latencyMs} ms RTT)`,
        destLat: c.destLat,
        destLon: c.destLon,
        destCode: c.destCode,
        metricUnit: "Tbps",
        history: buildHistory(rng, c.tbps, c.tbps * 0.08),
      }),
    )
  }

  return events
}

/**
 * Advances every ADS-B flight smoothly along its great-circle slerp route (looping on arrival)
 * and propagates every satellite along its inclined 3D Keplerian orbit with Earth rotation.
 */
export function stepOrbitalAndFlightPositions(
  events: GlobeEvent[],
  deltaSec: number,
  totalSec: number,
): void {
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!
    if (ev.category === "flight") {
      if (ev.destLat === undefined || ev.destLon === undefined) {
        continue
      }
      let origLat = ev.lat
      let origLon = ev.lon
      const liveOrigin = liveFlightOrigins.get(ev.id)
      if (liveOrigin !== undefined) {
        origLat = liveOrigin.lat
        origLon = liveOrigin.lon
      } else {
        for (let j = 0; j < FLIGHT_SPECS.length; j++) {
          const spec = FLIGHT_SPECS[j]!
          if (spec.id === ev.id) {
            origLat = spec.origLat
            origLon = spec.origLon
            break
          }
        }
      }
      const rate = ev.speed ?? 0.008
      const prev = ev.progress ?? 0
      const rawNext = (prev + rate * deltaSec) % 1
      const next = rawNext < 0 ? rawNext + 1 : rawNext
      ev.progress = next
      const pos = slerpLatLon(origLat, origLon, ev.destLat, ev.destLon, next)
      ev.lat = pos.lat
      ev.lon = pos.lon
    } else if (ev.category === "orbit") {
      const cal = liveOrbitCalibrations.get(ev.id)
      if (cal !== undefined) {
        const pos = computeOrbitPositionFromParams(
          cal.inclinationDeg,
          cal.periodSec,
          cal.raanDeg,
          cal.phase0Rad,
          totalSec,
        )
        ev.lat = pos.lat
        ev.lon = pos.lon
        ev.progress = pos.progress
      } else {
        let matched: OrbitSpec | null = null
        for (let j = 0; j < ORBIT_SPECS.length; j++) {
          const spec = ORBIT_SPECS[j]!
          if (spec.id === ev.id) {
            matched = spec
            break
          }
        }
        if (matched !== null) {
          const pos = computeOrbitPosition(matched, totalSec)
          ev.lat = pos.lat
          ev.lon = pos.lon
          ev.progress = pos.progress
        } else {
          const incRad = (ev.inclinationDeg ?? 51.6) * DEG_TO_RAD
          const period = ev.periodSec ?? 5570
          const prev = ev.progress ?? 0
          const phase = (prev + (deltaSec * ORBIT_TIME_SCALE) / period) * TWO_PI
          ev.lat = Math.asin(clamp(Math.sin(incRad) * Math.sin(phase), -1, 1)) * RAD_TO_DEG
          ev.lon = wrapLon(ev.lon + (deltaSec * ORBIT_TIME_SCALE * 360) / period - EARTH_ROT_DEG_PER_SEC * deltaSec * ORBIT_TIME_SCALE)
          ev.progress = (((phase / TWO_PI) % 1) + 1) % 1
        }
      }
    }
  }
}

/** Finds all events within `radiusKm` of `target` (excluding `target` itself), sorted closest first. */
export function findNearbyEvents(
  events: GlobeEvent[],
  target: GlobeEvent,
  radiusKm: number,
): { event: GlobeEvent; distKm: number }[] {
  const results: { event: GlobeEvent; distKm: number }[] = []
  for (let i = 0; i < events.length; i++) {
    const candidate = events[i]!
    if (candidate.id === target.id) {
      continue
    }
    const distKm = haversineKm(target.lat, target.lon, candidate.lat, candidate.lon)
    if (distKm <= radiusKm) {
      results.push({ event: candidate, distKm })
    }
  }
  results.sort((a, b) => a.distKm - b.distKm)
  return results
}

// Fast lookup tables for <50ms 100k-record telemetry archive generation.
const TWO_DIGITS: string[] = []
for (let i = 0; i < 60; i++) {
  TWO_DIGITS.push(i < 10 ? `0${i}` : `${i}`)
}

// Pre-formatted signed coordinate strings (step 0.1°, index = v10 + 1800) right-aligned to 5/6 chars.
const LAT_STR: string[] = []
const LON_STR: string[] = []
for (let v10 = -1800; v10 <= 1800; v10++) {
  const sign = v10 < 0 ? "-" : "+"
  const abs = v10 < 0 ? -v10 : v10
  const whole = (abs / 10) | 0
  const frac = abs % 10
  const raw = `${sign}${whole}.${frac}`
  LAT_STR.push(raw.length < 5 ? " ".repeat(5 - raw.length) + raw : raw)
  LON_STR.push(raw.length < 6 ? " ".repeat(6 - raw.length) + raw : raw)
}

function latLookup(deg: number): string {
  const clamped = deg < -90 ? -90 : deg > 90 ? 90 : deg
  const idx = Math.round(clamped * 10) + 1800
  return LAT_STR[idx < 0 ? 0 : idx > 3600 ? 3600 : idx]!
}

function lonLookup(deg: number): string {
  const clamped = deg < -180 ? -180 : deg > 180 ? 180 : deg
  const idx = Math.round(clamped * 10) + 1800
  return LON_STR[idx < 0 ? 0 : idx > 3600 ? 3600 : idx]!
}

function padRight(value: string, width: number): string {
  if (value.length >= width) {
    return value.slice(0, width)
  }
  return value + " ".repeat(width - value.length)
}

const QUAKE_PREFIXES: string[] = []
const QUAKE_LAT10: Int32Array = new Int32Array(QUAKE_SPECS.length)
const QUAKE_LON10: Int32Array = new Int32Array(QUAKE_SPECS.length)
const QUAKE_SUFFIXES: string[] = []
for (let i = 0; i < QUAKE_SPECS.length; i++) {
  const q = QUAKE_SPECS[i]!
  QUAKE_PREFIXES.push(`QUAKE  ${padRight(`${q.code} ${q.tag}`, 15)}`)
  QUAKE_LAT10[i] = Math.round(q.lat * 10)
  QUAKE_LON10[i] = Math.round(q.lon * 10)
  QUAKE_SUFFIXES.push(`${q.depthKm}km`)
}

const FLIGHT_PREFIXES: string[] = []
const FLIGHT_LAT10: Int32Array = new Int32Array(FLIGHT_SPECS.length)
const FLIGHT_LON10: Int32Array = new Int32Array(FLIGHT_SPECS.length)
const FLIGHT_SUFFIXES: string[] = []
for (let i = 0; i < FLIGHT_SPECS.length; i++) {
  const f = FLIGHT_SPECS[i]!
  const mid = slerpLatLon(f.origLat, f.origLon, f.destLat, f.destLon, f.progress0)
  const fl = Math.round((f.altKm * 3280.84) / 100)
  FLIGHT_PREFIXES.push(`FLIGHT ${padRight(`${f.code} ${f.origCode}→${f.destCode}`, 15)}`)
  FLIGHT_LAT10[i] = Math.round(mid.lat * 10)
  FLIGHT_LON10[i] = Math.round(mid.lon * 10)
  FLIGHT_SUFFIXES.push(`FL${fl}`)
}

const ORBIT_PREFIXES: string[] = []
const ORBIT_LAT10: Int32Array = new Int32Array(ORBIT_SPECS.length)
const ORBIT_LON10: Int32Array = new Int32Array(ORBIT_SPECS.length)
const ORBIT_SUFFIXES: string[] = []
for (let i = 0; i < ORBIT_SPECS.length; i++) {
  const o = ORBIT_SPECS[i]!
  const pos = computeOrbitPosition(o, 0)
  ORBIT_PREFIXES.push(`ORBIT  ${padRight(o.tag, 15)}`)
  ORBIT_LAT10[i] = Math.round(pos.lat * 10)
  ORBIT_LON10[i] = Math.round(pos.lon * 10)
  ORBIT_SUFFIXES.push(`${o.altKm}km`)
}

const CABLE_PREFIXES: string[] = []
const CABLE_LAT10: Int32Array = new Int32Array(CABLE_SPECS.length)
const CABLE_LON10: Int32Array = new Int32Array(CABLE_SPECS.length)
const CABLE_SUFFIXES: string[] = []
for (let i = 0; i < CABLE_SPECS.length; i++) {
  const c = CABLE_SPECS[i]!
  const mid = slerpLatLon(c.lat, c.lon, c.destLat, c.destLon, 0.5)
  CABLE_PREFIXES.push(`CABLE  ${padRight(`${c.code} ${c.routeLabel}`, 15)}`)
  CABLE_LAT10[i] = Math.round(mid.lat * 10)
  CABLE_LON10[i] = Math.round(mid.lon * 10)
  CABLE_SUFFIXES.push(`${c.tbps}Tb`)
}

const HAZARD_PREFIXES: string[] = []
const HAZARD_LAT10: Int32Array = new Int32Array(HAZARD_SPECS.length)
const HAZARD_LON10: Int32Array = new Int32Array(HAZARD_SPECS.length)
const HAZARD_SUFFIXES: string[] = []
for (let i = 0; i < HAZARD_SPECS.length; i++) {
  const h = HAZARD_SPECS[i]!
  HAZARD_PREFIXES.push(`HAZARD ${padRight(h.tag, 15)}`)
  HAZARD_LAT10[i] = Math.round(h.lat * 10)
  HAZARD_LON10[i] = Math.round(h.lon * 10)
  HAZARD_SUFFIXES.push(h.suffix)
}

/**
 * Generates `count` searchable telemetry log lines (e.g. 100,000 in <50ms, each <=51 chars)
 * paired with a compact `Uint8Array` category buffer (0=quake, 1=flight, 2=orbit, 3=cable, 4=hazard).
 */
export function generateTelemetryArchive(
  seed: number,
  count: number,
): { lines: string[]; kinds: Uint8Array } {
  const lines = new Array<string>(count)
  const kinds = new Uint8Array(count)
  let s = (seed ^ 0x9e3779b9) >>> 0
  // End right around 21:42:15 UTC so live ticks seamlessly continue the timeline.
  let clock = ((21 * 3600 + 42 * 60 + 15 - count) % 86400 + 86400) % 86400

  const qLen = QUAKE_PREFIXES.length
  const fLen = FLIGHT_PREFIXES.length
  const oLen = ORBIT_PREFIXES.length
  const cLen = CABLE_PREFIXES.length
  const hLen = HAZARD_PREFIXES.length

  for (let i = 0; i < count; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const r0 = s >>> 16
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const r1 = s >>> 16

    clock += 1
    if (clock >= 86400) clock -= 86400

    const hh = TWO_DIGITS[(clock / 3600) | 0]!
    const mm = TWO_DIGITS[((clock % 3600) / 60) | 0]!
    const ss = TWO_DIGITS[clock % 60]!

    const bucket = r0 & 15
    const jitterLat = (r1 & 63) - 32
    const jitterLon = ((r1 >> 6) & 127) - 64

    if (bucket < 3) {
      const idx = (r0 >> 4) % qLen
      const latIdx = clamp(QUAKE_LAT10[idx]! + (jitterLat >> 2), -850, 850) + 1800
      const lonIdx = clamp(QUAKE_LON10[idx]! + (jitterLon >> 2), -1799, 1799) + 1800
      kinds[i] = 0
      lines[i] = `${hh}:${mm}:${ss} ${QUAKE_PREFIXES[idx]!} ${LAT_STR[latIdx]!} ${LON_STR[lonIdx]!} ${QUAKE_SUFFIXES[idx]!}`
    } else if (bucket < 6) {
      const idx = (r0 >> 4) % hLen
      const latIdx = clamp(HAZARD_LAT10[idx]! + (jitterLat >> 2), -850, 850) + 1800
      const lonIdx = clamp(HAZARD_LON10[idx]! + (jitterLon >> 2), -1799, 1799) + 1800
      kinds[i] = 4
      lines[i] = `${hh}:${mm}:${ss} ${HAZARD_PREFIXES[idx]!} ${LAT_STR[latIdx]!} ${LON_STR[lonIdx]!} ${HAZARD_SUFFIXES[idx]!}`
    } else if (bucket < 10) {
      const idx = (r0 >> 4) % fLen
      const latIdx = clamp(FLIGHT_LAT10[idx]! + jitterLat, -850, 850) + 1800
      const lonIdx = clamp(FLIGHT_LON10[idx]! + jitterLon, -1799, 1799) + 1800
      kinds[i] = 1
      lines[i] = `${hh}:${mm}:${ss} ${FLIGHT_PREFIXES[idx]!} ${LAT_STR[latIdx]!} ${LON_STR[lonIdx]!} ${FLIGHT_SUFFIXES[idx]!}`
    } else if (bucket < 13) {
      const idx = (r0 >> 4) % oLen
      const latIdx = clamp(ORBIT_LAT10[idx]! + jitterLat * 2, -850, 850) + 1800
      const lonIdx = clamp(ORBIT_LON10[idx]! + jitterLon * 4, -1799, 1799) + 1800
      kinds[i] = 2
      lines[i] = `${hh}:${mm}:${ss} ${ORBIT_PREFIXES[idx]!} ${LAT_STR[latIdx]!} ${LON_STR[lonIdx]!} ${ORBIT_SUFFIXES[idx]!}`
    } else {
      const idx = (r0 >> 4) % cLen
      const latIdx = clamp(CABLE_LAT10[idx]! + (jitterLat >> 2), -850, 850) + 1800
      const lonIdx = clamp(CABLE_LON10[idx]! + (jitterLon >> 2), -1799, 1799) + 1800
      kinds[i] = 3
      lines[i] = `${hh}:${mm}:${ss} ${CABLE_PREFIXES[idx]!} ${LAT_STR[latIdx]!} ${LON_STR[lonIdx]!} ${CABLE_SUFFIXES[idx]!}`
    }
  }

  return { lines, kinds }
}

/** Formats one compact (<=51 chars) live telemetry stream record for a globe event. */
export function formatLiveTelemetryLine(
  rng: () => number,
  events: readonly GlobeEvent[],
  clockSec: number,
): { line: string; kind: number } {
  const wrappedSec = ((Math.floor(clockSec) % 86400) + 86400) % 86400
  const hh = TWO_DIGITS[(wrappedSec / 3600) | 0]!
  const mm = TWO_DIGITS[((wrappedSec % 3600) / 60) | 0]!
  const ss = TWO_DIGITS[wrappedSec % 60]!

  const ev = events[Math.floor(rng() * events.length)]!
  const latStr = latLookup(ev.lat)
  const lonStr = lonLookup(ev.lon)

  if (ev.category === "quake") {
    const depth = 8 + Math.floor(rng() * 48)
    let tag = ev.name
    for (let i = 0; i < QUAKE_SPECS.length; i++) {
      if (QUAKE_SPECS[i]!.id === ev.id) {
        tag = `${ev.code} ${QUAKE_SPECS[i]!.tag}`
        break
      }
    }
    return {
      kind: 0,
      line: `${hh}:${mm}:${ss} QUAKE  ${padRight(tag, 15)} ${latStr} ${lonStr} ${depth}km`,
    }
  }
  if (ev.category === "hazard") {
    let tag = ev.name
    let suffix = "ACTV"
    for (let i = 0; i < HAZARD_SPECS.length; i++) {
      if (HAZARD_SPECS[i]!.id === ev.id) {
        tag = HAZARD_SPECS[i]!.tag
        suffix = HAZARD_SPECS[i]!.suffix
        break
      }
    }
    if (tag === ev.name) {
      const badge = ev.metricLabel.split("·")[0]?.trim() ?? "EVENT"
      suffix = badge.slice(0, 5)
    }
    return {
      kind: 4,
      line: `${hh}:${mm}:${ss} HAZARD ${padRight(tag, 15)} ${latStr} ${lonStr} ${suffix}`,
    }
  }
  if (ev.category === "flight") {
    const fl = Math.round((ev.altKm * 3280.84) / 100)
    return {
      kind: 1,
      line: `${hh}:${mm}:${ss} FLIGHT ${padRight(ev.name, 15)} ${latStr} ${lonStr} FL${fl}`,
    }
  }
  if (ev.category === "orbit") {
    let tag = ev.code
    for (let i = 0; i < ORBIT_SPECS.length; i++) {
      if (ORBIT_SPECS[i]!.id === ev.id) {
        tag = ORBIT_SPECS[i]!.tag
        break
      }
    }
    return {
      kind: 2,
      line: `${hh}:${mm}:${ss} ORBIT  ${padRight(tag, 15)} ${latStr} ${lonStr} ${Math.round(ev.altKm)}km`,
    }
  }
  const tbps = Math.round(ev.severity / 1000)
  let tag = ev.code
  for (let i = 0; i < CABLE_SPECS.length; i++) {
    if (CABLE_SPECS[i]!.id === ev.id) {
      tag = `${CABLE_SPECS[i]!.code} ${CABLE_SPECS[i]!.routeLabel}`
      break
    }
  }
  return {
    kind: 3,
    line: `${hh}:${mm}:${ss} CABLE  ${padRight(tag, 15)} ${latStr} ${lonStr} ${tbps}Tb`,
  }
}
