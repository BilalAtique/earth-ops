import {
  createImage,
  drawImage,
  drawShader,
  type Frame,
  freeImage,
  type Image,
  type Rect,
  rgb,
  type StyleInput,
  text,
  truncate,
  updateImage,
} from "tui"
import { formatCompactGeodesicBadge } from "../data/telemetry.ts"
import {
  CATEGORY_COLOR,
  type EarthOpsActions,
  type EarthOpsState,
  type GlobeEvent,
  type TelemetryCategory,
  type TrackObservation,
  type VisualMode,
} from "../types.ts"
import {
  clampZoom,
  computeGlobeGeometry,
  eventAltitudeScale,
  type GlobeCamera,
  type ProjectedPoint,
  projectWorldPoint,
  RADIANS,
  unitX,
  unitY,
  unitZ,
} from "./camera.ts"
import { CITY_W, CITY_X, CITY_Y, CITY_Z, coastEdgeAt, desertAt, landAt } from "./land.ts"

const TWO_PI = Math.PI * 2
const INV_RADIANS = 180 / Math.PI
const INV_U32 = 1 / 4294967296
const EARTH_RADIUS_KM = 6371
const SPACE_BG_OPTICAL = rgb(0.004, 0.008, 0.018)
const SPACE_BG_NIGHTOPS = rgb(0.004, 0.009, 0.018)
const SPACE_BG_THERMAL = rgb(0.012, 0.006, 0.028)
const SPACE_BG_RADAR = rgb(0.003, 0.014, 0.008)
const EARTH_ROT_RAD_PER_SEC = TWO_PI / 86164

// December seasonal solar axial declination (~-23.2°).
const SOLAR_DECLINATION_RAD = -23.2 * RADIANS
const COS_SOLAR_DEC = Math.cos(SOLAR_DECLINATION_RAD)
const SIN_SOLAR_DEC = Math.sin(SOLAR_DECLINATION_RAD)

// Earth's geomagnetic dipole north axis (~80.6°N, -72.7°E) for authentic polar auroral ovals.
const MAG_POLE_LAT_RAD = 80.6 * RADIANS
const MAG_POLE_LON_RAD = -72.7 * RADIANS
const MAG_POLE_X = Math.cos(MAG_POLE_LAT_RAD) * Math.sin(MAG_POLE_LON_RAD)
const MAG_POLE_Y = Math.sin(MAG_POLE_LAT_RAD)
const MAG_POLE_Z = Math.cos(MAG_POLE_LAT_RAD) * Math.cos(MAG_POLE_LON_RAD)

// HD Retina RGBA resolution caps: standard command deck vs Full-Screen Orbital Theater (>=110 cols).
const HD_MAX_WIDTH = 384
const HD_MAX_HEIGHT = 256
const HD_THEATER_MAX_WIDTH = 640
const HD_THEATER_MAX_HEIGHT = 360

const AGENT_BADGE_DURATION_MS = 1500

// 10 major global hubs for 3D surface callout labels (`state.layers.labels`).
const HUB_COUNT = 10
const HUB_CODES: readonly string[] = [
  "TYO",
  "NYC",
  "LON",
  "SFO",
  "SIN",
  "SYD",
  "DXB",
  "GRU",
  "CAI",
  "DEL",
]
const HUB_LATS: readonly number[] = [
  35.68, 40.71, 51.51, 37.77, 1.35, -33.87, 25.2, -23.55, 30.04, 28.61,
]
const HUB_LONS: readonly number[] = [
  139.69, -74.01, -0.13, -122.42, 103.82, 151.21, 55.27, -46.63, 31.24, 77.21,
]
const HUB_X = new Float64Array(HUB_COUNT)
const HUB_Y = new Float64Array(HUB_COUNT)
const HUB_Z = new Float64Array(HUB_COUNT)
for (let i = 0; i < HUB_COUNT; i++) {
  const lat = HUB_LATS[i] ?? 0
  const lon = HUB_LONS[i] ?? 0
  HUB_X[i] = unitX(lat, lon)
  HUB_Y[i] = unitY(lat)
  HUB_Z[i] = unitZ(lat, lon)
}

// Reusable scratch arrays for collision-free city label placement (zero per-frame allocations).
const placedHubX = new Int16Array(HUB_COUNT)
const placedHubY = new Int16Array(HUB_COUNT)

// HUD styles matched to EARTH-OPS dark tactical palette.
const HUD_TITLE_STYLE: StyleInput = { fg: "#e2e8f0", bg: "#070e18", bold: true }
const HUD_COORD_STYLE: StyleInput = { fg: "#94a3b8", bg: "#070e18" }
const HUD_AURORA_STYLE: StyleInput = { fg: "#22ff99", bg: "#070e18", bold: true }
const HUD_HD_BADGE_STYLE: StyleInput = { fg: "#34d399", bg: "#070e18", bold: true }
const HUD_BLK_BADGE_STYLE: StyleInput = { fg: "#94a3b8", bg: "#070e18", bold: true }
const HUD_HINT_STYLE: StyleInput = { fg: "#64748b", bg: "#070e18" }
const HUD_LEGEND_TEXT: StyleInput = { fg: "#cbd5e1", bg: "#070e18" }
const HUD_LEGEND_DIM: StyleInput = { fg: "#475569", bg: "#070e18" }
const HUD_AGENT_BADGE: StyleInput = { fg: "#06111c", bg: "#22d3ee", bold: true }
const RETICLE_GLYPH_STYLE: StyleInput = { fg: "#22d3ee", bg: "#07111e", bold: true }
const RETICLE_LABEL_STYLE: StyleInput = { fg: "#f0f9ff", bg: "#07111e", bold: true }
const RULER_BADGE_GLYPH_STYLE: StyleInput = { fg: "#ecfdf5", bg: "#061a17", bold: true }
const RULER_BADGE_TEXT_STYLE: StyleInput = { fg: "#34d399", bg: "#061a17", bold: true }
const RULER_PIN_STYLE: StyleInput = { fg: "#ecfdf5", bg: "#059669", bold: true }
const THEATER_CARD_TITLE_STYLE: StyleInput = { fg: "#f0f9ff", bg: "#07111e", bold: true }
const THEATER_CARD_META_STYLE: StyleInput = { fg: "#94a3b8", bg: "#07111e" }
const THEATER_CARD_KEY_STYLE: StyleInput = { fg: "#38bdf8", bg: "#07111e", bold: true }
const CITY_LABEL_STYLE: StyleInput = { fg: "#67e8f9", bg: "#070e18", dim: true }
const CITY_LABEL_DIM_STYLE: StyleInput = { fg: "#334155", bg: "#070e18", dim: true }
const TRACK_TIME_STYLE: StyleInput = { fg: "#fdba74", bg: "#070e18", dim: true }

const DOT_QUAKE_ON: StyleInput = { fg: CATEGORY_COLOR.quake, bg: "#070e18", bold: true }
const DOT_HAZARD_ON: StyleInput = { fg: CATEGORY_COLOR.hazard, bg: "#070e18", bold: true }
const DOT_FLIGHT_ON: StyleInput = { fg: CATEGORY_COLOR.flight, bg: "#070e18", bold: true }
const DOT_ORBIT_ON: StyleInput = { fg: CATEGORY_COLOR.orbit, bg: "#070e18", bold: true }
const DOT_CABLE_ON: StyleInput = { fg: CATEGORY_COLOR.cable, bg: "#070e18", bold: true }
const DOT_DIM: StyleInput = { fg: "#475569", bg: "#070e18", bold: true }

const MODE_BADGE_STYLES: Record<VisualMode, StyleInput> = {
  optical: { fg: "#38bdf8", bg: "#070e18", bold: true },
  "night-ops": { fg: "#22d3ee", bg: "#070e18", bold: true },
  thermal: { fg: "#fb923c", bg: "#070e18", bold: true },
  radar: { fg: "#4ade80", bg: "#070e18", bold: true },
}

const MODE_UPPER_LABELS: Record<VisualMode, string> = {
  optical: "OPTICAL",
  "night-ops": "NIGHT-OPS",
  thermal: "THERMAL",
  radar: "RADAR",
}

// Module-level zero-allocation RGB telemetry glow buffers + thermal contrast mask (grown only when pixel count increases).
let glowCapacity = 0
let glowR = new Float32Array(0)
let glowG = new Float32Array(0)
let glowB = new Float32Array(0)
let contrastMask = new Uint8Array(0)

// Cached HD Retina tui Image + reusable RGBA backing buffer.
let hdImage: Image | null = null
let hdBuffer = new Uint8Array(0)
let hdWidth = 0
let hdHeight = 0

// Module-level shader uniforms shared between `renderGlobeRgba` and `drawShader` — zero per-pixel allocations.
let sWidth = 1
let sHeight = 2
let sCenterX = 0.5
let sCenterY = 1
let sRadius = 1
let sInvRadius = 1
let sCosLat = 1
let sSinLat = 0
let sCosLon = 1
let sSinLon = 0
let sCosDrift = 1
let sSinDrift = 0
let sMode = 0 // 0=optical, 1=night-ops, 2=thermal, 3=radar
let sShowClouds = true
let sShowGrid = false
let sShowNightLights = true
let sShowAurora = true
let sKpIndex = 0
let sAuroraCenterLat = 71
let sAuroraHalfWidth = 3.8
let sAuroraGain = 0
let sTimeSec = 0
let sRadarAngle = 0
let sStarThreshold = 0.9935

// World-space, cloud-drift-space, and view-space real-time UTC sun vectors & Blinn-Phong half vector.
let sWorldSunX = -0.78
let sWorldSunY = 0.24
let sWorldSunZ = 0.58
let sDriftSunX = -0.78
let sDriftSunZ = 0.58
let sSunX = -0.78
let sSunY = 0.24
let sSunZ = 0.58
let sHalfX = -0.45
let sHalfY = 0.14
let sHalfZ = 0.88

// 3D Orbiting Moon constants & per-frame uniforms (positioned cleanly outside Earth's atmospheric glow).
const MOON_RADIUS = 0.105
const MOON_INV_RADIUS = 1 / MOON_RADIUS
const MOON_INV_RADIUS_SQ = MOON_INV_RADIUS * MOON_INV_RADIUS
const MOON_ORBIT_DIST = 1.38
let sMoonU = 1.19
let sMoonV = 0.69
let sMoonCosPhase = 1
let sMoonSinPhase = 0

// Frame-level locked-target, storm-track, & Geodesic Ruler state produced by `prepareGlobeFrame` and consumed by `drawGlobe`.
let sSelectedEvent: GlobeEvent | null = null
let sLockedHasAnchor = false
let sLockedPx = 0
let sLockedPy = 0
let sRulerActive = false
let sRulerBadgeText = ""
let sRulerMidVisible = false
let sRulerMidPx = 0
let sRulerMidPy = 0
let sRulerPinAVisible = false
let sRulerPinAPx = 0
let sRulerPinAPy = 0
let sRulerPinBVisible = false
let sRulerPinBPx = 0
let sRulerPinBPy = 0
let sTrackOriginVisible = false
let sTrackOriginPx = 0
let sTrackOriginPy = 0
let sTrackOriginLabel = ""

// Reusable scratch projection object for telemetry & hub overlays.
const proj: ProjectedPoint = {
  px: 0,
  py: 0,
  cellX: 0,
  cellY: 0,
  depth: 0,
  u: 0,
  v: 0,
  visible: false,
}

function ensureGlowBuffers(needed: number): void {
  if (needed > glowCapacity) {
    glowCapacity = needed
    glowR = new Float32Array(needed)
    glowG = new Float32Array(needed)
    glowB = new Float32Array(needed)
    contrastMask = new Uint8Array(needed)
  }
  glowR.fill(0, 0, needed)
  glowG.fill(0, 0, needed)
  glowB.fill(0, 0, needed)
  if (sMode === 2) {
    contrastMask.fill(0, 0, needed)
  }
}

function projectAt(wx: number, wy: number, wz: number): boolean {
  return projectWorldPoint(
    wx,
    wy,
    wz,
    sCosLat,
    sSinLat,
    sCosLon,
    sSinLon,
    sCenterX,
    sCenterY,
    sRadius,
    0,
    0,
    proj,
  )
}

function hash3(x: number, y: number, z: number): number {
  let value = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177)
  value = Math.imul(value ^ (value >>> 13), 1274126177)
  return ((value ^ (value >>> 16)) >>> 0) / 4294967296
}

function smoothstep(from: number, to: number, value: number): number {
  const share = Math.max(0, Math.min(1, (value - from) / (to - from)))
  return share * share * (3 - 2 * share)
}

function hashMix(h: number): number {
  const v = Math.imul(h ^ (h >>> 13), 1274126177)
  return (v ^ (v >>> 16)) >>> 0
}

function noise3(x: number, y: number, z: number): number {
  const x0 = Math.floor(x)
  const y0 = Math.floor(y)
  const z0 = Math.floor(z)
  const fx = x - x0
  const fy = y - y0
  const fz = z - z0
  const sx = fx * fx * (3 - 2 * fx)
  const sy = fy * fy * (3 - 2 * fy)
  const sz = fz * fz * (3 - 2 * fz)
  const hx0 = Math.imul(x0, 374761393)
  const hx1 = (hx0 + 374761393) | 0
  const hy0 = Math.imul(y0, 668265263)
  const hy1 = (hy0 + 668265263) | 0
  const hz0 = Math.imul(z0, 1274126177)
  const hz1 = (hz0 + 1274126177) | 0
  const a = hashMix((hx0 + hy0 + hz0) | 0)
  const b = hashMix((hx1 + hy0 + hz0) | 0)
  const c = hashMix((hx0 + hy1 + hz0) | 0)
  const d = hashMix((hx1 + hy1 + hz0) | 0)
  const e = hashMix((hx0 + hy0 + hz1) | 0)
  const f = hashMix((hx1 + hy0 + hz1) | 0)
  const g = hashMix((hx0 + hy1 + hz1) | 0)
  const h = hashMix((hx1 + hy1 + hz1) | 0)
  const near = a + (b - a) * sx + (c - a + (a - b - c + d) * sx) * sy
  const far = e + (f - e) * sx + (g - e + (e - f - g + h) * sx) * sy
  return (near + (far - near) * sz) * INV_U32
}

/** Peak-preserving RGB glow write: keeps overlapping arcs razor-thin and jewel-toned without whiteout. */
function paintGlow(px: number, py: number, r: number, g: number, b: number): void {
  const col = Math.floor(px)
  const row = Math.floor(py)
  if (col < 0 || row < 0 || col >= sWidth || row >= sHeight) {
    return
  }
  const idx = row * sWidth + col
  const cr = glowR[idx] ?? 0
  const cg = glowG[idx] ?? 0
  const cb = glowB[idx] ?? 0
  if (r > cr) {
    glowR[idx] = r > 1.6 ? 1.6 : r
  }
  if (g > cg) {
    glowG[idx] = g > 1.6 ? 1.6 : g
  }
  if (b > cb) {
    glowB[idx] = b > 1.6 ? 1.6 : b
  }
}

/** Marks a 1-pixel dark outer contrast halo (`1`) around a high-contrast core stroke (`2`) for thermal mode. */
function markThermalContrast(px: number, py: number): void {
  const col = Math.floor(px)
  const row = Math.floor(py)
  if (col < 0 || row < 0 || col >= sWidth || row >= sHeight) {
    return
  }
  const idx = row * sWidth + col
  contrastMask[idx] = 2
  const minR = row > 0 ? row - 1 : 0
  const maxR = row + 1 < sHeight ? row + 1 : sHeight - 1
  const minC = col > 0 ? col - 1 : 0
  const maxC = col + 1 < sWidth ? col + 1 : sWidth - 1
  for (let rr = minR; rr <= maxR; rr++) {
    const base = rr * sWidth
    for (let cc = minC; cc <= maxC; cc++) {
      const nIdx = base + cc
      if (contrastMask[nIdx] === 0) {
        contrastMask[nIdx] = 1
      }
    }
  }
}

/** Paints a tactical reticle stroke with automatic dark contrast halo when in thermal mode. */
function paintReticlePixel(px: number, py: number, r: number, g: number, b: number): void {
  paintGlow(px, py, r, g, b)
  if (sMode === 2) {
    markThermalContrast(px, py)
  }
}

/** Resolution-adaptive anti-aliased arc stroke: 1px in half-block, silky AA stroke in HD & 1080p. */
function paintArc(px: number, py: number, r: number, g: number, b: number): void {
  paintGlow(px, py, r, g, b)
  if (sRadius > 48) {
    const soft = sRadius > 140 ? 0.62 : 0.42
    const sr = r * soft
    const sg = g * soft
    const sb = b * soft
    paintGlow(px - 1, py, sr, sg, sb)
    paintGlow(px + 1, py, sr, sg, sb)
    paintGlow(px, py - 1, sr, sg, sb)
    paintGlow(px, py + 1, sr, sg, sb)
  }
}

