import { closeSync, createWriteStream, mkdirSync, openSync, writeFileSync, writeSync } from "node:fs"
import { createTestApp } from "tui"
import { createAgent } from "tui/agent"
import { syncLiveTelemetry } from "../src/data/live-feeds.ts"
import { haversineKm } from "../src/data/telemetry.ts"
import { renderGlobeRgba } from "../src/globe/renderer.ts"
import { createEarthOpsRuntime } from "../src/runtime.ts"
import type { GlobeEvent } from "../src/types.ts"

const COLS = 136
const ROWS = 38
const FPS = 60
const FRAME_MS = 1000 / FPS
const CELL_W = 13
const CELL_H = 24

const DEMO_DIR = new URL("../demo", import.meta.url).pathname
mkdirSync(DEMO_DIR, { recursive: true })

const runtime = createEarthOpsRuntime({
  seed: 42,
  demoMode: true,
  visualMode: "optical",
})

// 1. Strict live preflight: pull all 5 public feeds and verify live provenance before capturing!
await syncLiveTelemetry(runtime.state)
const lf = runtime.state.liveFeeds
const liveQuakes = runtime.state.events.filter((e) => e.category === "quake" && e.liveSource === true)
const liveAdsbList = runtime.state.events.filter((e) => e.category === "flight" && e.liveSource === true)
const iss = runtime.state.events.find((e) => e.id === "orbit-iss")

if (!lf.usgsLive || liveQuakes.length === 0) {
  throw new Error(`Preflight failed: live USGS earthquake feed required (status=${lf.status}, err=${lf.lastError})`)
}
if (!lf.adsbLive || liveAdsbList.length === 0) {
  throw new Error(`Preflight failed: live ADS-B aircraft feed required (status=${lf.status}, err=${lf.lastError})`)
}
if (!lf.issLive || !iss) {
  throw new Error(`Preflight failed: live ISS feed required (status=${lf.status}, err=${lf.lastError})`)
}

// Identify today's largest live USGS earthquake and a live ADS-B aircraft with cinematic separation (2,200 - 8,500 km)
let topLiveQuake = liveQuakes[0]!
for (const q of liveQuakes) {
  if (q.severity > topLiveQuake.severity) {
    topLiveQuake = q
  }
}

function pickCinematicAdsb(anchor: GlobeEvent, candidates: GlobeEvent[]): GlobeEvent {
  let best = candidates[0]!
  let bestScore = -1e9
  for (const ac of candidates) {
    const d = haversineKm(anchor.lat, anchor.lon, ac.lat, ac.lon)
    // Sweet spot for dramatic visible 3D geodesic arc: ~4,200 km separation, both on front hemisphere
    const idealPenalty = Math.abs(d - 4200)
    const inRangeBonus = d >= 1800 && d <= 8200 ? 5000 : 0
    const score = inRangeBonus - idealPenalty
    if (score > bestScore) {
      bestScore = score
      best = ac
    }
  }
  return best
}

const targetAdsb = pickCinematicAdsb(topLiveQuake, liveAdsbList)
const rulerDistKm = Math.round(haversineKm(topLiveQuake.lat, topLiveQuake.lon, targetAdsb.lat, targetAdsb.lon))

// Save timestamped feed snapshot for repeatable inspection
writeFileSync(
  `${DEMO_DIR}/last-feed-snapshot.json`,
  JSON.stringify(
    {
      capturedAtUtc: new Date().toISOString(),
      feedsOk: lf.feedsOk,
      feedsTotal: lf.feedsTotal,
      status: lf.status,
      topLiveQuake: { id: topLiveQuake.id, name: topLiveQuake.name, lat: topLiveQuake.lat, lon: topLiveQuake.lon, severity: topLiveQuake.severity },
      targetAdsb: { id: targetAdsb.id, name: targetAdsb.name, lat: targetAdsb.lat, lon: targetAdsb.lon, aircraftType: targetAdsb.aircraftType, squawk: targetAdsb.squawk },
      rulerDistKm,
      iss: { lat: iss.lat, lon: iss.lon, altKm: iss.altKm, visibility: iss.visibility },
      kpIndex: lf.kpIndex,
    },
    null,
    2,
  ),
)

