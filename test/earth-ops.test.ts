import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { describe, it } from "node:test"
import { fileURLToPath } from "node:url"
import { createTestApp } from "tui"
import { createAgent } from "tui/agent"
import { createEarthOpsActions, createInitialEarthOpsState } from "../src/data/state.ts"
import {
  createInitialGlobeEvents,
  generateTelemetryArchive,
  haversineKm,
  stepOrbitalAndFlightPositions,
} from "../src/data/telemetry.ts"
import { createEarthOpsDemoDirector } from "../src/demo-director.ts"
import { MAX_ZOOM, MIN_ZOOM, shortestLonDelta, wrapLon } from "../src/globe/camera.ts"
import { CITY_COUNT, coastEdgeAt, landAt } from "../src/globe/land.ts"
import { createEarthOpsRuntime } from "../src/runtime.ts"
import type { VisualMode } from "../src/types.ts"

const NATIVE_BINARY_PATH = fileURLToPath(new URL("../earth-ops", import.meta.url))

function createMountedEarthOps(options: {
  columns?: number
  rows?: number
  seed?: number
  demoMode?: boolean
  visualMode?: VisualMode
  onQuit?: () => void
} = {}) {
  const runtime = createEarthOpsRuntime({
    seed: options.seed ?? 42,
    demoMode: options.demoMode ?? false,
    visualMode: options.visualMode ?? "optical",
    onQuit: options.onQuit,
  })

  const app = createTestApp({
    columns: options.columns ?? 136,
    rows: options.rows ?? 38,
    fps: 60,
    mouse: true,
    theme: runtime.theme,
    view: runtime.view,
    keys: runtime.keys,
  })

  runtime.bindApp(app)
  app.settle()

  const agent = createAgent(app, { allow: runtime.allow })
  return { runtime, app, agent }
}

function sgrMouse(code: number, x: number, y: number, final: "M" | "m"): string {
  return `\x1b[<${code};${x + 1};${y + 1}${final}`
}

