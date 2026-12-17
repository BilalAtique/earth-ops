import {
  Button,
  drawBox,
  type Frame,
  type Key,
  mergeStyles,
  paint,
  type Rect,
  Slider,
  type StyleInput,
  Switch,
  Tabs,
  text,
  truncate,
  widthOf,
} from "tui"
import {
  type ActionSource,
  CATEGORY_COLOR,
  type EarthOpsActions,
  type EarthOpsState,
  type LayerFlags,
  VISUAL_MODE_LABELS,
  type VisualMode,
} from "../types.ts"

const BG_PANEL: StyleInput = { bg: "#0a1019" }
const BORDER_STYLE: StyleInput = { fg: "#2a455d", bg: "#0a1019" }
const TITLE_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0a1019", bold: true }
const RULE_STYLE: StyleInput = { fg: "#1e2e40", bg: "#0a1019" }
const LABEL_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0a1019" }
const VALUE_STYLE: StyleInput = { fg: "#e2e8f0", bg: "#0a1019", bold: true }
const FEED_HDR_STYLE: StyleInput = { fg: "#64748b", bg: "#0a1019", bold: true }
const FEED_AGENT_TAG: StyleInput = { fg: "#22d3ee", bg: "#0a1019", bold: true }
const FEED_AGENT_MSG: StyleInput = { fg: "#bae6fd", bg: "#0a1019" }
const FEED_USER_TAG: StyleInput = { fg: "#f59e0b", bg: "#0a1019", bold: true }
const FEED_USER_MSG: StyleInput = { fg: "#fde68a", bg: "#0a1019" }
const FEED_SYS_TAG: StyleInput = { fg: "#64748b", bg: "#0a1019", bold: true }
const FEED_SYS_MSG: StyleInput = { fg: "#94a3b8", bg: "#0a1019" }

const BTN_QUAKE: StyleInput = { fg: "#0a1019", bg: "#ff4d5a", bold: true }
const BTN_ISS: StyleInput = { fg: "#0a1019", bg: "#22d3ee", bold: true }
const BTN_SPIN_ON: StyleInput = { fg: "#0a1019", bg: "#34d399", bold: true }
const BTN_SPIN_OFF: StyleInput = { fg: "#e2e8f0", bg: "#1e293b", bold: true }
const BTN_THEATER_ON: StyleInput = { fg: "#1a0a05", bg: "#f59e0b", bold: true }
const BTN_THEATER_OFF: StyleInput = { fg: "#0f0a1e", bg: "#a78bfa", bold: true }
const BTN_RULER_ON: StyleInput = { fg: "#06140e", bg: "#10b981", bold: true }
const BTN_RULER_OFF: StyleInput = { fg: "#6ee7b7", bg: "#102824", bold: true }
const BTN_RESET: StyleInput = { fg: "#e2e8f0", bg: "#1b2838", bold: true }
const BTN_SYNC: StyleInput = { fg: "#06140e", bg: "#10b981", bold: true }
const BTN_SYNCING: StyleInput = { fg: "#071018", bg: "#38bdf8", bold: true }

const COMPACT_VISUAL_MODES: readonly { value: VisualMode; label: string }[] = [
  { value: "optical", label: "OPT" },
  { value: "night-ops", label: "NGT" },
  { value: "thermal", label: "THM" },
  { value: "radar", label: "RDR" },
]

interface LayerControlMeta {
  id: string
  key: keyof LayerFlags
  mcpLabel: string
  label: string
  shortLabel: string
  color: `#${string}`
}

