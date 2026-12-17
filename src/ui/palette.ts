import {
  center,
  createFilter,
  Dialog,
  drawMatches,
  type Frame,
  Input,
  Listbox,
  type ListboxItem,
  matchesShortcut,
  paint,
  type Rect,
  scrollIntoView,
  type StyleInput,
  text,
  truncate,
  widthOf,
} from "tui"
import {
  type ActionSource,
  CATEGORY_BADGE,
  CATEGORY_COLOR,
  type EarthOpsActions,
  type EarthOpsState,
  type EventCategory,
  type GlobeEvent,
} from "../types.ts"

const SCRIM_DIM_STYLE: StyleInput = { fg: "#2a3a4d", bg: "#04080e", dim: true }
const BG_BACKDROP: StyleInput = { bg: "#04080e" }
const BG_MODAL: StyleInput = { bg: "#0c121b" }
const BG_INPUT: StyleInput = { bg: "#111b2a" }
const BG_ROW: StyleInput = { bg: "#0c121b" }
const BG_HIGHLIGHT: StyleInput = { bg: "#172a42" }
const BG_PREVIEW: StyleInput = { bg: "#0f1928" }

const BORDER_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0c121b" }
const PROMPT_STYLE: StyleInput = { fg: "#22d3ee", bg: "#111b2a", bold: true }
const INPUT_STYLE: StyleInput = { fg: "#f8fafc", bg: "#111b2a" }
const COUNT_STYLE: StyleInput = { fg: "#34d399", bg: "#111b2a", bold: true }
const RULE_STYLE: StyleInput = { fg: "#1e2e40", bg: "#0c121b" }
const EMPTY_STYLE: StyleInput = { fg: "#64748b", bg: "#0c121b" }
const FOOTER_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0c121b" }

const PREVIEW_NAME_STYLE: StyleInput = { fg: "#f8fafc", bg: "#0f1928", bold: true }
const PREVIEW_COORD_STYLE: StyleInput = { fg: "#e2e8f0", bg: "#0f1928", bold: true }
const PREVIEW_META_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0f1928" }
const PREVIEW_CMD_DETAIL: StyleInput = { fg: "#67e8f9", bg: "#0f1928", bold: true }
const PREVIEW_BADGE_LIVE: StyleInput = { fg: "#06140e", bg: "#10b981", bold: true }
const PREVIEW_BADGE_NASA: StyleInput = { fg: "#1a0a05", bg: "#fb923c", bold: true }
const PREVIEW_BADGE_ADSB: StyleInput = { fg: "#1a1004", bg: "#ffd147", bold: true }
const PREVIEW_BADGE_CMD: StyleInput = { fg: "#071018", bg: "#22d3ee", bold: true }
const PREVIEW_BADGE_SIM: StyleInput = { fg: "#94a3b8", bg: "#1e293b", bold: true }

const CMD_BADGE_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0c121b", bold: true }
const CMD_BADGE_HI: StyleInput = { fg: "#67e8f9", bg: "#172a42", bold: true }
const ROW_TEXT_STYLE: StyleInput = { fg: "#cbd5e1", bg: "#0c121b" }
const ROW_TEXT_HI: StyleInput = { fg: "#f8fafc", bg: "#172a42", bold: true }
const ROW_SUB_STYLE: StyleInput = { fg: "#64748b", bg: "#0c121b" }
const ROW_SUB_HI: StyleInput = { fg: "#94a3b8", bg: "#172a42" }
const MARKER_HI: StyleInput = { fg: "#22d3ee", bg: "#172a42", bold: true }
const MATCH_STYLE: StyleInput = { fg: "#071018", bg: "#ffd147", bold: true }

interface PaletteEntry {
  value: string
  label: string
  badge: string
  body: string
  detail: string
  searchText: string
  isCommand: boolean
  category: EventCategory | null
  event: GlobeEvent | null
}

interface CommandSpec {
  value: string
  label: string
  body: string
  detail: string
  keywords: string
}