describe("1. Geospatial & 100k Archive Engine", () => {
  it("verifies Natural Earth coastline accuracy, edge detection, and city light density", () => {
    const tokyoLand = landAt(35.7, 139.7)
    const nycLand = landAt(40.7, -74)
    const pacificLand = landAt(0, -140)
    const southAtlanticLand = landAt(-30, -25)
    const tokyoCoast = coastEdgeAt(35.7, 139.7)

    assert.ok(tokyoLand > 0.3, `Tokyo landAt(35.7, 139.7) expected > 0.3, got ${tokyoLand}`)
    assert.ok(nycLand > 0.3, `NYC landAt(40.7, -74) expected > 0.3, got ${nycLand}`)
    assert.ok(pacificLand < 0.1, `Pacific landAt(0, -140) expected < 0.1, got ${pacificLand}`)
    assert.ok(
      southAtlanticLand < 0.1,
      `South Atlantic landAt(-30, -25) expected < 0.1, got ${southAtlanticLand}`,
    )
    assert.ok(
      tokyoCoast > 0.2,
      `Tokyo coastEdgeAt(35.7, 139.7) expected > 0.2, got ${tokyoCoast}`,
    )
    assert.ok(CITY_COUNT >= 50, `CITY_COUNT expected >= 50, got ${CITY_COUNT}`)
  })

  it("creates all 5 globe event categories (incl. hazards), flagship targets, and accurate haversine distance", () => {
    const events = createInitialGlobeEvents(42)
    const categories = new Set(events.map((ev) => ev.category))

    assert.equal(categories.has("quake"), true, "expected quake category")
    assert.equal(categories.has("hazard"), true, "expected hazard category")
    assert.equal(categories.has("flight"), true, "expected flight category")
    assert.equal(categories.has("orbit"), true, "expected orbit category")
    assert.equal(categories.has("cable"), true, "expected cable category")
    assert.equal(categories.size, 5)

    const honshu = events.find((ev) => ev.name === "M7.1 HONSHU TRENCH")
    assert.ok(honshu, "expected M7.1 HONSHU TRENCH event")
    assert.equal(honshu.category, "quake")

    const iss = events.find((ev) => ev.id === "orbit-iss")
    assert.ok(iss, "expected orbit-iss event")
    assert.equal(iss.name, "ISS (ZARYA)")
    assert.equal(iss.category, "orbit")

    const nycToLondonKm = haversineKm(40.7, -74, 51.5, -0.1)
    assert.ok(
      nycToLondonKm >= 5500 && nycToLondonKm <= 5650,
      `NYC->London haversineKm expected within 5500..5650, got ${nycToLondonKm}`,
    )
  })

  it("generates 100,000 archive lines and smoothly steps ISS and flight positions over 10 seconds", () => {
    const archive = generateTelemetryArchive(42, 100_000)
    assert.equal(archive.lines.length, 100_000)
    assert.equal(archive.kinds.length, 100_000)

    const events = createInitialGlobeEvents(42)
    const iss = events.find((ev) => ev.id === "orbit-iss")!
    const flights = events.filter((ev) => ev.category === "flight")
    assert.ok(iss)
    assert.ok(flights.length > 0)

    const issStartLat = iss.lat
    const issStartLon = iss.lon
    const flightStarts = flights.map((f) => ({
      id: f.id,
      lat: f.lat,
      lon: f.lon,
      progress: f.progress ?? 0,
    }))

    let prevIssLat = iss.lat
    let prevIssLon = iss.lon
    const prevFlightPos = new Map(flights.map((f) => [f.id, { lat: f.lat, lon: f.lon }]))

    // Advance 10 seconds in 1-second increments and check smooth motion at every step.
    for (let sec = 1; sec <= 10; sec++) {
      stepOrbitalAndFlightPositions(events, 1, sec)

      const issStepKm = haversineKm(prevIssLat, prevIssLon, iss.lat, iss.lon)
      assert.ok(
        Number.isFinite(issStepKm) && issStepKm > 10 && issStepKm < 1000,
        `ISS 1s step at t=${sec}s expected smooth displacement (10..1000km), got ${issStepKm}`,
      )
      prevIssLat = iss.lat
      prevIssLon = iss.lon

      for (const f of flights) {
        const prev = prevFlightPos.get(f.id)!
        const stepKm = haversineKm(prev.lat, prev.lon, f.lat, f.lon)
        assert.ok(
          Number.isFinite(stepKm) && stepKm > 1 && stepKm < 500,
          `Flight ${f.id} 1s step at t=${sec}s expected smooth displacement (1..500km), got ${stepKm}`,
        )
        prevFlightPos.set(f.id, { lat: f.lat, lon: f.lon })
      }
    }

    const issTotalKm = haversineKm(issStartLat, issStartLon, iss.lat, iss.lon)
    assert.ok(issTotalKm > 100, `ISS 10s total displacement expected > 100km, got ${issTotalKm}`)

    for (let i = 0; i < flights.length; i++) {
      const f = flights[i]!
      const start = flightStarts[i]!
      const movedKm = haversineKm(start.lat, start.lon, f.lat, f.lon)
      assert.ok(movedKm > 20, `Flight ${f.id} 10s displacement expected > 20km, got ${movedKm}`)
      assert.notEqual(f.progress, start.progress)
    }
  })

  it("ingests live telemetry lines safely via actions.tick(1000) and increments totalIngested", () => {
    const state = createInitialEarthOpsState(42, false)
    const actions = createEarthOpsActions(state)
    const initialIngested = state.totalIngested
    const initialLineCount = state.logLines.length

    // actions.tick clamps each deltaMs to <= 250ms; 4 ticks safely advance 1000ms (> 650ms ingest interval)
    // and exercise Uint8Array logKinds capacity doubling past 100,000 records.
    for (let i = 0; i < 4; i++) {
      actions.tick(1000)
    }

    assert.equal(state.elapsedMs, 1000)
    assert.ok(
      state.totalIngested > initialIngested,
      `expected totalIngested (${state.totalIngested}) > ${initialIngested}`,
    )
    assert.equal(
      state.logLines.length,
      initialLineCount + (state.totalIngested - initialIngested),
    )
    assert.ok(
      state.logKinds.length >= state.logLines.length,
      `logKinds capacity (${state.logKinds.length}) must hold all ${state.logLines.length} lines`,
    )
  })
})

