import { closeSync, createWriteStream, mkdirSync, openSync, writeSync } from "node:fs"
import { createTestApp } from "tui"
import { createAgent } from "tui/agent"
import { syncLiveTelemetry } from "../src/data/live-feeds.ts"
import { renderGlobeRgba } from "../src/globe/renderer.ts"
import { createEarthOpsRuntime } from "../src/runtime.ts"

const COLS = 136
const ROWS = 38
const FPS = 30
const FRAME_MS = 1000 / FPS
const CELL_W = 13
const CELL_H = 24

const DEMO_DIR = new URL("../demo", import.meta.url).pathname
mkdirSync(DEMO_DIR, { recursive: true })
const outJson = createWriteStream(`${DEMO_DIR}/frames.jsonl`)
const outGlobeFd = openSync(`${DEMO_DIR}/globe.rgba`, "w")

const runtime = createEarthOpsRuntime({
  seed: 42,
  demoMode: true,
  visualMode: "optical",
})

// Pull ALL 5 REAL live public planetary feeds (USGS + NASA EONET + adsb.lol Military ADS-B + ISS + NOAA Kp 72h)!
await syncLiveTelemetry(runtime.state)

const app = createTestApp({
  columns: COLS,
  rows: ROWS,
  fps: FPS,
  colors: "truecolor",
  mouse: true,
  graphics: true,
  cellSize: { width: CELL_W, height: CELL_H },
  theme: runtime.theme,
  view: runtime.view,
  keys: runtime.keys,
})

runtime.bindApp(app)
const agent = createAgent(app, { allow: runtime.allow })

let frameIndex = 0
let simMs = 0
let curTag = "ORBITAL THEATER // 5 LIVE FEEDS"
let curCaption = "No browser. No Electron. 60fps 3D Earth + Moon inside a terminal"
let curAccent = "#22d3ee"

let rgbaBuf = new Uint8Array(900 * 480 * 4)

function setBeat(tag: string, caption: string, accent: string) {
  curTag = tag
  curCaption = caption
  curAccent = accent
}

function captureFrame() {
  const g = runtime.state.lastGlobeRect
  const destPxW = Math.max(2, g.columns * CELL_W)
  const destPxH = Math.max(2, g.rows * CELL_H)
  const pxW = Math.max(32, Math.round(destPxW * 0.5))
  const pxH = Math.max(32, Math.round(destPxH * 0.5))
  const needed = pxW * pxH * 4
  if (rgbaBuf.length < needed) {
    rgbaBuf = new Uint8Array(needed)
  }
  const viewBuf = rgbaBuf.subarray(0, needed)
  renderGlobeRgba(viewBuf, pxW, pxH, runtime.state, simMs / 1000)
  writeSync(outGlobeFd, viewBuf, 0, needed)

  const rows: [string, string, string, number][][] = []
  for (let y = 0; y < ROWS; y++) {
    const row: [string, string, string, number][] = []
    for (let x = 0; x < COLS; x++) {
      const c = app.cell(x, y)
      const flags =
        (c.bold ? 1 : 0) |
        (c.dim ? 2 : 0) |
        (c.inverse ? 4 : 0) |
        (c.underline ? 8 : 0) |
        (c.strikethrough ? 16 : 0)
      row.push([c.text, String(c.fg), String(c.bg), flags])
    }
    rows.push(row)
  }

  outJson.write(
    JSON.stringify({
      i: frameIndex,
      t: Math.round(simMs),
      tag: curTag,
      caption: curCaption,
      accent: curAccent,
      globe: { x: g.x, y: g.y, cols: g.columns, rows: g.rows, w: pxW, h: pxH },
      rows,
    }) + "\n",
  )
  frameIndex++
}

function runFrames(count: number) {
  for (let k = 0; k < count; k++) {
    app.advance(FRAME_MS)
    simMs += FRAME_MS
    captureFrame()
  }
}

function act(steps: { ref: string; action: string; args: string[] }[]) {
  const res = agent.act({ steps })
  if (!res.ok) {
    throw new Error(`Demo act failed: ${res.error}`)
  }
  app.advance(1)
  captureFrame()
}

// Start in FULL-SCREEN ORBITAL THEATER framed so Blue Marble day, Black Marble golden cities,
// coral dusk rim, Arctic Aurora, AND the 3D Moon in deep space all shine immediately on frame 0!
runtime.state.theaterMode = true
runtime.state.camera.lat = 34
runtime.state.camera.lon = 24
runtime.state.camera.zoom = 1.0
runtime.state.camera.autoSpin = true
runtime.state.solarOffsetHours = 3.2

for (let i = 0; i < 40; i++) {
  app.advance(FRAME_MS)
}

// Beat 1 (0.0s - 3.0s): Giant Full-Screen Orbital Theater — Blue/Black Marble + 3D Moon + Aurora
setBeat(
  "ORBITAL THEATER // RETINA HD",
  "No browser. No Electron. 60fps 3D Earth + Moon inside a terminal",
  "#22d3ee",
)
captureFrame()
runFrames(88)

// Beat 2 (3.0s - 4.3s): Spring-slide the 5-Feed Command Deck & 100k Telemetry Stream in!
setBeat(
  "SPRING DECK // 5 LIVE FEEDS",
  "Press F — 5 live feeds (USGS · NASA · ADS-B · ISS · NOAA) spring in",
  "#22d3ee",
)
app.press("f")
runFrames(42)

