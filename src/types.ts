export type TelemetryCategory = "all" | "quake" | "hazard" | "flight" | "orbit" | "cable"
export type EventCategory = "quake" | "hazard" | "flight" | "orbit" | "cable"
export type VisualMode = "optical" | "night-ops" | "thermal" | "radar"
export type InspectorTab = "telemetry" | "chart" | "stats"
export type ActionSource = "user" | "agent" | "system"
export type FeedStatus = "simulated" | "syncing" | "live" | "partial"

export interface TrackObservation {
  lat: number
  lon: number
  value: number
  timeUtc: string
}

export interface GlobeEvent {
  id: string
  category: EventCategory
  code: string
  name: string
  region: string
  lat: number
  lon: number
  /** Altitude above surface in km (0 for quakes/hazards/cables, ~10-12 for flights, 400-1200 for satellites). */
  altKm: number
  /** Primary metric: magnitude for quake, intensity for hazard, knots for flight, km/s*10 for orbit, Gbps for cable. */
  severity: number
  metricLabel: string
  detail: string
  /** Optional route endpoint for flights & submarine cables. */
  destLat: number | undefined
  destLon: number | undefined
  destCode: string | undefined
  /** Progress 0..1 along route for flights, or orbital phase/inclination for satellites. */
  progress: number | undefined
  speed: number | undefined
  inclinationDeg: number | undefined
  periodSec: number | undefined
  /** Optional live feed metadata. */
  liveSource: boolean | undefined
  tsunami: boolean | undefined
  visibility: string | undefined
  footprintKm: number | undefined
  /** Optional live ADS-B transponder metadata. */
  headingDeg: number | undefined
  aircraftType: string | undefined
  squawk: string | undefined
  /** Real historical timestamped track observations (e.g., NASA EONET storm geometry[]). */
  trackPoints: TrackObservation[] | undefined
  /** Real unit for trackPoints / history values (e.g. "kt", "Mw", "km/s"). */
  metricUnit: string | undefined
  /** 12-point telemetry history for sparkline display. */
  history: number[]
}

export interface LiveFeedTelemetry {
  status: FeedStatus
  feedsOk: number
  feedsTotal: number
  usgsLive: boolean
  nasaLive: boolean
  adsbLive: boolean
  issLive: boolean
  noaaLive: boolean
  usgsCount: number
  nasaCount: number
  adsbCount: number
  issVisibility: string
  kpIndex: number
  kpLabel: string
  /** Last 24 real NOAA 3-hour Kp readings for the Braille live chart. */
  kpHistory: number[]
  lastSyncUtc: string
  lastError: string
}

export interface LayerFlags {
  quakes: boolean
  hazards: boolean
  flights: boolean
  orbits: boolean
  cables: boolean
  clouds: boolean
  grid: boolean
  nightLights: boolean
  aurora: boolean
  labels: boolean
}

export interface AgentLogEntry {
  id: number
  timeSec: number
  source: ActionSource
  summary: string
}

export interface CameraTarget {
  lat: number
  lon: number
  zoom: number
  autoSpin: boolean
  trackingId: string | null
}