describe("2. Spring Camera & Shortest-Arc Slewing + Mouse Interaction", () => {
  it("slews Tokyo (+139.7°) to San Francisco (-122.4°) eastward across the Pacific (< 120° delta) and settles cleanly", () => {
    const { runtime, app } = createMountedEarthOps({ seed: 42 })
    const { state, camera } = runtime

    const tokyoLat = 35.7
    const tokyoLon = 139.7
    const sfLat = 37.8
    const sfLon = -122.4

    const delta = shortestLonDelta(tokyoLon, sfLon)
    assert.ok(delta > 0 && delta < 120, `expected eastward shortest delta in (0, 120), got ${delta}`)

    // Snap camera to Tokyo with autoSpin disabled
    state.camera.autoSpin = false
    state.camera.trackingId = null
    state.camera.lat = tokyoLat
    state.camera.lon = tokyoLon
    camera.latSpring.set(tokyoLat)
    camera.lonSpring.set(tokyoLon)
    app.advance(16)

    // Initiate slew to San Francisco
    state.camera.lat = sfLat
    state.camera.lon = sfLon
    camera.slewTo(sfLat, sfLon)

    let minUnwrappedLon = camera.lonSpring.value
    let maxUnwrappedLon = camera.lonSpring.value
    let prevUnwrappedLon = camera.lonSpring.value
    let totalAbsPathDeg = 0
    let settled = false

    for (let i = 0; i < 240; i++) {
      app.advance(16)
      const cur = camera.lonSpring.value
      totalAbsPathDeg += Math.abs(shortestLonDelta(prevUnwrappedLon, cur))
      prevUnwrappedLon = cur

      // Before wrap-on-settle occurs, track the eastward travel window.
      if (camera.lonSpring.moving) {
        if (cur < minUnwrappedLon) minUnwrappedLon = cur
        if (cur > maxUnwrappedLon) maxUnwrappedLon = cur
      } else if (!camera.latSpring.moving) {
        settled = true
        break
      }
    }

    assert.equal(settled, true, "expected camera springs to settle cleanly within ~3.8s")
    assert.ok(
      minUnwrappedLon >= tokyoLon - 1,
      `camera should never slew westward from Tokyo (+139.7°); saw minUnwrappedLon=${minUnwrappedLon}`,
    )
    assert.ok(
      totalAbsPathDeg < 120,
      `expected total eastward Pacific slew < 120°, traveled ${totalAbsPathDeg.toFixed(2)}°`,
    )
    assert.ok(
      Math.abs(shortestLonDelta(state.liveLon, wrapLon(sfLon))) < 0.15,
      `expected settled liveLon near ${sfLon}°, got ${state.liveLon}°`,
    )
    assert.ok(
      Math.abs(state.liveLat - sfLat) < 0.15,
      `expected settled liveLat near ${sfLat}°, got ${state.liveLat}°`,
    )
  })

  it("updates camera.zoom within [0.85, 2.2] on mouse wheel up and down", () => {
    const { runtime, app } = createMountedEarthOps({ columns: 136, rows: 38, seed: 42 })
    const { state } = runtime

    // Inside the globe viewport at 136x38 (leftCol width ~78, globeRows ~26, top bar = 1)
    const gx = 30
    const gy = 12

    const startZoom = state.camera.zoom
    app.wheel(gx, gy, "up")
    app.settle()
    const zoomedIn = state.camera.zoom
    assert.ok(zoomedIn > startZoom, `wheel up should increase zoom: ${startZoom} -> ${zoomedIn}`)
    assert.ok(zoomedIn >= MIN_ZOOM && zoomedIn <= MAX_ZOOM)

    app.wheel(gx, gy, "down")
    app.settle()
    const zoomedBack = state.camera.zoom
    assert.ok(zoomedBack < zoomedIn, `wheel down should decrease zoom: ${zoomedIn} -> ${zoomedBack}`)
    assert.ok(zoomedBack >= MIN_ZOOM && zoomedBack <= MAX_ZOOM)

    // Stress upper bound clamp at 2.2
    for (let i = 0; i < 30; i++) {
      app.wheel(gx, gy, "up")
    }
    app.settle()
    assert.equal(state.camera.zoom, MAX_ZOOM)

    // Stress lower bound clamp at 0.85
    for (let i = 0; i < 30; i++) {
      app.wheel(gx, gy, "down")
    }
    app.settle()
    assert.equal(state.camera.zoom, MIN_ZOOM)
  })

  it("rotates the globe and disables autoSpin on mouse left-drag", () => {
    const { runtime, app } = createMountedEarthOps({ columns: 136, rows: 38, seed: 42 })
    const { state } = runtime

    assert.equal(state.camera.autoSpin, true)
    const startLat = state.camera.lat
    const startLon = state.camera.lon

    // Left press at (28, 12), drag to (40, 16), then release
    app.input(sgrMouse(0, 28, 12, "M"))
    app.input(sgrMouse(32, 34, 14, "M"))
    app.input(sgrMouse(32, 40, 16, "M"))
    app.input(sgrMouse(0, 40, 16, "m"))
    app.settle()

    assert.equal(state.camera.autoSpin, false, "mouse left-drag must disable autoSpin")
    const lonMoved = Math.abs(shortestLonDelta(startLon, state.camera.lon))
    const latMoved = Math.abs(state.camera.lat - startLat)
    assert.ok(lonMoved > 2, `expected drag to rotate longitude (> 2°), moved ${lonMoved.toFixed(2)}°`)
    assert.ok(latMoved > 2, `expected drag to tilt latitude (> 2°), moved ${latMoved.toFixed(2)}°`)
  })
})

