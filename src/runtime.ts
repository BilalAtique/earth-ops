import {
  createSpring,
  defaultTheme,
  type Frame,
  type Key,
  matchesShortcut,
  mergeThemes,
  paint,
  type Rect,
  split,
  type StyleInput,
  type Theme,
} from "tui"
import type {
  AgentAction,
  AgentApp,
  AgentResult,
  AgentSnapshot,
  AgentStep,
} from "tui/agent"
import { createEarthOpsActions, createInitialEarthOpsState } from "./data/state.ts"
import { clampZoom, createGlobeCamera, type GlobeCamera } from "./globe/camera.ts"
import { drawGlobe } from "./globe/renderer.ts"
import type {
  ActionSource,
  EarthOpsActions,
  EarthOpsState,
  InspectorTab,
  VisualMode,
} from "./types.ts"
import { drawControlsPanel } from "./ui/controls-panel.ts"
import { drawBottomBar, drawHelpOverlay, drawTopBar } from "./ui/hud.ts"
import { drawInspectorPanel } from "./ui/inspector-panel.ts"
import { createCommandPalette } from "./ui/palette.ts"
import { createTelemetryPanel } from "./ui/telemetry-panel.ts"

export interface EarthOpsRuntimeOptions {
  seed?: number
  demoMode?: boolean
  visualMode?: VisualMode
  live?: boolean
  onLiveSync?: () => void
  onQuit?: () => void
}

export interface EarthOpsAgentDriver {
  snapshot: () => AgentSnapshot
  act: (input: { steps: readonly AgentStep[] }) => AgentResult
}

export interface EarthOpsRuntime {
  state: EarthOpsState
  actions: EarthOpsActions
  camera: GlobeCamera
  view: (frame: Frame) => void
  keys: (key: Key, frame: Frame) => boolean
  allow: (action: AgentAction) => boolean
  bindApp: (app: AgentApp) => void
  theme: Theme
}

const BACKDROP_STYLE: StyleInput = { bg: "#070e18" }

const DEEP_SPACE_THEME: Theme = mergeThemes(defaultTheme, {
  primary: { fg: "#22d3ee", bold: true },
  success: { fg: "#34d399", bold: true },
  destructive: { fg: "#ff4d5a", bold: true },
  muted: { fg: "#64748b" },
  highlight: { fg: "#071018", bg: "#22d3ee", bold: true },
  selected: { fg: "#ffd147", bold: true },
  code: { fg: "#7dd3fc" },
  link: { fg: "#38bdf8", underline: true },
  heading: { fg: "#f8fafc", bold: true },
  border: { fg: "#2a455d" },
  match: { fg: "#071018", bg: "#22d3ee", bold: true },
  disabled: { fg: "#475569" },
  hover: { fg: "#67e8f9", underline: true },
  active: { fg: "#22d3ee", bold: true, underline: true },
  warning: { fg: "#f59e0b", bold: true },
  info: { fg: "#38bdf8" },
  selection: { bg: "#142438" },
  focusBorder: { fg: "#22d3ee", bold: true },
  surface: { bg: "#0a1019" },
})

function nextVisualMode(mode: VisualMode): VisualMode {
  if (mode === "optical") {
    return "night-ops"
  }
  if (mode === "night-ops") {
    return "thermal"
  }
  if (mode === "thermal") {
    return "radar"
  }
  return "optical"
}

function nextInspectorTab(tab: InspectorTab): InspectorTab {
  if (tab === "telemetry") {
    return "chart"
  }
  if (tab === "chart") {
    return "stats"
  }
  return "telemetry"
}

function isPointInRect(x: number, y: number, rect: Rect): boolean {
  return (
    rect.columns > 0 &&
    rect.rows > 0 &&
    x >= rect.x &&
    x < rect.x + rect.columns &&
    y >= rect.y &&
    y < rect.y + rect.rows
  )
}

function isDeniedAgentRef(ref: string): boolean {
  return ref === "help-dialog" || ref === "close-help"
}

