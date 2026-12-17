import type {
  ActionSource,
  EarthOpsActions,
  EarthOpsState,
  GlobeEvent,
  InspectorTab,
  LayerFlags,
  TelemetryCategory,
  VisualMode,
} from "../types.ts"
import {
  createInitialGlobeEvents,
  formatLiveTelemetryLine,
  generateTelemetryArchive,
  mulberry32,
  stepOrbitalAndFlightPositions,
} from "./telemetry.ts"

const ARCHIVE_INITIAL_COUNT = 100_000
const INGEST_INTERVAL_MS = 650
const SPARKLINE_INTERVAL_MS = 900
const MAX_AGENT_LOG_ENTRIES = 60
const DEFAULT_CAMERA_LAT = 24
const DEFAULT_CAMERA_LON = 138
const DEFAULT_CAMERA_ZOOM = 1.0

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value
}

function wrapLon(lon: number): number {
  let wrapped = (((lon + 180) % 360) + 360) % 360 - 180
  if (wrapped <= -180) wrapped += 360
  return wrapped
}

function findEventById(events: readonly GlobeEvent[], id: string): GlobeEvent | null {
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!
    if (ev.id === id) {
      return ev
    }
  }
  return null
}

function findLargestQuake(
  events: readonly GlobeEvent[],
  preferLive: boolean = false,
): GlobeEvent | null {
  let bestLive: GlobeEvent | null = null
  let bestAny: GlobeEvent | null = null
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!
    if (ev.category !== "quake") {
      continue
    }
    if (ev.liveSource === true && (bestLive === null || ev.severity > bestLive.severity)) {
      bestLive = ev
    }
    if (bestAny === null || ev.severity > bestAny.severity) {
      bestAny = ev
    }
  }
  if (preferLive && bestLive !== null) {
    return bestLive
  }
  return bestAny
}

function findTopHazard(events: readonly GlobeEvent[]): GlobeEvent | null {
  let best: GlobeEvent | null = null
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!
    if (ev.category !== "hazard") {
      continue
    }
    if (best === null || ev.severity > best.severity) {
      best = ev
    }
  }
  return best
}

function findBestLiveAdsb(events: readonly GlobeEvent[]): GlobeEvent | null {
  let bestLive: GlobeEvent | null = null
  let bestFallback: GlobeEvent | null = null
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!
    if (ev.category !== "flight") {
      continue
    }
    if (ev.liveSource === true) {
      if (
        bestLive === null ||
        ev.severity > bestLive.severity ||
        (ev.severity === bestLive.severity && ev.altKm > bestLive.altKm)
      ) {
        bestLive = ev
      }
    }
    if (
      bestFallback === null ||
      ev.severity > bestFallback.severity ||
      (ev.severity === bestFallback.severity && ev.altKm > bestFallback.altKm)
    ) {
      bestFallback = ev
    }
  }
  return bestLive ?? bestFallback
}

function findIssEvent(events: readonly GlobeEvent[]): GlobeEvent | null {
  const exact = findEventById(events, "orbit-iss")
  if (exact !== null) {
    return exact
  }
  for (let i = 0; i < events.length; i++) {
    const ev = events[i]!
    if (ev.category === "orbit") {
      return ev
    }
  }
  return null
}

/** Returns true if `event` matches the active category filter and whitespace-separated search tokens. */
export function eventMatchesQuery(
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
  const extraTags =
    event.category === "hazard"
      ? "hazard eonet nasa"
      : event.category === "flight" && event.liveSource === true
        ? "adsb mil transponder live"
        : ""
  const haystack =
    `${event.category} ${extraTags} ${event.code} ${event.name} ${event.region} ${event.metricLabel} ${event.detail} ${event.destCode ?? ""} ${event.aircraftType ?? ""} ${event.squawk ?? ""}`.toLowerCase()
  const tokens = trimmed.split(" ")
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    if (token.length > 0 && !haystack.includes(token)) {
      return false
    }
  }
  return true
}