const CORE_COMMANDS: readonly CommandSpec[] = [
  {
    value: "cmd:biggest-quake",
    label: "[CMD] Lock Largest Earthquake (USGS Live)",
    body: "Lock Largest Earthquake (USGS Live)",
    detail: "SEISMIC",
    keywords: "quake earthquake seismic usgs largest lock magnitude",
  },
  {
    value: "cmd:top-hazard",
    label: "[CMD] Lock Top NASA Hazard (Cyclone / Volcano)",
    body: "Lock Top NASA Hazard (Cyclone / Volcano)",
    detail: "EONET",
    keywords: "hazard nasa eonet cyclone volcano wildfire storm lock",
  },
  {
    value: "cmd:track-iss",
    label: "[CMD] Track Live ISS (ZARYA) + Radio Footprint",
    body: "Track Live ISS (ZARYA) + Radio Footprint",
    detail: "ORBIT",
    keywords: "iss zarya satellite orbit track radio footprint live",
  },
  {
    value: "cmd:live-adsb",
    label: "[CMD] Lock Live Military/Gov ADS-B Aircraft",
    body: "Lock Live Military/Gov ADS-B Aircraft",
    detail: "ADS-B",
    keywords: "adsb ads-b military gov aircraft flight squawk transponder live",
  },
  {
    value: "cmd:pin-ruler",
    label: "[CMD] Pin Target A for 3D Geodesic Ruler [X]",
    body: "Pin Target A for 3D Geodesic Ruler [X]",
    detail: "[X]",
    keywords: "pin ruler geodesic distance measure target great circle flight latency",
  },
  {
    value: "cmd:clear-ruler",
    label: "[CMD] Clear 3D Geodesic Ruler",
    body: "Clear 3D Geodesic Ruler",
    detail: "RULER",
    keywords: "clear unpin ruler geodesic distance reset measure",
  },
  {
    value: "cmd:tab-chart",
    label: "[CMD] Inspector → Live Braille Chart [I]",
    body: "Inspector → Live Braille Chart [I]",
    detail: "[I]",
    keywords: "inspector chart braille graph noaa kp waveform plot signal",
  },
  {
    value: "cmd:tab-stats",
    label: "[CMD] Inspector → Planetary Stats",
    body: "Inspector → Planetary Stats",
    detail: "PLANET",
    keywords: "inspector stats planet planetary overview feeds storm archive mcp",
  },
  {
    value: "cmd:tab-telemetry",
    label: "[CMD] Inspector → Target Telemetry",
    body: "Inspector → Target Telemetry",
    detail: "TELEM",
    keywords: "inspector telemetry target details nearby sparkline meter",
  },
  {
    value: "cmd:theater",
    label: "[CMD] Toggle Full-Screen Orbital Theater [F]",
    body: "Toggle Full-Screen Orbital Theater [F]",
    detail: "[F]",
    keywords: "theater fullscreen full screen orbital focus expand collapse",
  },
  {
    value: "cmd:mode-optical",
    label: "[CMD] Optics → OPTICAL HD (Blue/Black Marble)",
    body: "Optics → OPTICAL HD (Blue/Black Marble)",
    detail: "OPTICS",
    keywords: "optical mode optics blue black marble hd daylight",
  },
  {
    value: "cmd:mode-night",
    label: "[CMD] Optics → NIGHT-OPS (Glowing Coastlines)",
    body: "Optics → NIGHT-OPS (Glowing Coastlines)",
    detail: "OPTICS",
    keywords: "night night-ops mode optics glowing coastlines city lights",
  },
  {
    value: "cmd:mode-thermal",
    label: "[CMD] Optics → THERMAL IR (Satellite False-Color)",
    body: "Optics → THERMAL IR (Satellite False-Color)",
    detail: "OPTICS",
    keywords: "thermal ir infrared mode optics false color heat satellite",
  },
  {
    value: "cmd:mode-radar",
    label: "[CMD] Optics → ORBITAL RADAR (Phosphor Sweep)",
    body: "Optics → ORBITAL RADAR (Phosphor Sweep)",
    detail: "OPTICS",
    keywords: "radar mode optics phosphor sweep tactical green",
  },
  {
    value: "cmd:sync",
    label: "[CMD] Sync All 5 Live Feeds (USGS · NASA · ADS-B · ISS · NOAA)",
    body: "Sync All 5 Live Feeds (USGS · NASA · ADS-B · ISS · NOAA)",
    detail: "[U]",
    keywords: "sync refresh live feeds usgs nasa eonet adsb aircraft iss noaa kp",
  },
  {
    value: "cmd:aurora",
    label: "[CMD] Toggle 3D Polar Aurora Borealis",
    body: "Toggle 3D Polar Aurora Borealis",
    detail: "[A]",
    keywords: "aurora borealis polar oval geomagnetic kp toggle",
  },
  {
    value: "cmd:solar-plus",
    label: "[CMD] Scrub Solar Terminator +4h",
    body: "Scrub Solar Terminator +4h",
    detail: "+4H UTC",
    keywords: "solar sun terminator time utc +4h scrub daylight night",
  },
  {
    value: "cmd:reset",
    label: "[CMD] Reset Orbital View",
    body: "Reset Orbital View",
    detail: "[R]",
    keywords: "reset view orbit camera home default auto-spin",
  },
]