function sphericalMidpoint(a: GlobeEvent, b: GlobeEvent): { lat: number; lon: number } {
  const rad = Math.PI / 180
  const ax = Math.cos(a.lat * rad) * Math.cos(a.lon * rad)
  const ay = Math.cos(a.lat * rad) * Math.sin(a.lon * rad)
  const az = Math.sin(a.lat * rad)
  const bx = Math.cos(b.lat * rad) * Math.cos(b.lon * rad)
  const by = Math.cos(b.lat * rad) * Math.sin(b.lon * rad)
  const bz = Math.sin(b.lat * rad)
  const mx = ax + bx
  const my = ay + by
  const mz = az + bz
  const len = Math.hypot(mx, my, mz)
  if (len < 1e-6) {
    return { lat: a.lat, lon: a.lon }
  }
  return {
    lat: Math.max(-68, Math.min(68, Math.asin(mz / len) / rad)),
    lon: Math.atan2(my, mx) / rad,
  }
}

const outJson = createWriteStream(`${DEMO_DIR}/frames.jsonl`)
const outGlobeFd = openSync(`${DEMO_DIR}/globe.rgba`, "w")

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
let curCaption = "This is a terminal."
let curAccent = "#22d3ee"

// Full 1:1 native screen pixel buffer (up to 1768 x 864 in Full-Screen Theater — ZERO upscale blur!)
let rgbaBuf = new Uint8Array(COLS * CELL_W * ROWS * CELL_H * 4)

function setBeat(caption: string, accent: string) {
  curCaption = caption
  curAccent = accent
}

