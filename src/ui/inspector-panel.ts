import {
  createChart,
  drawBox,
  drawMeter,
  drawSparkline,
  type Frame,
  Listbox,
  type ListboxItem,
  paint,
  type Rect,
  type StyleInput,
  Tabs,
  text,
  truncate,
  widthOf,
} from "tui"
import { findNearbyEvents, geodesicMetrics } from "../data/telemetry.ts"
import {
  type ActionSource,
  CATEGORY_BADGE,
  CATEGORY_COLOR,
  type EarthOpsActions,
  type EarthOpsState,
  type GlobeEvent,
  type InspectorTab,
} from "../types.ts"

const BG_PANEL: StyleInput = { bg: "#0a1019" }
const BG_RULER_BANNER: StyleInput = { bg: "#0a2a20" }
const BORDER_STYLE: StyleInput = { fg: "#2a455d", bg: "#0a1019" }
const TITLE_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0a1019", bold: true }
const NAME_STYLE: StyleInput = { fg: "#f8fafc", bg: "#0a1019", bold: true }
const CODE_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0a1019" }
const COORD_STYLE: StyleInput = { fg: "#e2e8f0", bg: "#0a1019", bold: true }
const LABEL_STYLE: StyleInput = { fg: "#64748b", bg: "#0a1019", bold: true }
const TAB_HINT_STYLE: StyleInput = { fg: "#475569", bg: "#0a1019" }
const DETAIL_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0a1019" }
const DETAIL_META_STYLE: StyleInput = { fg: "#cbd5e1", bg: "#0a1019", bold: true }
const TSUNAMI_TAG_STYLE: StyleInput = { fg: "#fff1f2", bg: "#e11d48", bold: true }
const LIVE_BADGE_STYLE: StyleInput = { fg: "#06140e", bg: "#10b981", bold: true }
const NASA_BADGE_STYLE: StyleInput = { fg: "#1a0a05", bg: "#fb923c", bold: true }
const ADSB_BADGE_STYLE: StyleInput = { fg: "#1a1004", bg: "#ffd147", bold: true }
const ADSB_STRIP_STYLE: StyleInput = { fg: "#fde68a", bg: "#0a1019", bold: true }
const RULER_BANNER_STYLE: StyleInput = { fg: "#34d399", bg: "#0a2a20", bold: true }
const TRACKING_STYLE: StyleInput = { fg: "#06140e", bg: "#34d399", bold: true }
const LOCKED_STYLE: StyleInput = { fg: "#071018", bg: "#22d3ee", bold: true }
const RULE_STYLE: StyleInput = { fg: "#1e2e40", bg: "#0a1019" }
const CONTACT_NAME_STYLE: StyleInput = { fg: "#cbd5e1", bg: "#0a1019" }
const CONTACT_DIST_STYLE: StyleInput = { fg: "#7dd3fc", bg: "#0a1019", bold: true }
const EMPTY_STYLE: StyleInput = { fg: "#64748b", bg: "#0a1019" }
const TRACK_STYLE: StyleInput = { fg: "#1e2e40", bg: "#0a1019" }
const SPARK_FRAME_STYLE: StyleInput = { fg: "#334155", bg: "#0a1019" }
const SPARK_BG_STYLE: StyleInput = { bg: "#0f1927" }
const CHART_KP_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0a1019" }
const CHART_KP_LEGEND: StyleInput = { fg: "#22d3ee", bg: "#0a1019", bold: true }
const CHART_STORM_STYLE: StyleInput = { fg: "#fb923c", bg: "#0a1019" }
const CHART_STORM_LEGEND: StyleInput = { fg: "#fb923c", bg: "#0a1019", bold: true }
const STATS_VAL_STYLE: StyleInput = { fg: "#e2e8f0", bg: "#0a1019", bold: true }
const STATS_QUAKE_STYLE: StyleInput = { fg: "#ff4d5a", bg: "#0a1019", bold: true }
const STATS_HAZARD_STYLE: StyleInput = { fg: "#fb923c", bg: "#0a1019", bold: true }
const STATS_CYAN_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0a1019", bold: true }
const STATS_EMERALD_STYLE: StyleInput = { fg: "#34d399", bg: "#0a1019", bold: true }
const FEED_STALE_STYLE: StyleInput = { fg: "#f59e0b", bg: "#0a1019", bold: true }
const KP_QUIET_STYLE: StyleInput = { fg: "#34d399", bg: "#0a1019", bold: true }
const KP_ACTIVE_STYLE: StyleInput = { fg: "#f59e0b", bg: "#0a1019", bold: true }
const KP_STORM_STYLE: StyleInput = { fg: "#fb923c", bg: "#0a1019", bold: true }
const KP_SEVERE_STYLE: StyleInput = { fg: "#ff4d5a", bg: "#0a1019", bold: true }

const FULL_INSPECTOR_TABS: readonly ListboxItem[] = [
  { value: "telemetry", label: "TELEMETRY" },
  { value: "chart", label: "CHART" },
  { value: "stats", label: "PLANET" },
]

const COMPACT_INSPECTOR_TABS: readonly ListboxItem[] = [
  { value: "telemetry", label: "TEL" },
  { value: "chart", label: "CHT" },
  { value: "stats", label: "PLN" },
]

const liveChart = createChart()

function formatKpAxis(value: number): string {
  return `${value.toFixed(0)}Kp`
}

function formatStormValue(value: number): string {
  return Math.abs(value - Math.round(value)) < 0.05
    ? String(Math.round(value))
    : value.toFixed(1)
}

function isInspectorTab(value: string): value is InspectorTab {
  return value === "telemetry" || value === "chart" || value === "stats"
}

function inspectorTabColor(value: string): `#${string}` {
  if (value === "chart") {
    return "#34d399"
  }
  if (value === "stats") {
    return "#f59e0b"
  }
  return "#22d3ee"
}

function clamp01(value: number): number {
  if (value < 0) {
    return 0
  }
  if (value > 1) {
    return 1
  }
  return value
}

function formatCommas(value: number): string {
  const safe = Math.max(0, Math.floor(value))
  const digits = String(safe)
  let out = ""
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) {
      out += ","
    }
    out += digits[i] ?? ""
  }
  return out
}