const LAYER_CONTROLS: readonly LayerControlMeta[] = [
  {
    id: "layer-quakes",
    key: "quakes",
    mcpLabel: "Earthquakes Layer",
    label: "Quakes",
    shortLabel: "QK",
    color: CATEGORY_COLOR.quake,
  },
  {
    id: "layer-hazards",
    key: "hazards",
    mcpLabel: "NASA Hazards Layer",
    label: "Hazards",
    shortLabel: "HAZ",
    color: CATEGORY_COLOR.hazard,
  },
  {
    id: "layer-flights",
    key: "flights",
    mcpLabel: "Flights Layer",
    label: "Flights",
    shortLabel: "FLT",
    color: CATEGORY_COLOR.flight,
  },
  {
    id: "layer-orbits",
    key: "orbits",
    mcpLabel: "Satellites Layer",
    label: "Orbits",
    shortLabel: "ORB",
    color: CATEGORY_COLOR.orbit,
  },
  {
    id: "layer-cables",
    key: "cables",
    mcpLabel: "Submarine Cables Layer",
    label: "Cables",
    shortLabel: "CBL",
    color: CATEGORY_COLOR.cable,
  },
  {
    id: "layer-clouds",
    key: "clouds",
    mcpLabel: "Cloud Layer",
    label: "Clouds",
    shortLabel: "CLD",
    color: "#7dd3fc",
  },
  {
    id: "layer-grid",
    key: "grid",
    mcpLabel: "Lat/Lon Grid Layer",
    label: "Grid",
    shortLabel: "GRD",
    color: "#34d399",
  },
  {
    id: "layer-aurora",
    key: "aurora",
    mcpLabel: "Polar Aurora Layer",
    label: "Aurora",
    shortLabel: "AUR",
    color: "#2dd4bf",
  },
  {
    id: "layer-labels",
    key: "labels",
    mcpLabel: "City Labels Layer",
    label: "Labels",
    shortLabel: "LBL",
    color: "#e2e8f0",
  },
]

function isVisualMode(value: string): value is VisualMode {
  return value === "optical" || value === "night-ops" || value === "thermal" || value === "radar"
}

function snapClamped(value: number, min: number, max: number, step: number): number {
  const clamped = Math.max(min, Math.min(max, value))
  const steps = Math.round((clamped - min) / step)
  return Math.max(min, Math.min(max, min + steps * step))
}

function formatLatSlider(v: number): string {
  return `${Math.abs(v).toFixed(1)}°${v >= 0 ? "N" : "S"}`
}

function formatLonSlider(v: number): string {
  return `${Math.abs(v).toFixed(1)}°${v >= 0 ? "E" : "W"}`
}

function formatZoomSlider(v: number): string {
  return `${(v / 100).toFixed(2)}x`
}

function formatLiveZoom(zoom: number): string {
  return `${zoom.toFixed(2)}x`
}

function quakeBtnText(width: number): string {
  if (width >= 20) {
    return "Lock Largest Quake"
  }
  if (width >= 15) {
    return "Largest Quake"
  }
  if (width >= 11) {
    return "Max Quake"
  }
  if (width >= 7) {
    return "Quake"
  }
  return "QK"
}

function issBtnText(width: number): string {
  if (width >= 16) {
    return "Track ISS Live"
  }
  if (width >= 11) {
    return "Track ISS"
  }
  if (width >= 5) {
    return "ISS"
  }
  return "IS"
}

function spinBtnText(width: number, autoSpin: boolean): string {
  if (width >= 16) {
    return autoSpin ? "Auto-Spin: ON" : "Auto-Spin: OFF"
  }
  if (width >= 11) {
    return autoSpin ? "Spin: ON" : "Spin: OFF"
  }
  if (width >= 10) {
    return autoSpin ? "Spin:ON" : "Spin:OFF"
  }
  if (width >= 8) {
    return autoSpin ? "Spin ●" : "Spin ○"
  }
  if (width >= 6) {
    return autoSpin ? "Spn●" : "Spn○"
  }
  return autoSpin ? "S●" : "S○"
}

function theaterBtnText(width: number, active: boolean): string {
  if (width >= 13) {
    return active ? "Theater: ON" : "Theater"
  }
  if (width >= 9) {
    return "Theater"
  }
  if (width >= 6) {
    return "Thtr"
  }
  return "TH"
}

function rulerBtnText(width: number, pinned: boolean): string {
  if (width >= 13) {
    return pinned ? "Unpin A↔B" : "Pin A↔B"
  }
  if (width >= 9) {
    return pinned ? "Unpin A" : "Pin A↔B"
  }
  if (width >= 7) {
    return pinned ? "Unpin" : "Pin A"
  }
  if (width >= 5) {
    return pinned ? "Unp" : "Pin"
  }
  return pinned ? "✕A" : "A↔B"
}