function splatBeacon(
  px: number,
  py: number,
  r: number,
  g: number,
  b: number,
  haloScale: number,
): void {
  paintGlow(px, py, r, g, b)
  if (haloScale <= 0) {
    if (sRadius > 55) {
      const hr = r * 0.45
      const hg = g * 0.45
      const hb = b * 0.45
      paintGlow(px - 1, py, hr, hg, hb)
      paintGlow(px + 1, py, hr, hg, hb)
      paintGlow(px, py - 1, hr, hg, hb)
      paintGlow(px, py + 1, hr, hg, hb)
    }
    return
  }

  if (sRadius <= 44) {
    const hr = r * haloScale
    const hg = g * haloScale
    const hb = b * haloScale
    paintGlow(px - 1, py, hr, hg, hb)
    paintGlow(px + 1, py, hr, hg, hb)
    paintGlow(px, py - 1, hr, hg, hb)
    paintGlow(px, py + 1, hr, hg, hb)
    return
  }

  const rad = sRadius > 150 ? 4 : 2
  const invRad = 1 / (rad + 0.8)
  for (let dy = -rad; dy <= rad; dy++) {
    for (let dx = -rad; dx <= rad; dx++) {
      if (dx === 0 && dy === 0) {
        continue
      }
      const dist = Math.hypot(dx, dy)
      if (dist > rad + 0.3) {
        continue
      }
      const falloff = (1 - dist * invRad) * (0.55 + haloScale * 0.9)
      if (falloff > 0.02) {
        paintGlow(px + dx, py + dy, r * falloff, g * falloff, b * falloff)
      }
    }
  }
}

function drawSpacePixel(
  x: number,
  y: number,
  u: number,
  v: number,
  d2: number,
  time: number,
  gr: number,
  gg: number,
  gb: number,
): number {
  const seed = hash3(x, y, 7)
  const dustThreshold = sStarThreshold - 0.018

  // Fast path for empty deep-space pixels outside atmosphere, Moon, stars, and telemetry glow (bit-identical).
  if (seed <= dustThreshold && d2 >= 1.74 && gr === 0 && gg === 0 && gb === 0) {
    if (sMode === 2) {
      return SPACE_BG_THERMAL
    }
    if (sMode === 3) {
      return SPACE_BG_RADAR
    }
    const duFast = u - sMoonU
    if (duFast <= -0.112 || duFast >= 0.112) {
      return sMode === 1 ? SPACE_BG_NIGHTOPS : SPACE_BG_OPTICAL
    }
    const dvFast = v - sMoonV
    if (dvFast <= -0.112 || dvFast >= 0.112) {
      return sMode === 1 ? SPACE_BG_NIGHTOPS : SPACE_BG_OPTICAL
    }
  }

  // Multi-temperature pinpoint deep-space starfield (O/B blue-white, A/F crisp white, K/G golden + faint dust stars).
  let starR = 0
  let starG = 0
  let starB = 0
  if (seed > sStarThreshold) {
    const starSpan = 1 - sStarThreshold
    const twinkle =
      ((seed - sStarThreshold) / starSpan) *
      0.94 *
      (0.55 + 0.45 * Math.sin(time * 1.85 + seed * 913))
    const temp = hash3(x, y, 31)
    if (temp < 0.28) {
      // Blue-white O/B-type star
      starR = twinkle * 0.76
      starG = twinkle * 0.89
      starB = twinkle * 1.18
    } else if (temp < 0.68) {
      // Crisp white A/F-type star
      starR = twinkle * 0.98
      starG = twinkle * 0.99
      starB = twinkle * 1.05
    } else {
      // Warm golden K/G-type star
      starR = twinkle * 1.15
      starG = twinkle * 0.9
      starB = twinkle * 0.6
    }
  } else if (seed > dustThreshold) {
    // Subtle faint background deep-space dust stars (1px pinpoint glimmer).
    const dust = ((seed - dustThreshold) / 0.018) * 0.16
    starR = dust * 0.74
    starG = dust * 0.84
    starB = dust * 1.08
  }

  if (sMode === 1) {
    // night-ops: obsidian void + crisp electric cyan outer atmospheric edge + 3D orbiting Moon.
    let halo = 0
    if (d2 < 1.56) {
      halo = Math.max(0, Math.exp(-(Math.sqrt(d2) - 1) * 15) * 0.65 - 0.02)
    }
    const baseR = 0.004 + starR * 0.45 + halo * 0.08
    const baseG = 0.009 + starG * 0.75 + halo * 0.65
    const baseB = 0.018 + starB * 0.9 + halo * 0.95

    const du = u - sMoonU
    if (du > -0.112 && du < 0.112) {
      const dv = v - sMoonV
      if (dv > -0.112 && dv < 0.112) {
        const md2 = (du * du + dv * dv) * MOON_INV_RADIUS_SQ
        if (md2 < 1) {
          const mu = du * MOON_INV_RADIUS
          const mv = dv * MOON_INV_RADIUS
          const mz = Math.sqrt(1 - md2)
          const mDot = mu * sSunX + mv * sSunY + mz * sSunZ
          const mLit = smoothstep(-0.04, 0.06, mDot) * (0.34 + 0.78 * Math.max(0, mDot))
          const earthshine = 0.055 * (0.55 + 0.45 * mz)
          const rmx = mu * sMoonCosPhase - mz * sMoonSinPhase
          const rmz = mu * sMoonSinPhase + mz * sMoonCosPhase
          const maria = noise3(rmx * 5.0 + 1.7, mv * 5.0 - 0.8, rmz * 5.0 + 2.3)
          const crater = noise3(rmx * 11.5 - 3.1, mv * 11.5 + 1.4, rmz * 11.5 - 0.6)
          const albedo = (0.48 + 0.48 * smoothstep(0.3, 0.64, maria)) * (0.88 + 0.24 * crater)
          const lum = (mLit + earthshine) * albedo
          const edgeAA = smoothstep(1.0, 0.92, md2)
          const invAA = 1 - edgeAA
          return rgb(
            baseR * invAA + lum * 0.64 * edgeAA + gr,
            baseG * invAA + lum * 0.84 * edgeAA + gg,
            baseB * invAA + lum * 0.96 * edgeAA + gb,
          )
        }
      }
    }

    return rgb(baseR + gr, baseG + gg, baseB + gb)
  }

  if (sMode === 2) {
    // thermal: cold deep-violet IR space + warm magenta thermal limb.
    let halo = 0
    if (d2 < 1.64) {
      halo = Math.max(0, Math.exp(-(Math.sqrt(d2) - 1) * 13) * 0.58 - 0.02)
    }
    return rgb(
      0.012 + starR * 0.62 + halo * 0.62 + gr,
      0.006 + starG * 0.36 + halo * 0.14 + gg,
      0.028 + starB * 0.82 + halo * 0.52 + gb,
    )
  }

  if (sMode === 3) {
    // radar: CRT dark phosphor space + faint green sweep halo.
    let halo = 0
    let ring = 0
    if (d2 < 1.6) {
      const away = Math.sqrt(d2)
      halo = Math.max(0, Math.exp(-(away - 1) * 14) * 0.55 - 0.02)
      ring = away > 1.07 && away < 1.1 ? 0.12 : 0
    }
    return rgb(
      0.003 + starR * 0.25 + halo * 0.06 + gr,
      0.014 + starG * 0.82 + halo * 0.68 + ring + gg,
      0.008 + starB * 0.3 + halo * 0.22 + gb,
    )
  }

  // optical: deep space + real-sun Rayleigh blue atmospheric limb + jewel-like coral-gold twilight limb + 3D Moon.
  let air = 0
  let termGlow = 0
  if (d2 < 1.74) {
    const away = Math.sqrt(d2)
    const sunDot = (u * sSunX + v * sSunY) / away
    const sunSide = 0.5 + 0.5 * sunDot
    air = Math.max(0, Math.exp(-(away - 1) * 13.0) * (0.08 + 0.92 * sunSide * sunSide) - 0.02)
    termGlow =
      Math.exp(-(away - 1) * 18.0) * Math.exp(-(((sunDot - 0.01) / 0.24) ** 2)) * 0.28
  }
  const baseR = 0.004 + starR + air * 0.18 + termGlow * 0.96
  const baseG = 0.008 + starG + air * 0.52 + termGlow * 0.38
  const baseB = 0.018 + starB + air * 1.02 + termGlow * 0.2

  const du = u - sMoonU
  if (du > -0.112 && du < 0.112) {
    const dv = v - sMoonV
    if (dv > -0.112 && dv < 0.112) {
      const md2 = (du * du + dv * dv) * MOON_INV_RADIUS_SQ
      if (md2 < 1) {
        const mu = du * MOON_INV_RADIUS
        const mv = dv * MOON_INV_RADIUS
        const mz = Math.sqrt(1 - md2)
        const mDot = mu * sSunX + mv * sSunY + mz * sSunZ
        const mLit = smoothstep(-0.04, 0.06, mDot) * (0.34 + 0.78 * Math.max(0, mDot))
        const earthshine = 0.055 * (0.55 + 0.45 * mz)
        const rmx = mu * sMoonCosPhase - mz * sMoonSinPhase
        const rmz = mu * sMoonSinPhase + mz * sMoonCosPhase
        const maria = noise3(rmx * 5.0 + 1.7, mv * 5.0 - 0.8, rmz * 5.0 + 2.3)
        const crater = noise3(rmx * 11.5 - 3.1, mv * 11.5 + 1.4, rmz * 11.5 - 0.6)
        const albedo = (0.48 + 0.48 * smoothstep(0.3, 0.64, maria)) * (0.88 + 0.24 * crater)
        const lum = (mLit + earthshine) * albedo
        const edgeAA = smoothstep(1.0, 0.92, md2)
        const invAA = 1 - edgeAA
        return rgb(
          baseR * invAA + lum * 0.94 * edgeAA + gr,
          baseG * invAA + lum * 0.92 * edgeAA + gg,
          baseB * invAA + lum * 0.88 * edgeAA + gb,
        )
      }
    }
  }

  return rgb(baseR + gr, baseG + gg, baseB + gb)
}

/** Fast zero-allocation mountain-belt weighting (Himalayas, Andes, Rockies, Alps, Zagros, East Africa). */
function mountainBeltAt(lat: number, lon: number): number {
  let w = 0
  // Himalayas & Tibetan Plateau
  if (lat > 20 && lat < 46 && lon > 60 && lon < 112) {
    const dLat = (lat - 32.5) / 6.5
    const dLon = (lon - 86) / 16
    const h = Math.exp(-(dLat * dLat + dLon * dLon))
    if (h > w) w = h
  }
  // Andes Cordillera (narrow N-S spine along western South America)
  if (lat > -55 && lat < 13 && lon > -84 && lon < -60) {
    const spineLon = lat > -18 ? -70 - (lat + 18) * 0.26 : -70.5
    const dLon = (lon - spineLon) / 4.2
    const envLat = smoothstep(-55, -48, lat) * (1 - smoothstep(8, 13, lat))
    const a = Math.exp(-(dLon * dLon)) * envLat * 0.95
    if (a > w) w = a
  }
  // Rocky Mountains & Sierra Madre (western North America)
  if (lat > 16 && lat < 65 && lon > -142 && lon < -95) {
    const spineLon = -109 - (lat - 38) * 0.62
    const dLon = (lon - spineLon) / 6.8
    const envLat = smoothstep(16, 22, lat) * (1 - smoothstep(58, 65, lat))
    const r = Math.exp(-(dLon * dLon)) * envLat * 0.85
    if (r > w) w = r
  }
  // European Alps
  if (lat > 41 && lat < 51 && lon > 2 && lon < 21) {
    const dLat = (lat - 46.5) / 2.6
    const dLon = (lon - 10.5) / 6.2
    const al = Math.exp(-(dLat * dLat + dLon * dLon)) * 0.82
    if (al > w) w = al
  }
  // Caucasus / Anatolian / Zagros belt
  if (lat > 27 && lat < 46 && lon > 28 && lon < 58) {
    const dLat = (lat - 36.5) / 5.2
    const dLon = (lon - 44) / 10
    const z = Math.exp(-(dLat * dLat + dLon * dLon)) * 0.72
    if (z > w) w = z
  }
  // Ethiopian Highlands / East African Rift
  if (lat > -14 && lat < 17 && lon > 28 && lon < 46) {
    const dLat = (lat - 6.5) / 6.5
    const dLon = (lon - 38) / 4.8
    const e = Math.exp(-(dLat * dLat + dLon * dLon)) * 0.62
    if (e > w) w = e
  }
  return w
}

function graticuleIntensity(lat: number, lon: number): number {
  const latDelta = Math.abs(lat - Math.round(lat / 30) * 30)
  const cosLat = Math.max(0.18, Math.cos(lat * RADIANS))
  const lonDelta = Math.abs(lon - Math.round(lon / 30) * 30) * cosLat
  const isMajor = Math.abs(lat) < 1.1 || Math.abs(lon) < 1.1
  const threshold = isMajor ? 0.9 : 0.65
  const dist = latDelta < lonDelta ? latDelta : lonDelta
  if (dist >= threshold) {
    return 0
  }
  const line = 1 - dist / threshold
  return isMajor ? line * 0.34 : line * 0.2
}

// Reusable scratch RGB output for aurora calculation (zero per-pixel allocations).
let aurOutR = 0
let aurOutG = 0
let aurOutB = 0

/** Evaluates NOAA Kp-driven 3D Aurora Borealis & Australis ribbons into aurOutR/G/B. */
function evaluateAurora(
  px: number,
  py: number,
  pz: number,
  lon: number,
  z: number,
  darkMask: number,
): boolean {
  const magSinLat = px * MAG_POLE_X + py * MAG_POLE_Y + pz * MAG_POLE_Z
  const absMagSin = magSinLat < 0 ? -magSinLat : magSinLat
  const absMagLat = Math.asin(absMagSin > 1 ? 1 : absMagSin) / RADIANS

  const lonRad = lon * RADIANS
  const ripple =
    Math.sin(lonRad * 5 + sTimeSec * 1.15) * 1.9 +
    Math.sin(lonRad * 11 - sTimeSec * 1.85) * 0.95 +
    Math.cos(lonRad * 17 + sTimeSec * 0.72) * 0.45

  const latDist = absMagLat - (sAuroraCenterLat + ripple)
  const normDist = latDist / sAuroraHalfWidth
  const band = Math.exp(-(normDist * normDist))
  if (band <= 0.025) {
    return false
  }

  const curtainNoise = noise3(
    px * 11.5 + sTimeSec * 0.22,
    py * 5.8 - sTimeSec * 0.14,
    pz * 11.5 + sTimeSec * 0.19,
  )
  // Silky vertical-curtain folds along geomagnetic meridians (subtle atmospheric opacity <= 0.55).
  const rayFold = 0.5 + 0.5 * Math.sin(lonRad * 30 + curtainNoise * 6.8 - sTimeSec * 2.15)
  const fineRay = 0.5 + 0.5 * Math.sin(lonRad * 54 - curtainNoise * 4.2 + sTimeSec * 1.45)
  const shimmer = smoothstep(0.24, 0.9, curtainNoise * 0.5 + rayFold * 0.36 + fineRay * 0.18)
  const limbBoost = 0.72 + 0.55 * (1 - z)
  const rawStrength = band * shimmer * darkMask * sAuroraGain * limbBoost
  if (rawStrength <= 0.01) {
    return false
  }
  const strength = rawStrength > 0.55 ? 0.55 : rawStrength

  // Lower edge: silky emerald #22ff99 -> upper fringe: luminous violet #9b5cff.
  const violetMix = smoothstep(-0.18, 1.0, normDist + (rayFold - 0.5) * 0.38)
  const emeraldMix = 1 - violetMix
  aurOutR = (0.133 * emeraldMix + 0.608 * violetMix) * strength
  aurOutG = (1.0 * emeraldMix + 0.361 * violetMix) * strength
  aurOutB = (0.6 * emeraldMix + 1.0 * violetMix) * strength
  return true
}