export interface EarthOpsState {
  seed: number
  elapsedMs: number
  /** Seconds since 00:00:00 UTC at app start (real wall-clock UTC in live mode). */
  utcOffsetSec: number
  /** Hours offset from real UTC solar terminator (-12..12; 0 = live UTC sun). */
  solarOffsetHours: number
  /** True uses high-resolution RGBA drawImage in kitty/Ghostty (auto-falls back to half-block). */
  hdRender: boolean
  /** Full-screen spring-animated Orbital Theater mode (collapses sidebars to showcase 3D Earth). */
  theaterMode: boolean
  /** Live spring value 0 (command deck) .. 1 (full-screen orbital theater). */
  theaterAmount: number
  /** Ctrl+K fuzzy command palette state. */
  paletteOpen: boolean
  paletteQuery: string
  /** Active view inside the Target Inspector panel. */
  inspectorTab: InspectorTab
  /** Optional pinned Reference A event id for the 3D Great-Circle Geodesic Ruler (A <-> B). */
  pinnedEventId: string | null
  /** Timestamp (state.elapsedMs) when the current A<->B geodesic ruler began drawing (for 450ms animation). */
  rulerDrawStartedAtMs: number
  visualMode: VisualMode
  category: TelemetryCategory
  searchQuery: string
  selectedEventId: string
  camera: CameraTarget
  layers: LayerFlags
  liveFeeds: LiveFeedTelemetry
  events: GlobeEvent[]
  /** 100,000+ searchable telemetry records for tui's createFilter. */
  logLines: string[]
  /** Category byte per logLine: 0=quake, 1=flight, 2=orbit, 3=cable, 4=hazard. */
  logKinds: Uint8Array
  logScrollOffset: number
  /** Honest full-query filter duration in ms (preserved until next query change). */
  lastFilterMs: number
  /** True while an incremental/full filter pass is still in progress. */
  filterScanning: boolean
  totalIngested: number
  agentLog: AgentLogEntry[]
  nextLogId: number
  agentActionsCount: number
  lastActionLabel: string
  lastActionSource: ActionSource
  lastActionAtMs: number
  demoMode: boolean
  showHelp: boolean
  /** Current projected screen position of the locked target on the globe, if visible. */
  lockedScreenPos: { x: number; y: number; visible: boolean }
  /** Last drawn globe rect in terminal cells (used for mouse routing & HD demo compositing). */
  lastGlobeRect: { x: number; y: number; columns: number; rows: number }
  /** Current live spring values mirrored for HUD readouts. */
  liveLat: number
  liveLon: number
  liveZoom: number
}

export interface EarthOpsActions {
  selectEvent: (id: string, source: ActionSource, slewCamera?: boolean) => void
  setCategory: (category: TelemetryCategory, source: ActionSource) => void
  setSearchQuery: (query: string, source: ActionSource) => void
  setVisualMode: (mode: VisualMode, source: ActionSource) => void
  setInspectorTab: (tab: InspectorTab, source: ActionSource) => void
  pinReferenceEvent: (id: string | null, source: ActionSource) => void
  setCameraLat: (lat: number, source: ActionSource) => void
  setCameraLon: (lon: number, source: ActionSource) => void
  setCameraZoom: (zoom: number, source: ActionSource) => void
  setSolarOffsetHours: (hours: number, source: ActionSource) => void
  toggleHdRender: (source: ActionSource) => void
  toggleTheaterMode: (source: ActionSource) => void
  setPaletteOpen: (open: boolean, source: ActionSource) => void
  setPaletteQuery: (query: string) => void
  toggleAutoSpin: (source: ActionSource) => void
  toggleLayer: (layer: keyof LayerFlags, value: boolean, source: ActionSource) => void
  lockLargestQuake: (source: ActionSource) => void
  lockTopHazard: (source: ActionSource) => void
  lockLiveAdsb: (source: ActionSource) => void
  trackIss: (source: ActionSource) => void
  resetView: (source: ActionSource) => void
  requestLiveSync: (source: ActionSource) => void
  setLogScrollOffset: (offset: number) => void
  toggleHelp: () => void
  toggleDemoMode: () => void
  tick: (deltaMs: number) => void
}

export const CATEGORY_COLOR: Record<EventCategory, `#${string}`> = {
  quake: "#ff4d5a",
  hazard: "#fb923c",
  flight: "#ffd147",
  orbit: "#22d3ee",
  cable: "#c084fc",
}

export const CATEGORY_BADGE: Record<EventCategory, string> = {
  quake: "QUAKE",
  hazard: "HAZARD",
  flight: "FLIGHT",
  orbit: "ORBIT",
  cable: "CABLE",
}

export const VISUAL_MODE_LABELS: readonly { value: VisualMode; label: string }[] = [
  { value: "optical", label: "OPTICAL" },
  { value: "night-ops", label: "NIGHT-OPS" },
  { value: "thermal", label: "THERMAL" },
  { value: "radar", label: "RADAR" },
]