function resetBtnText(width: number): string {
  if (width >= 13) {
    return "Reset Orbit"
  }
  if (width >= 7) {
    return "Reset"
  }
  return "Rst"
}

function syncBtnText(width: number, isSyncing: boolean): string {
  if (width >= 11) {
    return isSyncing ? "Syncing" : "Sync Live"
  }
  if (width >= 7) {
    return isSyncing ? "Sync◌" : "Sync"
  }
  return "Syn"
}

function computeEvenWidths(total: number, count: number, gap: number): number[] {
  const avail = Math.max(count, total - gap * (count - 1))
  const base = Math.floor(avail / count)
  const rem = avail - base * count
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    out.push(base + (i < rem ? 1 : 0))
  }
  return out
}

function drawAdaptiveButton(
  frame: Frame,
  rect: Rect,
  id: string,
  mcpLabel: string,
  displayText: string,
  activeStyle: StyleInput,
  onPress: (key: Key | null) => void,
): void {
  if (rect.columns <= 0 || rect.rows <= 0) {
    return
  }
  Button.Root(
    frame,
    {
      id,
      label: mcpLabel,
      style: activeStyle,
      onPress,
    },
    (root) => {
      Button.Content(root, rect, (part) => {
        const { buttonStart, buttonEnd } = part.glyphs
        const startGlyph = part.raised ? " " : buttonStart
        const endGlyph = part.raised ? " " : buttonEnd
        const edgeCols = widthOf(startGlyph) + widthOf(endGlyph)
        const textCols = widthOf(displayText)
        const useOuterEdges = part.rect.columns >= textCols + edgeCols
        const pad = part.rect.columns >= textCols + edgeCols + 2 ? " " : ""
        const innerRoom = Math.max(0, part.rect.columns - (useOuterEdges ? edgeCols : 0) - pad.length * 2)
        const shown = textCols <= innerRoom ? displayText : truncate(displayText, innerRoom)
        const raw = useOuterEdges
          ? startGlyph + pad + shown + pad + endGlyph
          : shown
        const drawStyle: StyleInput = part.focused
          ? mergeStyles(part.theme.primary, part.theme.highlight)
          : activeStyle
        paint(part.frame, part.rect, drawStyle)
        const offsetX = part.rect.x + Math.max(0, Math.floor((part.rect.columns - widthOf(raw)) / 2))
        text(part.frame, offsetX, part.rect.y, raw, drawStyle, part.rect)
      })
    },
  )
}

function drawCompactSlider(
  frame: Frame,
  rect: Rect,
  id: string,
  mcpLabel: string,
  shortLabel: string,
  value: number,
  min: number,
  max: number,
  step: number,
  format: (v: number) => string,
  liveDisplay: string,
  onChange: (next: number, source: ActionSource) => void,
  getActionSource: () => ActionSource,
): void {
  if (rect.columns < 8 || rect.rows <= 0) {
    return
  }
  Slider.Root(
    frame,
    {
      id,
      label: mcpLabel,
      value,
      min,
      max,
      step,
      format,
      onValueChange: (next, details) => {
        onChange(next, details.source === "agent" ? "agent" : getActionSource())
      },
    },
    (root) => {
      Slider.Content(root, rect, (part) => {
        const prefix = `${shortLabel} `
        const suffix = ` ${liveDisplay}`
        const prefixW = widthOf(prefix)
        const suffixW = widthOf(suffix)
        const trackW = Math.max(0, part.rect.columns - prefixW - suffixW)
        const labelStyle: StyleInput = part.focused
          ? { fg: "#22d3ee", bg: "#0a1019", bold: true }
          : LABEL_STYLE
        const valStyle: StyleInput = part.focused
          ? mergeStyles(VALUE_STYLE, part.theme.highlight)
          : VALUE_STYLE

        text(part.frame, part.rect.x, part.rect.y, prefix, labelStyle, part.rect)
        if (trackW >= 3) {
          Slider.Track(part, {
            x: part.rect.x + prefixW,
            y: part.rect.y,
            columns: trackW,
            rows: 1,
          })
        }
        const valX = part.rect.x + part.rect.columns - suffixW
        if (valX >= part.rect.x + prefixW) {
          text(part.frame, valX, part.rect.y, suffix, valStyle, part.rect)
        }
      })
    },
  )
}