export interface CommandPalette {
  draw: (
    frame: Frame,
    rect: Rect,
    state: EarthOpsState,
    actions: EarthOpsActions,
    getActionSource: () => ActionSource,
  ) => void
}

function buildEventBody(ev: GlobeEvent): string {
  if (ev.category === "orbit") {
    return `${ev.name} (${Math.round(ev.altKm)}km)`
  }
  if (ev.name.includes(ev.code)) {
    return `${ev.name} · ${ev.region}`
  }
  return `${ev.code} ${ev.name} · ${ev.region}`
}

function computeCatalogSignature(events: readonly GlobeEvent[]): string {
  let sig = String(events.length)
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]
    if (!ev) {
      continue
    }
    sig += `|${ev.id}:${ev.name}:${ev.metricLabel}`
  }
  return sig
}

function buildCatalog(events: readonly GlobeEvent[]): {
  entries: PaletteEntry[]
  lines: string[]
} {
  const entries: PaletteEntry[] = []
  const lines: string[] = []

  for (let i = 0; i < CORE_COMMANDS.length; i++) {
    const cmd = CORE_COMMANDS[i]!
    const searchText = `${cmd.label} ${cmd.keywords}`
    entries.push({
      value: cmd.value,
      label: cmd.label,
      badge: "[CMD] ",
      body: cmd.body,
      detail: cmd.detail,
      searchText,
      isCommand: true,
      category: null,
      event: null,
    })
    lines.push(searchText)
  }

  for (let i = 0; i < events.length; i++) {
    const ev = events[i]
    if (!ev) {
      continue
    }
    const badgeName = CATEGORY_BADGE[ev.category]
    const body = buildEventBody(ev)
    const label = `[${badgeName}] ${body}`
    const searchText = `${label} ${ev.code} ${ev.metricLabel} ${ev.detail} ${ev.destCode ?? ""}`
    entries.push({
      value: ev.id,
      label,
      badge: `[${badgeName}] `,
      body,
      detail: ev.metricLabel,
      searchText,
      isCommand: false,
      category: ev.category,
      event: ev,
    })
    lines.push(searchText)
  }

  return { entries, lines }
}

function executePaletteValue(
  value: string,
  state: EarthOpsState,
  actions: EarthOpsActions,
  source: ActionSource,
): void {
  actions.setPaletteOpen(false, source)
  actions.setPaletteQuery("")

  switch (value) {
    case "cmd:biggest-quake":
      actions.lockLargestQuake(source)
      return
    case "cmd:top-hazard":
      actions.lockTopHazard(source)
      return
    case "cmd:track-iss":
      actions.trackIss(source)
      return
    case "cmd:live-adsb":
      actions.lockLiveAdsb(source)
      return
    case "cmd:pin-ruler":
      actions.pinReferenceEvent(state.selectedEventId, source)
      return
    case "cmd:clear-ruler":
      actions.pinReferenceEvent(null, source)
      return
    case "cmd:tab-chart":
      actions.setInspectorTab("chart", source)
      return
    case "cmd:tab-stats":
      actions.setInspectorTab("stats", source)
      return
    case "cmd:tab-telemetry":
      actions.setInspectorTab("telemetry", source)
      return
    case "cmd:theater":
      actions.toggleTheaterMode(source)
      return
    case "cmd:mode-optical":
      actions.setVisualMode("optical", source)
      return
    case "cmd:mode-night":
      actions.setVisualMode("night-ops", source)
      return
    case "cmd:mode-thermal":
      actions.setVisualMode("thermal", source)
      return
    case "cmd:mode-radar":
      actions.setVisualMode("radar", source)
      return
    case "cmd:sync":
      actions.requestLiveSync(source)
      return
    case "cmd:aurora":
      actions.toggleLayer("aurora", !state.layers.aurora, source)
      return
    case "cmd:solar-plus": {
      const next = state.solarOffsetHours + 4
      actions.setSolarOffsetHours(next > 12 ? next - 24 : next, source)
      return
    }
    case "cmd:reset":
      actions.resetView(source)
      return
    default:
      actions.selectEvent(value, source, true)
  }
}

