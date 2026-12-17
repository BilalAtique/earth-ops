import { runApp } from "tui"
import { agentServer, createAgent } from "tui/agent"
import { syncLiveTelemetry } from "./data/live-feeds.ts"
import {
  createEarthOpsDemoDirector,
  type EarthOpsDemoDirector,
} from "./demo-director.ts"
import { createEarthOpsRuntime } from "./runtime.ts"
import type { VisualMode } from "./types.ts"

const LIVE_SYNC_INTERVAL_MS = 45_000

interface CliOptions {
  demoMode: boolean
  offline: boolean
  visualMode: VisualMode
  seed: number | undefined
  help: boolean
  isMcp: boolean
}

function parseVisualMode(raw: string): VisualMode {
  if (raw === "optical" || raw === "night-ops" || raw === "thermal" || raw === "radar") {
    return raw
  }
  return "optical"
}

function parseSeed(raw: string): number | undefined {
  const num = Number.parseInt(raw, 10)
  if (!Number.isFinite(num)) {
    return undefined
  }
  return num >>> 0
}

function parseCliArgs(argv: readonly string[]): CliOptions {
  const isMcp = argv[0] === "mcp"
  let demoMode = false
  let offline = false
  let visualMode: VisualMode = "optical"
  let seed: number | undefined = undefined
  let help = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === "mcp") {
      continue
    }
    if (arg === "--help" || arg === "-h") {
      help = true
      continue
    }
    if (arg === "--demo") {
      demoMode = true
      continue
    }
    if (arg === "--offline") {
      offline = true
      continue
    }
    if (arg === "--mode" && i + 1 < argv.length) {
      i += 1
      visualMode = parseVisualMode(argv[i]!)
      continue
    }
    if (arg.startsWith("--mode=")) {
      visualMode = parseVisualMode(arg.slice(7))
      continue
    }
    if (arg === "--seed" && i + 1 < argv.length) {
      i += 1
      seed = parseSeed(argv[i]!)
      continue
    }
    if (arg.startsWith("--seed=")) {
      seed = parseSeed(arg.slice(7))
      continue
    }
  }

  return { demoMode, offline, visualMode, seed, help, isMcp }
}

function printUsage(): void {
  const lines = [
    "EARTH-OPS // GLOBAL TELEMETRY — Live 60 fps 3D Globe Telemetry Terminal",
    "",
    "USAGE:",
    "  ./earth-ops [options]",
    "  ./earth-ops mcp                        Start MCP stdio bridge for an AI agent",
    "",
    "OPTIONS:",
    "  --demo                                 Launch autonomous cinematic Demo Director tour",
    "  --offline                              Disable live USGS/NASA/adsb.lol/ISS/NOAA sync (sim)",
    "  --mode <optical|night-ops|thermal|radar>  Initial globe optical shader (default: optical)",
    "  --seed <int>                           Deterministic telemetry archive seed (default: 2026)",
    "  -h, --help                             Show this help text and exit",
    "",
    "LIVE FEEDS & HOTKEYS:",
    "  5 Live Feeds: USGS Earthquakes · NASA EONET Hazards · adsb.lol Live ADS-B · ISS · NOAA Kp",
    "  [X] 3D Geodesic Ruler · [I] Braille Chart Inspector · [F] Orbital Theater · [Ctrl+K] Palette",
    "",
    "MCP AGENT SETUP:",
    "  fx mcp add earth-ops -- ./earth-ops mcp",
    "  claude mcp add earth-ops -- ./earth-ops mcp",
    "",
    "EXAMPLES:",
    "  ./earth-ops --demo",
    "  ./earth-ops --offline --mode night-ops --seed 4242",
  ]
  process.stdout.write(`${lines.join("\n")}\n`)
}

const cli = parseCliArgs(process.argv.slice(2))

if (!cli.isMcp && cli.help) {
  printUsage()
  process.exit(0)
}

let quitApp: (() => void) | null = null
let triggerLiveSync: (() => void) | null = null
let director: EarthOpsDemoDirector | null = null
let demoTimer: ReturnType<typeof setInterval> | null = null
let liveSyncTimer: ReturnType<typeof setInterval> | null = null
const startedAtMs = Date.now()
const liveEnabled = !cli.isMcp && !cli.offline

function stopBackgroundLoops(): void {
  if (demoTimer !== null) {
    clearInterval(demoTimer)
    demoTimer = null
  }
  if (liveSyncTimer !== null) {
    clearInterval(liveSyncTimer)
    liveSyncTimer = null
  }
  if (director !== null) {
    director.stop()
  }
}

const runtime = createEarthOpsRuntime({
  seed: cli.seed,
  demoMode: cli.demoMode,
  visualMode: cli.visualMode,
  live: liveEnabled,
  onLiveSync: () => {
    if (triggerLiveSync !== null) {
      triggerLiveSync()
    }
  },
  onQuit: () => {
    if (quitApp !== null) {
      quitApp()
    }
  },
})

const app = runApp({
  fps: 60,
  mouse: true,
  theme: runtime.theme,
  view: (frame) => {
    runtime.view(frame)
  },
  keys: runtime.keys,
  agent: agentServer({ name: "earth-ops", allow: runtime.allow }),
  onSignal: () => {
    stopBackgroundLoops()
  },
})

if (!cli.isMcp) {
  quitApp = () => {
    stopBackgroundLoops()
    app.exit(0)
  }
  process.on("exit", stopBackgroundLoops)
  runtime.bindApp(app)

  triggerLiveSync = () => {
    void syncLiveTelemetry(runtime.state, () => {
      app.redraw()
    })
  }

  if (liveEnabled) {
    triggerLiveSync()
    liveSyncTimer = setInterval(() => {
      if (triggerLiveSync !== null) {
        triggerLiveSync()
      }
    }, LIVE_SYNC_INTERVAL_MS)
  }

  const demoAgent = createAgent(app, { allow: runtime.allow })
  const activeDirector = createEarthOpsDemoDirector(runtime, demoAgent)
  director = activeDirector

  let wasDemoActive = false
  if (runtime.state.demoMode) {
    activeDirector.start()
    wasDemoActive = true
  }

  demoTimer = setInterval(() => {
    const st = runtime.state
    if (!st.demoMode) {
      if (wasDemoActive) {
        wasDemoActive = false
        activeDirector.stop()
        activeDirector.reset()
      }
      return
    }

    if (st.showHelp) {
      return
    }

    if (!wasDemoActive) {
      wasDemoActive = true
      activeDirector.reset()
      activeDirector.start()
    }

    const prevAgentActions = st.agentActionsCount
    const prevSelected = st.selectedEventId
    const prevMode = st.visualMode
    const prevCategory = st.category
    const prevQuery = st.searchQuery
    const nowMs = Math.max(1, Date.now() - startedAtMs)

    activeDirector.tick(nowMs)

    if (
      st.agentActionsCount !== prevAgentActions ||
      st.selectedEventId !== prevSelected ||
      st.visualMode !== prevMode ||
      st.category !== prevCategory ||
      st.searchQuery !== prevQuery
    ) {
      app.redraw()
    }
  }, 120)
}