describe("3. All 4 Visual Modes & Responsive Layout Stress", () => {
  it("renders all 4 visual modes across all 5 viewports with zero exceptions", () => {
    const modes: readonly VisualMode[] = ["optical", "night-ops", "thermal", "radar"]
    const viewports: readonly [number, number][] = [
      [160, 48],
      [136, 38],
      [100, 30],
      [80, 24],
      [60, 18],
    ]

    const { runtime, app, agent } = createMountedEarthOps({ columns: 160, rows: 48, seed: 42 })

    for (const mode of modes) {
      runtime.actions.setVisualMode(mode, "user")
      for (const [cols, rows] of viewports) {
        app.resize(cols, rows)
        app.advance(50)
        app.settle()

        const lines = app.screen()
        assert.equal(
          lines.length,
          rows,
          `mode=${mode} viewport=${cols}x${rows}: expected ${rows} screen lines, got ${lines.length}`,
        )
        assert.equal(agent.snapshot().screen.length, rows)

        // Exercise narrow compact toggle & help dialog at narrow/standard sizes without exceptions
        if (cols < 82) {
          app.press("m")
          app.settle()
          assert.equal(app.screen().length, rows)
          app.press("m")
          app.settle()
        }
      }
    }

    // Exercise help overlay across viewports
    app.press("h")
    app.settle()
    assert.equal(runtime.state.showHelp, true)
    for (const [cols, rows] of viewports) {
      app.resize(cols, rows)
      app.settle()
      assert.equal(app.screen().length, rows)
    }
    app.press("escape")
    app.settle()
    assert.equal(runtime.state.showHelp, false)
  })

  it("displays the [⚡ AGENT SLEW] badge after an agent action and fades it after 1500 ms", () => {
    const { runtime, app, agent } = createMountedEarthOps({ columns: 136, rows: 38, seed: 42 })

    // Initially system action, no agent badge
    assert.equal(app.screen().join("\n").includes("[⚡ AGENT SLEW]"), false)

    // Trigger real agent action
    const res = agent.act({
      steps: [{ ref: "btn-biggest-quake", action: "press", args: ["enter"] }],
    })
    assert.equal(res.ok, true, `agent action failed: ${res.error}`)
    assert.equal(runtime.state.lastActionSource, "agent")

    app.settle()
    const screenImmediate = app.screen().join("\n")
    assert.ok(
      screenImmediate.includes("[⚡ AGENT SLEW]"),
      "expected [⚡ AGENT SLEW] badge immediately after agent action",
    )

    // Still visible before 1500 ms (advance 1000 ms in 100 ms steps due to runtime's 100 ms delta cap)
    for (let i = 0; i < 10; i++) {
      app.advance(100)
    }
    app.settle()
    assert.ok(
      app.screen().join("\n").includes("[⚡ AGENT SLEW]"),
      "expected [⚡ AGENT SLEW] badge to remain visible at 1000 ms",
    )

    // Advance another 600 ms (total 1600 ms > 1500 ms) so badge fades
    for (let i = 0; i < 6; i++) {
      app.advance(100)
    }
    app.settle()
    assert.equal(
      app.screen().join("\n").includes("[⚡ AGENT SLEW]"),
      false,
      "expected [⚡ AGENT SLEW] badge to fade after 1500 ms",
    )
  })
})