function shade(x: number, y: number, time: number): number {
  const u = (x + 0.5 - sCenterX) * sInvRadius
  const v = (sCenterY - y - 0.5) * sInvRadius
  const d2 = u * u + v * v
  const idx = y * sWidth + x
  const gr = glowR[idx]!
  const gg = glowG[idx]!
  const gb = glowB[idx]!

  if (d2 >= 1) {
    return drawSpacePixel(x, y, u, v, d2, time, gr, gg, gb)
  }

  const z = Math.sqrt(1 - d2)

  // Inverse full 3D camera rotation: screen (u, v, z) -> Earth-fixed unit vector (px, py, pz).
  const py = v * sCosLat + z * sSinLat
  const z1 = -v * sSinLat + z * sCosLat
  const px = u * sCosLon + z1 * sSinLon
  const pz = -u * sSinLon + z1 * sCosLon

  const clampedPy = py < -1 ? -1 : py > 1 ? 1 : py
  const lat = Math.asin(clampedPy) * INV_RADIANS
  const lon = Math.atan2(px, pz) * INV_RADIANS
  const absLat = lat < 0 ? -lat : lat

  const grid = sShowGrid ? graticuleIntensity(lat, lon) : 0

  if (sMode === 1) {
    // NIGHT-OPS: razor-thin 1px laser-etched cyan contour coastlines on obsidian oceans (#040812) & slate continents (#0a1322).
    const landRaw = landAt(lat, lon)
    const nearCoast = landRaw > 0.04 && landRaw < 0.96
    const micro = nearCoast ? (noise3(px * 18.0, py * 18.0, pz * 18.0) - 0.5) * 0.06 : 0
    const lVal = landRaw + micro
    const land = smoothstep(0.47, 0.53, lVal)
    const shadeFactor = 0.68 + 0.32 * z

    let outR = (0.016 + land * 0.024) * shadeFactor
    let outG = (0.031 + land * 0.044) * shadeFactor
    let outB = (0.071 + land * 0.063) * shadeFactor

    if (nearCoast) {
      const dist = Math.abs(lVal - 0.5)
      const dCore = dist / 0.045
      const dHalo = dist / 0.14
      const crispLine = Math.exp(-(dCore * dCore))
      const softHalo = Math.exp(-(dHalo * dHalo)) * 0.22
      outR += crispLine * 0.22
      outG += crispLine * 0.68 + softHalo * 0.25
      outB += crispLine * 0.88 + softHalo * 0.4
    }

    // Crisp pinpoint tactical city nodes in night-ops when nightLights enabled (strictly masked to land).
    if (sShowNightLights && land > 0.42) {
      const cityCount = CITY_X.length
      let cityGlow = 0
      for (let i = 0; i < cityCount; i++) {
        const dy = py - CITY_Y[i]!
        const dy2 = dy * dy
        if (dy2 >= 0.012) {
          continue
        }
        const dx = px - CITY_X[i]!
        const dxy2 = dx * dx + dy2
        if (dxy2 >= 0.012) {
          continue
        }
        const dz = pz - CITY_Z[i]!
        const dist2 = dxy2 + dz * dz
        if (dist2 < 0.012) {
          cityGlow += Math.exp(-dist2 * 1050) * CITY_W[i]!
        }
      }
      if (cityGlow > 0.008) {
        const c = cityGlow > 1 ? 1 : cityGlow
        outR += c * 0.86
        outG += c * 0.67
        outB += c * 0.29
      }
    }

    // Polar aurora ovals in night-ops tactical view.
    if (sShowAurora && sAuroraGain > 0 && absLat > 44) {
      const light = u * sSunX + v * sSunY + z * sSunZ
      const darkMask = 0.35 + 0.65 * smoothstep(0.24, -0.12, light)
      if (evaluateAurora(px, py, pz, lon, z, darkMask)) {
        outR += aurOutR * 0.85
        outG += aurOutG * 0.85
        outB += aurOutB * 0.85
      }
    }

    // Crisp tactical cyan Fresnel rim & graticule.
    const rim = (1 - z) ** 2.6
    outR += rim * 0.06 + grid * 0.08 + gr * 1.15
    outG += rim * 0.48 + grid * 0.55 + gg * 1.15
    outB += rim * 0.78 + grid * 0.72 + gb * 1.15
    return rgb(outR, outG, outB)
  }

  if (sMode === 2) {
    // THERMAL: IR satellite false-color gradient (indigo poles -> violet/magenta -> fiery orange/yellow).
    const landRaw = landAt(lat, lon)
    const land = smoothstep(0.45, 0.55, landRaw)
    const coast = smoothstep(0.2, 0.8, coastEdgeAt(lat, lon))
    const rough = noise3(px * 5.2, py * 5.2, pz * 5.2)
    const light = u * sSunX + v * sSunY + z * sSunZ
    const day = smoothstep(-0.2, 0.35, light)
    const dry = desertAt(lat, lon)

    let cloudCool = 0
    if (sShowClouds) {
      const cx = px * sCosDrift - pz * sSinDrift
      const cz = px * sSinDrift + pz * sCosDrift
      const cover =
        (noise3(cx * 3.1, py * 5.0, cz * 3.1) + 0.5 * noise3(cx * 6.4, py * 10.2 + 7, cz * 6.4)) /
        1.5
      cloudCool = smoothstep(0.56, 0.8, cover) * 0.24
    }

    const eqHeat = Math.cos(lat * RADIANS) ** 1.35
    let temp =
      0.08 +
      eqHeat * 0.56 +
      land * 0.14 +
      dry * 0.26 +
      day * 0.16 +
      (rough - 0.5) * 0.14 -
      cloudCool
    if (temp < 0) {
      temp = 0
    } else if (temp > 1) {
      temp = 1
    }

    // 5-stop scientific FLIR thermal ramp.
    let outR = 0
    let outG = 0
    let outB = 0
    if (temp < 0.25) {
      const t = temp / 0.25
      outR = 0.06 + t * 0.26
      outG = 0.03 + t * 0.04
      outB = 0.22 + t * 0.34
    } else if (temp < 0.52) {
      const t = (temp - 0.25) / 0.27
      outR = 0.32 + t * 0.48
      outG = 0.07 + t * 0.07
      outB = 0.56 - t * 0.16
    } else if (temp < 0.78) {
      const t = (temp - 0.52) / 0.26
      outR = 0.8 + t * 0.2
      outG = 0.14 + t * 0.42
      outB = 0.4 - t * 0.34
    } else {
      const t = (temp - 0.78) / 0.22
      outR = 1.0
      outG = 0.56 + t * 0.42
      outB = 0.06 + t * 0.58
    }

    const sphereShade = 0.55 + 0.45 * z
    outR *= sphereShade
    outG *= sphereShade
    outB *= sphereShade

    // Subtle coast outline + incandescent white-hot telemetry overlays + dark contrast halo on reticle/footprint.
    const rim = (1 - z) ** 2.6
    const cm = contrastMask[idx]!
    if (cm === 2) {
      // Crisp high-contrast cyan-white tactical reticle / ISS footprint over dark backing (#08101c).
      return rgb(
        0.03 + gr * 0.88,
        0.06 + gg * 0.96,
        0.11 + gb * 1.0,
      )
    }
    if (cm === 1) {
      // 1-pixel dark outer contrast stroke (#08101c halo, darkening hotspot by 0.35x).
      outR = outR * 0.35 + 0.012
      outG = outG * 0.35 + 0.022
      outB = outB * 0.35 + 0.042
      return rgb(outR, outG, outB)
    }
    const hotOverlay = Math.max(gr, Math.max(gg, gb))
    outR += coast * 0.16 + rim * 0.45 + grid * 0.28 + gr * 0.7 + hotOverlay * 0.55
    outG += coast * 0.12 + rim * 0.12 + grid * 0.18 + gg * 0.7 + hotOverlay * 0.48
    outB += coast * 0.22 + rim * 0.38 + grid * 0.36 + gb * 0.5 + hotOverlay * 0.42
    return rgb(outR, outG, outB)
  }

  if (sMode === 3) {
    // RADAR: Phosphor-emerald orbital radar sweep with rotating beam & lime coastlines.
    const landRaw = landAt(lat, lon)
    const land = smoothstep(0.45, 0.55, landRaw)
    const coast = smoothstep(0.14, 0.78, coastEdgeAt(lat, lon))

    const pixelAngle = Math.atan2(v, u)
    let behind = (sRadarAngle - pixelAngle) % TWO_PI
    if (behind < 0) {
      behind += TWO_PI
    }
    const sweepTail = Math.exp(-behind * 2.15)
    const sweepEdge = behind < 0.075 ? 1 - behind / 0.075 : 0

    // Concentric range rings on the radar scope.
    const radial = Math.sqrt(d2)
    const rangeRing =
      Math.abs(radial - 0.35) < 0.014 ||
      Math.abs(radial - 0.68) < 0.014 ||
      Math.abs(radial - 0.96) < 0.016
        ? 0.26
        : 0

    const phosphorBoost = 0.42 + 0.58 * sweepTail
    let outR = (0.006 + land * 0.018) * phosphorBoost + sweepEdge * 0.22
    let outG = (0.042 + land * 0.095) * phosphorBoost + sweepTail * 0.18 + sweepEdge * 0.78
    let outB = (0.02 + land * 0.036) * phosphorBoost + sweepEdge * 0.28

    // Bright lime coastlines amplified by the passing radar sweep.
    const coastLit = coast * (0.48 + 0.85 * sweepTail)
    outR += coastLit * 0.22 + rangeRing * 0.08 + grid * 0.08
    outG += coastLit * 0.92 + rangeRing * 0.55 + grid * 0.48
    outB += coastLit * 0.34 + rangeRing * 0.2 + grid * 0.18

    // High-contrast radar contacts (preserve category hue while boosting luminance).
    const rim = (1 - z) ** 2.4
    outR += rim * 0.08 + gr * 1.1
    outG += rim * 0.58 + gg * 1.2 + Math.max(gr, gb) * 0.25
    outB += rim * 0.24 + gb * 1.05
    return rgb(outR, outG, outB)
  }

  // OPTICAL (sMode === 0): NASA Blue Marble daytime photorealism + Black Marble pinpoint city constellations.
  const light = u * sSunX + v * sSunY + z * sSunZ
  const day = smoothstep(-0.1, 0.2, light)
  const night = (1 - day) * (1 - day)

  const landRaw = landAt(lat, lon)
  const needsRough = day > 0.005 || absLat > 72 || (landRaw > 0.001 && landRaw < 0.999)
  const rough = needsRough ? noise3(px * 7.2, py * 7.2, pz * 7.2) : 0.5
  const amount = landRaw + (rough - 0.5) * 0.22
  const land = smoothstep(0.45, 0.55, amount)
  const frozen = lat < -61 || lat > 74 || (lat > 59 && lon > -58 && lon < -16)
  const pack = absLat > 72 ? smoothstep(78, 85, absLat + rough * 6) : 0

  // Deep abyssal sapphire (#031433) -> cerulean continental shelf -> crisp turquoise shallows (#0e6b8a).
  let red = 0
  let green = 0
  let blue = 0
  if (day > 0.005) {
    red = 0.012 + (rough - 0.5) * 0.006
    green = 0.078 + (rough - 0.5) * 0.014
    blue = 0.205 + (rough - 0.5) * 0.022
    const shelf = smoothstep(0.06, 0.36, amount)
    red += shelf * 0.014
    green += shelf * 0.135
    blue += shelf * 0.205
    const shallow = smoothstep(0.28, 0.5, amount)
    red += shallow * 0.032
    green += shallow * 0.215
    blue += shallow * 0.145
  }

  // Daytime continents: natural biomes + 3D topographic mountain relief hillshading (only needed when day > 0.005).
  if (land > 0 && day > 0.005) {
    const dry = Math.min(
      1,
      (desertAt(lat, lon) + 0.2 * Math.exp(-(((absLat - 24) / 11) ** 2))) *
        (0.62 + 0.82 * noise3(px * 2.4, py * 2.4, pz * 2.4)),
    )
    const cold = smoothstep(46, 68, absLat)
    let lr = 0.085 + 0.64 * dry + 0.26 * cold
    let lg = 0.335 + 0.245 * dry + 0.15 * cold
    let lb = 0.088 + 0.16 * dry + 0.26 * cold

    // 3D Topographic mountain relief: high-frequency ridge noise + mountain-belt weighting + directional sun slope.
    const mtn = mountainBeltAt(lat, lon)
    const rNoise = noise3(px * 14, py * 14, pz * 14)
    const rCentered = rNoise * 2 - 1
    const ridge = 1 - Math.sqrt(rCentered * rCentered + 0.035)
    const eps = 0.013
    const rSun = noise3(
      (px + sWorldSunX * eps) * 14,
      (py + sWorldSunY * eps) * 14,
      (pz + sWorldSunZ * eps) * 14,
    )
    const rSunCentered = rSun * 2 - 1
    const ridgeSun = 1 - Math.sqrt(rSunCentered * rSunCentered + 0.035)
    const slope = (ridge - ridgeSun) * (0.95 + mtn * 1.9)
    const rawRelief = 0.87 + 0.2 * rough + 0.12 * ridge * (0.4 + mtn * 0.7) + slope * 0.48
    const reliefLight = rawRelief < 0.62 ? 0.62 : rawRelief > 1.36 ? 1.36 : rawRelief

    if (mtn > 0.14 && !frozen) {
      // Exposed granite flanks & natural alpine snow-caps along Himalayas, Andes, Rockies, Alps.
      const rock = smoothstep(0.34, 0.74, mtn * ridge)
      lr += (0.46 - lr) * rock * 0.54
      lg += (0.42 - lg) * rock * 0.54
      lb += (0.37 - lb) * rock * 0.54
      const snow = smoothstep(0.66, 0.9, mtn * ridge)
      lr += (0.87 - lr) * snow * 0.64
      lg += (0.9 - lg) * snow * 0.64
      lb += (0.95 - lb) * snow * 0.64
    }

    if (frozen) {
      const glacialShade = 0.86 + 0.18 * (reliefLight - 0.5)
      lr = 0.88 * glacialShade
      lg = 0.92 * glacialShade
      lb = 0.97 * glacialShade
    } else {
      lr *= reliefLight
      lg *= reliefLight
      lb *= reliefLight
    }

    red += (lr - red) * land
    green += (lg - green) * land
    blue += (lb - blue) * land
  }

  red += (0.83 - red) * pack
  green += (0.89 - green) * pack
  blue += (0.96 - blue) * pack

  // Domain-warped wispy trade-wind clouds (<= 0.42 opacity) + subtle anti-solar ocean drop-shadows.
  let cloud = 0
  let cloudShadow = 0
  if (sShowClouds) {
    const cx = px * sCosDrift - pz * sSinDrift
    const cz = px * sSinDrift + pz * sCosDrift
    const swirl = 0.14 * Math.sin(py * 7)
    const wx = cx + swirl
    const wz = cz - swirl * 0.6
    const n1 = noise3(wx * 3.1, py * 5.2, wz * 3.1)
    if (n1 > 0.23) {
      const n12 = n1 + 0.5 * noise3(wx * 6.3, py * 10.4 + 9, wz * 6.3)
      if (n12 > 0.73) {
        const cover = (n12 + 0.25 * noise3(wx * 12.7, py * 21 + 4, wz * 12.7)) / 1.75
        cloud = smoothstep(0.56, 0.83, cover) * 0.42
      }
    }

    // Subtle 3D cloud drop-shadow darkened on sunlit ocean offset toward anti-solar direction.
    if (land < 0.6 && light > 0.04) {
      const shCover = noise3(
        (wx - sDriftSunX * 0.028) * 3.1,
        (py - sWorldSunY * 0.028) * 5.2,
        (wz - sDriftSunZ * 0.028) * 3.1,
      )
      cloudShadow = smoothstep(0.56, 0.81, shCover) * 0.06 * (1 - land) * Math.min(1, light * 3)
    }
  }

  // Day-to-night lighting: velvety midnight slate-indigo continents (0.015, 0.024, 0.048) & #020816 oceans.
  const invDay = 1 - day
  let nightR = (0.008 + land * 0.007) * invDay
  let nightG = (0.031 - land * 0.007) * invDay
  let nightB = (0.086 - land * 0.038) * invDay
  if (night > 0.04) {
    // Sleek delicate coastline edge sheen on the dark side so continents remain razor-legible.
    const nightCoast = coastEdgeAt(lat, lon) * night
    nightR += nightCoast * 0.008
    nightG += nightCoast * 0.016
    nightB += nightCoast * 0.03
  }

  const sun = day * (0.38 + 0.72 * Math.max(0, light))
  const hDotN = Math.max(0, u * sHalfX + v * sHalfY + z * sHalfZ)
  let glint = 0
  if (light > 0 && hDotN > 0.75 && land < 0.95) {
    const waveSparkle =
      hDotN > 0.93 ? 0.78 + 0.34 * noise3(px * 42, py * 42, pz * 42) : 1.0
    glint =
      (hDotN ** 220 * 0.56 * waveSparkle + hDotN ** 36 * 0.14) *
      (1 - land) *
      (1 - cloud) *
      (1 - pack) *
      Math.min(1, light * 4)
  }

  // Tight luminous jewel-like coral-amber-rose twilight rim along the solar terminator (light in [-0.055, +0.085]).
  let twilight = 0
  if (light > -0.055 && light < 0.085) {
    const dLight = (light - 0.01) / 0.038
    const edgeFade = smoothstep(-0.055, -0.038, light) * (1 - smoothstep(0.068, 0.085, light))
    twilight = Math.exp(-(dLight * dLight)) * edgeFade
  }
  const twiLimb = 0.9 + (1 - z) * 0.25
  const twiR = (0.14 + land * 0.2) * twilight * twiLimb
  const twiG = (0.05 + land * 0.08) * twilight * twiLimb
  const twiB = (0.06 + land * 0.01) * twilight * twiLimb

  let outR = nightR + red * sun - cloudShadow * 0.45 + glint * 0.98 + twiR
  let outG = nightG + green * sun - cloudShadow * 0.8 + glint * 0.91 + twiG
  let outB = nightB + blue * sun - cloudShadow + glint * 0.74 + twiB
  if (cloudShadow > 0) {
    if (outR < 0) outR = 0
    if (outG < 0) outG = 0
    if (outB < 0) outB = 0
  }

  if (cloud > 0.002) {
    const cloudLum = day * (0.38 + 0.66 * Math.max(0, light)) + 0.02 * invDay
    outR += (cloudLum * 0.98 + twilight * 0.34 - outR) * cloud
    outG += (cloudLum * 0.99 + twilight * 0.13 - outG) * cloud
    outB += (cloudLum * 1.03 + twilight * 0.07 - outB) * cloud
  }

  // NASA "Black Marble" night hemisphere: crisp pinpoint golden-amber city constellations strictly on land > 0.42.
  if (night > 0.02 && sShowNightLights && land > 0.42 && !frozen) {
    let corePeak = 0
    let coreExtra = 0
    let sprawlSum = 0
    const cityCount = CITY_X.length
    for (let i = 0; i < cityCount; i++) {
      const dy = py - CITY_Y[i]!
      const dy2 = dy * dy
      if (dy2 >= 0.018) {
        continue
      }
      const dx = px - CITY_X[i]!
      const dxy2 = dx * dx + dy2
      if (dxy2 >= 0.018) {
        continue
      }
      const dz = pz - CITY_Z[i]!
      const dist2 = dxy2 + dz * dz
      if (dist2 >= 0.018) {
        continue
      }
      const w = CITY_W[i]!
      const c = Math.exp(-dist2 * 1220) * 1.38 * w
      if (c > corePeak) {
        coreExtra += corePeak * 0.28
        corePeak = c
      } else {
        coreExtra += c * 0.28
      }
      sprawlSum += Math.exp(-dist2 * 260) * 0.36 * w
    }
    if (corePeak > 0.004 || sprawlSum > 0.004) {
      let urbanMask = 0
      if (sprawlSum > 0.004) {
        // Multi-scale procedural street-grid & metropolitan highway constellation sparkle.
        const streetMacro = smoothstep(0.44, 0.78, noise3(px * 44, py * 44, pz * 44))
        const streetMicro = smoothstep(0.38, 0.84, noise3(px * 108, py * 108, pz * 108))
        urbanMask = streetMacro * (0.4 + 0.6 * streetMicro)
      }
      const rawCity = corePeak + coreExtra + sprawlSum * urbanMask
      // Smooth soft-knee clamp (+20% crisp sparkle boost) so dense clusters glitter vividly without whiteout blobs.
      const cityIntensity = 1.32 * (1 - Math.exp(-rawCity * 1.12))
      const lit = cityIntensity * night * (1 - cloud * 0.65)
      // Realistic warm sodium-vapor gold (1.0, 0.74, 0.30), shifting brighter warm-white at pinpoint core peaks.
      const coreWhite = smoothstep(0.84, 1.28, cityIntensity)
      outR += lit * 1.0
      outG += lit * (0.74 + coreWhite * 0.22)
      outB += lit * (0.3 + coreWhite * 0.5)
    }
  }

  // Silky 3D Polar Aurora Borealis & Australis on night/twilight side of the tilted magnetic ovals.
  if (sShowAurora && sAuroraGain > 0 && absLat > 44 && light < 0.24) {
    const darkMask = smoothstep(0.24, -0.12, light)
    if (darkMask > 0.01 && evaluateAurora(px, py, pz, lon, z, darkMask)) {
      outR += aurOutR
      outG += aurOutG
      outB += aurOutB
    }
  }

  // Rayleigh blue atmospheric Fresnel limb + optional graticule + 3-channel RGB telemetry glow.
  const omz = 1 - z
  const rim = omz * omz * (0.32 + 0.68 * omz) * (0.2 + 0.8 * day)
  outR += rim * 0.17 + grid * 0.18 + gr
  outG += rim * 0.48 + grid * 0.48 + gg
  outB += rim * 0.96 + grid * 0.68 + gb
  return rgb(outR, outG, outB)
}