/** Creates the initial EARTH-OPS application state with 48 live globe targets and 100,000 archive log lines. */
export function createInitialEarthOpsState(
  seed: number = 2026,
  demoMode: boolean = false,
  fixedUtcSec?: number,
): EarthOpsState {
  const normalizedSeed = seed >>> 0
  const events = createInitialGlobeEvents(normalizedSeed)
  const archive = generateTelemetryArchive(normalizedSeed, ARCHIVE_INITIAL_COUNT)
  const flagship = findLargestQuake(events) ?? events[0]!
  let utcOffsetSec: number
  if (fixedUtcSec !== undefined) {
    utcOffsetSec = fixedUtcSec
  } else {
    const now = new Date()
    utcOffsetSec =
      now.getUTCHours() * 3600 + now.getUTCMinutes() * 60 + now.getUTCSeconds()
  }

  return {
    seed: normalizedSeed,
    elapsedMs: 0,
    utcOffsetSec,
    solarOffsetHours: 0,
    hdRender: true,
    theaterMode: false,
    theaterAmount: 0,
    paletteOpen: false,
    paletteQuery: "",
    inspectorTab: "telemetry",
    pinnedEventId: null,
    rulerDrawStartedAtMs: 0,
    visualMode: "optical",
    category: "all",
    searchQuery: "",
    selectedEventId: flagship.id,
    camera: {
      lat: DEFAULT_CAMERA_LAT,
      lon: DEFAULT_CAMERA_LON,
      zoom: DEFAULT_CAMERA_ZOOM,
      autoSpin: true,
      trackingId: null,
    },
    layers: {
      quakes: true,
      hazards: true,
      flights: true,
      orbits: true,
      cables: true,
      clouds: true,
      grid: true,
      nightLights: true,
      aurora: true,
      labels: true,
    },
    liveFeeds: {
      status: "simulated",
      feedsOk: 0,
      feedsTotal: 5,
      usgsLive: false,
      nasaLive: false,
      adsbLive: false,
      issLive: false,
      noaaLive: false,
      usgsCount: 0,
      nasaCount: 0,
      adsbCount: 0,
      issVisibility: "DAYLIGHT",
      kpIndex: 3.3,
      kpLabel: "QUIET",
      kpHistory: [
        1.7, 2.0, 2.3, 1.7, 2.7, 3.0, 2.3, 2.0, 1.7, 1.3, 2.0, 2.3,
        3.3, 3.0, 2.7, 2.0, 1.7, 2.3, 2.7, 3.0, 2.3, 2.0, 1.7, 1.3,
      ],
      lastSyncUtc: "--:--:--",
      lastError: "",
    },
    events,
    logLines: archive.lines,
    logKinds: archive.kinds,
    logScrollOffset: 0,
    lastFilterMs: 0,
    filterScanning: false,
    totalIngested: archive.lines.length,
    agentLog: [
      {
        id: 1,
        timeSec: 0,
        source: "system",
        summary: `EARTH-OPS uplink online · ${events.length} targets · ${archive.lines.length} archive records`,
      },
    ],
    nextLogId: 2,
    agentActionsCount: 0,
    lastActionLabel: "UPLINK ONLINE",
    lastActionSource: "system",
    lastActionAtMs: 0,
    demoMode,
    showHelp: false,
    lockedScreenPos: { x: 0, y: 0, visible: false },
    lastGlobeRect: { x: 0, y: 0, columns: 0, rows: 0 },
    liveLat: DEFAULT_CAMERA_LAT,
    liveLon: DEFAULT_CAMERA_LON,
    liveZoom: DEFAULT_CAMERA_ZOOM,
  }
}