function drawLayerSwitch(
  frame: Frame,
  rect: Rect,
  meta: LayerControlMeta,
  checked: boolean,
  actions: EarthOpsActions,
  getActionSource: () => ActionSource,
): void {
  if (rect.columns < 4 || rect.rows <= 0) {
    return
  }
  Switch.Root(
    frame,
    {
      id: meta.id,
      label: meta.mcpLabel,
      checked,
      onCheckedChange: (next, details) => {
        actions.toggleLayer(meta.key, next, details.source === "agent" ? "agent" : getActionSource())
      },
    },
    (root) => {
      Switch.Content(root, rect, (part) => {
        const on = part.state.checked.get()
        const mark = on ? part.glyphs.switchOn : part.glyphs.switchOff
        const full = `${mark} ${meta.label}`
        const compact = `${mark} ${meta.shortLabel}`
        const shown =
          part.rect.columns >= widthOf(full) + 1
            ? full
            : part.rect.columns >= widthOf(compact)
              ? compact
              : truncate(compact, part.rect.columns)
        const baseStyle: StyleInput = on
          ? { fg: meta.color, bg: "#0a1019", bold: true }
          : { fg: "#64748b", bg: "#0a1019" }
        const drawStyle: StyleInput = part.focused
          ? mergeStyles(baseStyle, part.theme.highlight)
          : baseStyle
        text(part.frame, part.rect.x, part.rect.y, shown, drawStyle, part.rect)
      })
    },
  )
}