function isAllowedAgentRef(ref: string): boolean {
  if (ref.length === 0 || isDeniedAgentRef(ref)) {
    return false
  }
  if (
    ref === "telemetry-search" ||
    ref === "palette-input" ||
    ref === "palette-list" ||
    ref === "layer-tabs" ||
    ref === "inspector-tabs" ||
    ref === "event-list" ||
    ref === "nearby-list" ||
    ref === "telemetry-archive" ||
    ref === "visual-mode" ||
    ref === "btn-biggest-quake" ||
    ref === "btn-track-iss" ||
    ref === "btn-pin-ruler" ||
    ref === "btn-toggle-spin" ||
    ref === "btn-theater" ||
    ref === "btn-reset-view" ||
    ref === "btn-sync-live" ||
    ref === "cam-lat" ||
    ref === "cam-lon" ||
    ref === "cam-zoom" ||
    ref === "layer-hazards" ||
    ref === "layer-aurora" ||
    ref === "layer-labels"
  ) {
    return true
  }
  if (ref.startsWith("layer-")) {
    return true
  }
  return false
}

function computeSplitSize(total: number, ratio: number, minFirst: number, minSecond: number): number {
  if (total <= minFirst + minSecond) {
    return Math.max(1, Math.floor(total * ratio))
  }
  const desired = Math.floor(total * ratio)
  if (desired < minFirst) {
    return minFirst
  }
  if (total - desired < minSecond) {
    return total - minSecond
  }
  return desired
}