/** Projects a geodesic ring on the 3D sphere around unit point (ex, ey, ez). */
function rasterizeQuakeEvent(
  ev: GlobeEvent,
  time: number,
  index: number,
  tier: number,
  bgScale: number,
): void {
  const ex = unitX(ev.lat, ev.lon)
  const ey = unitY(ev.lat)
  const ez = unitZ(ev.lat, ev.lon)
  const severe = smoothstep(4.5, 7.2, ev.severity)
  const scale = tier === 2 ? 1 : bgScale

  // Center epicenter beacon.
  if (projectAt(ex * 1.006, ey * 1.006, ez * 1.006) && proj.depth > 0.02) {
    if (tier === 0) {
      paintGlow(proj.px, proj.py, 0.14 * scale, 0.05 * scale, 0.05 * scale)
      return
    }
    const pulse = 0.85 + 0.22 * Math.sin(time * 5.2 + index * 1.3)
    const dotGain = (tier === 2 ? 1.15 : 0.72) * scale
    const halo = (tier === 2 ? 0.45 : 0.18) * scale
    splatBeacon(
      proj.px,
      proj.py,
      (0.96 + severe * 0.24) * dotGain * pulse,
      (0.28 + (1 - severe) * 0.34) * dotGain * pulse,
      0.24 * dotGain * pulse,
      halo,
    )
  }

  if (tier === 0) {
    return
  }

  // Orthonormal tangent basis (t1, t2) around epicenter for 3D curved geodesic shockwaves.
  let t1x = 0
  let t1y = 0
  let t1z = 0
  if (Math.abs(ey) < 0.92) {
    const len = Math.hypot(ez, ex) || 1
    t1x = ez / len
    t1y = 0
    t1z = -ex / len
  } else {
    const len = Math.hypot(ez, ey) || 1
    t1x = 0
    t1y = -ez / len
    t1z = ey / len
  }
  const t2x = ey * t1z - ez * t1y
  const t2y = ez * t1x - ex * t1z
  const t2z = ex * t1y - ey * t1x

  const magScale = Math.max(0.032, 0.032 + Math.max(0, ev.severity - 3.8) * 0.03)
  const ringCount = tier === 2 ? 2 : 1
  const ringGain = (tier === 2 ? 0.98 : 0.34) * scale

  for (let ringIdx = 0; ringIdx < ringCount; ringIdx++) {
    const phase = (time * 0.58 + index * 0.31 + ringIdx * 0.5) % 1
    const ang = 0.014 + phase * magScale
    const cosA = Math.cos(ang)
    const sinA = Math.sin(ang)
    const fade = (1 - phase) * (1 - phase * 0.3) * ringGain
    const steps = Math.max(20, Math.round(ang * sRadius * 7.5))

    const rr = (1.05 * severe + 0.95 * (1 - severe)) * fade
    const rg = (0.24 * severe + 0.58 * (1 - severe)) * fade
    const rb = 0.22 * fade

    for (let s = 0; s < steps; s++) {
      const theta = (s / steps) * TWO_PI
      const ct = Math.cos(theta)
      const st = Math.sin(theta)
      const rx = (ex * cosA + (t1x * ct + t2x * st) * sinA) * 1.005
      const ry = (ey * cosA + (t1y * ct + t2y * st) * sinA) * 1.005
      const rz = (ez * cosA + (t1z * ct + t2z * st) * sinA) * 1.005

      if (projectAt(rx, ry, rz) && proj.depth > 0.02) {
        paintArc(proj.px, proj.py, rr, rg, rb)
      }
    }
  }
}

function formatTrackTimestamp(iso: string): string {
  // Compact UTC tag from ISO-8601 string (e.g. "2026-12-14T06:00:00Z" -> "12/14 06Z").
  if (iso.length >= 13 && iso[4] === "-" && iso[7] === "-") {
    const mm = iso.slice(5, 7)
    const dd = iso.slice(8, 10)
    const hh = iso.slice(11, 13)
    return `${mm}/${dd} ${hh}Z`
  }
  return iso.slice(0, 10)
}

/** Projects a locked NASA hazard's observed historical track curve as a sleek dashed fiery-amber 3D polyline + observation nodes. */
function rasterizeHazardTrack(
  ev: GlobeEvent,
  track: readonly TrackObservation[],
  time: number,
): void {
  const count = track.length
  if (count < 2) {
    return
  }

  // Render spherical geodesic dashed segments between consecutive historical observations.
  let dashCounter = 0
  for (let k = 0; k < count - 1; k++) {
    const p0 = track[k]
    const p1 = track[k + 1]
    if (!p0 || !p1) {
      continue
    }
    const ax = unitX(p0.lat, p0.lon)
    const ay = unitY(p0.lat)
    const az = unitZ(p0.lat, p0.lon)
    const bx = unitX(p1.lat, p1.lon)
    const by = unitY(p1.lat)
    const bz = unitZ(p1.lat, p1.lon)
    const dot = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz))
    const angle = Math.acos(dot)
    const sinAngle = Math.sin(angle)
    if (sinAngle <= 0.0005) {
      continue
    }

    const segSteps = Math.max(8, Math.round(angle * sRadius * 2.8))
    const baseProgress = k / (count - 1)
    const segSpan = 1 / (count - 1)
    for (let s = 0; s <= segSteps; s++) {
      dashCounter += 1
      if (dashCounter % 6 >= 4) {
        continue
      }
      const t = s / segSteps
      const wa = Math.sin((1 - t) * angle) / sinAngle
      const wb = Math.sin(t * angle) / sinAngle
      const wx = (wa * ax + wb * bx) * 1.007
      const wy = (wa * ay + wb * by) * 1.007
      const wz = (wa * az + wb * bz) * 1.007
      if (projectAt(wx, wy, wz) && proj.depth > 0.015) {
        const trackProg = baseProgress + t * segSpan
        const gain = 0.56 + trackProg * 0.52
        paintArc(proj.px, proj.py, 1.08 * gain, 0.56 * gain, 0.14 * gain)
      }
    }
  }

  // Final connector from last track point into active Coriolis spiral eye if distinct.
  const lastObs = track[count - 1]
  if (lastObs) {
    const ax = unitX(lastObs.lat, lastObs.lon)
    const ay = unitY(lastObs.lat)
    const az = unitZ(lastObs.lat, lastObs.lon)
    const bx = unitX(ev.lat, ev.lon)
    const by = unitY(ev.lat)
    const bz = unitZ(ev.lat, ev.lon)
    const dot = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz))
    const angle = Math.acos(dot)
    const sinAngle = Math.sin(angle)
    if (sinAngle > 0.001) {
      const segSteps = Math.max(6, Math.round(angle * sRadius * 2.8))
      for (let s = 0; s <= segSteps; s++) {
        if (s % 5 >= 3) {
          continue
        }
        const t = s / segSteps
        const wa = Math.sin((1 - t) * angle) / sinAngle
        const wb = Math.sin(t * angle) / sinAngle
        const wx = (wa * ax + wb * bx) * 1.007
        const wy = (wa * ay + wb * by) * 1.007
        const wz = (wa * az + wb * bz) * 1.007
        if (projectAt(wx, wy, wz) && proj.depth > 0.015) {
          paintArc(proj.px, proj.py, 1.12, 0.62, 0.18)
        }
      }
    }
  }

  // Small fiery-amber observation nodes at each historical timestamped coordinate.
  for (let k = 0; k < count; k++) {
    const obs = track[k]
    if (!obs) {
      continue
    }
    const ox = unitX(obs.lat, obs.lon)
    const oy = unitY(obs.lat)
    const oz = unitZ(obs.lat, obs.lon)
    if (projectAt(ox * 1.008, oy * 1.008, oz * 1.008) && proj.depth > 0.018) {
      const frac = count > 1 ? k / (count - 1) : 1
      const pulse = 0.88 + 0.14 * Math.sin(time * 3.8 - k * 0.7)
      const gain = (0.72 + frac * 0.42) * pulse
      paintGlow(proj.px, proj.py, 1.18 * gain, 0.84 * gain, 0.36 * gain)
      if (sRadius > 44) {
        const nr = 0.96 * gain
        const ng = 0.52 * gain
        const nb = 0.16 * gain
        paintGlow(proj.px - 1, proj.py, nr, ng, nb)
        paintGlow(proj.px + 1, proj.py, nr, ng, nb)
        paintGlow(proj.px, proj.py - 1, nr, ng, nb)
        paintGlow(proj.px, proj.py + 1, nr, ng, nb)
      }
      if (k === 0 && obs.timeUtc.length > 0 && proj.px >= 0 && proj.px < sWidth && proj.py >= 0 && proj.py < sHeight) {
        sTrackOriginVisible = true
        sTrackOriginPx = proj.px
        sTrackOriginPy = proj.py
        sTrackOriginLabel = formatTrackTimestamp(obs.timeUtc)
      }
    }
  }
}

/** Projects a fiery orange-amber animated rotating cyclone spiral + volcanic thermal pulse + historical storm track on the 3D sphere. */
function rasterizeHazardEvent(
  ev: GlobeEvent,
  time: number,
  index: number,
  tier: number,
  bgScale: number,
): void {
  const ex = unitX(ev.lat, ev.lon)
  const ey = unitY(ev.lat)
  const ez = unitZ(ev.lat, ev.lon)
  const isSelected = tier === 2
  const scale = isSelected ? 1 : bgScale

  // Real historical NASA storm track leading straight into the active Coriolis spiral (locked hazard).
  if (isSelected && ev.trackPoints !== undefined && ev.trackPoints.length >= 2) {
    rasterizeHazardTrack(ev, ev.trackPoints, time)
  }

  // Center thermal eye / volcanic vent beacon.
  if (projectAt(ex * 1.006, ey * 1.006, ez * 1.006) && proj.depth > 0.02) {
    if (tier === 0) {
      paintGlow(proj.px, proj.py, 0.14 * scale, 0.07 * scale, 0.02 * scale)
      return
    }
    const pulse = 0.86 + 0.22 * Math.sin(time * 5.8 + index * 1.15)
    const dotGain = (isSelected ? 1.24 : 0.8) * scale
    const halo = (isSelected ? 0.5 : 0.2) * scale
    const cr = (isSelected ? 1.18 : 1.0) * dotGain * pulse
    const cg = (isSelected ? 0.68 : 0.48) * dotGain * pulse
    const cb = (isSelected ? 0.28 : 0.14) * dotGain * pulse
    splatBeacon(proj.px, proj.py, cr, cg, cb, halo)
  }

  if (tier === 0) {
    return
  }

  // Orthonormal tangent basis (t1, t2) on the curved 3D unit sphere around hazard epicenter.
  let t1x = 0
  let t1y = 0
  let t1z = 0
  if (Math.abs(ey) < 0.92) {
    const len = Math.hypot(ez, ex) || 1
    t1x = ez / len
    t1y = 0
    t1z = -ex / len
  } else {
    const len = Math.hypot(ez, ey) || 1
    t1x = 0
    t1y = -ez / len
    t1z = ey / len
  }
  const t2x = ey * t1z - ez * t1y
  const t2y = ez * t1x - ex * t1z
  const t2z = ex * t1y - ey * t1x

  // Normalize hazard intensity across both 1..8 (VEI/Category) and 0..100 scales.
  const intensity = ev.severity > 10 ? smoothstep(20, 100, ev.severity) : smoothstep(1, 7, ev.severity)
  const maxAng = 0.036 + intensity * 0.036
  // Authentic Coriolis rotation: CCW in Northern Hemisphere, CW in Southern Hemisphere.
  const spinDir = ev.lat >= 0 ? 1 : -1

  // 1. Two animated rotating curved geodesic cyclone spiral arms in fiery orange-amber (1.0, 0.48, 0.14).
  const spiralSteps = isSelected ? 24 : 15
  const spiralGain = (isSelected ? 1.12 : 0.56) * scale
  for (let arm = 0; arm < 2; arm++) {
    const baseAngle = time * 1.95 * spinDir + index * 1.37 + arm * Math.PI
    for (let s = 1; s <= spiralSteps; s++) {
      const frac = s / spiralSteps
      const ang = 0.008 + frac * maxAng
      const cosA = Math.cos(ang)
      const sinA = Math.sin(ang)
      const theta = baseAngle + spinDir * frac * 2.85
      const ct = Math.cos(theta)
      const st = Math.sin(theta)
      const rx = (ex * cosA + (t1x * ct + t2x * st) * sinA) * 1.006
      const ry = (ey * cosA + (t1y * ct + t2y * st) * sinA) * 1.006
      const rz = (ez * cosA + (t1z * ct + t2z * st) * sinA) * 1.006

      if (projectAt(rx, ry, rz) && proj.depth > 0.02) {
        const fade = (1 - frac * 0.78) * spiralGain
        const hotCore = isSelected ? (1 - frac) * 0.25 : 0
        paintArc(
          proj.px,
          proj.py,
          (1.0 + hotCore) * fade,
          (0.48 + hotCore * 0.85) * fade,
          (0.14 + hotCore * 0.65) * fade,
        )
      }
    }
  }

  // 2. Expanding volcanic / wildfire thermal pulse ring on the 3D sphere.
  const pulsePhase = (time * 0.68 + index * 0.41) % 1
  const pulseAng = 0.012 + pulsePhase * maxAng * 0.92
  const cosP = Math.cos(pulseAng)
  const sinP = Math.sin(pulseAng)
  const pulseFade = (1 - pulsePhase) * (1 - pulsePhase * 0.35) * (isSelected ? 0.95 : 0.38) * scale
  const pulseSteps = Math.max(18, Math.round(pulseAng * sRadius * 7.0))
  const pr = 1.0 * pulseFade
  const pg = 0.48 * pulseFade
  const pb = 0.14 * pulseFade

  for (let s = 0; s < pulseSteps; s++) {
    const theta = (s / pulseSteps) * TWO_PI
    const ct = Math.cos(theta)
    const st = Math.sin(theta)
    const rx = (ex * cosP + (t1x * ct + t2x * st) * sinP) * 1.005
    const ry = (ey * cosP + (t1y * ct + t2y * st) * sinP) * 1.005
    const rz = (ez * cosP + (t1z * ct + t2z * st) * sinP) * 1.005

    if (projectAt(rx, ry, rz) && proj.depth > 0.02) {
      paintArc(proj.px, proj.py, pr, pg, pb)
    }
  }
}