function resolveMetricUnit(target: GlobeEvent): string {
  if (target.metricUnit && target.metricUnit.length > 0) {
    return target.metricUnit
  }
  if (target.category === "flight") {
    return "kt"
  }
  if (target.category === "quake") {
    return "Mw"
  }
  if (target.category === "orbit") {
    return "km/s"
  }
  if (target.category === "cable") {
    return "Tbps"
  }
  if (target.category === "hazard") {
    return target.metricLabel.includes("kt") ? "kt" : ""
  }
  return ""
}

function formatHistoryStat(target: GlobeEvent, value: number): string {
  const unit = resolveMetricUnit(target)
  if (target.category === "cable") {
    if (value >= 1000) {
      return `${(value / 1000).toFixed(0)}Tbps`
    }
    return `${Math.round(value)}${unit || "Tbps"}`
  }
  if (target.category === "flight") {
    return `${Math.round(value)}${unit || "kt"}`
  }
  if (target.category === "quake") {
    return unit === "Mw" ? `M${value.toFixed(1)}` : `${value.toFixed(1)}${unit}`
  }
  if (target.category === "orbit") {
    const kms = unit === "km/s" && value > 20 ? value / 10 : value
    return `${kms.toFixed(2)}${unit || "km/s"}`
  }
  if (unit === "kt") {
    return `${Math.round(value)}kt`
  }
  return unit.length > 0 ? `${value.toFixed(1)}${unit}` : value.toFixed(1)
}

function getTargetSparklineValues(target: GlobeEvent): number[] {
  if (target.trackPoints && target.trackPoints.length >= 2) {
    const out: number[] = []
    for (let i = 0; i < target.trackPoints.length; i++) {
      out.push(target.trackPoints[i]!.value)
    }
    return out
  }
  return target.history
}

function resampleHistory(values: readonly number[], targetCols: number): number[] {
  const n = values.length
  if (n === 0 || targetCols <= 0) {
    return []
  }
  if (n >= targetCols) {
    return values.slice(n - targetCols)
  }
  if (n === 1) {
    const out: number[] = []
    const only = values[0] ?? 0
    for (let i = 0; i < targetCols; i++) {
      out.push(only)
    }
    return out
  }
  const out: number[] = []
  const lastIdx = n - 1
  const denom = Math.max(1, targetCols - 1)
  for (let i = 0; i < targetCols; i++) {
    const pos = (i * lastIdx) / denom
    const lo = Math.floor(pos)
    const hi = Math.min(lastIdx, lo + 1)
    const frac = pos - lo
    const a = values[lo] ?? 0
    const b = values[hi] ?? a
    out.push(a + (b - a) * frac)
  }
  return out
}

function historyBounds(values: readonly number[]): {
  min: number
  max: number
  latest: number
  scaleMin: number
  scaleMax: number
} {
  if (values.length === 0) {
    return { min: 0, max: 1, latest: 0, scaleMin: 0, scaleMax: 1 }
  }
  let min = values[0] ?? 0
  let max = min
  for (let i = 1; i < values.length; i++) {
    const v = values[i] ?? min
    if (v < min) {
      min = v
    }
    if (v > max) {
      max = v
    }
  }
  const latest = values[values.length - 1] ?? max
  const span = max - min
  const padLo = span > 1e-6 ? span * 0.25 : Math.max(0.25, Math.abs(min) * 0.08)
  const padHi = span > 1e-6 ? span * 0.12 : Math.max(0.25, Math.abs(max) * 0.08)
  return {
    min,
    max,
    latest,
    scaleMin: min - padLo,
    scaleMax: max + padHi,
  }
}

function buildKpSeries(state: EarthOpsState): number[] {
  const raw = state.liveFeeds.kpHistory
  if (raw.length >= 2) {
    const start = raw.length > 24 ? raw.length - 24 : 0
    const out: number[] = []
    for (let i = start; i < raw.length; i++) {
      const v = raw[i] ?? state.liveFeeds.kpIndex
      out.push(Math.max(0, Math.min(9.0, v)))
    }
    return out
  }
  const kp = Math.max(0, Math.min(9.0, state.liveFeeds.kpIndex))
  return [kp, kp]
}

function formatCoords(lat: number, lon: number): string {
  const latDir = lat >= 0 ? "°N" : "°S"
  const lonDir = lon >= 0 ? "°E" : "°W"
  return `${Math.abs(lat).toFixed(1)}${latDir}  ${Math.abs(lon).toFixed(1)}${lonDir}`
}

function formatAltitude(altKm: number): string {
  if (altKm <= 0.05) {
    return "SURFACE"
  }
  if (altKm < 30) {
    return `${altKm.toFixed(1)} KM`
  }
  return `${Math.round(altKm)} KM`
}

function normalizeSeverity(target: GlobeEvent): number {
  if (target.category === "quake") {
    return clamp01((target.severity - 2) / 6.5)
  }
  if (target.category === "hazard") {
    return target.severity > 10
      ? clamp01(target.severity / 100)
      : clamp01(target.severity / 10)
  }
  if (target.category === "flight") {
    return clamp01(target.severity / 620)
  }
  if (target.category === "orbit") {
    return clamp01(target.severity / 100)
  }
  return clamp01(target.severity / 350_000)
}

function intensityLabel(target: GlobeEvent): string {
  if (target.category === "quake") {
    return "SEISMIC "
  }
  if (target.category === "hazard") {
    return "SEVERITY"
  }
  if (target.category === "flight") {
    return "AIRSPEED"
  }
  if (target.category === "orbit") {
    return "VELOCITY"
  }
  return "CAPACITY"
}

function kpSeverityStyle(kpIndex: number): StyleInput {
  if (kpIndex >= 7) {
    return KP_SEVERE_STYLE
  }
  if (kpIndex >= 5) {
    return KP_STORM_STYLE
  }
  if (kpIndex >= 4) {
    return KP_ACTIVE_STYLE
  }
  return KP_QUIET_STYLE
}

function findEventById(state: EarthOpsState, id: string): GlobeEvent | null {
  for (let i = 0; i < state.events.length; i++) {
    const ev = state.events[i]
    if (ev && ev.id === id) {
      return ev
    }
  }
  return null
}

function findSelectedEvent(state: EarthOpsState): GlobeEvent | null {
  const found = findEventById(state, state.selectedEventId)
  if (found !== null) {
    return found
  }
  return state.events[0] ?? null
}

