import {
  createFilter,
  drawBox,
  drawMatches,
  type Frame,
  Input,
  Listbox,
  type ListboxItem,
  paint,
  type Rect,
  ScrollArea,
  scrollIntoView,
  type StyleInput,
  Tabs,
  text,
  truncate,
  widthOf,
} from "tui"
import { eventMatchesQuery } from "../data/state.ts"
import {
  type ActionSource,
  CATEGORY_BADGE,
  CATEGORY_COLOR,
  type EarthOpsActions,
  type EarthOpsState,
  type GlobeEvent,
  type TelemetryCategory,
} from "../types.ts"

const BG_PANEL: StyleInput = { bg: "#0a1019" }
const BG_INPUT: StyleInput = { bg: "#111b2a" }
const BG_SELECTED: StyleInput = { bg: "#142438" }
const BORDER_STYLE: StyleInput = { fg: "#2a455d", bg: "#0a1019" }
const TITLE_STYLE: StyleInput = { fg: "#22d3ee", bg: "#0a1019", bold: true }
const SECTION_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0a1019", bold: true }
const RULE_STYLE: StyleInput = { fg: "#1e2e40", bg: "#0a1019" }
const PROMPT_STYLE: StyleInput = { fg: "#22d3ee", bg: "#111b2a", bold: true }
const INPUT_STYLE: StyleInput = { fg: "#e2e8f0", bg: "#111b2a" }
const STAT_STYLE: StyleInput = { fg: "#34d399", bg: "#111b2a", bold: true }
const STAT_HDR_STYLE: StyleInput = { fg: "#34d399", bg: "#0a1019", bold: true }
const STAT_SCAN_STYLE: StyleInput = { fg: "#f59e0b", bg: "#111b2a", bold: true }
const STAT_SCAN_HDR_STYLE: StyleInput = { fg: "#f59e0b", bg: "#0a1019", bold: true }
const EMPTY_STYLE: StyleInput = { fg: "#64748b", bg: "#0a1019" }
const ROW_TEXT_STYLE: StyleInput = { fg: "#cbd5e1", bg: "#0a1019" }
const ROW_SELECTED_TEXT: StyleInput = { fg: "#f8fafc", bg: "#142438", bold: true }
const ROW_METRIC_STYLE: StyleInput = { fg: "#94a3b8", bg: "#0a1019" }
const ROW_METRIC_SELECTED: StyleInput = { fg: "#7dd3fc", bg: "#142438" }
const MATCH_STYLE_CATEGORY: StyleInput = { fg: "#071018", bg: "#22d3ee", bold: true }
const MATCH_STYLE_SEARCH: StyleInput = { fg: "#071018", bg: "#ffd147", bold: true }

const LOG_KIND_STYLES: readonly StyleInput[] = [
  { fg: "#fda4af", bg: "#0a1019" }, // 0: quake
  { fg: "#fde68a", bg: "#0a1019" }, // 1: flight
  { fg: "#a5f3fc", bg: "#0a1019" }, // 2: orbit
  { fg: "#e9d5ff", bg: "#0a1019" }, // 3: cable
  { fg: "#fb923c", bg: "#0a1019" }, // 4: hazard
]

const FULL_CATEGORY_TABS: readonly ListboxItem[] = [
  { value: "all", label: "ALL" },
  { value: "quake", label: "QUAKES" },
  { value: "hazard", label: "HAZARDS" },
  { value: "flight", label: "FLIGHTS" },
  { value: "orbit", label: "ORBITS" },
  { value: "cable", label: "CABLES" },
]

const COMPACT_CATEGORY_TABS: readonly ListboxItem[] = [
  { value: "all", label: "ALL" },
  { value: "quake", label: "QK" },
  { value: "hazard", label: "HAZ" },
  { value: "flight", label: "FLT" },
  { value: "orbit", label: "ORB" },
  { value: "cable", label: "CBL" },
]

