import {
  Button,
  center,
  Dialog,
  type Frame,
  paint,
  type Rect,
  type StyleInput,
  text,
  truncate,
  widthOf,
} from "tui"
import {
  type ActionSource,
  CATEGORY_COLOR,
  type EarthOpsState,
  type VisualMode,
} from "../types.ts"

const BG_BAR: StyleInput = { bg: "#0b121c" }
const BG_MODAL: StyleInput = { bg: "#0c121b" }

const BRAND_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0b121c", bold: true }
const BRAND_SUB_STYLE: StyleInput = { fg: "#7dd3fc", bg: "#0b121c" }
const SEP_STYLE: StyleInput = { fg: "#334155", bg: "#0b121c" }
const LOGS_STYLE: StyleInput = { fg: "#cbd5e1", bg: "#0b121c", bold: true }
const CLOCK_STYLE: StyleInput = { fg: "#e2e8f0", bg: "#0b121c", bold: true }
const FPS_STYLE: StyleInput = { fg: "#34d399", bg: "#0b121c", bold: true }

const MODE_OPTICAL: StyleInput = { fg: "#071018", bg: "#22d3ee", bold: true }
const MODE_NIGHT: StyleInput = { fg: "#06140e", bg: "#34d399", bold: true }
const MODE_THERMAL: StyleInput = { fg: "#1a0a05", bg: "#fb923c", bold: true }
const MODE_RADAR: StyleInput = { fg: "#041612", bg: "#2dd4bf", bold: true }

const BADGE_DEMO: StyleInput = { fg: "#0f0a1e", bg: "#a78bfa", bold: true }
const BADGE_MCP: StyleInput = { fg: "#06140e", bg: "#34d399", bold: true }
const BADGE_MCP_ACTIVE: StyleInput = { fg: "#071018", bg: "#22d3ee", bold: true }
const BADGE_THEATER: StyleInput = { fg: "#1a0a05", bg: "#f59e0b", bold: true }
const BADGE_RULER: StyleInput = { fg: "#06140e", bg: "#10b981", bold: true }

const FEED_LIVE_STYLE: StyleInput = { fg: "#34d399", bg: "#0b121c", bold: true }
const FEED_SYNC_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0b121c", bold: true }
const FEED_PARTIAL_STYLE: StyleInput = { fg: "#f59e0b", bg: "#0b121c", bold: true }
const FEED_SIM_STYLE: StyleInput = { fg: "#64748b", bg: "#0b121c" }

const KP_QUIET_STYLE: StyleInput = { fg: "#34d399", bg: "#0b121c" }
const KP_SIM_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0b121c" }
const KP_ACTIVE_STYLE: StyleInput = { fg: "#f59e0b", bg: "#0b121c", bold: true }
const KP_STORM_STYLE: StyleInput = { fg: "#fb923c", bg: "#0b121c", bold: true }
const KP_SEVERE_STYLE: StyleInput = { fg: "#ff4d5a", bg: "#0b121c", bold: true }

const KEY_HINT_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0b121c" }
const LAST_PREFIX_STYLE: StyleInput = { fg: "#64748b", bg: "#0b121c" }
const LAST_AGENT_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0b121c", bold: true }
const LAST_USER_STYLE: StyleInput = { fg: "#f59e0b", bg: "#0b121c", bold: true }
const LAST_SYS_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0b121c" }

const QK_COUNT_STYLE: StyleInput = { fg: CATEGORY_COLOR.quake, bg: "#0b121c", bold: true }
const HAZ_COUNT_STYLE: StyleInput = { fg: CATEGORY_COLOR.hazard, bg: "#0b121c", bold: true }
const FLT_COUNT_STYLE: StyleInput = { fg: CATEGORY_COLOR.flight, bg: "#0b121c", bold: true }
const ORB_COUNT_STYLE: StyleInput = { fg: CATEGORY_COLOR.orbit, bg: "#0b121c", bold: true }
const CBL_COUNT_STYLE: StyleInput = { fg: CATEGORY_COLOR.cable, bg: "#0b121c", bold: true }

