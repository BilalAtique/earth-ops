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

const BG_BACKDROP: StyleInput = { bg: "#05090f" }
const BG_MODAL: StyleInput = { bg: "#0c121b" }
const BG_INPUT: StyleInput = { bg: "#111b2a" }
const BG_ROW: StyleInput = { bg: "#0c121b" }
const BG_HIGHLIGHT: StyleInput = { bg: "#172a42" }

const BORDER_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0c121b" }
const PROMPT_STYLE: StyleInput = { fg: "#22d3ee", bg: "#111b2a", bold: true }
const INPUT_STYLE: StyleInput = { fg: "#f8fafc", bg: "#111b2a" }
const COUNT_STYLE: StyleInput = { fg: "#34d399", bg: "#111b2a", bold: true }
const RULE_STYLE: StyleInput = { fg: "#1e2e40", bg: "#0c121b" }
const EMPTY_STYLE: StyleInput = { fg: "#64748b", bg: "#0c121b" }
const FOOTER_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0c121b" }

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

    const modalW = Math.min(82, Math.max(24, rect.columns - 6))
    const modalH = Math.min(20, Math.max(8, rect.rows - 4))
    const modalRect = center(rect, modalW, modalH)

    // 1-cell dark obsidian backdrop margin so underlying pane text never touches modal borders
    const backdropX = Math.max(rect.x, modalRect.x - 1)
    const backdropY = Math.max(rect.y, modalRect.y - 1)
    const backdropRight = Math.min(rect.x + rect.columns, modalRect.x + modalRect.columns + 1)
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

          const showFooter = maxY - y >= 3
          const listRows = Math.max(1, maxY - y - (showFooter ? 1 : 0))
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

          // 4. Footer hint row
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