function formatPreviewCoords(lat: number, lon: number): string {
  const latDir = lat >= 0 ? "N" : "S"
  const lonDir = lon >= 0 ? "E" : "W"
  return `${Math.abs(lat).toFixed(1)}°${latDir} ${Math.abs(lon).toFixed(1)}°${lonDir}`
}

function formatPreviewAlt(altKm: number): string {
  if (altKm <= 0.05) {
    return "SURFACE"
  }
  if (altKm < 30) {
    return `${altKm.toFixed(1)}km`
  }
  return `${Math.round(altKm)}km`
}

function dimDashboardScrim(frame: Frame, rect: Rect): void {
  const cells = frame.cells
  const scrimStyle = frame.styles.style(SCRIM_DIM_STYLE)
  const x0 = Math.max(0, rect.x)
  const y0 = Math.max(0, rect.y)
  const x1 = Math.min(cells.columns, rect.x + rect.columns)
  const y1 = Math.min(cells.rows, rect.y + rect.rows)
  const stride = cells.columns
  for (let row = y0; row < y1; row++) {
    const rowBase = row * stride
    for (let col = x0; col < x1; col++) {
      const idx = rowBase + col
      const code = cells.chars[idx] ?? 0
      // Preserve kitty graphics protocol placeholder cells (stored as clusters)
      if (code >= 0x80000000) {
        continue
      }
      cells.styles[idx] = scrimStyle
    }
  }
}