// Beat 3 (4.3s - 8.2s): Ctrl+K Spotlight Palette -> lock today's live USGS Earthquake!
setBeat(
  "CTRL+K PALETTE // LIVE USGS",
  "Ctrl+K Spotlight palette — AI agent locks today's largest USGS quake",
  "#ff4d5a",
)
app.press("ctrl+k")
app.advance(1)
captureFrame()
runFrames(10)
for (const partial of ["q", "qu", "qua", "quak", "quake"]) {
  act([{ ref: "palette-input", action: "setValue", args: [partial] }])
  runFrames(3)
}
runFrames(10)
act([{ ref: "palette-list", action: "select", args: ["cmd:biggest-quake"] }])
runFrames(76)

// Beat 4 (8.2s - 12.6s): Pin Quake [A] + Lock LIVE Military ADS-B Aircraft [B] -> 3D Great-Circle Geodesic Ruler!
setBeat(
  "LIVE ADS-B + 3D GEODESIC RULER",
  "Live military ADS-B transponder + 3D A↔B ruler (km, flight time, fiber ms)",
  "#34d399",
)
act([{ ref: "btn-pin-ruler", action: "press", args: ["enter"] }])
runFrames(8)
// Pick a live ADS-B aircraft relatively near or across the northern hemisphere so the emerald 3D arc is glorious!
const liveAdsb = runtime.state.events.find((e) => e.category === "flight" && e.liveSource === true)
if (liveAdsb) {
  act([{ ref: "event-list", action: "select", args: [liveAdsb.id] }])
} else {
  act([{ ref: "event-list", action: "select", args: ["flight-ual875"] }])
}
runFrames(118)

// Beat 5 (12.6s - 16.8s): Clear Ruler + Live NASA EONET Tropical Cyclone + Live Braille createChart()!
setBeat(
  "LIVE NASA CYCLONE + BRAILLE CHART",
  "NASA EONET Tropical Cyclone spiral + live 2×4 Braille NOAA Kp chart",
  "#fb923c",
)
runtime.actions.pinReferenceEvent(null, "agent")
act([
  { ref: "layer-tabs", action: "open", args: ["hazard"] },
  { ref: "inspector-tabs", action: "open", args: ["chart"] },
])
const topHazard = runtime.state.events.find((e) => e.category === "hazard")
if (topHazard) {
  act([{ ref: "event-list", action: "select", args: [topHazard.id] }])
}
runFrames(118)

// Beat 6 (16.8s - 20.6s): NIGHT-OPS + 100,000-row instant filter ("FLIGHT")!
setBeat(
  "NIGHT-OPS // 100K INSTANT FILTER",
  "Night-Ops coastlines · 100,000+ telemetry rows filtered in 0.1 ms",
  "#22d3ee",
)
act([
  { ref: "layer-tabs", action: "open", args: ["all"] },
  { ref: "visual-mode", action: "open", args: ["night-ops"] },
  { ref: "inspector-tabs", action: "open", args: ["telemetry"] },
])
runFrames(10)
for (const partial of ["F", "FL", "FLI", "FLIG", "FLIGH", "FLIGHT"]) {
  act([{ ref: "telemetry-search", action: "setValue", args: [partial] }])
  runFrames(4)
}
act([{ ref: "event-list", action: "select", args: ["flight-ual875"] }])
runFrames(68)

// Beat 7 (20.6s - 24.4s): THERMAL IR + Live ISS (ZARYA) GPS + 4,500 km Footprint + PLANET Stats Tab!
setBeat(
  "LIVE ISS // THERMAL IR + PLANET HUD",
  "Real-time ISS GPS, radio footprint circle, ground track & planetary stats",
  "#f59e0b",
)
act([
  { ref: "telemetry-search", action: "setValue", args: [""] },
  { ref: "visual-mode", action: "open", args: ["thermal"] },
  { ref: "inspector-tabs", action: "open", args: ["stats"] },
  { ref: "btn-track-iss", action: "press", args: ["enter"] },
])
runFrames(108)

// Beat 8 (24.4s - 27.8s): Spring BACK into Full-Screen Orbital Theater (OPTICAL HD) + Solar Terminator Sweep!
setBeat(
  "EARTH-OPS // TUI-SDK.DEV",
  "Built in TypeScript with tui-sdk.dev · 1 standalone 4.7 MB native binary",
  "#22d3ee",
)
act([
  { ref: "visual-mode", action: "open", args: ["optical"] },
  { ref: "btn-reset-view", action: "press", args: ["enter"] },
  { ref: "btn-theater", action: "press", args: ["enter"] },
])
for (let s = 0; s < 96; s++) {
  runtime.state.solarOffsetHours = -1.5 + (s / 96) * 9.5
  app.advance(FRAME_MS)
  simMs += FRAME_MS
  captureFrame()
}

outJson.end()
closeSync(outGlobeFd)
await new Promise((res) => outJson.on("finish", res))

console.log(
  JSON.stringify({
    frames: frameIndex,
    durationSec: Number((frameIndex / FPS).toFixed(2)),
    liveStatus: runtime.state.liveFeeds.status,
    usgsCount: runtime.state.liveFeeds.usgsCount,
    nasaCount: runtime.state.liveFeeds.nasaCount,
    adsbCount: runtime.state.liveFeeds.adsbCount,
    issLive: runtime.state.liveFeeds.issLive,
    kpIndex: runtime.state.liveFeeds.kpIndex,
    agentActions: runtime.state.agentActionsCount,
  }),
)