/** Projects an elevated great-circle flight corridor, glowing contrail wake, live ADS-B heading vector, and aircraft beacon. */
function rasterizeFlightEvent(
  ev: GlobeEvent,
  time: number,
  tier: number,
  bgScale: number,
): void {
  const ax = unitX(ev.lat, ev.lon)
  const ay = unitY(ev.lat)
  const az = unitZ(ev.lat, ev.lon)
  const progress = Math.max(0, Math.min(1, ev.progress ?? 0.5))
  const aircraftAlt = eventAltitudeScale(ev)
  const isLiveAdsb = ev.liveSource === true
  const isSelected = tier === 2
  const scale = isSelected ? 1 : bgScale

  // Filtered-out flight: ultra-faint anchor dot only so filtered networks clear the globe.
  if (tier === 0) {
    if (projectAt(ax * aircraftAlt, ay * aircraftAlt, az * aircraftAlt)) {
      paintGlow(proj.px, proj.py, 0.12 * scale, 0.09 * scale, 0.03 * scale)
    }
    return
  }

  // Compute real 3D spherical heading tangent vector H for live ADS-B aircraft with headingDeg.
  let hasHeadingVec = false
  let hx = 0
  let hy = 0
  let hz = 0
  if (isLiveAdsb && ev.headingDeg !== undefined) {
    hasHeadingVec = true
    const latRad = ev.lat * RADIANS
    const lonRad = ev.lon * RADIANS
    const sinLat = Math.sin(latRad)
    const cosLat = Math.cos(latRad)
    const sinLon = Math.sin(lonRad)
    const cosLon = Math.cos(lonRad)
    const ex = cosLon
    const ez = -sinLon
    const nx = -sinLat * sinLon
    const ny = cosLat
    const nz = -sinLat * cosLon
    const hRad = ev.headingDeg * RADIANS
    const cosH = Math.cos(hRad)
    const sinH = Math.sin(hRad)
    hx = cosH * nx + sinH * ex
    hy = cosH * ny
    hz = cosH * nz + sinH * ez

    // Sleek trailing ADS-B vector wake behind the live aircraft along -H.
    const wakeAng = isSelected ? 0.15 : 0.08
    const wakeSteps = Math.max(8, Math.round(wakeAng * sRadius * 2.8))
    const wakePeak = (isSelected ? 1.12 : 0.56) * scale
    for (let s = 1; s <= wakeSteps; s++) {
      const u = s / wakeSteps
      const backA = u * wakeAng
      const cosA = Math.cos(backA)
      const sinA = Math.sin(backA)
      const pAlt = Math.max(1.025, aircraftAlt - u * 0.006)
      const wx = (ax * cosA - hx * sinA) * pAlt
      const wy = (ay * cosA - hy * sinA) * pAlt
      const wz = (az * cosA - hz * sinA) * pAlt
      if (projectAt(wx, wy, wz)) {
        const fade = (1 - u) * (1 - u) * wakePeak
        paintArc(proj.px, proj.py, fade * 1.18, fade * 0.96, fade * 0.54)
      }
    }

    // Crisp forward heading nose-vector needle along +H.
    const leadAng = isSelected ? 0.032 : 0.018
    const leadSteps = Math.max(3, Math.round(leadAng * sRadius * 2.5))
    const leadPeak = (isSelected ? 0.95 : 0.52) * scale
    for (let s = 1; s <= leadSteps; s++) {
      const u = s / leadSteps
      const fwdA = u * leadAng
      const cosA = Math.cos(fwdA)
      const sinA = Math.sin(fwdA)
      const wx = (ax * cosA + hx * sinA) * aircraftAlt
      const wy = (ay * cosA + hy * sinA) * aircraftAlt
      const wz = (az * cosA + hz * sinA) * aircraftAlt
      if (projectAt(wx, wy, wz)) {
        const fade = (1 - u * 0.55) * leadPeak
        paintGlow(proj.px, proj.py, fade * 1.2, fade * 1.04, fade * 0.68)
      }
    }
  }

  if (ev.destLat !== undefined && ev.destLon !== undefined) {
    const bx = unitX(ev.destLat, ev.destLon)
    const by = unitY(ev.destLat)
    const bz = unitZ(ev.destLat, ev.destLon)
    const dot = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz))
    const angle = Math.acos(dot)
    const sinAngle = Math.sin(angle)

    if (sinAngle > 0.001) {
      // Forward great-circle flight corridor from live aircraft position to destination.
      const steps = Math.max(16, Math.round(angle * sRadius * 2.2))
      const arcBase = (isSelected ? 0.62 : 0.18) * scale
      const arcHead = (isSelected ? 0.36 : 0.1) * scale
      for (let s = 1; s <= steps; s++) {
        const t = s / steps
        const wa = Math.sin((1 - t) * angle) / sinAngle
        const wb = Math.sin(t * angle) / sinAngle
        const routeFrac = progress + t * (1 - progress)
        const alt = 1.03 + 0.04 * Math.sin(Math.PI * routeFrac)
        const wx = (wa * ax + wb * bx) * alt
        const wy = (wa * ay + wb * by) * alt
        const wz = (wa * az + wb * bz) * alt

        if (projectAt(wx, wy, wz)) {
          const alpha = arcBase + (1 - t) * arcHead
          paintArc(proj.px, proj.py, alpha * 1.0, alpha * 0.78, alpha * 0.22)
        }
      }

      // Glowing contrail wake trailing immediately behind the aircraft along the reverse geodesic.
      if (!hasHeadingVec) {
        const wakeSpan = Math.min(isSelected ? 0.36 : 0.2, angle * 0.6)
        const wakeSteps = Math.max(10, Math.round(wakeSpan * sRadius * 2.4))
        const wakePeak =
          (isLiveAdsb ? (isSelected ? 1.15 : 0.52) : isSelected ? 0.98 : 0.34) * scale
        const wakeR = isLiveAdsb ? 1.18 : 1.05
        const wakeG = isLiveAdsb ? 0.96 : 0.84
        const wakeB = isLiveAdsb ? 0.54 : 0.28
        for (let s = 1; s <= wakeSteps; s++) {
          const u = s / wakeSteps
          const backAngle = -u * wakeSpan
          const wa = Math.sin(angle - backAngle) / sinAngle
          const wb = Math.sin(backAngle) / sinAngle
          const alt = Math.max(1.03, aircraftAlt - u * 0.008)
          const wx = (wa * ax + wb * bx) * alt
          const wy = (wa * ay + wb * by) * alt
          const wz = (wa * az + wb * bz) * alt

          if (projectAt(wx, wy, wz)) {
            const fade = (1 - u) * (1 - u) * wakePeak
            paintArc(proj.px, proj.py, fade * wakeR, fade * wakeG, fade * wakeB)
          }
        }
      }
    }
  }

  // Bright moving aircraft beacon at the live interpolated (ev.lat, ev.lon).
  if (projectAt(ax * aircraftAlt, ay * aircraftAlt, az * aircraftAlt)) {
    const pulse = 0.86 + 0.2 * Math.sin(time * 6.5)
    if (isLiveAdsb) {
      // Live ADS-B aircraft: brighter warm amber-white nose glint.
      const dotGain = (isSelected ? 1.2 : 0.86) * scale
      const halo = (isSelected ? 0.46 : 0.2) * scale
      splatBeacon(
        proj.px,
        proj.py,
        1.22 * dotGain * pulse,
        1.06 * dotGain * pulse,
        0.68 * dotGain * pulse,
        halo,
      )
    } else {
      const dotGain = (isSelected ? 1.12 : 0.72) * scale
      const halo = (isSelected ? 0.42 : 0.14) * scale
      splatBeacon(
        proj.px,
        proj.py,
        1.05 * dotGain * pulse,
        0.86 * dotGain * pulse,
        0.32 * dotGain * pulse,
        halo,
      )
    }
  }
}

/** Projects a geodesic radio visibility footprint circle + nadir drop-line + 90-min surface ground track. */
function rasterizeOrbitSurfaceFootprint(
  ev: GlobeEvent,
  ux: number,
  uy: number,
  uz: number,
  vx: number,
  vy: number,
  vz: number,
  alt: number,
  time: number,
): void {
  // 1. Orthonormal tangent basis (t1, t2) around sub-satellite surface nadir (ux, uy, uz).
  let t1x = 0
  let t1y = 0
  let t1z = 0
  if (Math.abs(uy) < 0.92) {
    const len = Math.hypot(uz, ux) || 1
    t1x = uz / len
    t1y = 0
    t1z = -ux / len
  } else {
    const len = Math.hypot(uz, uy) || 1
    t1x = 0
    t1y = -uz / len
    t1z = uy / len
  }
  const t2x = uy * t1z - uz * t1y
  const t2y = uz * t1x - ux * t1z
  const t2z = ux * t1y - uy * t1x

  // Live radio visibility footprint circle (~2,200 km radius geodesic circle on Earth's surface).
  const footprintKm = ev.footprintKm ?? 2200
  const angRad = Math.max(0.06, Math.min(0.62, footprintKm / EARTH_RADIUS_KM))
  const cosA = Math.cos(angRad)
  const sinA = Math.sin(angRad)
  const breath = 0.78 + 0.16 * Math.sin(time * 3.2)
  const footSteps = Math.max(48, Math.round(angRad * sRadius * 9.5))

  for (let s = 0; s < footSteps; s++) {
    const theta = (s / footSteps) * TWO_PI
    const ct = Math.cos(theta)
    const st = Math.sin(theta)
    const rx = (ux * cosA + (t1x * ct + t2x * st) * sinA) * 1.005
    const ry = (uy * cosA + (t1y * ct + t2y * st) * sinA) * 1.005
    const rz = (uz * cosA + (t1z * ct + t2z * st) * sinA) * 1.005
    if (projectAt(rx, ry, rz) && proj.depth > 0.015) {
      if (sMode === 2) {
        paintReticlePixel(proj.px, proj.py, 0.14 * breath, 0.92 * breath, 1.05 * breath)
      } else {
        paintArc(proj.px, proj.py, 0.12 * breath, 0.88 * breath, 1.02 * breath)
      }
    }
  }

  // Subtle dashed inner acquisition ring at 55% footprint radius.
  const innerAng = angRad * 0.55
  const cosI = Math.cos(innerAng)
  const sinI = Math.sin(innerAng)
  const innerSteps = Math.max(32, Math.round(innerAng * sRadius * 7.5))
  for (let s = 0; s < innerSteps; s++) {
    if ((s & 3) >= 2) {
      continue
    }
    const theta = (s / innerSteps) * TWO_PI
    const ct = Math.cos(theta)
    const st = Math.sin(theta)
    const rx = (ux * cosI + (t1x * ct + t2x * st) * sinI) * 1.005
    const ry = (uy * cosI + (t1y * ct + t2y * st) * sinI) * 1.005
    const rz = (uz * cosI + (t1z * ct + t2z * st) * sinI) * 1.005
    if (projectAt(rx, ry, rz) && proj.depth > 0.015) {
      paintGlow(proj.px, proj.py, 0.06, 0.42, 0.56)
    }
  }

  // Vertical nadir drop-line from elevated satellite down to surface sub-satellite point.
  const nadirSteps = Math.max(6, Math.round((alt - 1.005) * sRadius * 1.5))
  for (let s = 0; s <= nadirSteps; s++) {
    const r = 1.005 + (s / nadirSteps) * (alt - 1.005)
    if (projectAt(ux * r, uy * r, uz * r) && proj.depth > 0.01) {
      paintGlow(proj.px, proj.py, 0.16, 0.68, 0.82)
    }
  }

  // 2. 90-minute orbital ground track on Earth's surface (includes Earth's sidereal rotation).
  const periodSec = ev.periodSec ?? 5568
  const trackSteps = Math.max(84, Math.round(sRadius * 3.8))
  for (let s = 0; s <= trackSteps; s++) {
    // Dashed pattern along ground track for visual contrast against the solid elevated Keplerian ring.
    if (s % 5 === 4) {
      continue
    }
    const frac = s / trackSteps // 0..1 -> -0.5 orbit behind to +0.5 orbit ahead
    const theta = (frac - 0.5) * TWO_PI
    const ct = Math.cos(theta)
    const st = Math.sin(theta)
    const ix = ux * ct + vx * st
    const iy = uy * ct + vy * st
    const iz = uz * ct + vz * st

    const dtSec = (theta / TWO_PI) * periodSec
    const earthRot = -dtSec * EARTH_ROT_RAD_PER_SEC
    const cr = Math.cos(earthRot)
    const sr = Math.sin(earthRot)
    const gx = (ix * cr + iz * sr) * 1.005
    const gy = iy * 1.005
    const gz = (-ix * sr + iz * cr) * 1.005

    if (projectAt(gx, gy, gz) && proj.depth > 0.015) {
      // Brighter forward pass (theta >= 0), gentler trailing wake behind satellite.
      const proximity = 1 - Math.abs(frac - 0.5) * 1.35
      const gain = Math.max(0.28, proximity) * (theta >= 0 ? 0.68 : 0.42)
      paintGlow(proj.px, proj.py, 0.06 * gain, 0.68 * gain, 0.86 * gain)
    }
  }
}

/** Projects a full 3D inclined Keplerian orbital ring + comet trail + selected surface footprint & ground track. */
function rasterizeOrbitEvent(
  ev: GlobeEvent,
  time: number,
  tier: number,
  bgScale: number,
): void {
  const ux = unitX(ev.lat, ev.lon)
  const uy = unitY(ev.lat)
  const uz = unitZ(ev.lat, ev.lon)
  const alt = eventAltitudeScale(ev)
  const isSelected = tier === 2
  const scale = isSelected ? 1 : bgScale

  // Filtered-out orbit: ultra-faint satellite dot only.
  if (tier === 0) {
    if (projectAt(ux * alt, uy * alt, uz * alt)) {
      paintGlow(proj.px, proj.py, 0.04 * scale, 0.11 * scale, 0.14 * scale)
    }
    return
  }

  // Construct unit orbital plane normal N such that U · N = 0 and inclination matches ev.inclinationDeg.
  const latRad = ev.lat * RADIANS
  const lonRad = ev.lon * RADIANS
  const minInc = Math.min(Math.PI * 0.495, Math.abs(latRad) + 0.03)
  const rawInc = (ev.inclinationDeg ?? 51.6) * RADIANS
  const inc = Math.max(minInc, Math.min(Math.PI * 0.495, rawInc))
  const tanInc = Math.tan(inc)
  const ratio = Math.max(-1, Math.min(1, Math.abs(tanInc) > 1e-4 ? Math.tan(latRad) / tanInc : 0))
  const descending = ev.progress !== undefined && Math.cos(ev.progress * TWO_PI) < 0
  const nodeAngle = descending ? Math.PI - Math.asin(ratio) : Math.asin(ratio)
  const omega = lonRad - nodeAngle

  const sinInc = Math.sin(inc)
  const cosInc = Math.cos(inc)
  const nx = sinInc * Math.cos(omega)
  const ny = -cosInc
  const nz = -sinInc * Math.sin(omega)

  // Tangent direction V = U x N (normalized).
  let vx = uy * nz - uz * ny
  let vy = uz * nx - ux * nz
  let vz = ux * ny - uy * nx
  const vLen = Math.hypot(vx, vy, vz) || 1
  vx /= vLen
  vy /= vLen
  vz /= vLen

  // When selected/locked, project surface radio visibility footprint circle + 90-minute orbital ground track!
  if (isSelected) {
    rasterizeOrbitSurfaceFootprint(ev, ux, uy, uz, vx, vy, vz, alt, time)
  }

  // Elevated 3D Keplerian orbital ring + bright comet trail.
  const ringGain = (isSelected ? 0.85 : 0.23) * scale
  const tailGain = (isSelected ? 1.05 : 0.36) * scale
  const steps = Math.max(72, Math.round(sRadius * 3.8))
  for (let s = 0; s < steps; s++) {
    const theta = (s / steps) * TWO_PI
    const ct = Math.cos(theta)
    const st = Math.sin(theta)
    const wx = (ux * ct + vx * st) * alt
    const wy = (uy * ct + vy * st) * alt
    const wz = (uz * ct + vz * st) * alt

    if (projectAt(wx, wy, wz)) {
      // Comet trail immediately behind satellite (theta near TWO_PI).
      const behind = TWO_PI - theta
      let r = 0.08 * ringGain
      let g = 0.62 * ringGain
      let b = 0.82 * ringGain
      if (behind < 0.55) {
        const tail = 1 - behind / 0.55
        const tail2 = tail * tail
        r += tail2 * 0.55 * tailGain
        g += tail * 0.72 * tailGain
        b += tail * 0.76 * tailGain
      }
      if (isSelected) {
        paintArc(proj.px, proj.py, r, g, b)
      } else {
        paintGlow(proj.px, proj.py, r, g, b)
      }
    }
  }

  // Bright pulsing satellite core beacon at theta = 0.
  if (projectAt(ux * alt, uy * alt, uz * alt)) {
    const pulse = 0.86 + 0.22 * Math.sin(time * 5.8)
    const dotGain = (isSelected ? 1.15 : 0.78) * scale
    const halo = (isSelected ? 0.45 : 0.16) * scale
    splatBeacon(
      proj.px,
      proj.py,
      0.64 * dotGain * pulse,
      1.02 * dotGain * pulse,
      1.12 * dotGain * pulse,
      halo,
    )
  }
}