const HELP_SECTION: StyleInput = { fg: "#22d3ee", bg: "#0c121b", bold: true }
const HELP_KEY: StyleInput = { fg: "#f59e0b", bg: "#0c121b", bold: true }
const HELP_TEXT: StyleInput = { fg: "#cbd5e1", bg: "#0c121b" }
const HELP_CMD: StyleInput = { fg: "#34d399", bg: "#0c121b", bold: true }
const HELP_MUTED: StyleInput = { fg: "#94a3b8", bg: "#0c121b" }

function pad2(value: number): string {
  const v = Math.max(0, Math.floor(value))
  return v < 10 ? `0${v}` : String(v)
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

function formatUtcClock(utcOffsetSec: number, elapsedMs: number): string {
  const total = Math.floor(utcOffsetSec + elapsedMs / 1000)
  const daySec = ((total % 86400) + 86400) % 86400
  const hours = Math.floor(daySec / 3600)
  const minutes = Math.floor((daySec % 3600) / 60)
  const seconds = daySec % 60
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)} UTC`
}

function modeLabel(mode: VisualMode): string {
  if (mode === "night-ops") {
    return "NIGHT-OPS"
  }
  if (mode === "thermal") {
    return "THERMAL"
  }
  if (mode === "radar") {
    return "RADAR"
  }
  return "OPTICAL"
}

function modeStyle(mode: VisualMode): StyleInput {
  if (mode === "night-ops") {
    return MODE_NIGHT
  }
  if (mode === "thermal") {
    return MODE_THERMAL
  }
  if (mode === "radar") {
    return MODE_RADAR
  }
  return MODE_OPTICAL
}

function sourceTag(source: ActionSource): string {
  if (source === "agent") {
    return "AGENT"
  }
  if (source === "user") {
    return "HUMAN"
  }
  return "SYS"
}

function countCategories(state: EarthOpsState): {
  quakes: number
  hazards: number
  flights: number
  orbits: number
  cables: number
} {
  let quakes = 0
  let hazards = 0
  let flights = 0
  let orbits = 0
  let cables = 0
  for (let i = 0; i < state.events.length; i++) {
    const ev = state.events[i]
    if (!ev) {
      continue
    }
    if (ev.category === "quake") {
      quakes++
    } else if (ev.category === "hazard") {
      hazards++
    } else if (ev.category === "flight") {
      flights++
    } else if (ev.category === "orbit") {
      orbits++
    } else if (ev.category === "cable") {
      cables++
    }
  }
  return { quakes, hazards, flights, orbits, cables }
}

function feedStatusToken(feeds: EarthOpsState["liveFeeds"]): {
  label: string
  style: StyleInput
} {
  if (feeds.status === "syncing") {
    return { label: "◌ SYNC", style: FEED_SYNC_STYLE }
  }
  const total = feeds.feedsTotal > 0 ? feeds.feedsTotal : 5
  const ok = Math.max(0, Math.min(total, feeds.feedsOk))
  if (ok === total) {
    return { label: `● ${ok}/${total} LIVE`, style: FEED_LIVE_STYLE }
  }
  if (ok > 0) {
    return { label: `◐ ${ok}/${total} LIVE`, style: FEED_PARTIAL_STYLE }
  }
  return { label: "○ SIM", style: FEED_SIM_STYLE }
}

function kpBadgeStyle(kpIndex: number, isSimulated: boolean): StyleInput {
  if (kpIndex >= 7) {
    return KP_SEVERE_STYLE
  }
  if (kpIndex >= 5) {
    return KP_STORM_STYLE
  }
  if (kpIndex >= 4) {
    return KP_ACTIVE_STYLE
  }
  return isSimulated ? KP_SIM_STYLE : KP_QUIET_STYLE
}

export function drawTopBar(frame: Frame, rect: Rect, state: EarthOpsState): void {
  if (rect.columns <= 0 || rect.rows <= 0) {
    return
  }
  paint(frame, rect, BG_BAR)

  const y = rect.y
  const rightEdge = rect.x + rect.columns

  // Right segment: live UTC clock + honest measured FPS
  const clockStr = formatUtcClock(state.utcOffsetSec, state.elapsedMs)
  const measured = Math.round(frame.fps)
  const fpsStr = measured > 0 ? `${measured} FPS` : "-- FPS"
  const fpsStyle = measured > 0 ? FPS_STYLE : FEED_SIM_STYLE
  const rightFull = `${clockStr} · ${fpsStr}`
  const rightShort = fpsStr

  let rightWidth = 0
  let rightX = rightEdge
  if (rect.columns >= widthOf(rightFull) + 22) {
    rightWidth = widthOf(rightFull) + 1
    rightX = rightEdge - rightWidth
    let rx = rightX
    rx = text(frame, rx, y, clockStr, CLOCK_STYLE, rect)
    rx = text(frame, rx, y, " · ", SEP_STYLE, rect)
    text(frame, rx, y, fpsStr, fpsStyle, rect)
  } else if (rect.columns >= widthOf(rightShort) + 14) {
    rightWidth = widthOf(rightShort) + 1
    rightX = rightEdge - rightWidth
    text(frame, rightX, y, fpsStr, fpsStyle, rect)
  }

  // Left segment: Brand + mode pill + [DEMO] / [MCP LIVE] + Feed Status & NOAA Kp badge
  const leftLimit = Math.max(rect.x, rightX - 1)
  const leftRect: Rect = {
    x: rect.x,
    y,
    columns: Math.max(0, leftLimit - rect.x),
    rows: 1,
  }

  let lx = rect.x + 1
  if (rect.columns >= 126) {
    lx = text(frame, lx, y, "EARTH-OPS", BRAND_STYLE, leftRect)
    lx = text(frame, lx, y, " // GLOBAL TELEMETRY", BRAND_SUB_STYLE, leftRect)
  } else {
    lx = text(frame, lx, y, "EARTH-OPS", BRAND_STYLE, leftRect)
  }

  const pill = ` ${modeLabel(state.visualMode)} `
  if (lx + widthOf(pill) + 1 < leftLimit) {
    lx += 1
    lx = text(frame, lx, y, pill, modeStyle(state.visualMode), leftRect)
  }

  const badge = state.demoMode ? "[DEMO]" : "[MCP LIVE]"
  const badgeStyle = state.demoMode
    ? BADGE_DEMO
    : state.agentActionsCount > 0
      ? BADGE_MCP_ACTIVE
      : BADGE_MCP
  if (lx + widthOf(badge) + 1 < leftLimit) {
    lx += 1
    lx = text(frame, lx, y, badge, badgeStyle, leftRect)
  }

  if (state.theaterMode) {
    const theaterBadge = "[THEATER]"
    if (lx + widthOf(theaterBadge) + 1 < leftLimit) {
      lx += 1
      lx = text(frame, lx, y, theaterBadge, BADGE_THEATER, leftRect)
    }
  }

  if (state.pinnedEventId !== null) {
    const rulerBadge = "[RULER A↔B]"
    if (lx + widthOf(rulerBadge) + 1 < leftLimit) {
      lx += 1
      lx = text(frame, lx, y, rulerBadge, BADGE_RULER, leftRect)
    }
  }

  const feeds = state.liveFeeds
  const statusInfo = feedStatusToken(feeds)
  if (lx + widthOf(statusInfo.label) + 1 < leftLimit) {
    lx += 1
    lx = text(frame, lx, y, statusInfo.label, statusInfo.style, leftRect)
  }

  const kpNum = feeds.kpIndex.toFixed(1)
  const kpFull =
    feeds.noaaLive || feeds.status === "live" || feeds.status === "partial"
      ? `Kp ${kpNum} ${feeds.kpLabel || "QUIET"}`
      : `Kp ${kpNum}`
  const kpShort = `Kp ${kpNum}`
  const kpStyle = kpBadgeStyle(feeds.kpIndex, !feeds.noaaLive)
  if (feeds.status !== "syncing") {
    if (lx + widthOf(kpFull) + 1 < leftLimit) {
      lx += 1
      lx = text(frame, lx, y, kpFull, kpStyle, leftRect)
    } else if (lx + widthOf(kpShort) + 1 < leftLimit) {
      lx += 1
      lx = text(frame, lx, y, kpShort, kpStyle, leftRect)
    }
  }

  // Center segment: live entity counters
  const centerStart = lx + 2
  const centerAvail = rightX - 2 - centerStart
  if (centerAvail >= 24) {
    const counts = countCategories(state)
    const logTotal = Math.max(state.logLines.length, state.totalIngested)
    const qkStr = `${counts.quakes} QK`
    const hazStr = `${counts.hazards} HAZ`
    const fltStr = `${counts.flights} FLT`
    const orbStr = `${counts.orbits} ORB`
    const cblStr = `${counts.cables} CBL`
    const logsStr = `${formatCommas(logTotal)}+ LOGS`

    const fullStr = `${qkStr} · ${hazStr} · ${fltStr} · ${orbStr} · ${cblStr} · ${logsStr}`
    const fullW = widthOf(fullStr)
    const compactStr = `${qkStr} · ${hazStr} · ${fltStr} · ${orbStr} · ${cblStr}`
    const compactW = widthOf(compactStr)
    const miniStr = `${qkStr} · ${hazStr} · ${fltStr} · ${orbStr}`
    const miniW = widthOf(miniStr)

    const centerRect: Rect = {
      x: centerStart,
      y,
      columns: centerAvail,
      rows: 1,
    }

    if (fullW <= centerAvail) {
      let cx = centerStart + Math.floor((centerAvail - fullW) / 2)
      cx = text(frame, cx, y, qkStr, QK_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      cx = text(frame, cx, y, hazStr, HAZ_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      cx = text(frame, cx, y, fltStr, FLT_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      cx = text(frame, cx, y, orbStr, ORB_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      cx = text(frame, cx, y, cblStr, CBL_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      text(frame, cx, y, logsStr, LOGS_STYLE, centerRect)
    } else if (compactW <= centerAvail) {
      let cx = centerStart + Math.floor((centerAvail - compactW) / 2)
      cx = text(frame, cx, y, qkStr, QK_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      cx = text(frame, cx, y, hazStr, HAZ_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      cx = text(frame, cx, y, fltStr, FLT_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      cx = text(frame, cx, y, orbStr, ORB_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      text(frame, cx, y, cblStr, CBL_COUNT_STYLE, centerRect)
    } else if (miniW <= centerAvail) {
      let cx = centerStart + Math.floor((centerAvail - miniW) / 2)
      cx = text(frame, cx, y, qkStr, QK_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      cx = text(frame, cx, y, hazStr, HAZ_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      cx = text(frame, cx, y, fltStr, FLT_COUNT_STYLE, centerRect)
      cx = text(frame, cx, y, " · ", SEP_STYLE, centerRect)
      text(frame, cx, y, orbStr, ORB_COUNT_STYLE, centerRect)
    }
  }
}

export function drawBottomBar(frame: Frame, rect: Rect, state: EarthOpsState): void {
  if (rect.columns <= 0 || rect.rows <= 0) {
    return
  }
  paint(frame, rect, BG_BAR)

  const y = rect.y
  const rightEdge = rect.x + rect.columns

  const lastBody = state.lastActionLabel
    ? `[${sourceTag(state.lastActionSource)}] ${state.lastActionLabel}`
    : "STANDBY"
  const lastPrefix = "LAST: "
  const lastStyle =
    state.lastActionSource === "agent"
      ? LAST_AGENT_STYLE
      : state.lastActionSource === "user"
        ? LAST_USER_STYLE
        : LAST_SYS_STYLE

  const maxRightCols = Math.max(0, Math.floor(rect.columns * 0.44))
  let rightX = rightEdge
  if (maxRightCols >= 14) {
    const bodyBudget = Math.max(4, maxRightCols - widthOf(lastPrefix) - 1)
    const shownBody = truncate(lastBody, bodyBudget)
    const totalRightW = widthOf(lastPrefix) + widthOf(shownBody) + 1
    rightX = rightEdge - totalRightW
    const rx = text(frame, rightX, y, lastPrefix, LAST_PREFIX_STYLE, rect)
    text(frame, rx, y, shownBody, lastStyle, rect)
  }

  const fullKeys =
    "[X] Ruler · [I] Chart · [F] Theater · [Ctrl+K] Palette · [V] Optics · [P] HD/Blk · [U] Sync · [D] Demo · [H] Help · [Q] Quit"
  const medKeys =
    "[X] Ruler · [I] Chart · [F] Theater · [Ctrl+K] Palette · [V] Optics · [U] Sync · [H] Help · [Q] Quit"
  const shortKeys = "[X] Ruler · [I] Chart · [F] Theater · [Ctrl+K] Palette"
  const tinyKeys = "[X] Ruler · [I] Chart · [Ctrl+K] · [H] Help"

  const leftAvail = Math.max(0, rightX - rect.x - 2)
  if (leftAvail > 0) {
    const chosen =
      widthOf(fullKeys) <= leftAvail
        ? fullKeys
        : widthOf(medKeys) <= leftAvail
          ? medKeys
          : widthOf(shortKeys) <= leftAvail
            ? shortKeys
            : widthOf(tinyKeys) <= leftAvail
              ? tinyKeys
              : truncate(tinyKeys, leftAvail)
    text(frame, rect.x + 1, y, chosen, KEY_HINT_STYLE, {
      x: rect.x,
      y,
      columns: Math.max(0, rightX - rect.x - 1),
      rows: 1,
    })
  }
}

export function drawHelpOverlay(frame: Frame, rect: Rect, onClose: () => void): void {
  if (rect.columns < 16 || rect.rows < 10) {
    return
  }

  const modalW = Math.min(84, Math.max(24, rect.columns - 4))
  const modalH = Math.min(32, Math.max(12, rect.rows - 2))
  const modalRect = center(rect, modalW, modalH)

  const keybindings: readonly { key: string; desc: string }[] = [
    { key: "Ctrl+K", desc: "Open fuzzy Command Palette (targets, ADS-B, ruler, chart, optics)" },
    { key: "X", desc: "3D Geodesic Ruler: pin Target A ↔ B (distance, flight time, fiber ms)" },
    { key: "I", desc: "Cycle Inspector view: Telemetry / Live Braille Chart / Planet Stats" },
    { key: "F", desc: "Toggle Full-Screen Orbital Theater (spring-animated globe)" },
    { key: "Tab / Shift+Tab", desc: "Cycle focus across Telemetry, Inspector, Search & Orbital Deck" },
    { key: "Arrows / Drag", desc: "Orbit & spin the 3D globe · +/- / Wheel to zoom" },
    { key: "V / Space", desc: "Cycle optical shader · Toggle planetary auto-rotation" },
    { key: "1–5 / P", desc: "Toggle layers (Quakes..Hazards) · HD RGBA vs half-block [P]" },
    { key: "L / A / [ ]", desc: "Labels [L] · Polar aurora [A] · Solar terminator -1h/+1h" },
    { key: "U", desc: "Sync all 5 live feeds: USGS · NASA EONET · adsb.lol ADS-B · ISS · NOAA Kp" },
    { key: "D / H / Q", desc: "Demo tour [D] · Help overlay [H/?] · Quit [Q/Esc]" },
  ]

  Dialog.Root(
    frame,
    {
      id: "help-dialog",
      open: true,
      title: " EARTH-OPS // COMMANDS & MCP INTEGRATION ",
      style: { fg: "#22d3ee", bg: "#0c121b" },
      onOpenChange: (open) => {
        if (!open) {
          onClose()
        }
      },
      keys: (key) => {
        if (
          key.name === "char" &&
          (key.text === "h" || key.text === "H" || key.text === "?") &&
          !key.ctrl &&
          !key.alt
        ) {
          onClose()
          return true
        }
        return false
      },
    },
    (root) => {
      Dialog.Content(root, modalRect, (content) => {
        const inner = content.rect
        if (inner.columns < 8 || inner.rows < 6) {
          return
        }
        paint(frame, inner, BG_MODAL)

        let y = inner.y
        const maxY = inner.y + inner.rows
        const closeRowY = maxY - 1

        text(frame, inner.x, y, "KEYBINDINGS & MOUSE CONTROLS", HELP_SECTION, inner)
        y += 1

        const keyCol = Math.min(18, Math.max(10, Math.floor(inner.columns * 0.28)))
        for (const item of keybindings) {
          if (y >= closeRowY - 1) {
            break
          }
          text(
            frame,
            inner.x + 1,
            y,
            truncate(item.key, keyCol - 1).padEnd(keyCol - 1, " "),
            HELP_KEY,
            inner,
          )
          const descX = inner.x + keyCol + 1
          const descBudget = Math.max(0, inner.x + inner.columns - descX)
          if (descBudget > 0) {
            text(frame, descX, y, truncate(item.desc, descBudget), HELP_TEXT, inner)
          }
          y += 1
        }

        if (y + 2 < closeRowY) {
          y += 1
          text(frame, inner.x, y, "VISUAL MODES, LIVE FEEDS & CLI FLAGS", HELP_SECTION, inner)
          y += 1
          if (y < closeRowY - 1) {
            text(
              frame,
              inner.x + 1,
              y,
              truncate(
                "OPTICAL (day) · NIGHT-OPS (lights) · THERMAL (IR) · RADAR (sweep)",
                inner.columns - 1,
              ),
              HELP_MUTED,
              inner,
            )
            y += 1
          }
          if (y < closeRowY - 1) {
            text(
              frame,
              inner.x + 1,
              y,
              truncate(
                "5 live feeds on by default (USGS · NASA EONET · adsb.lol ADS-B · ISS · NOAA Kp) · --offline for sim",
                inner.columns - 1,
              ),
              HELP_MUTED,
              inner,
            )
            y += 1
          }
        }

        if (y + 3 <= closeRowY) {
          y += 1
          text(frame, inner.x, y, "MCP AGENT INTEGRATION", HELP_SECTION, inner)
          y += 1
          if (y < closeRowY) {
            text(
              frame,
              inner.x + 1,
              y,
              truncate("fx mcp add earth-ops -- ./earth-ops mcp", inner.columns - 1),
              HELP_CMD,
              inner,
            )
            y += 1
          }
          if (y < closeRowY) {
            text(
              frame,
              inner.x + 1,
              y,
              truncate("claude mcp add earth-ops -- ./earth-ops mcp", inner.columns - 1),
              HELP_CMD,
              inner,
            )
          }
        }

        const btnW = Math.min(16, inner.columns)
        const bx = inner.x + Math.floor((inner.columns - btnW) / 2)
        Button.Root(
          frame,
          {
            id: "close-help",
            label: "Close Help",
            autoFocus: true,
            style: { fg: "#0c121b", bg: "#22d3ee", bold: true },
            onPress: () => {
              onClose()
            },
          },
          (b) => {
            Button.Content(b, { x: bx, y: closeRowY, columns: btnW, rows: 1 })
          },
        )
      })
    },
  )
}