function findStrongestByCategory(
  events: readonly GlobeEvent[],
  category: "quake" | "hazard",
): GlobeEvent | null {
  let best: GlobeEvent | null = null
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]
    if (!ev || ev.category !== category) {
      continue
    }
    if (best === null || ev.severity > best.severity) {
      best = ev
    }
  }
  return best
}

function formatContactTitle(ev: GlobeEvent): string {
  if (ev.category === "flight" || ev.category === "quake") {
    return ev.name.includes(ev.code) ? ev.name : `${ev.code} ${ev.name}`
  }
  return ev.name
}

function buildTransponderStrip(target: GlobeEvent): string {
  const parts: string[] = []
  if (target.aircraftType && target.aircraftType.length > 0) {
    parts.push(`TYPE ${target.aircraftType}`)
  }
  if (target.squawk && target.squawk.length > 0) {
    parts.push(`SQK ${target.squawk}`)
  }
  if (target.headingDeg !== undefined && Number.isFinite(target.headingDeg)) {
    const hdg = ((Math.round(target.headingDeg) % 360) + 360) % 360
    parts.push(`HDG ${hdg}°`)
  }
  return parts.join(" · ")
}

function drawTelemetryTab(
  frame: Frame,
  inner: Rect,
  startY: number,
  target: GlobeEvent,
  state: EarthOpsState,
  actions: EarthOpsActions,
  getActionSource: () => ActionSource,
): void {
  const catColor = CATEGORY_COLOR[target.category]
  const pillStyle: StyleInput = { fg: "#0a1019", bg: catColor, bold: true }
  const metricStyle: StyleInput = { fg: catColor, bg: "#0a1019", bold: true }
  const sparkStyle: StyleInput = { fg: catColor, bg: "#0f1927" }
  const meterFillStyle: StyleInput = { fg: catColor, bg: "#0a1019" }

  let y = startY
  const maxY = inner.y + inner.rows
  if (y >= maxY) {
    return
  }

  // 1. Target identity row: [BADGE] Name · Code   [ADS-B LIVE]/[NASA LIVE]/[LIVE] [TRACKING/LOCKED]
  const isTracking = state.camera.trackingId === target.id
  const statusPill = isTracking ? " TRACKING " : " LOCKED "
  const statusW = widthOf(statusPill)
  const showStatus = inner.columns >= 32

  const isLiveAdsb =
    target.liveSource === true &&
    (target.category === "flight" ||
      target.aircraftType !== undefined ||
      target.squawk !== undefined)
  const isLiveNasa = target.liveSource === true && target.category === "hazard"
  let liveBadge = "[LIVE]"
  let liveBadgeStyle = LIVE_BADGE_STYLE
  if (isLiveAdsb) {
    liveBadge = inner.columns >= 44 ? "[ADS-B LIVE]" : "[LIVE]"
    liveBadgeStyle = ADSB_BADGE_STYLE
  } else if (isLiveNasa) {
    liveBadge = inner.columns >= 44 ? "[NASA LIVE]" : "[LIVE]"
    liveBadgeStyle = NASA_BADGE_STYLE
  }
  const liveW = widthOf(liveBadge)
  const showLive = target.liveSource === true && showStatus && inner.columns >= 38

  const badgePill = ` ${CATEGORY_BADGE[target.category]} `
  let x = text(frame, inner.x, y, badgePill, pillStyle, inner)
  x = text(frame, x, y, " ", BG_PANEL, inner)

  const rightReserve = showStatus ? statusW + 1 + (showLive ? liveW + 1 : 0) : 0
  const rightBound = inner.x + inner.columns - rightReserve
  const nameRoom = Math.max(0, rightBound - x)
  if (nameRoom > 0) {
    const codeSuffix = target.name.includes(target.code) ? "" : ` (${target.code})`
    const fullTitle = `${target.name}${codeSuffix}`
    const shownTitle = truncate(fullTitle, nameRoom)
    text(frame, x, y, shownTitle, NAME_STYLE, inner)
  }
  if (showStatus) {
    const statusX = inner.x + inner.columns - statusW
    if (showLive) {
      const liveX = statusX - liveW - 1
      text(frame, liveX, y, liveBadge, liveBadgeStyle, inner)
    }
    text(
      frame,
      statusX,
      y,
      statusPill,
      isTracking ? TRACKING_STYLE : LOCKED_STYLE,
      inner,
    )
  }
  y += 1
  if (y >= maxY) {
    return
  }

  // 2. Coordinates, Altitude & Primary Metric
  const coordStr = formatCoords(target.lat, target.lon)
  const altStr = formatAltitude(target.altKm)
  const metricStr = target.metricLabel
  const metricW = widthOf(metricStr)

  let cx = text(frame, inner.x, y, coordStr, COORD_STYLE, inner)
  const altPart = ` · ALT ${altStr}`
  if (cx + widthOf(altPart) + metricW + 2 <= inner.x + inner.columns) {
    cx = text(frame, cx, y, altPart, CODE_STYLE, inner)
  }
  const regionPart = ` · ${target.region}`
  if (cx + widthOf(regionPart) + metricW + 2 <= inner.x + inner.columns) {
    cx = text(frame, cx, y, regionPart, CODE_STYLE, inner)
  }
  if (inner.x + inner.columns - cx >= metricW + 1) {
    text(frame, inner.x + inner.columns - metricW, y, metricStr, metricStyle, inner)
  } else if (y + 1 < maxY) {
    y += 1
    text(frame, inner.x, y, truncate(metricStr, inner.columns), metricStyle, inner)
  }
  y += 1
  if (y >= maxY) {
    return
  }

  // 3. Optional Emerald Geodesic Ruler Banner (when Reference A is pinned and distinct from target B)
  if (state.pinnedEventId !== null && state.pinnedEventId !== target.id) {
    const pinA = findEventById(state, state.pinnedEventId)
    if (pinA !== null) {
      const metrics = geodesicMetrics(pinA, target)
      const bannerRect: Rect = { x: inner.x, y, columns: inner.columns, rows: 1 }
      paint(frame, bannerRect, BG_RULER_BANNER)
      const bannerText = `⟷ PIN ${pinA.code} ↔ ${target.code} · ${metrics.label}`
      text(frame, inner.x, y, truncate(bannerText, inner.columns), RULER_BANNER_STYLE, bannerRect)
      y += 1
      if (y >= maxY) {
        return
      }
    }
  }

  // 4. Transponder Strip (live ADS-B) OR Target-specific detail metadata line
  const transponder = buildTransponderStrip(target)
  if (transponder.length > 0 && maxY - y >= 2) {
    const badge = " ADS-B "
    const bx = text(frame, inner.x, y, truncate(badge, inner.columns), ADSB_BADGE_STYLE, inner)
    const restRoom = Math.max(0, inner.x + inner.columns - bx - 1)
    if (restRoom > 2) {
      text(frame, bx + 1, y, truncate(transponder, restRoom), ADSB_STRIP_STYLE, inner)
    }
    y += 1
  } else if (maxY - y >= 4) {
    if (target.category === "quake") {
      if (target.tsunami) {
        const tag = " TSUNAMI ADVISORY "
        const tx = text(frame, inner.x, y, truncate(tag, inner.columns), TSUNAMI_TAG_STYLE, inner)
        const restRoom = Math.max(0, inner.x + inner.columns - tx - 1)
        if (restRoom > 4) {
          text(frame, tx + 1, y, truncate(target.detail, restRoom), DETAIL_STYLE, inner)
        }
      } else {
        const feltKm = Math.round(Math.pow(10, target.severity * 0.45))
        const metaStr = `~${feltKm} km felt`
        const mx = text(frame, inner.x, y, truncate(metaStr, inner.columns), DETAIL_META_STYLE, inner)
        const restRoom = Math.max(0, inner.x + inner.columns - mx)
        if (restRoom > 4) {
          text(frame, mx, y, truncate(` · ${target.detail}`, restRoom), DETAIL_STYLE, inner)
        }
      }
    } else if (target.category === "hazard") {
      const srcTag = target.liveSource === true ? "NASA EONET" : "HAZARD WATCH"
      const metaStr = `${srcTag} · ${target.code}`
      const mx = text(frame, inner.x, y, truncate(metaStr, inner.columns), DETAIL_META_STYLE, inner)
      const restRoom = Math.max(0, inner.x + inner.columns - mx)
      if (restRoom > 4) {
        text(frame, mx, y, truncate(` · ${target.detail}`, restRoom), DETAIL_STYLE, inner)
      }
    } else if (target.category === "orbit") {
      const vis = target.visibility ?? "DAYLIGHT"
      const footprint = target.footprintKm ?? 2200
      const metaStr = `VIS: ${vis} · FOOTPRINT ${footprint}km`
      const mx = text(frame, inner.x, y, truncate(metaStr, inner.columns), DETAIL_META_STYLE, inner)
      const restRoom = Math.max(0, inner.x + inner.columns - mx)
      if (restRoom > 8) {
        text(frame, mx, y, truncate(` · ${target.detail}`, restRoom), DETAIL_STYLE, inner)
      }
    } else if (target.category === "flight") {
      const pct = Math.round((target.progress ?? 0.5) * 100)
      const metaStr = `PROGRESS ${pct}% · MACH 0.84`
      const mx = text(frame, inner.x, y, truncate(metaStr, inner.columns), DETAIL_META_STYLE, inner)
      const restRoom = Math.max(0, inner.x + inner.columns - mx)
      if (restRoom > 8) {
        text(frame, mx, y, truncate(` · ${target.detail}`, restRoom), DETAIL_STYLE, inner)
      }
    } else {
      const detailLine = `${target.region} · ${target.detail}`
      text(frame, inner.x, y, truncate(detailLine, inner.columns), DETAIL_STYLE, inner)
    }
    y += 1
  }

  if (y >= maxY) {
    return
  }

  // 5. Crisp 1-row framed Sparkline + 1-row Severity/Intensity Meter
  const norm = normalizeSeverity(target)
  const pctStr = ` ${Math.round(norm * 100)}%`
  const pctW = widthOf(pctStr)
  const sparkValues = getTargetSparklineValues(target)
  const stats = historyBounds(sparkValues)

  if (maxY - y >= 2 && inner.columns >= 34) {
    const rowsLeft = maxY - y
    const stackSparkAndMeter = rowsLeft >= 4

    if (stackSparkAndMeter) {
      const sparkLabel = "SIGNAL   "
      const sparkLabelW = widthOf(sparkLabel)
      const curStr = formatHistoryStat(target, stats.latest)
      const peakStr = formatHistoryStat(target, stats.max)
      const minStr = formatHistoryStat(target, stats.min)
      const fullReadout = `  MIN ${minStr} · CUR ${curStr} · PEAK ${peakStr}`
      const medReadout = `  CUR ${curStr} · PEAK ${peakStr}`
      const shortReadout = `  CUR ${curStr}`

      text(frame, inner.x, y, sparkLabel, LABEL_STYLE, inner)
      const afterLabelX = inner.x + sparkLabelW
      const availAfterLabel = inner.columns - sparkLabelW

      let readout = ""
      let sparkCols = Math.min(20, Math.max(8, availAfterLabel - 2))
      if (availAfterLabel >= 22 + widthOf(fullReadout)) {
        sparkCols = 20
        readout = fullReadout
      } else if (availAfterLabel >= 20 + widthOf(medReadout)) {
        sparkCols = Math.min(22, availAfterLabel - widthOf(medReadout) - 2)
        readout = medReadout
      } else if (availAfterLabel >= 14 + widthOf(medReadout)) {
        sparkCols = Math.max(12, availAfterLabel - widthOf(medReadout) - 2)
        readout = medReadout
      } else if (availAfterLabel >= 12 + widthOf(shortReadout)) {
        sparkCols = Math.max(10, availAfterLabel - widthOf(shortReadout) - 2)
        readout = shortReadout
      }

      const wave = resampleHistory(sparkValues, sparkCols)
      text(frame, afterLabelX, y, "▕", SPARK_FRAME_STYLE, inner)
      const sparkRect: Rect = {
        x: afterLabelX + 1,
        y,
        columns: sparkCols,
        rows: 1,
      }
      paint(frame, sparkRect, SPARK_BG_STYLE)
      drawSparkline(frame, sparkRect, wave, {
        min: stats.scaleMin,
        max: stats.scaleMax,
        style: sparkStyle,
      })
      const endPipeX = afterLabelX + 1 + sparkCols
      text(frame, endPipeX, y, "▏", SPARK_FRAME_STYLE, inner)

      if (readout.length > 0) {
        const infoX = endPipeX + 1
        const infoRoom = Math.max(0, inner.x + inner.columns - infoX)
        if (infoRoom > 0) {
          text(frame, infoX, y, truncate(readout, infoRoom), CODE_STYLE, inner)
        }
      }
      y += 1

      if (rowsLeft >= 6 && y + 1 < maxY) {
        text(frame, inner.x, y, "┄".repeat(inner.columns), RULE_STYLE, inner)
        y += 1
      }

      if (y < maxY) {
        const meterLabel = `${intensityLabel(target)} `
        const meterLabelW = widthOf(meterLabel)
        text(frame, inner.x, y, meterLabel, LABEL_STYLE, inner)
        const meterCols = Math.max(4, inner.columns - meterLabelW - pctW)
        drawMeter(
          frame,
          { x: inner.x + meterLabelW, y, columns: meterCols, rows: 1 },
          norm,
          { style: meterFillStyle, track: TRACK_STYLE },
        )
        text(frame, inner.x + inner.columns - pctW, y, pctStr, metricStyle, inner)
        y += 1
      }
    } else {
      const sparkTag = "SIG "
      const sparkTagW = widthOf(sparkTag)
      const sparkCols = Math.min(14, Math.max(8, Math.floor(inner.columns * 0.3)))
      const wave = resampleHistory(sparkValues, sparkCols)
      text(frame, inner.x, y, sparkTag, LABEL_STYLE, inner)
      text(frame, inner.x + sparkTagW, y, "▕", SPARK_FRAME_STYLE, inner)
      const sparkRect: Rect = {
        x: inner.x + sparkTagW + 1,
        y,
        columns: sparkCols,
        rows: 1,
      }
      paint(frame, sparkRect, SPARK_BG_STYLE)
      drawSparkline(frame, sparkRect, wave, {
        min: stats.scaleMin,
        max: stats.scaleMax,
        style: sparkStyle,
      })
      const afterSparkX = inner.x + sparkTagW + 1 + sparkCols
      text(frame, afterSparkX, y, "▏ ", SPARK_FRAME_STYLE, inner)

      const meterStart = afterSparkX + 2
      const meterTag = "INT "
      const meterTagW = widthOf(meterTag)
      const meterCols = inner.x + inner.columns - meterStart - meterTagW - pctW
      if (meterCols >= 4) {
        text(frame, meterStart, y, meterTag, LABEL_STYLE, inner)
        drawMeter(
          frame,
          { x: meterStart + meterTagW, y, columns: meterCols, rows: 1 },
          norm,
          { style: meterFillStyle, track: TRACK_STYLE },
        )
        text(frame, inner.x + inner.columns - pctW, y, pctStr, metricStyle, inner)
      }
      y += 1
    }
  } else if (y < maxY) {
    const sparkCols = Math.min(16, Math.max(4, inner.columns - 6))
    const wave = resampleHistory(sparkValues, sparkCols)
    text(frame, inner.x, y, "SIG ▕", LABEL_STYLE, inner)
    const sparkRect: Rect = { x: inner.x + 5, y, columns: sparkCols, rows: 1 }
    paint(frame, sparkRect, SPARK_BG_STYLE)
    drawSparkline(frame, sparkRect, wave, {
      min: stats.scaleMin,
      max: stats.scaleMax,
      style: sparkStyle,
    })
    text(frame, inner.x + 5 + sparkCols, y, "▏", SPARK_FRAME_STYLE, inner)
    y += 1
  }

  if (y >= maxY) {
    return
  }

  // 6. Interactive Nearby Contacts (Haversine within 2,500 km)
  const nearby = findNearbyEvents(state.events, target, 2500)
  if (maxY - y >= 2) {
    const hdr = `NEARBY CONTACTS (<2,500 KM · ${nearby.length}) `
    const hx = text(frame, inner.x, y, truncate(hdr, inner.columns), LABEL_STYLE, inner)
    const ruleW = inner.x + inner.columns - hx
    if (ruleW > 1) {
      text(frame, hx, y, "─".repeat(ruleW), RULE_STYLE, inner)
    }
    y += 1
  }

  const maxContacts = Math.min(3, maxY - y)
  if (maxContacts <= 0) {
    return
  }

  if (nearby.length === 0) {
    text(
      frame,
      inner.x,
      y,
      truncate("No tracked contacts within 2,500 km.", inner.columns),
      EMPTY_STYLE,
      inner,
    )
    return
  }

  const visibleCount = Math.min(maxContacts, nearby.length)
  const nearbyItems: ListboxItem[] = []
  const nearbyDistById = new Map<string, number>()
  const nearbyEventById = new Map<string, GlobeEvent>()
  for (let i = 0; i < nearby.length; i++) {
    const hit = nearby[i]
    if (!hit) {
      continue
    }
    const contact = hit.event
    nearbyEventById.set(contact.id, contact)
    nearbyDistById.set(contact.id, hit.distKm)
    nearbyItems.push({
      value: contact.id,
      label: `[${CATEGORY_BADGE[contact.category]}] ${formatContactTitle(contact)} · ${Math.round(hit.distKm)} km`,
    })
  }

  const nearbyRect: Rect = {
    x: inner.x,
    y,
    columns: inner.columns,
    rows: visibleCount,
  }

  Listbox.Root(
    frame,
    {
      id: "nearby-list",
      label: "Nearby Contacts",
      focusable: true,
      tabIndex: -1,
      items: nearbyItems,
      value: "",
      activation: "manual",
      onValueChange: (val, details) => {
        if (val) {
          actions.selectEvent(
            val,
            details.source === "agent" ? "agent" : getActionSource(),
            true,
          )
        }
      },
    },
    (root) => {
      Listbox.Content(root, nearbyRect, (content) => {
        const items = content.api.items()
        const { x: lx, y: ly, columns: lw, rows: lh } = content.rect
        const offset = Math.min(content.state.offset, Math.max(0, items.length - lh))
        content.state.offset = offset
        content.state.shownTotal = items.length

        for (let row = 0; row < lh && offset + row < items.length; row++) {
          const listItem = items[offset + row]
          if (!listItem) {
            continue
          }
          const contact = nearbyEventById.get(listItem.value)
          const distKm = nearbyDistById.get(listItem.value) ?? 0
          const rowRect: Rect = { x: lx, y: ly + row, columns: lw, rows: 1 }
          const partItem = {
            value: listItem.value,
            label: listItem.label,
            disabled: undefined as boolean | undefined,
          }
          Listbox.Item(
            content,
            rowRect,
            (item) => {
              const focusedHighlight = item.api.current() === item.value && item.focusWithin
              paint(item.frame, item.rect, focusedHighlight ? item.theme.highlight : BG_PANEL)

              if (!contact) {
                text(
                  item.frame,
                  item.rect.x,
                  item.rect.y,
                  truncate(item.label, item.rect.columns),
                  focusedHighlight ? item.theme.highlight : CONTACT_NAME_STYLE,
                  item.rect,
                )
                return
              }

              const distText = ` · ${Math.round(distKm)} km`
              const distW = widthOf(distText)
              const tagText = `[${CATEGORY_BADGE[contact.category]}] `
              const tagStyle: StyleInput = focusedHighlight
                ? item.theme.highlight
                : {
                    fg: CATEGORY_COLOR[contact.category],
                    bg: "#0a1019",
                    bold: true,
                  }
              const nameStyle: StyleInput = focusedHighlight
                ? item.theme.highlight
                : CONTACT_NAME_STYLE
              const distStyle: StyleInput = focusedHighlight
                ? item.theme.highlight
                : CONTACT_DIST_STYLE

              const rx = text(item.frame, item.rect.x, item.rect.y, tagText, tagStyle, item.rect)
              const nameBudget = Math.max(0, item.rect.x + item.rect.columns - rx - distW)
              if (nameBudget > 0) {
                text(
                  item.frame,
                  rx,
                  item.rect.y,
                  truncate(formatContactTitle(contact), nameBudget),
                  nameStyle,
                  item.rect,
                )
              }
              const distX = item.rect.x + item.rect.columns - distW
              if (distX >= rx) {
                text(item.frame, distX, item.rect.y, distText, distStyle, item.rect)
              }
            },
            partItem,
          )
        }
      })
    },
  )
}