export function drawControlsPanel(
  frame: Frame,
  rect: Rect,
  state: EarthOpsState,
  actions: EarthOpsActions,
  getActionSource: () => ActionSource,
): void {
  if (rect.columns < 10 || rect.rows < 4) {
    return
  }

  paint(frame, rect, BG_PANEL)
  const title = rect.columns >= 32 ? "ORBITAL DECK // MCP CONTROLS" : "ORBITAL DECK"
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
  const buttonSource = (key: Key | null): ActionSource =>
    key === null ? "agent" : getActionSource()

  // 1. Visual Mode Tabs (1 row)
  const modeItems = inner.columns >= 38 ? VISUAL_MODE_LABELS : COMPACT_VISUAL_MODES
  const modePrefix = inner.columns >= 50 ? "MODE " : ""
  const modePrefixW = widthOf(modePrefix)
  if (modePrefixW > 0) {
    text(frame, inner.x, y, modePrefix, LABEL_STYLE, inner)
  }
  Tabs.Root(
    frame,
    {
      id: "visual-mode",
      label: "Visual Mode",
      items: modeItems,
      value: state.visualMode,
      onValueChange: (val, details) => {
        if (isVisualMode(val)) {
          actions.setVisualMode(val, details.source === "agent" ? "agent" : getActionSource())
        }
      },
    },
    (root) => {
      Tabs.List(root, {
        x: inner.x + modePrefixW,
        y,
        columns: Math.max(4, inner.columns - modePrefixW),
        rows: 1,
      })
    },
  )
  y += 1
  if (y >= maxY) {
    return
  }

  // 2. Quick-Lock, Geodesic Ruler, Theater & Live-Sync Action Buttons (7x1 when wide, 4+3 when narrow)
  const isSyncing = state.liveFeeds.status === "syncing"
  const isPinned = state.pinnedEventId !== null
  const onPinRuler = (key: Key | null): void => {
    const nextPin = isPinned ? null : state.selectedEventId
    actions.pinReferenceEvent(nextPin, buttonSource(key))
  }
  const buttonsOneRow = inner.columns >= 68 || maxY - y <= 4
  if (buttonsOneRow) {
    const gap = 1
    const widths = computeEvenWidths(inner.columns, 7, gap)
    const w0 = widths[0] ?? 4
    const w1 = widths[1] ?? 4
    const w2 = widths[2] ?? 4
    const w3 = widths[3] ?? 4
    const w4 = widths[4] ?? 4
    const w5 = widths[5] ?? 4
    const w6 = widths[6] ?? 4
    let bx = inner.x
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: w0, rows: 1 },
      "btn-biggest-quake",
      "Lock Largest Quake",
      quakeBtnText(w0),
      BTN_QUAKE,
      (key) => actions.lockLargestQuake(buttonSource(key)),
    )
    bx += w0 + gap
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: w1, rows: 1 },
      "btn-track-iss",
      "Track ISS Live",
      issBtnText(w1),
      BTN_ISS,
      (key) => actions.trackIss(buttonSource(key)),
    )
    bx += w1 + gap
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: w2, rows: 1 },
      "btn-pin-ruler",
      "Pin Geodesic Ruler",
      rulerBtnText(w2, isPinned),
      isPinned ? BTN_RULER_ON : BTN_RULER_OFF,
      onPinRuler,
    )
    bx += w2 + gap
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: w3, rows: 1 },
      "btn-toggle-spin",
      "Toggle Auto-Spin",
      spinBtnText(w3, state.camera.autoSpin),
      state.camera.autoSpin ? BTN_SPIN_ON : BTN_SPIN_OFF,
      (key) => actions.toggleAutoSpin(buttonSource(key)),
    )
    bx += w3 + gap
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: w4, rows: 1 },
      "btn-theater",
      "Toggle Orbital Theater",
      theaterBtnText(w4, state.theaterMode),
      state.theaterMode ? BTN_THEATER_ON : BTN_THEATER_OFF,
      (key) => actions.toggleTheaterMode(buttonSource(key)),
    )
    bx += w4 + gap
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: w5, rows: 1 },
      "btn-reset-view",
      "Reset Orbit",
      resetBtnText(w5),
      BTN_RESET,
      (key) => actions.resetView(buttonSource(key)),
    )
    bx += w5 + gap
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: w6, rows: 1 },
      "btn-sync-live",
      "Sync Live Feeds",
      syncBtnText(w6, isSyncing),
      isSyncing ? BTN_SYNCING : BTN_SYNC,
      (key) => actions.requestLiveSync(buttonSource(key)),
    )
    y += 1
  } else {
    const gap = 1
    const row1 = computeEvenWidths(inner.columns, 4, gap)
    const r1w0 = row1[0] ?? 4
    const r1w1 = row1[1] ?? 4
    const r1w2 = row1[2] ?? 4
    const r1w3 = row1[3] ?? 4
    let bx = inner.x
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: r1w0, rows: 1 },
      "btn-biggest-quake",
      "Lock Largest Quake",
      quakeBtnText(r1w0),
      BTN_QUAKE,
      (key) => actions.lockLargestQuake(buttonSource(key)),
    )
    bx += r1w0 + gap
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: r1w1, rows: 1 },
      "btn-track-iss",
      "Track ISS Live",
      issBtnText(r1w1),
      BTN_ISS,
      (key) => actions.trackIss(buttonSource(key)),
    )
    bx += r1w1 + gap
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: r1w2, rows: 1 },
      "btn-pin-ruler",
      "Pin Geodesic Ruler",
      rulerBtnText(r1w2, isPinned),
      isPinned ? BTN_RULER_ON : BTN_RULER_OFF,
      onPinRuler,
    )
    bx += r1w2 + gap
    drawAdaptiveButton(
      frame,
      { x: bx, y, columns: r1w3, rows: 1 },
      "btn-theater",
      "Toggle Orbital Theater",
      theaterBtnText(r1w3, state.theaterMode),
      state.theaterMode ? BTN_THEATER_ON : BTN_THEATER_OFF,
      (key) => actions.toggleTheaterMode(buttonSource(key)),
    )
    y += 1
    if (y < maxY) {
      const row2 = computeEvenWidths(inner.columns, 3, gap)
      const r2w0 = row2[0] ?? 4
      const r2w1 = row2[1] ?? 4
      const r2w2 = row2[2] ?? 4
      let bx2 = inner.x
      drawAdaptiveButton(
        frame,
        { x: bx2, y, columns: r2w0, rows: 1 },
        "btn-toggle-spin",
        "Toggle Auto-Spin",
        spinBtnText(r2w0, state.camera.autoSpin),
        state.camera.autoSpin ? BTN_SPIN_ON : BTN_SPIN_OFF,
        (key) => actions.toggleAutoSpin(buttonSource(key)),
      )
      bx2 += r2w0 + gap
      drawAdaptiveButton(
        frame,
        { x: bx2, y, columns: r2w1, rows: 1 },
        "btn-reset-view",
        "Reset Orbit",
        resetBtnText(r2w1),
        BTN_RESET,
        (key) => actions.resetView(buttonSource(key)),
      )
      bx2 += r2w1 + gap
      drawAdaptiveButton(
        frame,
        { x: bx2, y, columns: r2w2, rows: 1 },
        "btn-sync-live",
        "Sync Live Feeds",
        syncBtnText(r2w2, isSyncing),
        isSyncing ? BTN_SYNCING : BTN_SYNC,
        (key) => actions.requestLiveSync(buttonSource(key)),
      )
      y += 1
    }
  }

  if (y >= maxY) {
    return
  }

  // 3. Camera Sliders (stacked 3 rows if tall, or 1 compact horizontal row when wide & short)
  const remainingAfterButtons = maxY - y
  const latVal = snapClamped(state.camera.lat, -75, 75, 5)
  const lonVal = snapClamped(state.camera.lon, -180, 180, 10)
  const zoomVal = snapClamped(Math.round(state.camera.zoom * 100), 85, 220, 5)
  const liveLatDisplay = formatLatSlider(state.liveLat)
  const liveLonDisplay = formatLonSlider(state.liveLon)
  const liveZoomDisplay = formatLiveZoom(state.liveZoom)

  const switchCols = inner.columns >= 52 ? 5 : inner.columns >= 21 ? 3 : 2
  const layerRowsNeeded = Math.ceil(LAYER_CONTROLS.length / switchCols)
  const stackSliders =
    remainingAfterButtons >= 3 + layerRowsNeeded + 3 ||
    (inner.columns < 36 && remainingAfterButtons >= 3 + layerRowsNeeded)

  if (stackSliders) {
    drawCompactSlider(
      frame,
      { x: inner.x, y, columns: inner.columns, rows: 1 },
      "cam-lat",
      "Camera Latitude",
      "LAT ",
      latVal,
      -75,
      75,
      5,
      formatLatSlider,
      liveLatDisplay,
      (v, src) => actions.setCameraLat(v, src),
      getActionSource,
    )
    y += 1
    if (y < maxY) {
      drawCompactSlider(
        frame,
        { x: inner.x, y, columns: inner.columns, rows: 1 },
        "cam-lon",
        "Camera Longitude",
        "LON ",
        lonVal,
        -180,
        180,
        10,
        formatLonSlider,
        liveLonDisplay,
        (v, src) => actions.setCameraLon(v, src),
        getActionSource,
      )
      y += 1
    }
    if (y < maxY) {
      drawCompactSlider(
        frame,
        { x: inner.x, y, columns: inner.columns, rows: 1 },
        "cam-zoom",
        "Camera Zoom",
        "ZOOM",
        zoomVal,
        85,
        220,
        5,
        formatZoomSlider,
        liveZoomDisplay,
        (v, src) => actions.setCameraZoom(v / 100, src),
        getActionSource,
      )
      y += 1
    }
  } else if (remainingAfterButtons >= 1 + layerRowsNeeded && inner.columns >= 36) {
    // 1-row horizontal trio of sliders
    const gap = 1
    const thirdW = Math.floor((inner.columns - gap * 2) / 3)
    const lastW = inner.columns - (thirdW + gap) * 2
    drawCompactSlider(
      frame,
      { x: inner.x, y, columns: thirdW, rows: 1 },
      "cam-lat",
      "Camera Latitude",
      "LAT",
      latVal,
      -75,
      75,
      5,
      formatLatSlider,
      liveLatDisplay,
      (v, src) => actions.setCameraLat(v, src),
      getActionSource,
    )
    drawCompactSlider(
      frame,
      { x: inner.x + thirdW + gap, y, columns: thirdW, rows: 1 },
      "cam-lon",
      "Camera Longitude",
      "LON",
      lonVal,
      -180,
      180,
      10,
      formatLonSlider,
      liveLonDisplay,
      (v, src) => actions.setCameraLon(v, src),
      getActionSource,
    )
    drawCompactSlider(
      frame,
      { x: inner.x + (thirdW + gap) * 2, y, columns: lastW, rows: 1 },
      "cam-zoom",
      "Camera Zoom",
      "ZM",
      zoomVal,
      85,
      220,
      5,
      formatZoomSlider,
      liveZoomDisplay,
      (v, src) => actions.setCameraZoom(v / 100, src),
      getActionSource,
    )
    y += 1
  }

  if (y >= maxY) {
    return
  }

  // 4. Layer Switches (4x2 on wide/medium, 3x3 or 2x4 on narrow)
  const switchRows = layerRowsNeeded
  const cellW = Math.max(4, Math.floor(inner.columns / switchCols))

  for (let row = 0; row < switchRows && y < maxY; row++) {
    for (let col = 0; col < switchCols; col++) {
      const idx = row * switchCols + col
      const meta = LAYER_CONTROLS[idx]
      if (!meta) {
        continue
      }
      const sx = inner.x + col * cellW
      const sw = col === switchCols - 1 ? Math.max(0, inner.x + inner.columns - sx) : cellW
      drawLayerSwitch(
        frame,
        { x: sx, y, columns: sw, rows: 1 },
        meta,
        state.layers[meta.key],
        actions,
        getActionSource,
      )
    }
    y += 1
  }

  if (y >= maxY) {
    return
  }

  // 5. Live MCP Command Feed (last 3 entries of state.agentLog)
  const remainingForFeed = maxY - y
  if (remainingForFeed >= 2) {
    const hdrText = "MCP COMMAND FEED "
    const hx = text(frame, inner.x, y, hdrText, FEED_HDR_STYLE, inner)
    const ruleRoom = inner.x + inner.columns - hx
    if (ruleRoom > 1) {
      text(frame, hx, y, "─".repeat(ruleRoom), RULE_STYLE, inner)
    }
    y += 1
  }

  const feedRows = Math.min(3, maxY - y)
  if (feedRows <= 0) {
    return
  }

  if (state.agentLog.length === 0) {
    text(
      frame,
      inner.x,
      y,
      truncate("▸ [MCP] Standby · awaiting operator or AI agent command", inner.columns),
      FEED_SYS_MSG,
      inner,
    )
    return
  }

  const startIdx = Math.max(0, state.agentLog.length - feedRows)
  for (let i = startIdx; i < state.agentLog.length && y < maxY; i++) {
    const entry = state.agentLog[i]
    if (!entry) {
      continue
    }
    const isAgent = entry.source === "agent"
    const isUser = entry.source === "user"
    const tag = isAgent ? "▸ [AGENT] " : isUser ? "▸ [HUMAN] " : "▸ [SYS] "
    const tagStyle = isAgent ? FEED_AGENT_TAG : isUser ? FEED_USER_TAG : FEED_SYS_TAG
    const msgStyle = isAgent ? FEED_AGENT_MSG : isUser ? FEED_USER_MSG : FEED_SYS_MSG

    const afterTag = text(frame, inner.x, y, tag, tagStyle, inner)
    const msgBudget = Math.max(0, inner.x + inner.columns - afterTag)
    if (msgBudget > 0) {
      text(frame, afterTag, y, truncate(entry.summary, msgBudget), msgStyle, inner)
    }
    y += 1
  }
}