describe("4. Full 8-Beat MCP Showcase Director & Policy", () => {
  it("drives all 8 beats of createEarthOpsDemoDirector through real createAgent", () => {
    const { runtime, app, agent } = createMountedEarthOps({
      columns: 136,
      rows: 38,
      seed: 42,
      demoMode: true,
    })
    const { state } = runtime
    const director = createEarthOpsDemoDirector(runtime, agent)

    // Beat 0: initial snapshot
    assert.equal(director.stepNow(), true)
    assert.equal(director.currentStepIndex(), 1)

    // Beat 1: lock M7.1 HONSHU TRENCH
    assert.equal(director.stepNow(), true)
    app.settle()
    const beat1Event = state.events.find((ev) => ev.id === state.selectedEventId)
    assert.equal(beat1Event?.name, "M7.1 HONSHU TRENCH")
    assert.equal(state.camera.autoSpin, false)

    // Beat 2: switch to night-ops
    assert.equal(director.stepNow(), true)
    app.settle()
    assert.equal(state.visualMode, "night-ops")

    // Beat 3: filter FLIGHT across 100,000+ archive rows
    assert.equal(director.stepNow(), true)
    for (let i = 0; i < 20; i++) {
      app.advance(16)
    }
    app.settle()
    assert.equal(state.searchQuery, "FLIGHT")
    assert.ok(state.logLines.length >= 100_000)

    // Beat 4: select flagship long-haul flight
    assert.equal(director.stepNow(), true)
    app.settle()
    const beat4Event = state.events.find((ev) => ev.id === state.selectedEventId)
    assert.ok(beat4Event, "expected a selected flight event after beat 4")
    assert.equal(beat4Event.category, "flight")
    assert.equal(beat4Event.id, "flight-ual875")

    // Beat 5: clear search, switch to thermal, lock live ISS (ZARYA) tracking
    assert.equal(director.stepNow(), true)
    app.settle()
    assert.equal(state.searchQuery, "")
    assert.equal(state.visualMode, "thermal")
    assert.equal(state.selectedEventId, "orbit-iss")
    assert.equal(state.camera.trackingId, "orbit-iss")
    const beat5Event = state.events.find((ev) => ev.id === state.selectedEventId)
    assert.equal(beat5Event?.name, "ISS (ZARYA)")

    // Beat 6: switch to radar, select cable tab + cable-marea
    assert.equal(director.stepNow(), true)
    app.settle()
    assert.equal(state.visualMode, "radar")
    assert.equal(state.category, "cable")
    assert.equal(state.selectedEventId, "cable-marea")

    // Beat 7: reset to optical + all + autoSpin: true
    assert.equal(director.stepNow(), true)
    app.settle()
    assert.equal(state.visualMode, "optical")
    assert.equal(state.category, "all")
    assert.equal(state.camera.autoSpin, true)
    assert.equal(state.camera.trackingId, null)

    assert.equal(director.isFinished(), true)
    assert.equal(director.currentStepIndex(), 8)
    assert.equal(director.stepNow(), false)
    assert.ok(state.agentActionsCount >= 7, `expected >= 7 agent actions, got ${state.agentActionsCount}`)
  })

  it("enforces allow policy: denies help-dialog/close-help while allowing telemetry & orbital controls", () => {
    const { runtime, app, agent } = createMountedEarthOps({ columns: 136, rows: 38, seed: 42 })

    // Denied refs
    assert.equal(runtime.allow({ ref: "help-dialog", action: "press", args: ["escape"] }), false)
    assert.equal(runtime.allow({ ref: "close-help", action: "press", args: ["enter"] }), false)
    assert.equal(runtime.allow({ ref: "", action: "press", args: ["enter"] }), false)
    assert.equal(runtime.allow({ ref: "unknown-ref", action: "press", args: ["enter"] }), false)

    // Allowed gameplay/telemetry controls
    const allowedRefs = [
      "telemetry-search",
      "layer-tabs",
      "event-list",
      "telemetry-archive",
      "visual-mode",
      "btn-biggest-quake",
      "btn-track-iss",
      "btn-toggle-spin",
      "btn-reset-view",
      "cam-lat",
      "cam-lon",
      "cam-zoom",
      "layer-quakes",
      "layer-flights",
      "layer-orbits",
      "layer-cables",
    ]
    for (const ref of allowedRefs) {
      assert.equal(
        runtime.allow({ ref, action: "press", args: ["enter"] }),
        true,
        `expected allow policy to permit ref "${ref}"`,
      )
    }

    // End-to-end refusal via createAgent when help overlay is open
    app.press("h")
    app.settle()
    assert.equal(runtime.state.showHelp, true)

    const closeHelpRes = agent.act({
      steps: [{ ref: "close-help", action: "press", args: ["enter"] }],
    })
    assert.equal(closeHelpRes.ok, false, "agent.act must reject close-help")
    assert.equal(runtime.state.showHelp, true, "help dialog must remain open after denied close-help")

    const helpDialogRes = agent.act({
      steps: [{ ref: "help-dialog", action: "press", args: ["escape"] }],
    })
    assert.equal(helpDialogRes.ok, false, "agent.act must reject help-dialog")
    assert.equal(runtime.state.showHelp, true, "help dialog must remain open after denied help-dialog")
  })

  it("isolates typing 'vdhqr1234' inside telemetry-search from V/D/H/Q/R/1..4 hotkeys", () => {
    let quitCalled = false
    const { runtime, app } = createMountedEarthOps({
      columns: 136,
      rows: 38,
      seed: 42,
      onQuit: () => {
        quitCalled = true
      },
    })
    const { state } = runtime

    // Move camera away from defaults so an accidental 'R' reset would be immediately observable.
    runtime.actions.setCameraLat(-15, "user")
    runtime.actions.setCameraLon(-40, "user")
    runtime.actions.setCameraZoom(1.5, "user")
    runtime.actions.toggleAutoSpin("user") // autoSpin -> false
    app.settle()

    const beforeMode = state.visualMode
    const beforeDemo = state.demoMode
    const beforeLat = state.camera.lat
    const beforeLon = state.camera.lon
    const beforeZoom = state.camera.zoom
    const beforeAutoSpin = state.camera.autoSpin
    const beforeLayers = { ...state.layers }

    assert.equal(app.focus("telemetry-search"), true, "expected telemetry-search to accept focus")
    assert.ok(app.focused().startsWith("telemetry-search"))

    app.type("vdhqr1234")
    app.settle()

    assert.equal(state.searchQuery, "vdhqr1234")
    assert.equal(state.visualMode, beforeMode, "V hotkey must not fire while telemetry-search has focus")
    assert.equal(state.demoMode, beforeDemo, "D hotkey must not fire while telemetry-search has focus")
    assert.equal(state.showHelp, false, "H hotkey must not fire while telemetry-search has focus")
    assert.equal(quitCalled, false, "Q hotkey must not fire while telemetry-search has focus")
    assert.equal(state.camera.lat, beforeLat, "R hotkey must not reset camera lat")
    assert.equal(state.camera.lon, beforeLon, "R hotkey must not reset camera lon")
    assert.equal(state.camera.zoom, beforeZoom, "R hotkey must not reset camera zoom")
    assert.equal(state.camera.autoSpin, beforeAutoSpin, "R hotkey must not reset autoSpin")
    assert.deepEqual(state.layers, beforeLayers, "1..4 hotkeys must not toggle layers")
  })
})