function drawChartTab(
  frame: Frame,
  inner: Rect,
  startY: number,
  target: GlobeEvent,
  state: EarthOpsState,
): void {
  let y = startY
  const maxY = inner.y + inner.rows
  if (y >= maxY) {
    return
  }

  const hasTrackObs = target.trackPoints !== undefined && target.trackPoints.length >= 2

  if (hasTrackObs) {
    const pts = target.trackPoints!
    const unit = target.metricUnit && target.metricUnit.length > 0 ? target.metricUnit : "kt"
    const values: number[] = []
    let minVal = pts[0]!.value
    let peakVal = minVal
    for (let i = 0; i < pts.length; i++) {
      const v = pts[i]!.value
      values.push(v)
      if (v < minVal) {
        minVal = v
      }
      if (v > peakVal) {
        peakVal = v
      }
    }
    const firstVal = pts[0]!.value
    const lastPt = pts[pts.length - 1]!
    const lastVal = lastPt.value
    const lastTimeUtc = lastPt.timeUtc

    // 1. Authentic Storm Track Intensity title row
    const fullTitle = `━━ STORM TRACK INTENSITY (${pts.length} OBS · ${unit})`
    const shortTitle = `━━ STORM (${pts.length} OBS · ${unit})`
    const titleStr = widthOf(fullTitle) <= inner.columns ? fullTitle : shortTitle
    const lx = text(frame, inner.x, y, truncate(titleStr, inner.columns), CHART_STORM_LEGEND, inner)
    const rightTag = target.code
    const rightTagW = widthOf(rightTag)
    if (inner.x + inner.columns - lx >= rightTagW + 2) {
      text(frame, inner.x + inner.columns - rightTagW, y, rightTag, CODE_STYLE, inner)
    }
    y += 1
    if (y >= maxY) {
      return
    }

    // 2. Single-axis real storm intensity Braille chart (orange #fb923c, real units)
    const hasFooter = maxY - y >= 2
    const chartRows = Math.max(1, maxY - y - (hasFooter ? 1 : 0))
    const chartRect: Rect = {
      x: inner.x,
      y,
      columns: inner.columns,
      rows: chartRows,
    }

    const span = peakVal - minVal
    const pad = span > 1e-6 ? span * 0.15 : Math.max(5, Math.abs(peakVal) * 0.15)
    const axisMin = Math.max(0, Math.floor(minVal - pad))
    let axisMax = Math.ceil(peakVal + pad)
    if (axisMax <= axisMin) {
      axisMax = axisMin + 10
    }

    if (chartRect.columns >= 6 && chartRect.rows >= 1) {
      liveChart.draw(frame, chartRect, {
        series: [{ values, style: CHART_STORM_STYLE }],
        min: axisMin,
        max: axisMax,
        format: (v: number): string => `${Math.round(v)}${unit}`,
      })
    }
    y += chartRows

    // 3. Bottom observed intensity summary row
    if (hasFooter && y < maxY) {
      const fStr = formatStormValue(firstVal)
      const lStr = formatStormValue(lastVal)
      const pStr = formatStormValue(peakVal)
      const fullSummary = `FIRST ${fStr}${unit} → NOW ${lStr}${unit} · PEAK ${pStr}${unit} · LAST ${lastTimeUtc}`
      const shortSummary = `${fStr}→${lStr}${unit} · PK ${pStr}${unit} · ${lastTimeUtc}`
      const chosen =
        widthOf(fullSummary) <= inner.columns
          ? fullSummary
          : truncate(shortSummary, inner.columns)
      text(frame, inner.x, y, chosen, DETAIL_META_STYLE, inner)
    }
    return
  }

  // Otherwise: genuine 72-hour NOAA SWPC Geomagnetic Kp Curve ONLY (0..9 Kp, cyan #22d3ee)
  const kpSeries = buildKpSeries(state)
  let minKp = kpSeries[0] ?? state.liveFeeds.kpIndex
  let peakKp = minKp
  for (let i = 1; i < kpSeries.length; i++) {
    const v = kpSeries[i] ?? minKp
    if (v < minKp) {
      minKp = v
    }
    if (v > peakKp) {
      peakKp = v
    }
  }

  // 1. Authentic NOAA SWPC Kp title row
  const fullTitle = `━━ NOAA SWPC 72H GEOMAGNETIC Kp (${kpSeries.length} × 3H OBS)`
  const shortTitle = `━━ NOAA 72H Kp (${kpSeries.length}×3H)`
  const titleStr = widthOf(fullTitle) <= inner.columns ? fullTitle : shortTitle
  text(frame, inner.x, y, truncate(titleStr, inner.columns), CHART_KP_LEGEND, inner)
  y += 1
  if (y >= maxY) {
    return
  }

  // 2. Single-axis NOAA SWPC Kp Braille line chart (0..9 Kp)
  const hasFooter = maxY - y >= 2
  const chartRows = Math.max(1, maxY - y - (hasFooter ? 1 : 0))
  const chartRect: Rect = {
    x: inner.x,
    y,
    columns: inner.columns,
    rows: chartRows,
  }

  if (chartRect.columns >= 6 && chartRect.rows >= 1) {
    liveChart.draw(frame, chartRect, {
      series: [{ values: kpSeries, style: CHART_KP_STYLE }],
      min: 0,
      max: 9,
      format: formatKpAxis,
    })
  }
  y += chartRows

  // 3. Bottom NOAA SWPC summary row
  if (hasFooter && y < maxY) {
    const feeds = state.liveFeeds
    const curKp = feeds.kpIndex.toFixed(1)
    const kpLabel = feeds.kpLabel || "QUIET"
    const sourceLabel = feeds.noaaLive ? "LIVE NOAA" : "SIM NOAA"
    const fullSummary = `MIN ${minKp.toFixed(1)} · CUR ${curKp} (${kpLabel}) · PEAK ${peakKp.toFixed(1)} Kp · ${sourceLabel}`
    const shortSummary = `MIN ${minKp.toFixed(1)} · CUR ${curKp} (${kpLabel}) · PK ${peakKp.toFixed(1)} Kp`
    const chosen =
      widthOf(fullSummary) <= inner.columns
        ? fullSummary
        : truncate(shortSummary, inner.columns)
    text(frame, inner.x, y, chosen, DETAIL_META_STYLE, inner)
  }
}

