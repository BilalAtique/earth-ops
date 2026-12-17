import type { AgentStep } from "tui/agent"
import { eventMatchesQuery } from "./data/state.ts"
import type { EarthOpsAgentDriver, EarthOpsRuntime } from "./runtime.ts"
import type { EarthOpsState } from "./types.ts"

export interface EarthOpsDemoDirector {
  start: () => void
  stop: () => void
  reset: () => void
  tick: (nowMs: number) => void
  stepNow: () => boolean
  isFinished: () => boolean
  currentStepIndex: () => number
}

const TOTAL_BEATS = 8

function beatHoldMs(beatIndex: number): number {
  if (beatIndex === 0) return 2000
  if (beatIndex === 1) return 2600
  if (beatIndex === 2) return 2400
  if (beatIndex === 3) return 2200
  if (beatIndex === 4) return 2800
  if (beatIndex === 5) return 3000
  if (beatIndex === 6) return 2800
  return 2400
}

function findFlagshipFlightId(state: EarthOpsState): string {
  for (let i = 0; i < state.events.length; i++) {
    const ev = state.events[i]
    if (
      ev &&
      ev.id === "flight-ual875" &&
      eventMatchesQuery(ev, state.category, state.searchQuery)
    ) {
      return ev.id
    }
  }
  for (let i = 0; i < state.events.length; i++) {
    const ev = state.events[i]
    if (
      ev &&
      ev.category === "flight" &&
      eventMatchesQuery(ev, state.category, state.searchQuery)
    ) {
      return ev.id
    }
  }
  for (let i = 0; i < state.events.length; i++) {
    const ev = state.events[i]
    if (ev && ev.category === "flight") {
      return ev.id
    }
  }
  return "flight-ual875"
}

function findCableId(state: EarthOpsState): string {
  for (let i = 0; i < state.events.length; i++) {
    const ev = state.events[i]
    if (ev && ev.id === "cable-marea") {
      return ev.id
    }
  }
  for (let i = 0; i < state.events.length; i++) {
    const ev = state.events[i]
    if (ev && ev.category === "cable") {
      return ev.id
    }
  }
  return "cable-marea"
}

function buildStepsForBeat(beatIndex: number, state: EarthOpsState): AgentStep[] {
  if (beatIndex === 1) {
    return [{ ref: "btn-biggest-quake", action: "press", args: ["enter"] }]
  }

  if (beatIndex === 2) {
    return [{ ref: "visual-mode", action: "open", args: ["night-ops"] }]
  }

  if (beatIndex === 3) {
    return [{ ref: "telemetry-search", action: "setValue", args: ["FLIGHT"] }]
  }

  if (beatIndex === 4) {
    const flightId = findFlagshipFlightId(state)
    return [{ ref: "event-list", action: "select", args: [flightId] }]
  }

  if (beatIndex === 5) {
    return [
      { ref: "telemetry-search", action: "setValue", args: [""] },
      { ref: "visual-mode", action: "open", args: ["thermal"] },
      { ref: "btn-track-iss", action: "press", args: ["enter"] },
    ]
  }

  if (beatIndex === 6) {
    const cableId = findCableId(state)
    const steps: AgentStep[] = [{ ref: "visual-mode", action: "open", args: ["radar"] }]
    if (state.searchQuery.trim().length > 0) {
      steps.push({ ref: "telemetry-search", action: "setValue", args: [""] })
    }
    if (state.category !== "all") {
      steps.push({ ref: "layer-tabs", action: "open", args: ["all"] })
    }
    // Select MAREA while all targets are visible so Listbox fires onValueChange and slews camera,
    // then switch the stream filter tab to "cable".
    steps.push({ ref: "event-list", action: "select", args: [cableId] })
    steps.push({ ref: "layer-tabs", action: "open", args: ["cable"] })
    return steps
  }

  if (beatIndex === 7) {
    return [
      { ref: "layer-tabs", action: "open", args: ["all"] },
      { ref: "visual-mode", action: "open", args: ["optical"] },
      { ref: "btn-reset-view", action: "press", args: ["enter"] },
    ]
  }

  return []
}

export function createEarthOpsDemoDirector(
  runtime: EarthOpsRuntime,
  agent: EarthOpsAgentDriver,
): EarthOpsDemoDirector {
  let running = false
  let cursor = 0
  let nextStepAtMs = 0

  function start(): void {
    running = true
  }

  function stop(): void {
    running = false
    nextStepAtMs = 0
  }

  function reset(): void {
    cursor = 0
    nextStepAtMs = 0
  }

  function executeBeat(beatIndex: number): boolean {
    if (beatIndex === 0) {
      agent.snapshot()
      return true
    }
    const steps = buildStepsForBeat(beatIndex, runtime.state)
    if (steps.length === 0) {
      return true
    }
    const result = agent.act({ steps })
    return result.ok
  }

  function stepNow(): boolean {
    if (cursor >= TOTAL_BEATS) {
      return false
    }
    const beatIndex = cursor
    const ok = executeBeat(beatIndex)
    cursor += 1
    return ok
  }

  function tick(nowMs: number): void {
    if (!running || !runtime.state.demoMode || runtime.state.showHelp) {
      return
    }

    if (nextStepAtMs === 0) {
      const beatIndex = cursor >= TOTAL_BEATS ? 0 : cursor
      if (cursor >= TOTAL_BEATS) {
        cursor = 0
      }
      executeBeat(beatIndex)
      cursor = beatIndex + 1
      nextStepAtMs = nowMs + beatHoldMs(beatIndex)
      return
    }

    if (nowMs < nextStepAtMs) {
      return
    }

    if (cursor >= TOTAL_BEATS) {
      cursor = 0
    }

    const beatIndex = cursor
    executeBeat(beatIndex)
    cursor = beatIndex + 1
    nextStepAtMs = nowMs + beatHoldMs(beatIndex)
  }

  function isFinished(): boolean {
    return cursor >= TOTAL_BEATS
  }

  function currentStepIndex(): number {
    return cursor
  }

  return {
    start,
    stop,
    reset,
    tick,
    stepNow,
    isFinished,
    currentStepIndex,
  }
}