/** Creates the imperative action dispatchers and live simulation ticker bound to `state`. */
export function createEarthOpsActions(
  state: EarthOpsState,
  onSyncRequest?: () => void,
): EarthOpsActions {
  const rng = mulberry32((state.seed ^ 0x517cc1b7) >>> 0)
  let ingestAccumMs = 0
  let sparkAccumMs = 0

  function recordAction(
    source: ActionSource,
    label: string,
    summary: string,
    appendLog: boolean = true,
  ): void {
    state.lastActionLabel = label
    state.lastActionSource = source
    state.lastActionAtMs = state.elapsedMs
    if (source === "agent") {
      state.agentActionsCount += 1
    }
    if (!appendLog) {
      return
    }
    state.agentLog.push({
      id: state.nextLogId,
      timeSec: Math.round((state.elapsedMs / 1000) * 10) / 10,
      source,
      summary,
    })
    state.nextLogId += 1
    if (state.agentLog.length > MAX_AGENT_LOG_ENTRIES) {
      state.agentLog.splice(0, state.agentLog.length - MAX_AGENT_LOG_ENTRIES)
    }
  }

  function appendLiveTelemetryLine(): void {
    const clockSec = Math.floor(state.utcOffsetSec + state.elapsedMs / 1000)
    const entry = formatLiveTelemetryLine(rng, state.events, clockSec)
    const nextIdx = state.logLines.length
    if (nextIdx >= state.logKinds.length) {
      const nextCapacity = Math.max(1024, state.logKinds.length * 2)
      const grown = new Uint8Array(nextCapacity)
      grown.set(state.logKinds)
      state.logKinds = grown
    }
    state.logKinds[nextIdx] = entry.kind
    state.logLines.push(entry.line)
    state.totalIngested += 1
  }

  function stepSparklineHistories(): void {
    for (let i = 0; i < state.events.length; i++) {
      const ev = state.events[i]!
      if (ev.liveSource === true || ev.trackPoints !== undefined) {
        continue
      }
      const history = ev.history
      if (history.length === 0) {
        continue
      }
      let nextVal = history[history.length - 1]!
      if (ev.category === "quake") {
        const baseline = ev.severity
        nextVal = clamp(nextVal + (rng() - 0.5) * 0.42 + (baseline - nextVal) * 0.25, 0.5, 9.5)
      } else if (ev.category === "hazard") {
        const baseline = ev.severity
        nextVal = clamp(nextVal + (rng() - 0.5) * 0.35 + (baseline - nextVal) * 0.25, 1.0, 10.0)
      } else if (ev.category === "flight") {
        const baseline = ev.severity
        nextVal = clamp(nextVal + (rng() - 0.5) * 16 + (baseline - nextVal) * 0.22, 110, 720)
      } else if (ev.category === "orbit") {
        const baseline = ev.severity
        nextVal = clamp(nextVal + (rng() - 0.5) * 1.1 + (baseline - nextVal) * 0.3, 60, 90)
      } else {
        const baseline = ev.severity / 1000
        nextVal = clamp(
          nextVal + (rng() - 0.5) * (baseline * 0.08) + (baseline - nextVal) * 0.25,
          10,
          400,
        )
      }
      for (let j = 0; j < history.length - 1; j++) {
        history[j] = history[j + 1]!
      }
      history[history.length - 1] = Math.round(nextVal * 100) / 100
    }
  }

  function selectEvent(id: string, source: ActionSource, slewCamera: boolean = true): void {
    const ev = findEventById(state.events, id)
    if (ev === null) {
      return
    }
    const prevSelected = state.selectedEventId
    state.selectedEventId = ev.id
    if (
      prevSelected !== ev.id &&
      state.pinnedEventId !== null &&
      state.pinnedEventId !== ev.id
    ) {
      state.rulerDrawStartedAtMs = state.elapsedMs
    }
    if (slewCamera) {
      state.camera.lat = clamp(ev.lat, -85, 85)
      state.camera.lon = wrapLon(ev.lon)
      state.camera.zoom = ev.category === "orbit" ? 1.18 : 1.24
      state.camera.autoSpin = false
      state.camera.trackingId =
        ev.category === "orbit" || ev.category === "flight" ? ev.id : null
    }
    recordAction(
      source,
      `LOCK ${ev.code}`,
      `Locked target ${ev.name} (${ev.region})`,
    )
  }

  function setCategory(category: TelemetryCategory, source: ActionSource): void {
    state.category = category
    state.logScrollOffset = 0
    const current = findEventById(state.events, state.selectedEventId)
    if (current === null || !eventMatchesQuery(current, category, state.searchQuery)) {
      for (let i = 0; i < state.events.length; i++) {
        const candidate = state.events[i]!
        if (eventMatchesQuery(candidate, category, state.searchQuery)) {
          state.selectedEventId = candidate.id
          break
        }
      }
    }
    recordAction(
      source,
      `CAT ${category.toUpperCase()}`,
      `Filtered telemetry stream to ${category.toUpperCase()}`,
    )
  }

  function setSearchQuery(query: string, source: ActionSource): void {
    const prev = state.searchQuery
    state.searchQuery = query
    state.logScrollOffset = 0
    const label = query.trim().length > 0 ? `QUERY "${query.trim()}"` : "CLEAR QUERY"
    const shouldLog = source === "agent" || (prev.trim().length > 0 && query.trim().length === 0)
    recordAction(
      source,
      label,
      query.trim().length > 0
        ? `Search filter set to "${query.trim()}"`
        : "Cleared telemetry search query",
      shouldLog,
    )
  }

  function setVisualMode(mode: VisualMode, source: ActionSource): void {
    state.visualMode = mode
    recordAction(
      source,
      `MODE ${mode.toUpperCase()}`,
      `Switched globe optics to ${mode.toUpperCase()}`,
    )
  }

  function setInspectorTab(tab: InspectorTab, source: ActionSource): void {
    state.inspectorTab = tab
    recordAction(
      source,
      `TAB ${tab.toUpperCase()}`,
      `Switched Target Inspector to ${tab.toUpperCase()} view`,
    )
  }

  function pinReferenceEvent(id: string | null, source: ActionSource): void {
    if (id === null || id === state.pinnedEventId) {
      state.pinnedEventId = null
      recordAction(
        source,
        "UNPIN REF A",
        "Cleared geodesic ruler Reference A pin",
      )
      return
    }
    const ev = findEventById(state.events, id)
    if (ev === null) {
      return
    }
    state.pinnedEventId = ev.id
    state.rulerDrawStartedAtMs = state.elapsedMs
    recordAction(
      source,
      `PIN ${ev.code}`,
      `Pinned geodesic Reference A anchor: ${ev.name} (${ev.region})`,
    )
  }

  function setCameraLat(lat: number, source: ActionSource): void {
    const clamped = clamp(lat, -85, 85)
    state.camera.lat = clamped
    state.camera.trackingId = null
    recordAction(
      source,
      `LAT ${clamped.toFixed(1)}°`,
      `Slewed camera latitude to ${clamped.toFixed(1)}°`,
      source === "agent",
    )
  }

  function setCameraLon(lon: number, source: ActionSource): void {
    const wrapped = wrapLon(lon)
    state.camera.lon = wrapped
    state.camera.trackingId = null
    state.camera.autoSpin = false
    recordAction(
      source,
      `LON ${wrapped.toFixed(1)}°`,
      `Slewed camera longitude to ${wrapped.toFixed(1)}°`,
      source === "agent",
    )
  }

  function setCameraZoom(zoom: number, source: ActionSource): void {
    const clamped = clamp(zoom, 0.6, 3.2)
    state.camera.zoom = clamped
    recordAction(
      source,
      `ZOOM ${clamped.toFixed(2)}x`,
      `Adjusted camera zoom to ${clamped.toFixed(2)}x`,
      source === "agent",
    )
  }

  function setSolarOffsetHours(hours: number, source: ActionSource): void {
    const clamped = clamp(hours, -12, 12)
    state.solarOffsetHours = clamped
    const sign = clamped > 0 ? "+" : ""
    const label = clamped === 0 ? "SOLAR LIVE UTC" : `SOLAR ${sign}${clamped.toFixed(1)}h`
    const summary =
      clamped === 0
        ? "Synced solar terminator to live UTC"
        : `Adjusted solar terminator offset to ${sign}${clamped.toFixed(1)}h UTC`
    recordAction(source, label, summary, source === "agent")
  }

  function toggleHdRender(source: ActionSource): void {
    state.hdRender = !state.hdRender
    recordAction(
      source,
      state.hdRender ? "HD RGBA ON" : "HD RGBA OFF",
      state.hdRender
        ? "Enabled high-resolution RGBA globe rendering"
        : "Switched to half-block ANSI globe rendering",
    )
  }

  function toggleTheaterMode(source: ActionSource): void {
    state.theaterMode = !state.theaterMode
    recordAction(
      source,
      state.theaterMode ? "THEATER ON" : "THEATER OFF",
      state.theaterMode
        ? "Entered full-screen Orbital Theater mode"
        : "Returned to EARTH-OPS Command Deck layout",
    )
  }

  function setPaletteOpen(open: boolean, source: ActionSource): void {
    state.paletteOpen = open
    if (open) {
      state.paletteQuery = ""
    }
    recordAction(
      source,
      open ? "PALETTE OPEN" : "PALETTE CLOSE",
      open ? "Opened Ctrl+K command palette" : "Closed Ctrl+K command palette",
      source === "agent",
    )
  }

  function setPaletteQuery(query: string): void {
    state.paletteQuery = query
  }

  function toggleAutoSpin(source: ActionSource): void {
    state.camera.autoSpin = !state.camera.autoSpin
    if (state.camera.autoSpin) {
      state.camera.trackingId = null
    }
    recordAction(
      source,
      state.camera.autoSpin ? "SPIN ON" : "SPIN OFF",
      state.camera.autoSpin ? "Enabled orbital auto-spin" : "Paused orbital auto-spin",
    )
  }

  function toggleLayer(layer: keyof LayerFlags, value: boolean, source: ActionSource): void {
    switch (layer) {
      case "quakes":
        state.layers.quakes = value
        break
      case "hazards":
        state.layers.hazards = value
        break
      case "flights":
        state.layers.flights = value
        break
      case "orbits":
        state.layers.orbits = value
        break
      case "cables":
        state.layers.cables = value
        break
      case "clouds":
        state.layers.clouds = value
        break
      case "grid":
        state.layers.grid = value
        break
      case "nightLights":
        state.layers.nightLights = value
        break
      case "aurora":
        state.layers.aurora = value
        break
      case "labels":
        state.layers.labels = value
        break
    }
    recordAction(
      source,
      `${layer.toUpperCase()} ${value ? "ON" : "OFF"}`,
      `Layer ${layer} ${value ? "enabled" : "disabled"}`,
    )
  }

  function lockLargestQuake(source: ActionSource): void {
    const quake = findLargestQuake(state.events, state.liveFeeds.usgsLive)
    if (quake === null) {
      return
    }
    state.layers.quakes = true
    const prevSelected = state.selectedEventId
    state.selectedEventId = quake.id
    if (
      prevSelected !== quake.id &&
      state.pinnedEventId !== null &&
      state.pinnedEventId !== quake.id
    ) {
      state.rulerDrawStartedAtMs = state.elapsedMs
    }
    state.camera.lat = clamp(quake.lat, -85, 85)
    state.camera.lon = wrapLon(quake.lon)
    state.camera.zoom = 1.24
    state.camera.autoSpin = false
    state.camera.trackingId = null
    recordAction(
      source,
      `LOCK ${quake.code}`,
      `Locked largest seismic event ${quake.name} (${quake.region})`,
    )
  }

  function lockTopHazard(source: ActionSource): void {
    const hazard = findTopHazard(state.events)
    if (hazard === null) {
      return
    }
    state.layers.hazards = true
    const prevSelected = state.selectedEventId
    state.selectedEventId = hazard.id
    if (
      prevSelected !== hazard.id &&
      state.pinnedEventId !== null &&
      state.pinnedEventId !== hazard.id
    ) {
      state.rulerDrawStartedAtMs = state.elapsedMs
    }
    state.camera.lat = clamp(hazard.lat, -85, 85)
    state.camera.lon = wrapLon(hazard.lon)
    state.camera.zoom = 1.24
    state.camera.autoSpin = false
    state.camera.trackingId = null
    recordAction(
      source,
      `LOCK ${hazard.code}`,
      `Locked top natural hazard ${hazard.name} (${hazard.region})`,
    )
  }

  function lockLiveAdsb(source: ActionSource): void {
    state.layers.flights = true
    const target = findBestLiveAdsb(state.events)
    if (target === null) {
      return
    }
    const prevSelected = state.selectedEventId
    state.selectedEventId = target.id
    if (
      prevSelected !== target.id &&
      state.pinnedEventId !== null &&
      state.pinnedEventId !== target.id
    ) {
      state.rulerDrawStartedAtMs = state.elapsedMs
    }
    state.camera.lat = clamp(target.lat, -85, 85)
    state.camera.lon = wrapLon(target.lon)
    state.camera.zoom = 1.24
    state.camera.autoSpin = false
    state.camera.trackingId = target.id
    recordAction(
      source,
      `LOCK ${target.code}`,
      target.liveSource === true
        ? `Locked live ADS-B target ${target.name} (${target.metricLabel})`
        : `Locked airborne target ${target.name} (${target.metricLabel})`,
    )
  }

  function trackIss(source: ActionSource): void {
    const iss = findIssEvent(state.events)
    if (iss === null) {
      return
    }
    state.layers.orbits = true
    const prevSelected = state.selectedEventId
    state.selectedEventId = iss.id
    if (
      prevSelected !== iss.id &&
      state.pinnedEventId !== null &&
      state.pinnedEventId !== iss.id
    ) {
      state.rulerDrawStartedAtMs = state.elapsedMs
    }
    state.camera.lat = clamp(iss.lat, -85, 85)
    state.camera.lon = wrapLon(iss.lon)
    state.camera.zoom = 1.18
    state.camera.autoSpin = false
    state.camera.trackingId = iss.id
    recordAction(
      source,
      "TRACK ISS",
      `Locked live orbital telemetry on ${iss.name}`,
    )
  }

  function resetView(source: ActionSource): void {
    state.camera.lat = DEFAULT_CAMERA_LAT
    state.camera.lon = DEFAULT_CAMERA_LON
    state.camera.zoom = DEFAULT_CAMERA_ZOOM
    state.camera.autoSpin = true
    state.camera.trackingId = null
    state.solarOffsetHours = 0
    state.category = "all"
    state.searchQuery = ""
    state.logScrollOffset = 0
    recordAction(source, "RESET VIEW", "Reset globe view, filters, and orbital auto-spin")
  }

  function requestLiveSync(source: ActionSource): void {
    recordAction(
      source,
      "LIVE SYNC",
      "Requested live planetary telemetry sync (USGS · NASA · ADS-B · ISS · NOAA)",
    )
    if (onSyncRequest !== undefined) {
      onSyncRequest()
    }
  }

  function setLogScrollOffset(offset: number): void {
    state.logScrollOffset = Math.max(0, Math.floor(offset))
  }

  function toggleHelp(): void {
    state.showHelp = !state.showHelp
  }

  function toggleDemoMode(): void {
    state.demoMode = !state.demoMode
    recordAction(
      "system",
      state.demoMode ? "DEMO ON" : "DEMO OFF",
      state.demoMode ? "Demo director mode enabled" : "Demo director mode paused",
    )
  }

  function tick(deltaMs: number): void {
    const dt = clamp(deltaMs, 0, 250)
    if (dt <= 0) {
      return
    }
    state.elapsedMs += dt
    const deltaSec = dt / 1000
    const totalSec = state.elapsedMs / 1000

    stepOrbitalAndFlightPositions(state.events, deltaSec, totalSec)

    if (state.camera.trackingId !== null) {
      const tracked = findEventById(state.events, state.camera.trackingId)
      if (tracked !== null) {
        state.camera.lat = clamp(tracked.lat, -85, 85)
        state.camera.lon = wrapLon(tracked.lon)
      }
    } else if (state.camera.autoSpin) {
      state.camera.lon = wrapLon(state.camera.lon + deltaSec * 4.5)
    }

    ingestAccumMs += dt
    while (ingestAccumMs >= INGEST_INTERVAL_MS) {
      ingestAccumMs -= INGEST_INTERVAL_MS
      appendLiveTelemetryLine()
    }

    sparkAccumMs += dt
    if (sparkAccumMs >= SPARKLINE_INTERVAL_MS) {
      sparkAccumMs -= SPARKLINE_INTERVAL_MS
      stepSparklineHistories()
    }
  }

  return {
    selectEvent,
    setCategory,
    setSearchQuery,
    setVisualMode,
    setInspectorTab,
    pinReferenceEvent,
    setCameraLat,
    setCameraLon,
    setCameraZoom,
    setSolarOffsetHours,
    toggleHdRender,
    toggleTheaterMode,
    setPaletteOpen,
    setPaletteQuery,
    toggleAutoSpin,
    toggleLayer,
    lockLargestQuake,
    lockTopHazard,
    lockLiveAdsb,
    trackIss,
    resetView,
    requestLiveSync,
    setLogScrollOffset,
    toggleHelp,
    toggleDemoMode,
    tick,
  }
}