function captureFrame() {
  const g = runtime.state.lastGlobeRect
  const pxW = Math.max(32, g.columns * CELL_W)
  const pxH = Math.max(32, g.rows * CELL_H)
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
      caption: curCaption,
      accent: curAccent,
      feedsBadge: `${lf.feedsOk}/${lf.feedsTotal} LIVE · RETINA HD · MCP`,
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

// Canonical loop pose (opening frame 0 matches closing frame N for a seamless X autoplay loop!)
const LOOP_LAT = 34
const LOOP_LON = 26
const LOOP_ZOOM = 1.0
const LOOP_SOLAR = 2.8

runtime.state.theaterMode = true
runtime.state.camera.lat = LOOP_LAT
runtime.state.camera.lon = LOOP_LON
runtime.state.camera.zoom = LOOP_ZOOM
runtime.state.camera.autoSpin = true
runtime.state.solarOffsetHours = LOOP_SOLAR

// Warm up springs & FPS counter before frame 0 so Theater is settled and frame.fps reads true 60 FPS!
for (let i = 0; i < 65; i++) {
  app.advance(FRAME_MS)
}
runtime.state.camera.lat = LOOP_LAT
runtime.state.camera.lon = LOOP_LON

// ============================================================================
// BEAT 1 (0.0s - 2.2s | 132f): Theater + 3D Moon -> immediate spring deck slide-in
// ============================================================================
setBeat("This is a terminal.", "#22d3ee")
captureFrame()
runFrames(54) // 0.9s crisp full-screen globe + Moon
app.press("f") // Spring-slide the 5-feed Command Deck in immediately!
runFrames(76) // 1.27s smooth spring reveal

// ============================================================================
// BEAT 2 (2.2s - 5.2s | 180f): Ctrl+K Spotlight Palette -> live USGS Quake slew
// ============================================================================
setBeat("Type to fly anywhere.", "#ff4d5a")
app.press("ctrl+k")
app.advance(1)
captureFrame()
runFrames(12)
for (const partial of ["q", "qu", "qua", "quak", "quake"]) {
  act([{ ref: "palette-input", action: "setValue", args: [partial] }])
  runFrames(7)
}
runFrames(18)
act([{ ref: "palette-list", action: "select", args: ["cmd:biggest-quake"] }])
runFrames(106) // Smooth high-speed spring slew across Earth onto live USGS quake

// ============================================================================
// BEAT 3 (5.2s - 9.4s | 252f): Pin [A] -> Live Military ADS-B [B] -> Animated 450ms Geodesic Ruler!
// ============================================================================
setBeat("Measure across Earth.", "#34d399")
act([{ ref: "btn-pin-ruler", action: "press", args: ["enter"] }])
runFrames(14)
act([{ ref: "event-list", action: "select", args: [targetAdsb.id] }])
// Frame the spherical midpoint between [A] and [B] at optimal zoom so BOTH markers + full animated arc shine!
const mid = sphericalMidpoint(topLiveQuake, targetAdsb)
runtime.state.camera.trackingId = null
runtime.state.camera.autoSpin = false
runtime.state.camera.lat = mid.lat
runtime.state.camera.lon = mid.lon
runtime.state.camera.zoom = rulerDistKm > 5500 ? 1.02 : 1.15
runFrames(234) // Watch the 450ms emerald geodesic laser draw + luminous photon pulses racing A -> B!

// ============================================================================
// BEAT 4 (9.4s - 12.4s | 180f): Laser-Etched NIGHT-OPS + Real 100,000-Row Instant Filter!
// ============================================================================
setBeat("100,000 rows, live.", "#22d3ee")
runtime.actions.pinReferenceEvent(null, "agent")
act([{ ref: "visual-mode", action: "open", args: ["night-ops"] }])
runFrames(14)
for (const partial of ["F", "FL", "FLI", "FLIG", "FLIGH", "FLIGHT"]) {
  act([{ ref: "telemetry-search", action: "setValue", args: [partial] }])
  runFrames(7)
}
act([{ ref: "event-list", action: "select", args: ["flight-ual875"] }])
runFrames(114)

// ============================================================================
// BEAT 5 (12.4s - 15.6s | 192f): THERMAL IR (dark-stroked reticle) + Live ISS + 72h NOAA Kp Braille Chart!
// ============================================================================
setBeat("Track the ISS live.", "#f59e0b")
act([
  { ref: "telemetry-search", action: "setValue", args: [""] },
  { ref: "visual-mode", action: "open", args: ["thermal"] },
  { ref: "inspector-tabs", action: "open", args: ["chart"] },
  { ref: "btn-track-iss", action: "press", args: ["enter"] },
])
runFrames(190)

// ============================================================================
// BEAT 6 (15.6s - 19.2s | 216f): Spring BACK to Theater + Solar Sweep -> Seamless Loop Pose!
// ============================================================================
setBeat("Built with tui-sdk.dev", "#22d3ee")
act([
  { ref: "visual-mode", action: "open", args: ["optical"] },
  { ref: "inspector-tabs", action: "open", args: ["telemetry"] },
  { ref: "btn-theater", action: "press", args: ["enter"] },
])
runtime.state.camera.trackingId = null
runtime.state.camera.autoSpin = false
runtime.state.camera.lat = LOOP_LAT
runtime.state.camera.lon = LOOP_LON
runtime.state.camera.zoom = LOOP_ZOOM
const totalOutro = 214
for (let s = 0; s < totalOutro; s++) {
  const frac = s / (totalOutro - 1)
  // Smooth solar terminator sweep settling cleanly onto LOOP_SOLAR for seamless X autoplay loop!
  runtime.state.solarOffsetHours = LOOP_SOLAR - 5.5 * Math.sin(Math.PI * (1 - frac))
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
    fps: FPS,
    durationSec: Number((frameIndex / FPS).toFixed(2)),
    feeds: `${lf.feedsOk}/${lf.feedsTotal}`,
    topLiveQuake: topLiveQuake.name,
    targetAdsb: targetAdsb.name,
    rulerDistKm,
    measuredFilterMs: Number(runtime.state.lastFilterMs.toFixed(2)),
    agentActions: runtime.state.agentActionsCount,
  }),
)