function drawTargetPreview(
  frame: Frame,
  rect: Rect,
  entry: PaletteEntry | null,
  trimmedQuery: string,
  state: EarthOpsState,
): void {
  if (rect.columns < 8 || rect.rows <= 0) {
    return
  }
  paint(frame, rect, BG_PREVIEW)
  const y0 = rect.y
  const y1 = rect.y + 1
  const rightEdge = rect.x + rect.columns

  if (entry === null) {
    const line1 =
      trimmedQuery.length > 0
        ? `No matching target or command for "${trimmedQuery}"`
        : "No commands or targets indexed."
    text(frame, rect.x + 1, y0, truncate(line1, Math.max(0, rect.columns - 2)), PREVIEW_META_STYLE, rect)
    if (rect.rows >= 2) {
      text(
        frame,
        rect.x + 1,
        y1,
        truncate("Try: quake, cyclone, ISS, thermal, theater, ruler, or sync", Math.max(0, rect.columns - 2)),
        PREVIEW_META_STYLE,
        rect,
      )
    }
    return
  }

  if (entry.isCommand || entry.event === null) {
    const badge = "[COMMAND]"
    let rx = text(frame, rect.x + 1, y0, badge, PREVIEW_BADGE_CMD, rect)
    rx = text(frame, rx, y0, " ", BG_PREVIEW, rect)
    const detailStr = entry.detail.length > 0 ? ` ${entry.detail}` : ""
    const detailW = widthOf(detailStr)
    const reserve = detailW > 0 && rightEdge - rx > detailW + 8 ? detailW + 1 : 0
    const titleRoom = Math.max(0, rightEdge - 1 - rx - reserve)
    if (titleRoom > 0) {
      text(frame, rx, y0, truncate(entry.body, titleRoom), PREVIEW_NAME_STYLE, rect)
    }
    if (reserve > 0) {
      text(frame, rightEdge - 1 - detailW, y0, detailStr, PREVIEW_CMD_DETAIL, rect)
    }
    if (rect.rows >= 2) {
      const orbitStr = `${formatPreviewCoords(state.liveLat, state.liveLon)} · ${state.liveZoom.toFixed(2)}x`
      const line2 = `ORBIT ${orbitStr} · Enter to execute command`
      text(frame, rect.x + 1, y1, truncate(line2, Math.max(0, rect.columns - 2)), PREVIEW_META_STYLE, rect)
    }
    return
  }

  const ev = entry.event
  const isLiveAdsb =
    ev.liveSource === true &&
    (ev.category === "flight" ||
      ev.aircraftType !== undefined ||
      ev.squawk !== undefined)
  const isLiveNasa = ev.liveSource === true && ev.category === "hazard"

  let srcBadge = "[SIM]"
  let srcBadgeStyle = PREVIEW_BADGE_SIM
  if (isLiveAdsb) {
    srcBadge = "[ADS-B LIVE]"
    srcBadgeStyle = PREVIEW_BADGE_ADSB
  } else if (isLiveNasa) {
    srcBadge = "[NASA LIVE]"
    srcBadgeStyle = PREVIEW_BADGE_NASA
  } else if (ev.liveSource === true) {
    srcBadge = "[LIVE]"
    srcBadgeStyle = PREVIEW_BADGE_LIVE
  }

  const metricStyle: StyleInput = {
    fg: CATEGORY_COLOR[ev.category],
    bg: "#0f1928",
    bold: true,
  }

  // Preview Row 1: [SOURCE BADGE] Name · Region     Metric
  let rx = text(frame, rect.x + 1, y0, srcBadge, srcBadgeStyle, rect)
  rx = text(frame, rx, y0, " ", BG_PREVIEW, rect)
  const metricStr = ev.metricLabel
  const metricW = widthOf(metricStr)
  const reserve = metricW > 0 && rightEdge - 1 - rx > metricW + 8 ? metricW + 2 : 0
  const nameRoom = Math.max(0, rightEdge - 1 - rx - reserve)
  if (nameRoom > 0) {
    const titleText = `${ev.name} · ${ev.region}`
    text(frame, rx, y0, truncate(titleText, nameRoom), PREVIEW_NAME_STYLE, rect)
  }
  if (reserve > 0) {
    text(frame, rightEdge - 1 - metricW, y0, metricStr, metricStyle, rect)
  }

  // Preview Row 2: Exact coordinates · Altitude · Detail
  if (rect.rows >= 2) {
    const coordText = formatPreviewCoords(ev.lat, ev.lon)
    const cx = text(frame, rect.x + 1, y1, coordText, PREVIEW_COORD_STYLE, rect)
    const restRoom = Math.max(0, rightEdge - 1 - cx)
    if (restRoom > 2) {
      const restText = ` · ALT ${formatPreviewAlt(ev.altKm)} · ${ev.detail}`
      text(frame, cx, y1, truncate(restText, restRoom), PREVIEW_META_STYLE, rect)
    }
  }
}