/** Projects a violet-magenta submarine cable great-circle surface arc with animated data pulses. */
function rasterizeCableEvent(
  ev: GlobeEvent,
  time: number,
  index: number,
  tier: number,
  bgScale: number,
): void {
  const ax = unitX(ev.lat, ev.lon)
  const ay = unitY(ev.lat)
  const az = unitZ(ev.lat, ev.lon)
  const isSelected = tier === 2
  const scale = isSelected ? 1 : bgScale

  // Filtered-out cable: ultra-faint landing pin only.
  if (tier === 0) {
    if (projectAt(ax * 1.006, ay * 1.006, az * 1.006) && proj.depth > 0.02) {
      paintGlow(proj.px, proj.py, 0.09 * scale, 0.04 * scale, 0.13 * scale)
    }
    return
  }

  if (ev.destLat !== undefined && ev.destLon !== undefined) {
    const bx = unitX(ev.destLat, ev.destLon)
    const by = unitY(ev.destLat)
    const bz = unitZ(ev.destLat, ev.destLon)
    const dot = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz))
    const angle = Math.acos(dot)
    const sinAngle = Math.sin(angle)

    if (sinAngle > 0.001) {
      const steps = Math.max(18, Math.round(angle * sRadius * 2.2))
      const packetSpeed = 0.24 + Math.min(0.35, ev.severity / 400_000)
      const p0 = (time * packetSpeed + index * 0.29) % 1
      const p1 = (p0 + 0.5) % 1
      const arcGain = (isSelected ? 0.88 : 0.27) * scale
      const pulseGain = (isSelected ? 1.05 : 0.42) * scale

      for (let s = 0; s <= steps; s++) {
        const t = s / steps
        const wa = Math.sin((1 - t) * angle) / sinAngle
        const wb = Math.sin(t * angle) / sinAngle
        const wx = (wa * ax + wb * bx) * 1.006
        const wy = (wa * ay + wb * by) * 1.006
        const wz = (wa * az + wb * bz) * 1.006

        if (projectAt(wx, wy, wz) && proj.depth > 0.01) {
          const d0 = Math.abs(t - p0)
          const d1 = Math.abs(t - p1)
          const nearPacket = Math.min(d0, d1)
          const pulse = nearPacket < 0.055 ? (1 - nearPacket / 0.055) ** 2 : 0

          const r = 0.68 * arcGain + pulse * 0.92 * pulseGain
          const g = 0.28 * arcGain + pulse * 0.72 * pulseGain
          const b = 0.96 * arcGain + pulse * 0.95 * pulseGain
          paintArc(proj.px, proj.py, r, g, b)
        }
      }

      // Landing station pins at both ends.
      const pinGain = (isSelected ? 1.05 : 0.42) * scale
      if (projectAt(ax * 1.006, ay * 1.006, az * 1.006) && proj.depth > 0.02) {
        splatBeacon(
          proj.px,
          proj.py,
          0.85 * pinGain,
          0.52 * pinGain,
          1.05 * pinGain,
          isSelected ? 0.38 : 0,
        )
      }
      if (projectAt(bx * 1.006, by * 1.006, bz * 1.006) && proj.depth > 0.02) {
        splatBeacon(
          proj.px,
          proj.py,
          0.85 * pinGain,
          0.52 * pinGain,
          1.05 * pinGain,
          isSelected ? 0.38 : 0,
        )
      }
      return
    }
  }

  if (projectAt(ax * 1.006, ay * 1.006, az * 1.006) && proj.depth > 0.02) {
    splatBeacon(
      proj.px,
      proj.py,
      0.85 * scale,
      0.48 * scale,
      1.0 * scale,
      (isSelected ? 0.4 : 0.12) * scale,
    )
  }
}

/** Projects the exact live 3D world point of an event into `proj`. */
function projectEventAnchor(ev: GlobeEvent): boolean {
  const alt = eventAltitudeScale(ev)
  return projectAt(unitX(ev.lat, ev.lon) * alt, unitY(ev.lat) * alt, unitZ(ev.lat, ev.lon) * alt)
}

/** Draws a crisp luminous emerald diamond marker around an active Geodesic Ruler endpoint ([A] or [B]). */
function paintRulerDiamond(px: number, py: number, pulse: number): void {
  splatBeacon(px, py, 0.72 * pulse, 1.18 * pulse, 0.96 * pulse, 0.34)
  const dRad = sRadius > 44 ? Math.max(5, Math.round(Math.min(11, (sRadius / 110) * 6.5))) : 2
  const dr = 0.24 * pulse
  const dg = 1.06 * pulse
  const db = 0.74 * pulse
  for (let k = 0; k <= dRad; k++) {
    const m = dRad - k
    paintGlow(px + m, py - k, dr, dg, db)
    paintGlow(px - m, py - k, dr, dg, db)
    paintGlow(px + m, py + k, dr, dg, db)
    paintGlow(px - m, py + k, dr, dg, db)
  }
}

/** Projects an animated 450 ms emerald-white 3D great-circle Geodesic Ruler arc (A <-> B) + traveling photon pulse + matching [A] & [B] diamond markers. */
function rasterizeGeodesicRuler(
  pinA: GlobeEvent,
  targetB: GlobeEvent,
  time: number,
  drawFrac: number,
  viewW: number,
  viewH: number,
): void {
  sRulerActive = true
  sRulerBadgeText = formatCompactGeodesicBadge(pinA, targetB)

  const ax = unitX(pinA.lat, pinA.lon)
  const ay = unitY(pinA.lat)
  const az = unitZ(pinA.lat, pinA.lon)
  const bx = unitX(targetB.lat, targetB.lon)
  const by = unitY(targetB.lat)
  const bz = unitZ(targetB.lat, targetB.lon)
  const altA = Math.max(1.02, eventAltitudeScale(pinA))
  const altB = Math.max(1.02, eventAltitudeScale(targetB))

  const dot = Math.max(-1, Math.min(1, ax * bx + ay * by + az * bz))
  const angle = Math.acos(dot)
  const sinAngle = Math.sin(angle)
  const pulse = 0.88 + 0.16 * Math.sin(time * 5.0)

  // Matching crisp emerald diamond + pinpoint core marker at Reference Pin [A].
  if (projectAt(ax * altA, ay * altA, az * altA) && proj.depth > 0.015) {
    if (proj.px >= 0 && proj.px < viewW && proj.py >= 0 && proj.py < viewH) {
      sRulerPinAVisible = true
      sRulerPinAPx = proj.px
      sRulerPinAPy = proj.py
    }
    paintRulerDiamond(proj.px, proj.py, pulse)
  }

  // Matching crisp emerald diamond + pinpoint core marker at Locked Target [B].
  if (projectAt(bx * altB, by * altB, bz * altB) && proj.depth > 0.015) {
    if (proj.px >= 0 && proj.px < viewW && proj.py >= 0 && proj.py < viewH) {
      sRulerPinBVisible = true
      sRulerPinBPx = proj.px
      sRulerPinBPy = proj.py
    }
    paintRulerDiamond(proj.px, proj.py, pulse)
  }

  // Orthogonal fallback axis for near-antipodal endpoints (angle ~ PI).
  let mx = 0
  let my = 0
  let mz = 0
  const isAntipodal = sinAngle < 0.001 && dot < 0
  if (isAntipodal) {
    if (Math.abs(ay) < 0.9) {
      const len = Math.hypot(az, ax) || 1
      mx = az / len
      my = 0
      mz = -ax / len
    } else {
      const len = Math.hypot(az, ay) || 1
      mx = 0
      my = -az / len
      mz = ay / len
    }
  }

  if (angle >= 0.001 && drawFrac > 0.001) {
    const steps = Math.max(44, Math.round(angle * sRadius * 3.2))
    const maxStep = Math.max(1, Math.min(steps, Math.ceil(steps * drawFrac)))
    const dashCycles = Math.max(6, angle * 13.5)
    const badgeTargetT = drawFrac >= 0.5 ? 0.5 : drawFrac * 0.5
    let bestMidDist = 999

    // Traveling luminous white-emerald photon pulse from [A] -> [B] once drawn (> 15%).
    const photonActive = drawFrac > 0.15
    const rawPhase = (time * 0.75) % 1
    const photonPhase = rawPhase < 0 ? rawPhase + 1 : rawPhase

    for (let s = 0; s <= maxStep; s++) {
      const rawT = s / steps
      const t = rawT > drawFrac ? drawFrac : rawT
      let ux = 0
      let uy = 0
      let uz = 0
      if (isAntipodal) {
        const theta = t * Math.PI
        const ct = Math.cos(theta)
        const st = Math.sin(theta)
        ux = ax * ct + mx * st
        uy = ay * ct + my * st
        uz = az * ct + mz * st
      } else {
        const wa = Math.sin((1 - t) * angle) / sinAngle
        const wb = Math.sin(t * angle) / sinAngle
        ux = wa * ax + wb * bx
        uy = wa * ay + wb * by
        uz = wa * az + wb * bz
      }

      const alt = altA * (1 - t) + altB * t + 0.08 * Math.sin(Math.PI * t)
      const wx = ux * alt
      const wy = uy * alt
      const wz = uz * alt

      if (projectAt(wx, wy, wz)) {
        if (proj.depth > 0.03 && proj.px >= 0 && proj.px < viewW && proj.py >= 0 && proj.py < viewH) {
          const midDist = Math.abs(t - badgeTargetT)
          if (midDist < bestMidDist) {
            bestMidDist = midDist
            sRulerMidVisible = true
            sRulerMidPx = proj.px
            sRulerMidPy = proj.py
          }
        }

        // Animated marching luminous emerald (#34d399) -> crisp white-mint (#ecfdf5) laser dashes.
        let dash = (t * dashCycles - time * 2.2) % 1
        if (dash < 0) {
          dash += 1
        }
        let r = 0.06
        let g = 0.28
        let b = 0.2
        if (dash < 0.62) {
          const tip = dash > 0.42 ? (dash - 0.42) / 0.2 : 0
          r = 0.24 + tip * 0.78
          g = 0.94 + tip * 0.22
          b = 0.68 + tip * 0.4
        }

        // Luminous white-emerald photon comet trail immediately behind the racing pulse.
        if (photonActive && photonPhase <= drawFrac && t <= photonPhase) {
          const behind = photonPhase - t
          if (behind < 0.095) {
            const trail = 1 - behind / 0.095
            const trail2 = trail * trail
            r += trail2 * 1.1
            g += trail * 0.65
            b += trail2 * 0.85
          }
        }

        if (dash < 0.62 || r > 0.35) {
          paintArc(proj.px, proj.py, r, g, b)
        } else {
          paintGlow(proj.px, proj.py, r, g, b)
        }

        // Bright leading draw head spark during the 450ms sweep animation.
        if (drawFrac < 0.995 && s === maxStep) {
          splatBeacon(proj.px, proj.py, 1.15, 1.48, 1.32, 0.36)
        }
      }
    }

    // Blazing luminous white-emerald photon pulse head racing continuously from [A] -> [B].
    if (photonActive && photonPhase <= drawFrac) {
      let px3 = 0
      let py3 = 0
      let pz3 = 0
      if (isAntipodal) {
        const theta = photonPhase * Math.PI
        const ct = Math.cos(theta)
        const st = Math.sin(theta)
        px3 = ax * ct + mx * st
        py3 = ay * ct + my * st
        pz3 = az * ct + mz * st
      } else {
        const wa = Math.sin((1 - photonPhase) * angle) / sinAngle
        const wb = Math.sin(photonPhase * angle) / sinAngle
        px3 = wa * ax + wb * bx
        py3 = wa * ay + wb * by
        pz3 = wa * az + wb * bz
      }
      const pAlt = altA * (1 - photonPhase) + altB * photonPhase + 0.08 * Math.sin(Math.PI * photonPhase)
      if (projectAt(px3 * pAlt, py3 * pAlt, pz3 * pAlt)) {
        splatBeacon(proj.px, proj.py, 1.35, 1.55, 1.42, 0.44)
      }
    }
  } else if (sRulerPinAVisible) {
    sRulerMidVisible = true
    sRulerMidPx = sRulerPinAPx
    sRulerMidPy = sRulerPinAPy
  }
}

/** Draws a razor-sharp military tactical target-lock reticle with a 100% unobstructed center and thermal contrast halo. */
function rasterizeTargetReticle(px: number, py: number, time: number): void {
  const pulse = 0.86 + 0.16 * Math.sin(time * 4.0)
  const breath = 1.5 * Math.sin(time * 4.0)
  const isThermal = sMode === 2

  if (sRadius <= 44) {
    // Half-block mode: clean 1-cell tactical corner brackets + cardinal ticks, unobstructed center.
    const b = Math.max(3, Math.round(3.4 + breath * 0.35))
    const arm = 2
    const br = (isThermal ? 0.96 : 0.72) * pulse
    const bg = (isThermal ? 1.1 : 1.06) * pulse
    const bb = (isThermal ? 1.18 : 1.15) * pulse

    for (let k = 0; k <= arm; k++) {
      paintReticlePixel(px - b + k, py - b, br, bg, bb)
      paintReticlePixel(px - b, py - b + k, br, bg, bb)
      paintReticlePixel(px + b - k, py - b, br, bg, bb)
      paintReticlePixel(px + b, py - b + k, br, bg, bb)
      paintReticlePixel(px - b + k, py + b, br, bg, bb)
      paintReticlePixel(px - b, py + b - k, br, bg, bb)
      paintReticlePixel(px + b - k, py + b, br, bg, bb)
      paintReticlePixel(px + b, py + b - k, br, bg, bb)
    }

    const tr = (isThermal ? 0.18 : 0.42) * pulse
    const tg = (isThermal ? 0.96 : 0.92) * pulse
    const tb = (isThermal ? 1.08 : 1.04) * pulse
    paintReticlePixel(px + b + 1, py, tr, tg, tb)
    paintReticlePixel(px + b + 2, py, tr, tg, tb)
    paintReticlePixel(px - b - 1, py, tr, tg, tb)
    paintReticlePixel(px - b - 2, py, tr, tg, tb)
    paintReticlePixel(px, py + b + 1, tr, tg, tb)
    paintReticlePixel(px, py + b + 2, tr, tg, tb)
    paintReticlePixel(px, py - b - 1, tr, tg, tb)
    paintReticlePixel(px, py - b - 2, tr, tg, tb)
    return
  }

  // HD & 1080p mode: 4 crisp 1px L-shaped corner brackets + 12-tick rotating ring + 4 cardinal hairlines.
  const scale = Math.max(0.55, Math.min(2.2, sRadius / 110))
  const innerR = Math.max(7, Math.round(10.5 * scale))
  const bracketR = Math.max(innerR, Math.round(innerR + 1.5 + breath))
  const armLen = Math.max(4, Math.round(5.5 * scale))

  const br = (isThermal ? 0.98 : 0.78) * pulse
  const bg = (isThermal ? 1.12 : 1.08) * pulse
  const bb = (isThermal ? 1.18 : 1.18) * pulse

  // 4 crisp 1-pixel L-shaped corner brackets (every pixel strictly at radius >= bracketR >= innerR).
  for (let k = 0; k <= armLen; k++) {
    paintReticlePixel(px - bracketR + k, py - bracketR, br, bg, bb)
    paintReticlePixel(px - bracketR, py - bracketR + k, br, bg, bb)
    paintReticlePixel(px + bracketR - k, py - bracketR, br, bg, bb)
    paintReticlePixel(px + bracketR, py - bracketR + k, br, bg, bb)
    paintReticlePixel(px - bracketR + k, py + bracketR, br, bg, bb)
    paintReticlePixel(px - bracketR, py + bracketR - k, br, bg, bb)
    paintReticlePixel(px + bracketR - k, py + bracketR, br, bg, bb)
    paintReticlePixel(px + bracketR, py + bracketR - k, br, bg, bb)
  }

  // Delicate 1-pixel rotating dashed tick ring (12 fine ticks rotating slowly with time) cleanly outside brackets.
  const ringR = bracketR * 1.44 + Math.max(2.5, 3.0 * scale)
  const rotOffset = time * 0.32
  const tickArcSpan = 0.14
  const samplesPerTick = Math.max(4, Math.round(ringR * tickArcSpan * 1.6))
  const rr = (isThermal ? 0.16 : 0.28) * pulse
  const rg = (isThermal ? 0.94 : 0.88) * pulse
  const rb = (isThermal ? 1.08 : 1.02) * pulse
  const tickStep = TWO_PI / 12

  for (let t = 0; t < 12; t++) {
    const baseA = rotOffset + t * tickStep
    for (let s = 0; s <= samplesPerTick; s++) {
      const a = baseA + (s / samplesPerTick - 0.5) * tickArcSpan
      paintReticlePixel(px + Math.cos(a) * ringR, py + Math.sin(a) * ringR, rr, rg, rb)
    }
  }

  // 4 short 1-pixel cardinal hairline ticks.
  const cardStart = Math.round(ringR - Math.max(1.5, 1.5 * scale))
  const cardEnd = Math.round(ringR + Math.max(3.5, 4.2 * scale))
  const cr = (isThermal ? 0.24 : 0.62) * pulse
  const cg = (isThermal ? 0.98 : 1.02) * pulse
  const cb = (isThermal ? 1.12 : 1.12) * pulse
  for (let d = cardStart; d <= cardEnd; d++) {
    paintReticlePixel(px + d, py, cr, cg, cb)
    paintReticlePixel(px - d, py, cr, cg, cb)
    paintReticlePixel(px, py + d, cr, cg, cb)
    paintReticlePixel(px, py - d, cr, cg, cb)
  }
}

function matchesEventFilter(
  event: GlobeEvent,
  category: TelemetryCategory,
  query: string,
): boolean {
  if (category !== "all" && event.category !== category) {
    return false
  }
  const trimmed = query.trim().toLowerCase()
  if (trimmed.length === 0) {
    return true
  }
  const haystack =
    `${event.category} ${event.code} ${event.name} ${event.region} ${event.metricLabel} ${event.detail} ${event.destCode ?? ""}`.toLowerCase()
  const tokens = trimmed.split(" ")
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? ""
    if (token.length > 0 && !haystack.includes(token)) {
      return false
    }
  }
  return true
}