export function createEarthOpsRuntime(options: EarthOpsRuntimeOptions = {}): EarthOpsRuntime {
  const seed = options.seed !== undefined ? options.seed >>> 0 : 2026
  const demoMode = options.demoMode === true
  const onQuit = options.onQuit
  const onLiveSync = options.onLiveSync

  const state: EarthOpsState = createInitialEarthOpsState(seed, demoMode)
  if (options.visualMode !== undefined) {
    state.visualMode = options.visualMode
  }

  const actions: EarthOpsActions = createEarthOpsActions(state, onLiveSync)
  const camera: GlobeCamera = createGlobeCamera({
    lat: state.camera.lat,
    lon: state.camera.lon,
    zoom: state.camera.zoom,
  })
  const telemetryPanel = createTelemetryPanel()
  const commandPalette = createCommandPalette()
  const theaterSpring = createSpring(0, { stiffness: 150, damping: 22 })

  let boundApp: AgentApp | null = null
  let pendingAgentSource: ActionSource = "user"
  let compactShowControls = false
  let lastGlobeRect: Rect = { x: 0, y: 0, columns: 0, rows: 0 }

  function getActionSource(): ActionSource {
    if (boundApp !== null) {
      if (boundApp.frame.keysFirstAllowed !== null) {
        return "agent"
      }
      pendingAgentSource = "user"
      return "user"
    }
    const resolved = pendingAgentSource
    pendingAgentSource = "user"
    return resolved
  }

  function allow(action: AgentAction): boolean {
    if (!isAllowedAgentRef(action.ref)) {
      return false
    }
    pendingAgentSource = "agent"
    return true
  }

  function bindApp(app: AgentApp): void {
    boundApp = app
  }

  function setGlobeRect(rect: Rect | undefined): void {
    if (rect && rect.columns > 0 && rect.rows > 0) {
      lastGlobeRect = {
        x: rect.x,
        y: rect.y,
        columns: rect.columns,
        rows: rect.rows,
      }
    } else {
      lastGlobeRect = { x: 0, y: 0, columns: 0, rows: 0 }
    }
    state.lastGlobeRect = {
      x: lastGlobeRect.x,
      y: lastGlobeRect.y,
      columns: lastGlobeRect.columns,
      rows: lastGlobeRect.rows,
    }
  }

  function view(frame: Frame): void {
    if (frame.delta > 0) {
      actions.tick(Math.min(100, frame.delta))
    }
    camera.step(frame, state)

    theaterSpring.to(state.theaterMode ? 1 : 0)
    const rawT = theaterSpring.update(frame)
    const t = rawT < 0 ? 0 : rawT > 1 ? 1 : rawT
    state.theaterAmount = t

    paint(frame, frame.rect, BACKDROP_STYLE)

    const [topRect, body, bottomRect] = split(frame.rect, "rows", [1, -1, 1], 0)

    if (topRect && topRect.rows > 0) {
      drawTopBar(frame, topRect, state)
    }

    setGlobeRect(undefined)

    if (body && body.columns > 0 && body.rows > 0) {
      if (frame.rect.columns >= 116) {
        const baseLeftCols = computeSplitSize(body.columns, 0.58, 36, 32)
        const baseRightCols = Math.max(0, body.columns - baseLeftCols)
        const rightCols = Math.round(baseRightCols * (1 - t))
        const showRight = rightCols >= 24

        let leftCol: Rect | undefined = body
        let rightCol: Rect | undefined = undefined
        if (showRight) {
          const leftCols = Math.max(1, body.columns - rightCols)
          const colsSplit = split(body, "columns", [leftCols, -1], 0)
          leftCol = colsSplit[0]
          rightCol = colsSplit[1]
        }

        if (leftCol && leftCol.columns > 0 && leftCol.rows > 0) {
          const baseGlobeRows = computeSplitSize(leftCol.rows, 0.73, 8, 5)
          const baseControlsRows = Math.max(0, leftCol.rows - baseGlobeRows)
          const controlsRows = Math.round(baseControlsRows * (1 - t))
          const showControls = controlsRows >= 6

          if (showControls) {
            const globeRows = Math.max(1, leftCol.rows - controlsRows)
            const [globeRect, controlsRect] = split(leftCol, "rows", [globeRows, -1], 0)
            if (globeRect && globeRect.rows > 0) {
              setGlobeRect(globeRect)
              drawGlobe(frame, globeRect, state, camera, actions)
            }
            if (controlsRect && controlsRect.rows > 0) {
              drawControlsPanel(frame, controlsRect, state, actions, getActionSource)
            }
          } else {
            setGlobeRect(leftCol)
            drawGlobe(frame, leftCol, state, camera, actions)
          }
        }

        if (rightCol && rightCol.columns >= 24 && rightCol.rows > 0) {
          const teleRows = computeSplitSize(rightCol.rows, 0.64, 8, 5)
          const [teleRect, inspRect] = split(rightCol, "rows", [teleRows, -1], 0)
          if (teleRect && teleRect.rows > 0) {
            telemetryPanel.draw(frame, teleRect, state, actions, getActionSource)
          }
          if (inspRect && inspRect.rows > 0) {
            drawInspectorPanel(frame, inspRect, state, actions, getActionSource)
          }
        }
      } else if (frame.rect.columns >= 82) {
        const baseLeftCols = computeSplitSize(body.columns, 0.54, 28, 28)
        const baseRightCols = Math.max(0, body.columns - baseLeftCols)
        const rightCols = Math.round(baseRightCols * (1 - t))
        const showRight = rightCols >= 24

        let leftCol: Rect | undefined = body
        let rightCol: Rect | undefined = undefined
        if (showRight) {
          const leftCols = Math.max(1, body.columns - rightCols)
          const colsSplit = split(body, "columns", [leftCols, -1], 0)
          leftCol = colsSplit[0]
          rightCol = colsSplit[1]
        }

        if (leftCol && leftCol.columns > 0 && leftCol.rows > 0) {
          const baseGlobeRows = computeSplitSize(leftCol.rows, 0.7, 8, 5)
          const baseControlsRows = Math.max(0, leftCol.rows - baseGlobeRows)
          const controlsRows = Math.round(baseControlsRows * (1 - t))
          const showControls = controlsRows >= 6

          if (showControls) {
            const globeRows = Math.max(1, leftCol.rows - controlsRows)
            const [globeRect, controlsRect] = split(leftCol, "rows", [globeRows, -1], 0)
            if (globeRect && globeRect.rows > 0) {
              setGlobeRect(globeRect)
              drawGlobe(frame, globeRect, state, camera, actions)
            }
            if (controlsRect && controlsRect.rows > 0) {
              drawControlsPanel(frame, controlsRect, state, actions, getActionSource)
            }
          } else {
            setGlobeRect(leftCol)
            drawGlobe(frame, leftCol, state, camera, actions)
          }
        }

        if (rightCol && rightCol.columns >= 24 && rightCol.rows > 0) {
          const teleRows = computeSplitSize(rightCol.rows, 0.64, 8, 5)
          const [teleRect, inspRect] = split(rightCol, "rows", [teleRows, -1], 0)
          if (teleRect && teleRect.rows > 0) {
            telemetryPanel.draw(frame, teleRect, state, actions, getActionSource)
          }
          if (inspRect && inspRect.rows > 0) {
            drawInspectorPanel(frame, inspRect, state, actions, getActionSource)
          }
        }
      } else {
        const baseGlobeRows = computeSplitSize(body.rows, 0.52, 6, 6)
        const baseLowerRows = Math.max(0, body.rows - baseGlobeRows)
        const lowerRows = Math.round(baseLowerRows * (1 - t))
        const showLower = lowerRows >= 6

        if (showLower) {
          const globeRows = Math.max(1, body.rows - lowerRows)
          const [globeRect, lowerRect] = split(body, "rows", [globeRows, -1], 0)
          if (globeRect && globeRect.rows > 0) {
            setGlobeRect(globeRect)
            drawGlobe(frame, globeRect, state, camera, actions)
          }
          if (lowerRect && lowerRect.rows > 0) {
            if (compactShowControls) {
              drawControlsPanel(frame, lowerRect, state, actions, getActionSource)
            } else {
              telemetryPanel.draw(frame, lowerRect, state, actions, getActionSource)
            }
          }
        } else {
          setGlobeRect(body)
          drawGlobe(frame, body, state, camera, actions)
        }
      }
    }

    if (bottomRect && bottomRect.rows > 0) {
      drawBottomBar(frame, bottomRect, state)
    }

    if (state.paletteOpen) {
      commandPalette.draw(frame, frame.rect, state, actions, getActionSource)
    }

    if (state.showHelp) {
      drawHelpOverlay(frame, frame.rect, () => {
        actions.toggleHelp()
      })
    }
  }

  function keys(key: Key, frame: Frame): boolean {
    if (frame.keysFirstAllowed === null) {
      pendingAgentSource = "user"
    }

    if (key.name === "mouse" && key.mouse) {
      if (
        !state.showHelp &&
        !state.paletteOpen &&
        lastGlobeRect.columns >= 4 &&
        lastGlobeRect.rows >= 4 &&
        (isPointInRect(key.mouse.x, key.mouse.y, lastGlobeRect) || camera.isDragging)
      ) {
        return camera.handleMouse(key, lastGlobeRect, state, actions)
      }
      return false
    }

    if (matchesShortcut(key, "ctrl+k")) {
      if (state.showHelp) {
        actions.toggleHelp()
      }
      const nextOpen = !state.paletteOpen
      actions.setPaletteOpen(nextOpen, "user")
      if (!nextOpen) {
        actions.setPaletteQuery("")
      }
      return true
    }

    const inPaletteInput =
      frame.focused === "palette-input" || frame.focused.startsWith("palette-input/")
    if (inPaletteInput) {
      if (key.name === "escape") {
        actions.setPaletteOpen(false, "user")
        actions.setPaletteQuery("")
        return true
      }
      return false
    }

    const inSearch =
      frame.focused === "telemetry-search" || frame.focused.startsWith("telemetry-search/")

    if (inSearch) {
      if (key.name === "escape") {
        if (state.searchQuery.length > 0) {
          actions.setSearchQuery("", "user")
        }
        if (!frame.focus("event-list")) {
          frame.focus("visual-mode")
        }
        return true
      }
      return false
    }

    if (key.ctrl || key.alt) {
      return false
    }

    if (key.name === "escape") {
      if (state.paletteOpen) {
        actions.setPaletteOpen(false, "user")
        actions.setPaletteQuery("")
        return true
      }
      if (state.showHelp) {
        actions.toggleHelp()
        return true
      }
      if (state.searchQuery.length > 0) {
        actions.setSearchQuery("", "user")
        return true
      }
      return false
    }

    if (state.paletteOpen) {
      return false
    }

    if (key.name === "char") {
      const ch = key.text
      if (ch === "h" || ch === "H" || ch === "?") {
        actions.toggleHelp()
        return true
      }
      if (ch === "q" || ch === "Q") {
        if (onQuit) {
          onQuit()
        }
        return true
      }
    }

    if (state.showHelp) {
      return false
    }

    if (key.name === "left") {
      state.camera.autoSpin = false
      actions.setCameraLon(state.camera.lon - 12, "user")
      return true
    }

    if (key.name === "right") {
      state.camera.autoSpin = false
      actions.setCameraLon(state.camera.lon + 12, "user")
      return true
    }

    if (key.name === "up") {
      state.camera.autoSpin = false
      actions.setCameraLat(state.camera.lat + 8, "user")
      return true
    }

    if (key.name === "down") {
      state.camera.autoSpin = false
      actions.setCameraLat(state.camera.lat - 8, "user")
      return true
    }

    if (key.name === "char") {
      const ch = key.text

      if (ch === " ") {
        actions.toggleAutoSpin("user")
        return true
      }

      if (ch === "+" || ch === "=") {
        actions.setCameraZoom(clampZoom(state.camera.zoom + 0.15), "user")
        return true
      }

      if (ch === "-" || ch === "_") {
        actions.setCameraZoom(clampZoom(state.camera.zoom - 0.15), "user")
        return true
      }

      if (ch === "v" || ch === "V") {
        actions.setVisualMode(nextVisualMode(state.visualMode), "user")
        return true
      }

      if (ch === "1") {
        actions.toggleLayer("quakes", !state.layers.quakes, "user")
        return true
      }

      if (ch === "2") {
        actions.toggleLayer("flights", !state.layers.flights, "user")
        return true
      }

      if (ch === "3") {
        actions.toggleLayer("orbits", !state.layers.orbits, "user")
        return true
      }

      if (ch === "4") {
        actions.toggleLayer("cables", !state.layers.cables, "user")
        return true
      }

      if (ch === "5") {
        actions.toggleLayer("hazards", !state.layers.hazards, "user")
        return true
      }

      if (ch === "f" || ch === "F") {
        actions.toggleTheaterMode("user")
        return true
      }

      if (ch === "x" || ch === "X") {
        const nextPin =
          state.pinnedEventId === state.selectedEventId ? null : state.selectedEventId
        actions.pinReferenceEvent(nextPin, "user")
        return true
      }

      if (ch === "i" || ch === "I") {
        actions.setInspectorTab(nextInspectorTab(state.inspectorTab), "user")
        return true
      }

      if (ch === "c" || ch === "C") {
        actions.toggleLayer("clouds", !state.layers.clouds, "user")
        return true
      }

      if (ch === "g" || ch === "G") {
        actions.toggleLayer("grid", !state.layers.grid, "user")
        return true
      }

      if (ch === "n" || ch === "N") {
        actions.toggleLayer("nightLights", !state.layers.nightLights, "user")
        return true
      }

      if (ch === "a" || ch === "A") {
        actions.toggleLayer("aurora", !state.layers.aurora, "user")
        return true
      }

      if (ch === "l" || ch === "L") {
        actions.toggleLayer("labels", !state.layers.labels, "user")
        return true
      }

      if (ch === "p" || ch === "P") {
        actions.toggleHdRender("user")
        return true
      }

      if (ch === "[") {
        actions.setSolarOffsetHours(state.solarOffsetHours - 1, "user")
        return true
      }

      if (ch === "]") {
        actions.setSolarOffsetHours(state.solarOffsetHours + 1, "user")
        return true
      }

      if (ch === "u" || ch === "U") {
        actions.requestLiveSync("user")
        return true
      }

      if (ch === "d" || ch === "D") {
        actions.toggleDemoMode()
        return true
      }

      if (ch === "r" || ch === "R") {
        actions.resetView("user")
        return true
      }

      if (ch === "m" || ch === "M") {
        compactShowControls = !compactShowControls
        return true
      }
    }

    return false
  }

  return {
    state,
    actions,
    camera,
    view,
    keys,
    allow,
    bindApp,
    theme: DEEP_SPACE_THEME,
  }
}