describe("5. Native Binary (earth-ops/earth-ops) Check", () => {
  it("exits 0 and prints usage for ./earth-ops/earth-ops --help", () => {
    assert.equal(existsSync(NATIVE_BINARY_PATH), true, `native binary missing at ${NATIVE_BINARY_PATH}`)

    const res = spawnSync(NATIVE_BINARY_PATH, ["--help"], {
      encoding: "utf8",
      timeout: 5000,
    })

    assert.equal(res.status, 0, `--help exited with status ${res.status}: ${res.stderr}`)
    assert.ok(res.stdout.includes("EARTH-OPS"), "usage output must mention EARTH-OPS")
    assert.ok(res.stdout.includes("USAGE:"), "usage output must include USAGE:")
    assert.ok(res.stdout.includes("mcp"), "usage output must document mcp subcommand")
  })

  it("answers JSON-RPC initialize (serverInfo.name === 'earth-ops') and tools/list (snapshot, act) on ./earth-ops/earth-ops mcp", async () => {
    assert.equal(existsSync(NATIVE_BINARY_PATH), true, `native binary missing at ${NATIVE_BINARY_PATH}`)

    const responses = await new Promise<Record<string, unknown>[]>((resolvePromise, rejectPromise) => {
      const child = spawn(NATIVE_BINARY_PATH, ["mcp"], {
        stdio: ["pipe", "pipe", "pipe"],
      })

      const parsed: Record<string, unknown>[] = []
      let buffer = ""
      let stderr = ""

      const timer = setTimeout(() => {
        child.kill("SIGKILL")
        rejectPromise(new Error(`Timed out waiting for earth-ops mcp responses. stderr=${stderr}`))
      }, 5000)

      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8")
      })

      child.stdout.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8")
        let newlineIdx = buffer.indexOf("\n")
        while (newlineIdx >= 0) {
          const line = buffer.slice(0, newlineIdx).trim()
          buffer = buffer.slice(newlineIdx + 1)
          if (line.length > 0) {
            try {
              parsed.push(JSON.parse(line) as Record<string, unknown>)
            } catch (err) {
              clearTimeout(timer)
              child.kill("SIGKILL")
              rejectPromise(new Error(`Invalid JSON-RPC response line: ${line} (${String(err)})`))
              return
            }
          }
          newlineIdx = buffer.indexOf("\n")
        }

        if (parsed.length >= 2) {
          clearTimeout(timer)
          child.stdin.end()
          child.kill("SIGTERM")
          resolvePromise(parsed)
        }
      })

      child.on("error", (err) => {
        clearTimeout(timer)
        rejectPromise(err)
      })

      const initReq = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "earth-ops-qa", version: "1.0.0" },
        },
      })
      const listReq = JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
        params: {},
      })

      child.stdin.write(`${initReq}\n${listReq}\n`)
    })

    const initResp = responses.find((r) => r.id === 1) as
      | { id: number; result?: { serverInfo?: { name?: string } } }
      | undefined
    assert.ok(initResp?.result?.serverInfo, "initialize must return serverInfo")
    assert.equal(initResp.result.serverInfo.name, "earth-ops")

    const listResp = responses.find((r) => r.id === 2) as
      | { id: number; result?: { tools?: { name?: string }[] } }
      | undefined
    assert.ok(listResp?.result?.tools, "tools/list must return tools array")
    const toolNames = listResp.result.tools.map((tool) => tool.name)
    assert.ok(toolNames.includes("snapshot"), `expected 'snapshot' tool, got [${toolNames.join(", ")}]`)
    assert.ok(toolNames.includes("act"), `expected 'act' tool, got [${toolNames.join(", ")}]`)
  })
})