function visualModeIndex(mode: VisualMode): number {
  if (mode === "night-ops") {
    return 1
  }
  if (mode === "thermal") {
    return 2
  }
  if (mode === "radar") {
    return 3
  }
  return 0
}

/**
 * Sets up all shader uniforms (geometry, camera rotation, real-time UTC sun vector, NOAA Kp aurora)
 * and rasterizes all 3-tier RGB telemetry overlays + locked reticle into the shared glow buffers.
 */
function prepareGlobeFrame(
  width: number,
  height: number,
  state: EarthOpsState,
  timeSec: number,
): void {
  const safeW = Math.max(1, width | 0)
  const safeH = Math.max(1, height | 0)
  sWidth = safeW
  sHeight = safeH
  sCenterX = safeW * 0.5
  sCenterY = safeH * 0.5
  sRadius = Math.max(2, Math.min(safeW, safeH) * 0.43 * clampZoom(state.liveZoom))
  sInvRadius = 1 / sRadius
  sStarThreshold = sRadius > 120 ? 0.9965 : sRadius > 45 ? 0.995 : 0.9935

  const camLatRad = state.liveLat * RADIANS
  const camLonRad = state.liveLon * RADIANS
  sCosLat = Math.cos(camLatRad)
  sSinLat = Math.sin(camLatRad)
  sCosLon = Math.cos(camLonRad)
  sSinLon = Math.sin(camLonRad)

  // Real-time UTC solar terminator: 12:00 UTC -> 0° lon; -15° westward per hour + solarOffsetHours.
  const totalUtcSec = state.utcOffsetSec + state.elapsedMs * 0.001
  const utcHours = (((totalUtcSec % 86400) + 86400) % 86400) / 3600 + (state.solarOffsetHours ?? 0)
  const sunLonRad = (12 - utcHours) * 15 * RADIANS
  const worldSunX = COS_SOLAR_DEC * Math.sin(sunLonRad)
  const worldSunY = SIN_SOLAR_DEC
  const worldSunZ = COS_SOLAR_DEC * Math.cos(sunLonRad)
  sWorldSunX = worldSunX
  sWorldSunY = worldSunY
  sWorldSunZ = worldSunZ

  // Transform world-space sun vector into view-space via the camera rotation matrix.
  const sunX1 = worldSunX * sCosLon - worldSunZ * sSinLon
  const sunZ1 = worldSunX * sSinLon + worldSunZ * sCosLon
  sSunX = sunX1
  sSunY = worldSunY * sCosLat - sunZ1 * sSinLat
  sSunZ = worldSunY * sSinLat + sunZ1 * sCosLat

  const halfLen = Math.hypot(sSunX, sSunY, sSunZ + 1) || 1
  sHalfX = sSunX / halfLen
  sHalfY = sSunY / halfLen
  sHalfZ = (sSunZ + 1) / halfLen

  // 3D Orbiting Moon in upper deep space (~1.38 Earth radii from center, slow orbit + subtle camLon parallax).
  const moonDrift = timeSec * 0.008 - camLonRad * 0.14
  const moonAngle = 0.54 + 0.16 * Math.sin(moonDrift)
  sMoonU = MOON_ORBIT_DIST * Math.cos(moonAngle)
  sMoonV = MOON_ORBIT_DIST * Math.sin(moonAngle)
  const moonSpin = timeSec * 0.012 + camLonRad * 0.08
  sMoonCosPhase = Math.cos(moonSpin)
  sMoonSinPhase = Math.sin(moonSpin)

  // NOAA Space Weather Kp-driven polar aurora uniforms (Kp 0..9 expands oval from 71° down to 58°).
  sTimeSec = timeSec
  const drift = timeSec * 0.015
  sCosDrift = Math.cos(drift)
  sSinDrift = Math.sin(drift)
  sDriftSunX = worldSunX * sCosDrift - worldSunZ * sSinDrift
  sDriftSunZ = worldSunX * sSinDrift + worldSunZ * sCosDrift
  sMode = visualModeIndex(state.visualMode)
  sShowClouds = state.layers.clouds
  sShowGrid = state.layers.grid
  sShowNightLights = state.layers.nightLights
  sShowAurora = state.layers.aurora
  const rawKp = state.liveFeeds ? state.liveFeeds.kpIndex : 0
  sKpIndex = rawKp < 0 ? 0 : rawKp > 9 ? 9 : rawKp
  sAuroraCenterLat = 71 - (sKpIndex / 9) * 13
  sAuroraHalfWidth = 3.5 + sKpIndex * 0.42
  sAuroraGain = sKpIndex > 0.05 ? 0.2 + (sKpIndex / 9) * 0.42 : 0
  sRadarAngle = (timeSec * 0.95) % TWO_PI

  ensureGlowBuffers(safeW * safeH)

  sRulerActive = false
  sRulerBadgeText = ""
  sRulerMidVisible = false
  sRulerMidPx = 0
  sRulerMidPy = 0
  sRulerPinAVisible = false
  sRulerPinAPx = 0
  sRulerPinAPy = 0
  sRulerPinBVisible = false
  sRulerPinBPx = 0
  sRulerPinBPy = 0
  sTrackOriginVisible = false
  sTrackOriginPx = 0
  sTrackOriginPy = 0
  sTrackOriginLabel = ""

  // Focus treatment: dim unrelated background arcs, orbits, cables, & distant pins by ~60% when target-locked.
  const bgScale = state.camera.autoSpin ? 1.0 : 0.42

  // Pass 1: non-selected events (tier 0 = filtered-out faint dot, tier 1 = translucent trace).
  let selectedEvent: GlobeEvent | null = null
  let selectedIndex = -1
  let pinnedEvent: GlobeEvent | null = null
  const pinnedId = state.pinnedEventId
  const events = state.events
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]
    if (!ev) {
      continue
    }
    if (pinnedId !== null && ev.id === pinnedId) {
      pinnedEvent = ev
    }
    if (ev.id === state.selectedEventId) {
      selectedEvent = ev
      selectedIndex = i
      continue
    }

    const matches = matchesEventFilter(ev, state.category, state.searchQuery)
    const tier = matches ? 1 : 0

    if (ev.category === "quake" && state.layers.quakes) {
      rasterizeQuakeEvent(ev, timeSec, i, tier, bgScale)
    } else if (ev.category === "hazard" && state.layers.hazards) {
      rasterizeHazardEvent(ev, timeSec, i, tier, bgScale)
    } else if (ev.category === "flight" && state.layers.flights) {
      rasterizeFlightEvent(ev, timeSec, tier, bgScale)
    } else if (ev.category === "orbit" && state.layers.orbits) {
      rasterizeOrbitEvent(ev, timeSec, tier, bgScale)
    } else if (ev.category === "cable" && state.layers.cables) {
      rasterizeCableEvent(ev, timeSec, i, tier, bgScale)
    }
  }

  // Pass 2: render locked target LAST at full brilliance (tier 2) above all traces.
  if (selectedEvent !== null) {
    if (selectedEvent.category === "quake" && state.layers.quakes) {
      rasterizeQuakeEvent(selectedEvent, timeSec, selectedIndex, 2, 1.0)
    } else if (selectedEvent.category === "hazard" && state.layers.hazards) {
      rasterizeHazardEvent(selectedEvent, timeSec, selectedIndex, 2, 1.0)
    } else if (selectedEvent.category === "flight" && state.layers.flights) {
      rasterizeFlightEvent(selectedEvent, timeSec, 2, 1.0)
    } else if (selectedEvent.category === "orbit" && state.layers.orbits) {
      rasterizeOrbitEvent(selectedEvent, timeSec, 2, 1.0)
    } else if (selectedEvent.category === "cable" && state.layers.cables) {
      rasterizeCableEvent(selectedEvent, timeSec, selectedIndex, 2, 1.0)
    }
  }

  // Pass 3: Animated 450 ms 3D Great-Circle Geodesic Ruler connecting Reference Pin A <-> Locked Target B.
  if (
    pinnedEvent !== null &&
    selectedEvent !== null &&
    pinnedEvent.id !== selectedEvent.id
  ) {
    const rulerElapsed = Math.max(0, state.elapsedMs - state.rulerDrawStartedAtMs)
    const rawFrac = Math.min(1, rulerElapsed / 450)
    const invFrac = 1 - rawFrac
    const drawFrac = 1 - invFrac * invFrac * invFrac
    rasterizeGeodesicRuler(pinnedEvent, selectedEvent, timeSec, drawFrac, safeW, safeH)
  }

  // Project locked target anchor and rasterize razor-sharp tactical reticle into glow buffers.
  sSelectedEvent = selectedEvent
  sLockedHasAnchor = false
  sLockedPx = 0
  sLockedPy = 0
  if (selectedEvent !== null) {
    const vis = projectEventAnchor(selectedEvent)
    const inViewport =
      proj.px >= 0 && proj.px < safeW && proj.py >= 0 && proj.py < safeH
    if (vis && inViewport) {
      sLockedHasAnchor = true
      sLockedPx = proj.px
      sLockedPy = proj.py
      rasterizeTargetReticle(proj.px, proj.py, timeSec)
    }
  }
}

/**
 * Unified High-Resolution 3D Globe RGBA Raymarcher.
 * Renders the complete raymarched 3D Earth (with real-time UTC solar terminator, NOAA Kp auroras,
 * 3-tier RGB telemetry overlays, ISS footprint/ground track, and locked target reticle) directly
 * into an RGBA `Uint8Array` of size `width * height * 4` with zero per-pixel allocations.
 */
export function renderGlobeRgba(
  pixels: Uint8Array,
  width: number,
  height: number,
  state: EarthOpsState,
  timeSec: number,
): void {
  const safeW = Math.max(1, width | 0)
  const safeH = Math.max(1, height | 0)
  if (pixels.length < safeW * safeH * 4) {
    return
  }

  prepareGlobeFrame(safeW, safeH, state, timeSec)

  let offset = 0
  for (let y = 0; y < safeH; y++) {
    for (let x = 0; x < safeW; x++) {
      const packed = shade(x, y, timeSec)
      pixels[offset] = (packed >>> 16) & 0xff
      pixels[offset + 1] = (packed >>> 8) & 0xff
      pixels[offset + 2] = packed & 0xff
      pixels[offset + 3] = 255
      offset += 4
    }
  }
}

function formatLatLonReadout(lat: number, lon: number, zoom: number): string {
  const latDir = lat >= 0 ? "N" : "S"
  const lonDir = lon >= 0 ? "E" : "W"
  return `${Math.abs(lat).toFixed(1)}°${latDir} ${Math.abs(lon).toFixed(1)}°${lonDir} · ${zoom.toFixed(2)}x`
}

function formatTargetLabel(ev: GlobeEvent): string {
  const base = ev.name.toUpperCase()
  const primaryMetric = (ev.metricLabel.split("·")[0] ?? "").trim()
  if (
    primaryMetric.length > 0 &&
    !base.includes(primaryMetric.toUpperCase()) &&
    base.length + primaryMetric.length + 3 <= 30
  ) {
    return `${base} · ${primaryMetric}`
  }
  return base
}

/** Projects 10 major world hub callout labels onto the front-facing hemisphere (`facing > 0.35`). */
function drawCityHubLabels(
  frame: Frame,
  rect: Rect,
  lockedVisible: boolean,
  lockedCellX: number,
  lockedCellY: number,
  targetLocked: boolean,
): void {
  if (rect.columns < 20 || rect.rows < 8) {
    return
  }

  const minCol = rect.x + 2
  const maxCol = rect.x + rect.columns - 6
  const minRow = rect.y + 2
  const maxRow = rect.y + rect.rows - 3
  if (maxCol < minCol || maxRow < minRow) {
    return
  }

  const hubStyle = targetLocked ? CITY_LABEL_DIM_STYLE : CITY_LABEL_STYLE
  let placedCount = 0
  for (let i = 0; i < HUB_COUNT; i++) {
    const hx = HUB_X[i] ?? 0
    const hy = HUB_Y[i] ?? 0
    const hz = HUB_Z[i] ?? 0
    if (!projectAt(hx, hy, hz) || proj.depth <= 0.35) {
      continue
    }

    const cellX = rect.x + Math.floor((proj.px / sWidth) * rect.columns)
    const cellY = rect.y + Math.floor((proj.py / sHeight) * rect.rows)
    if (cellX < minCol || cellX > maxCol || cellY < minRow || cellY > maxRow) {
      continue
    }

    // Keep clear of the locked target reticle (10 cols x 2 rows) so the HUD never clashes.
    if (
      lockedVisible &&
      Math.abs(cellX - lockedCellX) <= 10 &&
      Math.abs(cellY - lockedCellY) <= 2
    ) {
      continue
    }

    // Keep clear of the active Geodesic Ruler midpoint badge.
    if (sRulerActive && sRulerMidVisible) {
      const midCellX = rect.x + Math.floor((sRulerMidPx / sWidth) * rect.columns)
      const midCellY = rect.y + Math.floor((sRulerMidPy / sHeight) * rect.rows) - 1
      if (Math.abs(cellX - midCellX) <= 18 && Math.abs(cellY - midCellY) <= 1) {
        continue
      }
    }

    // Avoid overlapping previously placed city hub labels.
    let collides = false
    for (let j = 0; j < placedCount; j++) {
      const px = placedHubX[j] ?? 0
      const py = placedHubY[j] ?? 0
      if (Math.abs(cellX - px) <= 5 && Math.abs(cellY - py) <= 1) {
        collides = true
        break
      }
    }
    if (collides) {
      continue
    }

    placedHubX[placedCount] = cellX
    placedHubY[placedCount] = cellY
    placedCount += 1

    const code = HUB_CODES[i] ?? ""
    text(frame, cellX, cellY, `·${code}`, hubStyle, rect)
  }
}

function drawHazardTrackOriginTag(
  frame: Frame,
  rect: Rect,
  lockedVisible: boolean,
  lockedCellX: number,
  lockedCellY: number,
): void {
  if (!sTrackOriginVisible || sTrackOriginLabel.length === 0 || rect.columns < 20 || rect.rows < 8) {
    return
  }
  const minRow = rect.y + 2
  const maxRow = rect.y + rect.rows - 3
  const cellX = rect.x + Math.floor((sTrackOriginPx / sWidth) * rect.columns)
  const cellY = rect.y + Math.floor((sTrackOriginPy / sHeight) * rect.rows)
  if (cellY < minRow || cellY > maxRow) {
    return
  }
  if (lockedVisible && Math.abs(cellX - lockedCellX) <= 10 && Math.abs(cellY - lockedCellY) <= 1) {
    return
  }
  const tag = `·${sTrackOriginLabel}`
  let tx = cellX + 1
  if (tx + tag.length > rect.x + rect.columns - 1) {
    tx = cellX - tag.length - 1
  }
  if (tx >= rect.x + 1 && tx + tag.length <= rect.x + rect.columns - 1) {
    text(frame, tx, cellY, tag, TRACK_TIME_STYLE, rect)
  }
}