export function createCommandPalette(): CommandPalette {
  let filter = createFilter()
  let lastSig = ""
  let cachedEntries: PaletteEntry[] = []
  let cachedLines: string[] = []
  let highlightedValue = ""

  function draw(
    frame: Frame,
    rect: Rect,
    state: EarthOpsState,
    actions: EarthOpsActions,
    getActionSource: () => ActionSource,
  ): void {
    if (rect.columns < 18 || rect.rows < 8) {
      return
    }

    const sig = computeCatalogSignature(state.events)
    if (sig !== lastSig) {
      lastSig = sig
      const built = buildCatalog(state.events)
      cachedEntries = built.entries
      cachedLines = built.lines
      filter = createFilter()
    }

    const trimmedQuery = state.paletteQuery.trim()
    filter.update(cachedLines, trimmedQuery, 8)
    if (!filter.done) {
      frame.animate()
    }

    const matchedEntries: PaletteEntry[] = []
    const entryByValue = new Map<string, PaletteEntry>()
    const listItems: ListboxItem[] = []
    for (let i = 0; i < filter.count; i++) {
      const idx = filter.at(i)
      const entry = cachedEntries[idx]
      if (!entry) {
        continue
      }
      matchedEntries.push(entry)
      entryByValue.set(entry.value, entry)
      listItems.push({ value: entry.value, label: entry.label })
    }

    if (matchedEntries.length === 0) {
      highlightedValue = ""
    } else if (!entryByValue.has(highlightedValue)) {
      highlightedValue = matchedEntries[0]!.value
    }

    function moveHighlight(delta: number): void {
      const total = matchedEntries.length
      if (total === 0) {
        return
      }
      let curIdx = 0
      for (let i = 0; i < total; i++) {
        if (matchedEntries[i]!.value === highlightedValue) {
          curIdx = i
          break
        }
      }
      const nextIdx = ((curIdx + delta) % total + total) % total
      highlightedValue = matchedEntries[nextIdx]!.value
    }

    // Dim the entire underlying dashboard so the Spotlight modal commands 100% focus
    dimDashboardScrim(frame, rect)

    // Compact Spotlight geometry: 6-row result list + 2-row live target preview footer
    const modalW = Math.min(82, Math.max(24, rect.columns - 6))
    const modalH = Math.min(14, Math.max(8, rect.rows - 4))
    const modalRect = center(rect, modalW, modalH)

    // Generous dark obsidian scrim margin around the centered modal
    const backdropX = Math.max(rect.x, modalRect.x - 2)
    const backdropY = Math.max(rect.y, modalRect.y - 1)
    const backdropRight = Math.min(rect.x + rect.columns, modalRect.x + modalRect.columns + 2)
    const backdropBottom = Math.min(rect.y + rect.rows, modalRect.y + modalRect.rows + 1)
    const backdropRect: Rect = {
      x: backdropX,
      y: backdropY,
      columns: Math.max(0, backdropRight - backdropX),
      rows: Math.max(0, backdropBottom - backdropY),
    }
    if (backdropRect.columns > 0 && backdropRect.rows > 0) {
      paint(frame, backdropRect, BG_BACKDROP)
    }

    Dialog.Root(
      frame,
      {
        id: "cmd-palette",
        open: true,
        title: " ⌘K COMMAND PALETTE // TARGETS & OPTICS ",
        style: BORDER_STYLE,
        onOpenChange: (open, details) => {
          if (!open) {
            actions.setPaletteOpen(
              false,
              details.source === "agent" ? "agent" : getActionSource(),
            )
            actions.setPaletteQuery("")
          }
        },
        keys: (key) => {
          if (matchesShortcut(key, "ctrl+k")) {
            actions.setPaletteOpen(false, "user")
            actions.setPaletteQuery("")
            return true
          }
          const inInput =
            frame.focused === "palette-input" ||
            frame.focused.startsWith("palette-input/")
          if (inInput) {
            if (key.name === "down") {
              moveHighlight(1)
              return true
            }
            if (key.name === "up") {
              moveHighlight(-1)
              return true
            }
            if (key.name === "pagedown") {
              moveHighlight(6)
              return true
            }
            if (key.name === "pageup") {
              moveHighlight(-6)
              return true
            }
          }
          return false
        },
      },
      (root) => {
        Dialog.Content(root, modalRect, (content) => {
          const inner = content.rect
          if (inner.columns < 10 || inner.rows < 4) {
            return
          }
          paint(frame, inner, BG_MODAL)

          let y = inner.y
          const maxY = inner.y + inner.rows

          // 1. Search Input row
          const inputRowRect: Rect = { x: inner.x, y, columns: inner.columns, rows: 1 }
          paint(frame, inputRowRect, BG_INPUT)
          text(frame, inner.x, y, "❯ ", PROMPT_STYLE, inputRowRect)

          const countStr = `${matchedEntries.length}/${cachedEntries.length}`
          const countW = widthOf(countStr)
          const showCount = inner.columns >= countW + 18
          const inputX = inner.x + 2
          const inputCols = Math.max(
            4,
            inner.columns - 2 - (showCount ? countW + 2 : 0),
          )
          const placeholder =
            inputCols >= 64
              ? "Jump to target or command (quake, cyclone, ISS, thermal, theater)..."
              : inputCols >= 34
                ? "Jump to target or command..."
                : "Search commands..."

          Input.Root(
            frame,
            {
              id: "palette-input",
              label: "Command Palette",
              autoFocus: true,
              value: state.paletteQuery,
              placeholder,
              style: INPUT_STYLE,
              onValueChange: (val) => {
                actions.setPaletteQuery(val)
              },
              onSubmit: (_val, key) => {
                const targetVal =
                  highlightedValue.length > 0
                    ? highlightedValue
                    : (matchedEntries[0]?.value ?? "")
                if (targetVal.length > 0) {
                  executePaletteValue(
                    targetVal,
                    state,
                    actions,
                    key === null ? "agent" : getActionSource(),
                  )
                }
              },
            },
            (inputRoot) => {
              Input.Field(inputRoot, { x: inputX, y, columns: inputCols, rows: 1 })
            },
          )

          if (showCount) {
            text(
              frame,
              inner.x + inner.columns - countW,
              y,
              countStr,
              COUNT_STYLE,
              inputRowRect,
            )
          }
          y += 1
          if (y >= maxY) {
            return
          }

          // 2. Separator rule
          text(frame, inner.x, y, "─".repeat(inner.columns), RULE_STYLE, inner)
          y += 1
          if (y >= maxY) {
            return
          }

          const availRows = Math.max(1, maxY - y)
          const previewRows = availRows >= 6 ? 2 : availRows >= 4 ? 1 : 0
          const showPreviewRule = previewRows > 0 && availRows >= 7
          const showFooter = availRows >= 5
          const reservedBottom = previewRows + (showPreviewRule ? 1 : 0) + (showFooter ? 1 : 0)
          const listRows = Math.min(8, Math.max(1, availRows - reservedBottom))
          const listRect: Rect = { x: inner.x, y, columns: inner.columns, rows: listRows }

          // 3. Fuzzy Results Listbox
          Listbox.Root(
            frame,
            {
              id: "palette-list",
              label: "Palette Results",
              items: listItems,
              value: "",
              highlighted: highlightedValue,
              activation: "manual",
              wheelAsArrows: true,
              onHighlight: (val) => {
                highlightedValue = val
              },
              onValueChange: (val, details) => {
                if (val) {
                  executePaletteValue(
                    val,
                    state,
                    actions,
                    details.source === "agent" ? "agent" : getActionSource(),
                  )
                }
              },
            },
            (listRoot) => {
              Listbox.Content(listRoot, listRect, (listContent) => {
                const items = listContent.api.items()
                if (items.length === 0) {
                  text(
                    frame,
                    listContent.rect.x,
                    listContent.rect.y,
                    truncate(
                      "No matching commands or live targets.",
                      listContent.rect.columns,
                    ),
                    EMPTY_STYLE,
                    listContent.rect,
                  )
                  return
                }

                const at = listContent.api.current()
                const index = Math.max(
                  0,
                  items.findIndex((item) => item.value === at),
                )
                const { x: lx, y: ly, columns: lw, rows: lh } = listContent.rect
                let offset = Math.min(
                  listContent.state.offset,
                  Math.max(0, items.length - lh),
                )
                if (
                  listContent.state.reveal ||
                  index !== listContent.state.shown ||
                  lh !== listContent.state.shownRows
                ) {
                  offset = scrollIntoView(offset, index, lh, items.length)
                  listContent.state.reveal = false
                  listContent.state.shown = index
                  listContent.state.shownRows = lh
                }
                listContent.state.offset = offset
                listContent.state.shownTotal = items.length

                for (let row = 0; row < lh && offset + row < items.length; row++) {
                  const listItem = items[offset + row]
                  if (!listItem) {
                    continue
                  }
                  const entry = entryByValue.get(listItem.value)
                  const rowRect: Rect = { x: lx, y: ly + row, columns: lw, rows: 1 }
                  const partItem = {
                    value: listItem.value,
                    label: listItem.label,
                    disabled: undefined as boolean | undefined,
                  }

                  Listbox.Item(
                    listContent,
                    rowRect,
                    (item) => {
                      const isCurrent = item.api.current() === item.value
                      const rowBg = isCurrent ? BG_HIGHLIGHT : BG_ROW
                      paint(item.frame, item.rect, rowBg)

                      if (!entry) {
                        text(
                          item.frame,
                          item.rect.x,
                          item.rect.y,
                          truncate(item.label, item.rect.columns),
                          isCurrent ? ROW_TEXT_HI : ROW_TEXT_STYLE,
                          item.rect,
                        )
                        return
                      }

                      const marker = isCurrent ? "▸ " : "  "
                      const markerStyle = isCurrent ? MARKER_HI : ROW_SUB_STYLE
                      let badgeStyle: StyleInput
                      if (entry.isCommand || entry.category === null) {
                        badgeStyle = isCurrent ? CMD_BADGE_HI : CMD_BADGE_STYLE
                      } else {
                        badgeStyle = {
                          fg: CATEGORY_COLOR[entry.category],
                          bg: isCurrent ? "#172a42" : "#0c121b",
                          bold: true,
                        }
                      }
                      const bodyStyle = isCurrent ? ROW_TEXT_HI : ROW_TEXT_STYLE
                      const detailStyle = isCurrent ? ROW_SUB_HI : ROW_SUB_STYLE

                      let rx = text(
                        item.frame,
                        item.rect.x,
                        item.rect.y,
                        marker,
                        markerStyle,
                        item.rect,
                      )
                      rx = text(
                        item.frame,
                        rx,
                        item.rect.y,
                        entry.badge,
                        badgeStyle,
                        item.rect,
                      )

                      const detailText =
                        item.rect.columns >= 44 && entry.detail.length > 0
                          ? ` ${entry.detail}`
                          : ""
                      const detailW = widthOf(detailText)
                      const rightReserve =
                        detailW > 0 && item.rect.x + item.rect.columns - rx > detailW + 8
                          ? detailW
                          : 0
                      const bodyRoom = Math.max(
                        0,
                        item.rect.x + item.rect.columns - rx - rightReserve,
                      )

                      if (bodyRoom > 0) {
                        const shownBody = truncate(entry.body, bodyRoom)
                        if (trimmedQuery.length > 0) {
                          drawMatches(
                            item.frame,
                            rx,
                            item.rect.y,
                            shownBody,
                            trimmedQuery,
                            bodyStyle,
                            item.rect,
                            MATCH_STYLE,
                          )
                        } else {
                          text(
                            item.frame,
                            rx,
                            item.rect.y,
                            shownBody,
                            bodyStyle,
                            item.rect,
                          )
                        }
                      }

                      if (rightReserve > 0) {
                        const dx = item.rect.x + item.rect.columns - rightReserve
                        text(
                          item.frame,
                          dx,
                          item.rect.y,
                          detailText,
                          detailStyle,
                          item.rect,
                        )
                      }
                    },
                    partItem,
                  )
                }
              })
            },
          )

          y += listRows

          // 4. 2-row Live Selected-Target Preview footer
          if (showPreviewRule && y < maxY) {
            text(frame, inner.x, y, "─".repeat(inner.columns), RULE_STYLE, inner)
            y += 1
          }
          if (previewRows > 0 && y < maxY) {
            const actualPreviewRows = Math.min(previewRows, maxY - y - (showFooter ? 1 : 0))
            if (actualPreviewRows > 0) {
              const selectedEntry =
                entryByValue.get(highlightedValue) ?? matchedEntries[0] ?? null
              drawTargetPreview(
                frame,
                { x: inner.x, y, columns: inner.columns, rows: actualPreviewRows },
                selectedEntry,
                trimmedQuery,
                state,
              )
              y += actualPreviewRows
            }
          }

          // 5. Footer hint row
          if (showFooter && y < maxY) {
            const hint =
              inner.columns >= 58
                ? "↑/↓ Navigate · Enter Run · Tab List · Esc Close · Ctrl+K Toggle"
                : "↑/↓ Move · Enter Run · Esc Close"
            text(frame, inner.x, y, truncate(hint, inner.columns), FOOTER_STYLE, inner)
          }
        })
      },
    )
  }

  return { draw }
}