function drawStatsTab(
  frame: Frame,
  inner: Rect,
  startY: number,
  state: EarthOpsState,
): void {
  let y = startY
  const maxY = inner.y + inner.rows
  if (y >= maxY) {
    return
  }

  const feeds = state.liveFeeds
  const kpStr = feeds.kpIndex.toFixed(1)
  const kpLabel = feeds.kpLabel || "QUIET"
  const kpStyle = kpSeverityStyle(feeds.kpIndex)
  const totalFeeds = feeds.feedsTotal > 0 ? feeds.feedsTotal : 5
  const okFeeds = Math.max(0, Math.min(totalFeeds, feeds.feedsOk))
  const syncTag =
    okFeeds > 0 && feeds.lastSyncUtc.length > 0 && feeds.lastSyncUtc !== "--:--:--"
      ? feeds.lastSyncUtc
      : "SIMULATED"

  // 1. Explicit per-feed provenance row (emerald ✓ for live, amber ✕ for stale/unavailable)
  const feedsPrefix = "FEEDS "
  let fx = text(frame, inner.x, y, feedsPrefix, LABEL_STYLE, inner)
  const providers: readonly { name: string; live: boolean }[] = [
    { name: "USGS", live: feeds.usgsLive },
    { name: "NASA", live: feeds.nasaLive },
    { name: "ADSB", live: feeds.adsbLive },
    { name: "ISS", live: feeds.issLive },
    { name: "NOAA", live: feeds.noaaLive },
  ]
  for (let i = 0; i < providers.length; i++) {
    const prov = providers[i]!
    const tok = `${prov.name}${prov.live ? "✓" : "✕"}`
    const tokStyle = prov.live ? STATS_EMERALD_STYLE : FEED_STALE_STYLE
    if (i > 0 && fx + 1 < inner.x + inner.columns) {
      fx = text(frame, fx, y, " ", BG_PANEL, inner)
    }
    if (fx >= inner.x + inner.columns) {
      break
    }
    fx = text(frame, fx, y, tok, tokStyle, inner)
  }
  const ratioStr = ` (${okFeeds}/${totalFeeds})`
  if (fx + widthOf(ratioStr) <= inner.x + inner.columns) {
    const ratioStyle =
      okFeeds === totalFeeds
        ? STATS_EMERALD_STYLE
        : okFeeds > 0
          ? FEED_STALE_STYLE
          : EMPTY_STYLE
    text(frame, fx, y, ratioStr, ratioStyle, inner)
  }
  y += 1
  if (y >= maxY) {
    return
  }

  // 2. Exact Live Counts & Real UTC Sync Row (when vertical space allows)
  if (maxY - y >= 6) {
    const cPrefix = "COUNTS  "
    const cx = text(frame, inner.x, y, cPrefix, LABEL_STYLE, inner)
    const cRoom = Math.max(0, inner.x + inner.columns - cx)
    if (cRoom > 0) {
      const countsBody = `USGS ${feeds.usgsCount} · NASA ${feeds.nasaCount} · ADS-B ${feeds.adsbCount} · Kp ${kpStr} · SYNC ${syncTag}`
      text(frame, cx, y, truncate(countsBody, cRoom), STATS_VAL_STYLE, inner)
    }
    y += 1
    if (y >= maxY) {
      return
    }
  }

  // 3. Strongest Quake Row
  const topQuake = findStrongestByCategory(state.events, "quake")
  const qPrefix = "STRONGEST QUAKE  "
  const qx = text(frame, inner.x, y, qPrefix, LABEL_STYLE, inner)
  const qRoom = Math.max(0, inner.x + inner.columns - qx)
  if (qRoom > 0) {
    const qText = topQuake
      ? topQuake.name.includes(topQuake.code)
        ? `${topQuake.name} (${topQuake.region})`
        : `${topQuake.metricLabel} · ${topQuake.name} (${topQuake.region})`
      : "No active seismic targets"
    text(frame, qx, y, truncate(qText, qRoom), STATS_QUAKE_STYLE, inner)
  }
  y += 1
  if (y >= maxY) {
    return
  }

  // 4. Top NASA Hazard Row
  const topHazard = findStrongestByCategory(state.events, "hazard")
  const hPrefix = "TOP NASA HAZARD  "
  const hx = text(frame, inner.x, y, hPrefix, LABEL_STYLE, inner)
  const hRoom = Math.max(0, inner.x + inner.columns - hx)
  if (hRoom > 0) {
    const hText = topHazard
      ? `${topHazard.name} · ${topHazard.metricLabel}`
      : "No active NASA EONET hazards"
    text(frame, hx, y, truncate(hText, hRoom), STATS_HAZARD_STYLE, inner)
  }
  y += 1
  if (y >= maxY) {
    return
  }

  // 5. Archive Index & MCP Agent Calls
  const archiveTotal = Math.max(state.logLines.length, state.totalIngested)
  const rowsLeft = maxY - y
  if (rowsLeft >= 3) {
    const aPrefix = "ARCHIVE INDEX    "
    const ax = text(frame, inner.x, y, aPrefix, LABEL_STYLE, inner)
    const aRoom = Math.max(0, inner.x + inner.columns - ax)
    if (aRoom > 0) {
      const aText = `${formatCommas(archiveTotal)} rows · ${state.events.length} active globe targets`
      text(frame, ax, y, truncate(aText, aRoom), STATS_VAL_STYLE, inner)
    }
    y += 1

    if (y < maxY - 1) {
      const mPrefix = "MCP AGENT CALLS  "
      const mx = text(frame, inner.x, y, mPrefix, LABEL_STYLE, inner)
      const mRoom = Math.max(0, inner.x + inner.columns - mx)
      if (mRoom > 0) {
        const mText = `${state.agentActionsCount} · SYNC ${syncTag}`
        text(frame, mx, y, truncate(mText, mRoom), STATS_CYAN_STYLE, inner)
      }
      y += 1
    }
  } else if (rowsLeft >= 2) {
    const combined = `ARCHIVE: ${formatCommas(archiveTotal)} rows · MCP: ${state.agentActionsCount} · SYNC ${syncTag}`
    text(frame, inner.x, y, truncate(combined, inner.columns), STATS_VAL_STYLE, inner)
    y += 1
  }

  // 6. Optional subtle divider before Geomagnetic Storm Meter when tall
  if (maxY - y >= 2) {
    text(frame, inner.x, y, "┄".repeat(inner.columns), RULE_STYLE, inner)
    y += 1
  }

  // 7. Live Geomagnetic Storm Scale Meter (Kp / 9.0)
  if (y < maxY) {
    const meterLabel = inner.columns >= 36 ? "GEOMAG STORM  " : "Kp "
    const meterLabelW = widthOf(meterLabel)
    const rightVal =
      inner.columns >= 44 ? ` Kp ${kpStr}/9.0 ${kpLabel}` : ` ${kpStr}/9`
    const rightW = widthOf(rightVal)
    const meterCols = Math.max(4, inner.columns - meterLabelW - rightW)
    text(frame, inner.x, y, meterLabel, LABEL_STYLE, inner)
    drawMeter(
      frame,
      { x: inner.x + meterLabelW, y, columns: meterCols, rows: 1 },
      clamp01(feeds.kpIndex / 9),
      { style: kpStyle, track: TRACK_STYLE },
    )
    text(frame, inner.x + inner.columns - rightW, y, rightVal, kpStyle, inner)
  }
}