describe("6. V3 Orbital Theater Spring & Ctrl+K Fuzzy Command Palette", () => {
  it("expands globe via createSpring when toggling Full-Screen Orbital Theater (F)", () => {
    const runtime = createEarthOpsRuntime({ seed: 42 })
    const app = createTestApp({
      columns: 136,
      rows: 38,
      fps: 30,
      mouse: true,
      theme: runtime.theme,
      view: runtime.view,
      keys: runtime.keys,
    })
    runtime.bindApp(app)
    app.advance(33)
    const deckCols = runtime.state.lastGlobeRect.columns
    assert.ok(deckCols < 100, `expected command-deck globe cols < 100, got ${deckCols}`)

    app.press("f")
    for (let i = 0; i < 45; i++) {
      app.advance(33)
    }
    assert.equal(runtime.state.theaterMode, true)
    assert.ok(runtime.state.theaterAmount > 0.9, `expected theaterAmount > 0.9, got ${runtime.state.theaterAmount}`)
    assert.equal(runtime.state.lastGlobeRect.columns, 136)
  })

  it("opens Ctrl+K Command Palette, filters commands, and executes via MCP", () => {
    const runtime = createEarthOpsRuntime({ seed: 42 })
    const app = createTestApp({
      columns: 136,
      rows: 38,
      fps: 30,
      mouse: true,
      theme: runtime.theme,
      view: runtime.view,
      keys: runtime.keys,
    })
    runtime.bindApp(app)
    const agent = createAgent(app, { allow: runtime.allow })
    app.advance(33)

    app.press("ctrl+k")
    app.advance(33)
    assert.equal(runtime.state.paletteOpen, true)

    const res = agent.act({
      steps: [
        { ref: "palette-input", action: "setValue", args: ["thermal"] },
        { ref: "palette-list", action: "select", args: ["cmd:mode-thermal"] },
      ],
    })
    assert.equal(res.ok, true, `palette MCP act failed: ${res.error}`)
    assert.equal(runtime.state.visualMode, "thermal")
    assert.equal(runtime.state.paletteOpen, false)
  })

  it("pins 3D Geodesic Ruler (X), cycles Braille Chart & Planet Inspector tabs (I), and locks ADS-B via MCP", () => {
    const runtime = createEarthOpsRuntime({ seed: 42 })
    const app = createTestApp({
      columns: 136,
      rows: 38,
      fps: 30,
      mouse: true,
      theme: runtime.theme,
      view: runtime.view,
      keys: runtime.keys,
    })
    runtime.bindApp(app)
    const agent = createAgent(app, { allow: runtime.allow })
    app.advance(33)

    // Pin initial target as Reference A, then select ISS to engage A <-> B ruler
    app.press("x")
    app.advance(33)
    const pinned = runtime.state.pinnedEventId
    assert.ok(pinned, "expected pinnedEventId to be set on X")

    const trackRes = agent.act({
      steps: [
        { ref: "btn-track-iss", action: "press", args: ["enter"] },
        { ref: "inspector-tabs", action: "open", args: ["chart"] },
      ],
    })
    assert.equal(trackRes.ok, true, `MCP ruler/chart act failed: ${trackRes.error}`)
    assert.equal(runtime.state.inspectorTab, "chart")
    assert.equal(runtime.state.selectedEventId, "orbit-iss")
    assert.notEqual(runtime.state.pinnedEventId, runtime.state.selectedEventId)

    // Cycle to PLANET stats tab with I
    app.press("i")
    app.advance(33)
    assert.equal(runtime.state.inspectorTab, "stats")

    // Unpin ruler cleanly
    runtime.actions.pinReferenceEvent(null, "user")
    assert.equal(runtime.state.pinnedEventId, null)
  })
})