function categoryTabColor(value: string): `#${string}` {
  if (value === "quake") {
    return CATEGORY_COLOR.quake
  }
  if (value === "hazard") {
    return CATEGORY_COLOR.hazard
  }
  if (value === "flight") {
    return CATEGORY_COLOR.flight
  }
  if (value === "orbit") {
    return CATEGORY_COLOR.orbit
  }
  if (value === "cable") {
    return CATEGORY_COLOR.cable
  }
  return "#22d3ee"
}

export interface TelemetryPanel {
  draw: (
    frame: Frame,
    rect: Rect,
    state: EarthOpsState,
    actions: EarthOpsActions,
    getActionSource: () => ActionSource,
  ) => void
}

function isTelemetryCategory(value: string): value is TelemetryCategory {
  return (
    value === "all" ||
    value === "quake" ||
    value === "hazard" ||
    value === "flight" ||
    value === "orbit" ||
    value === "cable"
  )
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

function formatEventLabel(ev: GlobeEvent): string {
  const badge = CATEGORY_BADGE[ev.category]
  if (ev.category === "orbit") {
    return `[${badge}] ${ev.name} ${Math.round(ev.altKm)}km`
  }
  if (ev.category === "flight" || ev.category === "quake" || ev.category === "hazard") {
    return ev.name.includes(ev.code) ? `[${badge}] ${ev.name}` : `[${badge}] ${ev.code} ${ev.name}`
  }
  return `[${badge}] ${ev.name}`
}

function formatEventBody(ev: GlobeEvent): string {
  if (ev.category === "orbit") {
    return `${ev.name} ${Math.round(ev.altKm)}km`
  }
  if (ev.category === "flight" || ev.category === "quake" || ev.category === "hazard") {
    return ev.name.includes(ev.code) ? ev.name : `${ev.code} ${ev.name}`
  }
  return ev.name
}

export function createTelemetryPanel(): TelemetryPanel {
  const filter = createFilter()
  let activeQueryKey = ""
  let lastEffectiveQuery = "\0__uninitialized__"
  let accumulatedFilterMs = 0
  let queryCompleted = false

  function draw(
    frame: Frame,
    rect: Rect,
    state: EarthOpsState,
    actions: EarthOpsActions,
    getActionSource: () => ActionSource,
  ): void {
    if (rect.columns < 10 || rect.rows < 6) {
      return
    }

    // Update incremental 100k+ filter every frame with a 6ms budget and measure honest full-query duration
    const trimmed = state.searchQuery.trim()
    const effectiveQuery =
      trimmed.length > 0 ? trimmed : state.category === "all" ? "" : state.category
    const queryKey = `${state.category}\0${state.searchQuery}`

    if (queryKey !== activeQueryKey) {
      activeQueryKey = queryKey
    }

    if (effectiveQuery !== lastEffectiveQuery) {
      lastEffectiveQuery = effectiveQuery
      accumulatedFilterMs = 0
      queryCompleted = false
      state.filterScanning = true
    }

    if (!queryCompleted) {
      const t0 = performance.now()
      filter.update(state.logLines, effectiveQuery, 6)
      const elapsed = performance.now() - t0
      accumulatedFilterMs += elapsed

      if (filter.done || filter.scanned >= state.logLines.length) {
        queryCompleted = true
        state.filterScanning = false
        state.lastFilterMs = accumulatedFilterMs
      }
    } else {
      // Index newly ingested archive rows without overwriting the completed full-query timing
      filter.update(state.logLines, effectiveQuery, 6)
    }

    if (!queryCompleted || !filter.done) {
      frame.animate()
    }

    paint(frame, rect, BG_PANEL)
    const title =
      rect.columns >= 40
        ? "LIVE TELEMETRY STREAM // 100K+ INDEX"
        : rect.columns >= 24
          ? "LIVE TELEMETRY // 100K+"
          : "TELEMETRY"
    const inner = drawBox(frame.cells, rect, {
      border: "rounded",
      title,
      style: frame.styles.style(BORDER_STYLE),
      titleStyle: frame.styles.style(TITLE_STYLE),
    })

    if (inner.columns < 8 || inner.rows < 3) {
      return
    }

    let y = inner.y
    const maxY = inner.y + inner.rows

    // 1. Category Tabs (1 row)
    const tabItems = inner.columns >= 47 ? FULL_CATEGORY_TABS : COMPACT_CATEGORY_TABS
    Tabs.Root(
      frame,
      {
        id: "layer-tabs",
        label: "Telemetry Category",
        items: tabItems,
        value: state.category,
        onValueChange: (val, details) => {
          if (isTelemetryCategory(val)) {
            actions.setCategory(val, details.source === "agent" ? "agent" : getActionSource())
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
                const catColor = categoryTabColor(item.value)
                const tabStyle: StyleInput =
                  isOpen && item.focusWithin
                    ? { fg: "#071018", bg: catColor, bold: true }
                    : isOpen
                      ? { fg: catColor, bg: "#0a1019", bold: true, underline: true }
                      : item.value === "hazard"
                        ? { fg: "#fb923c", bg: "#0a1019" }
                        : { fg: "#64748b", bg: "#0a1019" }
                text(
                  item.frame,
                  item.rect.x,
                  item.rect.y,
                  ` ${item.label} `,
                  tabStyle,
                  item.rect,
                )
              },
              partItem,
            )
            col += w
          }
        })
      },
    )
    y += 1
    if (y >= maxY) {
      return
    }

    // 2. Instant Filter Input + live right-aligned match counter & honest timing
    const totalRows = state.logLines.length
    const isScanning = !queryCompleted || state.filterScanning
    const statText = isScanning
      ? `${formatCommas(filter.count)} / ${formatCommas(totalRows)} · scanning...`
      : `${formatCommas(filter.count)} / ${formatCommas(totalRows)} · ${state.lastFilterMs.toFixed(1)}ms`
    const statW = widthOf(statText)

    const inputRowRect: Rect = { x: inner.x, y, columns: inner.columns, rows: 1 }
    paint(frame, inputRowRect, BG_INPUT)
    text(frame, inner.x, y, "❯ ", PROMPT_STYLE, inputRowRect)

    const inlineStat = inner.columns >= statW + 24
    const inputX = inner.x + 2
    const inputCols = Math.max(
      4,
      inner.columns - 2 - (inlineStat ? statW + 2 : 0),
    )
    const placeholder =
      inputCols >= 52
        ? "Filter 100,000+ rows (quake, ISS, Tokyo, M6, SFO)..."
        : inputCols >= 30
          ? "Filter 100k+ (quake, ISS, SFO)..."
          : "Filter 100k+ rows..."

    Input.Root(
      frame,
      {
        id: "telemetry-search",
        label: "Telemetry Search",
        value: state.searchQuery,
        placeholder,
        style: INPUT_STYLE,
        onValueChange: (val, details) => {
          actions.setSearchQuery(val, details.source === "agent" ? "agent" : getActionSource())
        },
      },
      (root) => {
        Input.Field(root, { x: inputX, y, columns: inputCols, rows: 1 })
      },
    )

    if (inlineStat) {
      const statX = inner.x + inner.columns - statW
      text(
        frame,
        statX,
        y,
        statText,
        isScanning ? STAT_SCAN_STYLE : STAT_STYLE,
        inputRowRect,
      )
    }
    y += 1
    if (y >= maxY) {
      return
    }

    // Filter live globe targets
    const filteredEvents: GlobeEvent[] = []
    const eventById = new Map<string, GlobeEvent>()
    const listItems: ListboxItem[] = []
    for (let i = 0; i < state.events.length; i++) {
      const ev = state.events[i]
      if (!ev) {
        continue
      }
      if (eventMatchesQuery(ev, state.category, state.searchQuery)) {
        filteredEvents.push(ev)
        eventById.set(ev.id, ev)
        listItems.push({ value: ev.id, label: formatEventLabel(ev) })
      }
    }

    const showArchive = rect.rows >= 16 && maxY - y >= 7
    const targetHeaderText = `GLOBE TARGETS (${filteredEvents.length})`

    // Section header for Targets
    if (maxY - y >= 3) {
      let hx = text(frame, inner.x, y, targetHeaderText, SECTION_STYLE, inner)
      if (!inlineStat) {
        const rightStatBudget = Math.max(0, inner.x + inner.columns - hx - 1)
        if (rightStatBudget >= 10) {
          const shownStat = truncate(statText, rightStatBudget)
          const sx = inner.x + inner.columns - widthOf(shownStat)
          text(
            frame,
            sx,
            y,
            shownStat,
            isScanning ? STAT_SCAN_HDR_STYLE : STAT_HDR_STYLE,
            inner,
          )
        }
      } else {
        const ruleRoom = inner.x + inner.columns - hx - 1
        if (ruleRoom > 2) {
          text(frame, hx + 1, y, "─".repeat(ruleRoom), RULE_STYLE, inner)
        }
      }
      y += 1
    }

    const remainingRows = Math.max(1, maxY - y)
    const maxTargetShare = Math.max(3, Math.floor((remainingRows - 1) * 0.48))
    const desiredTargetRows = Math.max(2, Math.min(maxTargetShare, Math.max(2, filteredEvents.length)))
    const targetRows = showArchive
      ? Math.min(desiredTargetRows, Math.max(2, remainingRows - 4))
      : remainingRows

    // 3. Live Target Listbox
    const listRect: Rect = { x: inner.x, y, columns: inner.columns, rows: targetRows }
    Listbox.Root(
      frame,
      {
        id: "event-list",
        label: "Globe Targets",
        items: listItems,
        value: state.selectedEventId,
        activation: "automatic",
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
        Listbox.Content(root, listRect, (content) => {
          const items = content.api.items()
          if (items.length === 0) {
            text(
              frame,
              content.rect.x,
              content.rect.y,
              truncate("No live globe targets match current filter.", content.rect.columns),
              EMPTY_STYLE,
              content.rect,
            )
            return
          }
          const at = content.api.current()
          const index = Math.max(
            0,
            items.findIndex((item) => item.value === at),
          )
          const { x: lx, y: ly, columns: lw, rows: lh } = content.rect
          let offset = Math.min(content.state.offset, Math.max(0, items.length - lh))
          if (
            content.state.reveal ||
            index !== content.state.shown ||
            lh !== content.state.shownRows
          ) {
            offset = scrollIntoView(offset, index, lh, items.length)
            content.state.reveal = false
            content.state.shown = index
            content.state.shownRows = lh
          }
          content.state.offset = offset
          content.state.shownTotal = items.length

          for (let row = 0; row < lh && offset + row < items.length; row++) {
            const listItem = items[offset + row]
            if (!listItem) {
              continue
            }
            const ev = eventById.get(listItem.value)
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
                const isSelected = item.api.isSelected(item.value)
                const isCurrent = item.api.current() === item.value
                const focusedHighlight = isCurrent && item.focusWithin
                const rowBg = focusedHighlight
                  ? item.theme.highlight
                  : isSelected
                    ? BG_SELECTED
                    : BG_PANEL
                paint(item.frame, item.rect, rowBg)

                if (!ev) {
                  text(
                    item.frame,
                    item.rect.x,
                    item.rect.y,
                    truncate(item.label, item.rect.columns),
                    focusedHighlight ? item.theme.highlight : ROW_TEXT_STYLE,
                    item.rect,
                  )
                  return
                }

                const marker = isSelected ? "▸ " : "  "
                const badgeText = `[${CATEGORY_BADGE[ev.category]}] `
                const bodyText = formatEventBody(ev)
                const metricText = item.rect.columns >= 44 ? ` ${ev.metricLabel}` : ""
                const metricW = widthOf(metricText)

                const catColor = CATEGORY_COLOR[ev.category]
                const markerStyle: StyleInput = focusedHighlight
                  ? item.theme.highlight
                  : { fg: catColor, bg: isSelected ? "#142438" : "#0a1019", bold: true }
                const badgeStyle: StyleInput = focusedHighlight
                  ? item.theme.highlight
                  : { fg: catColor, bg: isSelected ? "#142438" : "#0a1019", bold: true }
                const bodyStyle: StyleInput = focusedHighlight
                  ? item.theme.highlight
                  : isSelected
                    ? ROW_SELECTED_TEXT
                    : ROW_TEXT_STYLE
                const metricStyle: StyleInput = focusedHighlight
                  ? item.theme.highlight
                  : isSelected
                    ? ROW_METRIC_SELECTED
                    : ROW_METRIC_STYLE

                let rx = item.rect.x
                rx = text(item.frame, rx, item.rect.y, marker, markerStyle, item.rect)
                rx = text(item.frame, rx, item.rect.y, badgeText, badgeStyle, item.rect)

                const rightReserve = metricW > 0 && item.rect.x + item.rect.columns - rx > metricW + 8 ? metricW : 0
                const bodyRoom = Math.max(0, item.rect.x + item.rect.columns - rx - rightReserve)
                if (bodyRoom > 0) {
                  text(
                    item.frame,
                    rx,
                    item.rect.y,
                    truncate(bodyText, bodyRoom),
                    bodyStyle,
                    item.rect,
                  )
                }
                if (rightReserve > 0) {
                  const mx = item.rect.x + item.rect.columns - rightReserve
                  text(item.frame, mx, item.rect.y, metricText, metricStyle, item.rect)
                }
              },
              partItem,
            )
          }
        })
      },
    )

    y += targetRows

    // 4. 100k Instant-Filter Archive Feed (ScrollArea + drawMatches)
    if (!showArchive || y >= maxY) {
      return
    }

    const archiveHdr = "100K+ ARCHIVE FEED "
    const ahx = text(frame, inner.x, y, archiveHdr, SECTION_STYLE, inner)
    const archiveStatBudget = Math.max(0, inner.x + inner.columns - ahx - 1)
    if (archiveStatBudget >= 10) {
      const compactCount = `${formatCommas(filter.count)} rows`
      const csW = widthOf(compactCount)
      const ruleW = Math.max(0, inner.x + inner.columns - ahx - csW - 2)
      if (ruleW > 1) {
        text(frame, ahx, y, "─".repeat(ruleW), RULE_STYLE, inner)
      }
      text(
        frame,
        inner.x + inner.columns - csW,
        y,
        compactCount,
        isScanning ? STAT_SCAN_HDR_STYLE : STAT_HDR_STYLE,
        inner,
      )
    }
    y += 1

    const archiveRows = maxY - y
    if (archiveRows <= 0) {
      return
    }

    const archiveRect: Rect = { x: inner.x, y, columns: inner.columns, rows: archiveRows }
    ScrollArea.Root(
      frame,
      {
        id: "telemetry-archive",
        label: "Telemetry Archive",
        total: filter.count,
        offset: state.logScrollOffset,
        onOffsetChange: (offset) => {
          actions.setLogScrollOffset(offset)
        },
      },
      (area) => {
        ScrollArea.Viewport(area, archiveRect, (viewport) => {
          const { x: vx, y: vy, rows: vh, columns: vw } = viewport.rect
          if (filter.count === 0) {
            text(
              frame,
              vx,
              vy,
              truncate("No archive records match query.", vw),
              EMPTY_STYLE,
              viewport.rect,
            )
            return
          }
          const offset = viewport.api.offset()
          const lineBudget = vw >= 12 ? vw - 1 : vw
          const activeMatchStyle = trimmed.length > 0 ? MATCH_STYLE_SEARCH : MATCH_STYLE_CATEGORY
          for (let row = 0; row < vh && offset + row < filter.count; row++) {
            const lineIdx = filter.at(offset + row)
            if (lineIdx < 0) {
              continue
            }
            const rawLine = state.logLines[lineIdx] ?? ""
            const shownLine = truncate(rawLine, lineBudget)
            const kind = state.logKinds[lineIdx] ?? 0
            const rowStyle = LOG_KIND_STYLES[kind] ?? ROW_TEXT_STYLE
            drawMatches(
              frame,
              vx,
              vy + row,
              shownLine,
              effectiveQuery,
              rowStyle,
              viewport.rect,
              activeMatchStyle,
            )
          }
        })
      },
    )
  }

  return { draw }
}