export function drawInspectorPanel(
  frame: Frame,
  rect: Rect,
  state: EarthOpsState,
  actions: EarthOpsActions,
  getActionSource: () => ActionSource = () => "user",
): void {
  if (rect.columns < 10 || rect.rows < 4) {
    return
  }

  paint(frame, rect, BG_PANEL)
  const title =
    rect.columns >= 38
      ? "TARGET LOCK // TELEMETRY INSPECTOR"
      : rect.columns >= 22
        ? "TARGET INSPECTOR"
        : "INSPECTOR"
  const inner = drawBox(frame.cells, rect, {
    border: "rounded",
    title,
    style: frame.styles.style(BORDER_STYLE),
    titleStyle: frame.styles.style(TITLE_STYLE),
  })

  if (inner.columns < 8 || inner.rows < 2) {
    return
  }

  let y = inner.y
  const maxY = inner.y + inner.rows

  // Top row: 3-Tab Inspector Switcher (TELEMETRY / CHART / PLANET)
  const tabItems = inner.columns >= 30 ? FULL_INSPECTOR_TABS : COMPACT_INSPECTOR_TABS
  Tabs.Root(
    frame,
    {
      id: "inspector-tabs",
      label: "Inspector View",
      items: tabItems,
      value: state.inspectorTab,
      onValueChange: (val, details) => {
        if (isInspectorTab(val)) {
          actions.setInspectorTab(val, details.source === "agent" ? "agent" : getActionSource())
        }
      },
    },
    (root) => {
      Tabs.List(root, { x: inner.x, y, columns: inner.columns, rows: 1 }, (list) => {
        const right = list.rect.x + list.rect.columns
        let col = list.rect.x
        const items = list.api.items()
        for (let i = 0; i < items.length; i++) {
          const tab = items[i]
          if (!tab) {
            continue
          }
          const label = tab.label || tab.value
          const w = widthOf(label) + 2
          if (col + w > right) {
            break
          }
          const partItem = {
            value: tab.value,
            label: tab.label,
            disabled: undefined as boolean | undefined,
          }
          Tabs.Item(
            list,
            { x: col, y: list.rect.y, columns: w, rows: 1 },
            (item) => {
              const isOpen = item.api.value() === item.value
              const tabColor = inspectorTabColor(item.value)
              const tabStyle: StyleInput =
                isOpen && item.focusWithin
                  ? { fg: "#071018", bg: tabColor, bold: true }
                  : isOpen
                    ? { fg: tabColor, bg: "#0a1019", bold: true, underline: true }
                    : { fg: "#64748b", bg: "#0a1019" }
              text(item.frame, item.rect.x, item.rect.y, ` ${item.label} `, tabStyle, item.rect)
            },
            partItem,
          )
          col += w
        }

        const hint = "[I] CYCLE"
        const hintW = widthOf(hint)
        if (right - col >= hintW + 2) {
          text(list.frame, right - hintW, list.rect.y, hint, TAB_HINT_STYLE, list.rect)
        }
      })
    },
  )
  y += 1
  if (y >= maxY) {
    return
  }

  if (state.inspectorTab === "stats") {
    drawStatsTab(frame, inner, y, state)
    return
  }

  const target = findSelectedEvent(state)
  if (target === null) {
    text(
      frame,
      inner.x,
      y,
      truncate("No active telemetry target selected.", inner.columns),
      EMPTY_STYLE,
      inner,
    )
    return
  }

  if (state.inspectorTab === "chart") {
    drawChartTab(frame, inner, y, target, state)
    return
  }

  drawTelemetryTab(frame, inner, y, target, state, actions, getActionSource)
}