function drawGeodesicRulerHud(
  frame: Frame,
  rect: Rect,
  lockedVisible: boolean,
  lockedCellX: number,
  lockedCellY: number,
): void {
  if (!sRulerActive || rect.columns < 16 || rect.rows < 6) {
    return
  }

  const minRow = rect.rows >= 8 ? rect.y + 2 : rect.y
  const maxRow = rect.rows >= 8 ? rect.y + rect.rows - 3 : rect.y + rect.rows - 1

  // 1. Compute floating midpoint HUD badge placement first so [A] & [B] can avoid colliding with it.
  let hasBadge = false
  let badgeX = 0
  let badgeY = 0
  let badgeWidth = 0
  let metricsText = ""
  const glyphPrefix = " ⟷ "

  if (sRulerMidVisible && sRulerBadgeText.length > 0) {
    const midCellX = rect.x + Math.floor((sRulerMidPx / sWidth) * rect.columns)
    const midCellY = rect.y + Math.floor((sRulerMidPy / sHeight) * rect.rows)
    const rawBody = sRulerBadgeText.startsWith("⟷ ")
      ? sRulerBadgeText.slice(2)
      : sRulerBadgeText
    metricsText = truncate(rawBody, Math.max(10, rect.columns - 7))
    badgeWidth = glyphPrefix.length + metricsText.length + 1

    badgeX = Math.round(midCellX - badgeWidth * 0.5)
    badgeX = Math.max(rect.x + 1, Math.min(rect.x + rect.columns - badgeWidth - 1, badgeX))
    badgeY = Math.max(minRow, Math.min(maxRow, midCellY - 1))

    if (lockedVisible && Math.abs(badgeY - lockedCellY) <= 1) {
      const reticleLeft = lockedCellX - 3
      const reticleRight = lockedCellX + 34
      const badgeRight = badgeX + badgeWidth
      if (badgeX <= reticleRight && badgeRight >= reticleLeft) {
        const upY = lockedCellY - 2
        const downY = lockedCellY + 2
        if (upY >= minRow) {
          badgeY = upY
        } else if (downY <= maxRow) {
          badgeY = downY
        }
      }
    }
    hasBadge = true
  }

  // 2. Crisp emerald [A] marker badge at Reference Pin A (when front-facing & clear of reticle/badge).
  const badgeW = 3
  if (sRulerPinAVisible) {
    const pinCellX = rect.x + Math.floor((sRulerPinAPx / sWidth) * rect.columns)
    const pinCellY = rect.y + Math.floor((sRulerPinAPy / sHeight) * rect.rows)
    let ax = pinCellX + 2
    if (ax + badgeW > rect.x + rect.columns - 1) {
      ax = pinCellX - badgeW - 1
    }
    ax = Math.max(rect.x + 1, Math.min(rect.x + rect.columns - badgeW - 1, ax))
    let ay = Math.max(minRow, Math.min(maxRow, pinCellY))
    if (hasBadge && ay === badgeY && ax < badgeX + badgeWidth && ax + badgeW > badgeX) {
      if (ay + 1 <= maxRow) {
        ay += 1
      } else if (ay - 1 >= minRow) {
        ay -= 1
      }
    }
    const clashesReticle =
      lockedVisible && Math.abs(ay - lockedCellY) <= 1 && Math.abs(ax - lockedCellX) <= 5
    if (!clashesReticle) {
      text(frame, ax, ay, "[A]", RULER_PIN_STYLE, rect)
    }
  }

  // 3. Matching crisp emerald [B] marker badge at Locked Target B (placed cleanly clear of reticle label & midpoint badge).
  if (sRulerPinBVisible) {
    const pinBCellX = rect.x + Math.floor((sRulerPinBPx / sWidth) * rect.columns)
    const pinBCellY = rect.y + Math.floor((sRulerPinBPy / sHeight) * rect.rows)
    // Reticle label normally sits to the right of Target B, so place [B] cleanly to the left (or above if near left edge).
    let bx = pinBCellX - badgeW - 2
    let by = Math.max(minRow, Math.min(maxRow, pinBCellY))
    if (bx < rect.x + 1) {
      bx = Math.max(rect.x + 1, Math.min(rect.x + rect.columns - badgeW - 1, pinBCellX - 1))
      by = Math.max(minRow, pinBCellY - 2)
    }
    if (hasBadge && by === badgeY && bx < badgeX + badgeWidth && bx + badgeW > badgeX) {
      if (by + 1 <= maxRow && (!lockedVisible || by + 1 !== lockedCellY)) {
        by += 1
      } else if (by - 1 >= minRow) {
        by -= 1
      }
    }
    text(frame, bx, by, "[B]", RULER_PIN_STYLE, rect)
  }

  // 4. Draw floating emerald midpoint HUD badge using shared `formatCompactGeodesicBadge` parity.
  if (hasBadge) {
    const nextX = text(frame, badgeX, badgeY, glyphPrefix, RULER_BADGE_GLYPH_STYLE, rect)
    text(frame, nextX, badgeY, `${metricsText} `, RULER_BADGE_TEXT_STYLE, rect)
  }
}

function drawReticleHudLabel(
  frame: Frame,
  rect: Rect,
  ev: GlobeEvent,
  cellX: number,
  cellY: number,
): void {
  const maxLabelChars = Math.max(8, Math.min(30, rect.columns - 6))
  const labelText = truncate(formatTargetLabel(ev), maxLabelChars)
  const fullWidth = labelText.length + 3 // "⌖ " + label + " "

  // Keep vertically inside rect and clear of top/bottom HUD rows when viewport has room.
  const minRow = rect.rows >= 8 ? rect.y + 2 : rect.y
  const maxRow = rect.rows >= 8 ? rect.y + rect.rows - 3 : rect.y + rect.rows - 1
  const labelY = Math.max(minRow, Math.min(maxRow, cellY))

  let labelX = cellX + 3
  if (labelX + fullWidth > rect.x + rect.columns - 1) {
    labelX = cellX - fullWidth - 2
  }
  labelX = Math.max(rect.x + 1, Math.min(rect.x + rect.columns - fullWidth, labelX))

  text(frame, labelX, labelY, "⌖ ", RETICLE_GLYPH_STYLE, rect)
  text(frame, labelX + 2, labelY, `${labelText} `, RETICLE_LABEL_STYLE, rect)
}

function formatEventLatLon(lat: number, lon: number): string {
  const latDir = lat >= 0 ? "N" : "S"
  const lonDir = lon >= 0 ? "E" : "W"
  return `${Math.abs(lat).toFixed(1)}°${latDir} ${Math.abs(lon).toFixed(1)}°${lonDir}`
}

function drawTheaterTelemetryCard(
  frame: Frame,
  rect: Rect,
  state: EarthOpsState,
  minLeftCol: number,
): void {
  if (state.theaterAmount <= 0.5 || rect.rows < 7) {
    return
  }
  const availCols = rect.x + rect.columns - 1 - minLeftCol
  if (availCols < 26) {
    return
  }

  const ev = sSelectedEvent
  const cardY = rect.y + rect.rows - 2
  const exitTag = "[F] Exit Theater "

  if (ev === null) {
    const emptyText = " ⌖ NO TARGET LOCKED · "
    const totalLen = emptyText.length + exitTag.length
    if (totalLen <= availCols) {
      const startX = rect.x + rect.columns - 1 - totalLen
      const nextX = text(frame, startX, cardY, emptyText, THEATER_CARD_META_STYLE, rect)
      text(frame, nextX, cardY, exitTag, THEATER_CARD_KEY_STYLE, rect)
    } else {
      const compact = truncate(` ⌖ ${exitTag}`, availCols)
      const startX = rect.x + rect.columns - 1 - compact.length
      text(frame, startX, cardY, compact, THEATER_CARD_KEY_STYLE, rect)
    }
    return
  }

  const primaryMetric = (ev.metricLabel.split("·")[0] ?? "").trim()
  const latLon = formatEventLatLon(ev.lat, ev.lon)
  const metaMid =
    primaryMetric.length > 0 ? ` · ${latLon} · ${primaryMetric} · ` : ` · ${latLon} · `
  const prefix = " ⌖ "
  const nameBudget = availCols - prefix.length - metaMid.length - exitTag.length

  if (nameBudget >= 6) {
    const targetName = truncate(ev.name.toUpperCase(), Math.min(26, nameBudget))
    const totalLen = prefix.length + targetName.length + metaMid.length + exitTag.length
    const startX = rect.x + rect.columns - 1 - totalLen
    let cx = text(frame, startX, cardY, prefix, RETICLE_GLYPH_STYLE, rect)
    cx = text(frame, cx, cardY, targetName, THEATER_CARD_TITLE_STYLE, rect)
    cx = text(frame, cx, cardY, metaMid, THEATER_CARD_META_STYLE, rect)
    text(frame, cx, cardY, exitTag, THEATER_CARD_KEY_STYLE, rect)
  } else {
    const fallback = truncate(
      ` ⌖ ${ev.name.toUpperCase()} · ${latLon} · ${exitTag}`,
      availCols,
    )
    const startX = rect.x + rect.columns - 1 - fallback.length
    text(frame, startX, cardY, fallback, THEATER_CARD_TITLE_STYLE, rect)
  }
}

function drawCornerWatermarks(
  frame: Frame,
  rect: Rect,
  state: EarthOpsState,
  isHdMode: boolean,
): void {
  const leftX = rect.x + 1
  const modeLabel = MODE_UPPER_LABELS[state.visualMode]
  const modeStyle = MODE_BADGE_STYLES[state.visualMode]
  const renderBadge = isHdMode ? "HD" : "BLK"
  const renderBadgeStyle = isHdMode ? HUD_HD_BADGE_STYLE : HUD_BLK_BADGE_STYLE

  // Top-left: tight 2-row orbital watermark kept well clear of the upper globe limb.
  const agentActive =
    state.lastActionSource === "agent" &&
    state.elapsedMs - state.lastActionAtMs >= 0 &&
    state.elapsedMs - state.lastActionAtMs <= AGENT_BADGE_DURATION_MS

  const badgeText = " [⚡ AGENT SLEW] "
  const rightBudget = agentActive ? badgeText.length + 2 : 2
  const limbCap = Math.max(24, Math.floor(rect.columns * 0.44))
  const availTopLeft = Math.max(8, Math.min(rect.columns - rightBudget - 1, limbCap))

  const prefix = rect.columns >= 88 ? "3D ORBITAL · " : "ORBITAL · "
  const fullTopLen = prefix.length + modeLabel.length + 3 + renderBadge.length
  if (fullTopLen <= availTopLeft) {
    let cx = text(frame, leftX, rect.y, prefix, HUD_TITLE_STYLE, rect)
    cx = text(frame, cx, rect.y, modeLabel, modeStyle, rect)
    cx = text(frame, cx, rect.y, " · ", HUD_TITLE_STYLE, rect)
    text(frame, cx, rect.y, renderBadge, renderBadgeStyle, rect)
  } else {
    text(
      frame,
      leftX,
      rect.y,
      truncate(`${prefix}${modeLabel} · ${renderBadge}`, availTopLeft),
      HUD_TITLE_STYLE,
      rect,
    )
  }

  if (rect.rows >= 5) {
    const coords = formatLatLonReadout(state.liveLat, state.liveLon, state.liveZoom)
    const statusSuffix =
      state.camera.trackingId !== null
        ? " · TRK"
        : state.camera.autoSpin
          ? " · SPIN"
          : ""
    const maxLine2 = Math.max(8, Math.min(rect.columns - 2, limbCap + 6))
    const baseLine2 = `${coords}${statusSuffix}`
    const showKp = state.layers.aurora && sKpIndex > 0
    const kpText = showKp
      ? rect.columns >= 96
        ? ` · AURORA Kp${sKpIndex.toFixed(1)}`
        : ` · Kp${sKpIndex.toFixed(1)}`
      : ""

    if (showKp && baseLine2.length + kpText.length <= maxLine2) {
      const afterCoords = text(frame, leftX, rect.y + 1, baseLine2, HUD_COORD_STYLE, rect)
      text(frame, afterCoords, rect.y + 1, kpText, HUD_AURORA_STYLE, rect)
    } else {
      text(frame, leftX, rect.y + 1, truncate(`${baseLine2}${kpText}`, maxLine2), HUD_COORD_STYLE, rect)
    }
  }

  // Top-right: [⚡ AGENT SLEW] cyan badge for 1500 ms whenever lastActionSource === "agent".
  if (agentActive) {
    const badgeX = Math.max(rect.x, rect.x + rect.columns - badgeText.length - 1)
    text(frame, badgeX, rect.y, badgeText, HUD_AGENT_BADGE, rect)
  }

  // Bottom-left: Compact color-coded legend (including HAZARD) + interaction hint.
  if (rect.rows >= 6) {
    const legendY = rect.rows >= 7 ? rect.y + rect.rows - 2 : rect.y + rect.rows - 1
    let cursorX = leftX

    const gap = rect.columns >= 62 ? "  " : " "
    cursorX = text(frame, cursorX, legendY, "●", state.layers.quakes ? DOT_QUAKE_ON : DOT_DIM, rect)
    cursorX = text(
      frame,
      cursorX,
      legendY,
      ` QUAKE${gap}`,
      state.layers.quakes ? HUD_LEGEND_TEXT : HUD_LEGEND_DIM,
      rect,
    )
    cursorX = text(
      frame,
      cursorX,
      legendY,
      "●",
      state.layers.hazards ? DOT_HAZARD_ON : DOT_DIM,
      rect,
    )
    cursorX = text(
      frame,
      cursorX,
      legendY,
      ` HAZARD${gap}`,
      state.layers.hazards ? HUD_LEGEND_TEXT : HUD_LEGEND_DIM,
      rect,
    )
    cursorX = text(
      frame,
      cursorX,
      legendY,
      "●",
      state.layers.flights ? DOT_FLIGHT_ON : DOT_DIM,
      rect,
    )
    cursorX = text(
      frame,
      cursorX,
      legendY,
      ` FLIGHT${gap}`,
      state.layers.flights ? HUD_LEGEND_TEXT : HUD_LEGEND_DIM,
      rect,
    )
    cursorX = text(frame, cursorX, legendY, "●", state.layers.orbits ? DOT_ORBIT_ON : DOT_DIM, rect)
    cursorX = text(
      frame,
      cursorX,
      legendY,
      ` ORBIT${gap}`,
      state.layers.orbits ? HUD_LEGEND_TEXT : HUD_LEGEND_DIM,
      rect,
    )
    cursorX = text(frame, cursorX, legendY, "●", state.layers.cables ? DOT_CABLE_ON : DOT_DIM, rect)
    const legendEndX = text(
      frame,
      cursorX,
      legendY,
      " CABLE",
      state.layers.cables ? HUD_LEGEND_TEXT : HUD_LEGEND_DIM,
      rect,
    )

    // Bottom-right: Sleek Full-Screen Orbital Theater live target telemetry card.
    drawTheaterTelemetryCard(frame, rect, state, legendEndX + 2)

    if (rect.rows >= 7) {
      const hintY = rect.y + rect.rows - 1
      const hint = "[Drag] Spin · [Wheel] Zoom · [Space] Pause"
      text(frame, leftX, hintY, truncate(hint, Math.max(8, rect.columns - 2)), HUD_HINT_STYLE, rect)
    }
  }
}

export function drawGlobe(
  frame: Frame,
  rect: Rect,
  state: EarthOpsState,
  _camera: GlobeCamera,
  _actions: EarthOpsActions,
): void {
  if (rect.columns < 4 || rect.rows < 4) {
    state.lockedScreenPos.visible = false
    return
  }

  state.lastGlobeRect.x = rect.x
  state.lastGlobeRect.y = rect.y
  state.lastGlobeRect.columns = rect.columns
  state.lastGlobeRect.rows = rect.rows

  const time = frame.time / 1000
  const cellSize = frame.cellSize
  const useHd = state.hdRender && cellSize !== null

  if (useHd && cellSize !== null) {
    // HD Retina Mode: scale up to 640x360 in Full-Screen Theater (>=110 cols), 384x256 in command deck.
    const cellW = Math.max(1, cellSize.width)
    const cellH = Math.max(1, cellSize.height)
    const physW = Math.max(4, rect.columns * cellW)
    const physH = Math.max(4, rect.rows * cellH)
    const maxW = rect.columns >= 110 ? HD_THEATER_MAX_WIDTH : HD_MAX_WIDTH
    const maxH = rect.columns >= 110 ? HD_THEATER_MAX_HEIGHT : HD_MAX_HEIGHT
    const scale = Math.min(1, maxW / physW, maxH / physH, (rect.columns * 4) / physW)
    const targetW = Math.max(4, Math.min(maxW, Math.round(physW * scale)))
    const targetH = Math.max(4, Math.min(maxH, Math.round(physH * scale)))

    if (hdImage === null || hdWidth !== targetW || hdHeight !== targetH) {
      if (hdImage !== null) {
        freeImage(frame, hdImage)
      }
      hdWidth = targetW
      hdHeight = targetH
      const neededBytes = targetW * targetH * 4
      if (hdBuffer.length < neededBytes) {
        hdBuffer = new Uint8Array(neededBytes)
      }
      hdImage = createImage(hdBuffer.subarray(0, neededBytes), targetW, targetH)
    }

    renderGlobeRgba(hdImage.pixels, hdWidth, hdHeight, state, time)
    updateImage(hdImage)
    drawImage(frame, rect, hdImage)
  } else {
    // Half-Block Fallback Mode: zero-allocation 60 fps `drawShader`.
    if (hdImage !== null && hdImage.held) {
      freeImage(frame, hdImage)
    }
    const geom = computeGlobeGeometry(rect, state.liveZoom)
    prepareGlobeFrame(geom.width, geom.height, state, time)
    drawShader(frame, rect, shade)
  }

  // Map locked target anchor from pixel space to terminal cell coordinates.
  let lockedVisible = false
  let lockedCellX = 0
  let lockedCellY = 0
  if (sLockedHasAnchor && sSelectedEvent !== null) {
    const cx = rect.x + Math.floor((sLockedPx / sWidth) * rect.columns)
    const cy = rect.y + Math.floor((sLockedPy / sHeight) * rect.rows)
    if (cx >= rect.x && cx < rect.x + rect.columns && cy >= rect.y && cy < rect.y + rect.rows) {
      lockedVisible = true
      lockedCellX = cx
      lockedCellY = cy
    }
  }
  state.lockedScreenPos.x = lockedCellX
  state.lockedScreenPos.y = lockedCellY
  state.lockedScreenPos.visible = lockedVisible

  // Crisp 3D city / hub callout labels directly over the planet (dimmed when target-locked).
  if (state.layers.labels) {
    drawCityHubLabels(frame, rect, lockedVisible, lockedCellX, lockedCellY, !state.camera.autoSpin)
  }

  // Compact origin timestamp tag for locked NASA historical storm track when visible.
  if (sTrackOriginVisible) {
    drawHazardTrackOriginTag(frame, rect, lockedVisible, lockedCellX, lockedCellY)
  }

  // Floating Geodesic Ruler [A]/[B] markers & midpoint metrics badge (when pinnedEventId !== selectedEventId).
  if (sRulerActive) {
    drawGeodesicRulerHud(frame, rect, lockedVisible, lockedCellX, lockedCellY)
  }

  // Floating locked-target terminal HUD label right beside the reticle.
  if (lockedVisible && sSelectedEvent !== null) {
    drawReticleHudLabel(frame, rect, sSelectedEvent, lockedCellX, lockedCellY)
  }

  // Corner HUD watermarks with HD/BLK render-mode badge & live Kp aurora readout.
  drawCornerWatermarks(frame, rect, state, useHd)
}
