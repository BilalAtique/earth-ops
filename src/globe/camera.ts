import { createSpring, type Frame, type Key, type Rect, type Spring } from "tui"
import type { EarthOpsActions, EarthOpsState, GlobeEvent } from "../types.ts"

export const RADIANS = Math.PI / 180
export const MIN_LAT = -75
export const MAX_LAT = 75
export const MIN_ZOOM = 0.85
export const MAX_ZOOM = 2.2

const AUTO_SPIN_DEG_PER_SEC = 6.5
const WHEEL_ZOOM_STEP = 0.12
const CLICK_HIT_RADIUS_CELLS = 4

export function clampLat(lat: number): number {
  if (lat < MIN_LAT) {
    return MIN_LAT
  }
  if (lat > MAX_LAT) {
    return MAX_LAT
  }
  return lat
}

export function clampZoom(zoom: number): number {
  if (zoom < MIN_ZOOM) {
    return MIN_ZOOM
  }
  if (zoom > MAX_ZOOM) {
    return MAX_ZOOM
  }
  return zoom
}

/** Wraps a longitude in degrees into (-180, 180]. */
export function wrapLon(lon: number): number {
  let wrapped = ((lon + 180) % 360 + 360) % 360 - 180
  if (wrapped <= -180) {
    wrapped += 360
  }
  return wrapped
}

/** Shortest signed angular delta in degrees from `fromLon` to `toLon`, in (-180, 180]. */
export function shortestLonDelta(fromLon: number, toLon: number): number {
  return wrapLon(toLon - fromLon)
}

/** Earth-fixed unit sphere coordinates for (latDeg, lonDeg). */
export function unitX(latDeg: number, lonDeg: number): number {
  return Math.cos(latDeg * RADIANS) * Math.sin(lonDeg * RADIANS)
}

export function unitY(latDeg: number): number {
  return Math.sin(latDeg * RADIANS)
}

export function unitZ(latDeg: number, lonDeg: number): number {
  return Math.cos(latDeg * RADIANS) * Math.cos(lonDeg * RADIANS)
}

/** Visual radial altitude scale for an event on/above the unit sphere. */
export function eventAltitudeScale(event: GlobeEvent): number {
  if (event.category === "orbit") {
    return 1.08 + Math.max(0, event.altKm) / 4000
  }
  if (event.category === "flight") {
    const progress = event.progress ?? 0.5
    return 1.03 + 0.04 * Math.sin(Math.PI * Math.max(0, Math.min(1, progress)))
  }
  return 1.005
}

export interface ProjectedPoint {
  /** Pixel X inside rect (0..rect.columns). */
  px: number
  /** Pixel Y inside rect (0..rect.rows*2). */
  py: number
  /** Terminal column in frame coordinates. */
  cellX: number
  /** Terminal row in frame coordinates. */
  cellY: number
  /** Camera-space depth (+Z toward viewer). */
  depth: number
  /** Camera-space normalized X (u). */
  u: number
  /** Camera-space normalized Y (v). */
  v: number
  /** True when point is not occluded by the Earth sphere. */
  visible: boolean
}

/**
 * Projects a 3D Earth-fixed point `(x, y, z)` (may have radius > 1 for elevated flights/orbits)
 * into `out` given camera trig values and globe viewport geometry.
 */
export function projectWorldPoint(
  x: number,
  y: number,
  z: number,
  cosLat: number,
  sinLat: number,
  cosLon: number,
  sinLon: number,
  centerX: number,
  centerY: number,
  radius: number,
  rectX: number,
  rectY: number,
  out: ProjectedPoint,
): boolean {
  // 1. Rotate around Y by -camLon so camLon faces +Z.
  const x1 = x * cosLon - z * sinLon
  const z1 = x * sinLon + z * cosLon
  // 2. Rotate around X by +camLat so camLat faces +Z.
  const v = y * cosLat - z1 * sinLat
  const depth = y * sinLat + z1 * cosLat

  const px = centerX + x1 * radius
  const py = centerY - v * radius

  // Occluded only if behind the globe center AND within the unit sphere's silhouette disk.
  const radial2 = x1 * x1 + v * v
  const visible = depth >= 0 || radial2 >= 1

  out.px = px
  out.py = py
  out.cellX = rectX + Math.floor(px)
  out.cellY = rectY + Math.floor(py * 0.5)
  out.depth = depth
  out.u = x1
  out.v = v
  out.visible = visible
  return visible
}

/** Computes globe pixel geometry for a terminal rect and zoom level. */
export function computeGlobeGeometry(rect: Rect, zoom: number): {
  width: number
  height: number
  centerX: number
  centerY: number
  radius: number
} {
  const width = Math.max(1, rect.columns)
  const height = Math.max(2, rect.rows * 2)
  const centerX = width * 0.5
  const centerY = height * 0.5
  const radius = Math.max(2, Math.min(width, height) * 0.43 * clampZoom(zoom))
  return { width, height, centerX, centerY, radius }
}

function isEventLayerEnabled(event: GlobeEvent, state: EarthOpsState): boolean {
  if (event.category === "quake") {
    return state.layers.quakes
  }
  if (event.category === "hazard") {
    return state.layers.hazards
  }
  if (event.category === "flight") {
    return state.layers.flights
  }
  if (event.category === "orbit") {
    return state.layers.orbits
  }
  return state.layers.cables
}

export interface GlobeCamera {
  readonly lonSpring: Spring
  readonly latSpring: Spring
  readonly zoomSpring: Spring
  readonly isDragging: boolean
  slewTo: (lat: number, lon: number, zoom?: number) => void
  step: (frame: Frame, state: EarthOpsState) => void
  handleMouse: (key: Key, rect: Rect, state: EarthOpsState, actions: EarthOpsActions) => boolean
}

export interface GlobeCameraOptions {
  lat?: number
  lon?: number
  zoom?: number
}

const hitProbe: ProjectedPoint = {
  px: 0,
  py: 0,
  cellX: 0,
  cellY: 0,
  depth: 0,
  u: 0,
  v: 0,
  visible: false,
}

export function createGlobeCamera(options: GlobeCameraOptions = {}): GlobeCamera {
  const startLat = clampLat(options.lat ?? 20)
  const startLon = wrapLon(options.lon ?? 10)
  const startZoom = clampZoom(options.zoom ?? 1.0)

  const lonSpring = createSpring(startLon, { stiffness: 110, damping: 19, precision: 0.01 })
  const latSpring = createSpring(startLat, { stiffness: 110, damping: 19, precision: 0.01 })
  const zoomSpring = createSpring(startZoom, { stiffness: 120, damping: 20, precision: 0.002 })

  let initialized = false
  let explicitSlewPending = false
  let lastTargetLat = startLat
  let lastTargetLon = startLon
  let lastTargetZoom = startZoom

  let dragging = false
  let dragMoved = false
  let dragStartX = 0
  let dragStartY = 0
  let dragLastX = 0
  let dragLastY = 0

  function slewTo(lat: number, lon: number, zoom?: number): void {
    explicitSlewPending = true
    const clampedLat = clampLat(lat)
    const deltaLon = shortestLonDelta(lonSpring.value, lon)
    latSpring.to(clampedLat)
    lonSpring.to(lonSpring.value + deltaLon)
    if (zoom !== undefined) {
      zoomSpring.to(clampZoom(zoom))
    }
  }

  function step(frame: Frame, state: EarthOpsState): void {
    if (!initialized) {
      initialized = true
      if (!explicitSlewPending) {
        const initLat = clampLat(state.camera.lat)
        const initLon = wrapLon(state.camera.lon)
        const initZoom = clampZoom(state.camera.zoom)
        latSpring.set(initLat)
        lonSpring.set(initLon)
        zoomSpring.set(initZoom)
      }
      lastTargetLat = state.camera.lat
      lastTargetLon = state.camera.lon
      lastTargetZoom = state.camera.zoom
    }
    explicitSlewPending = false

    const trackedId = state.camera.trackingId
    if (trackedId !== null && !dragging) {
      let tracked: GlobeEvent | null = null
      for (let i = 0; i < state.events.length; i++) {
        const candidate = state.events[i]
        if (candidate && candidate.id === trackedId) {
          tracked = candidate
          break
        }
      }
      if (tracked !== null) {
        const targetLat = clampLat(tracked.lat)
        const targetLon = wrapLon(tracked.lon)
        state.camera.lat = targetLat
        state.camera.lon = targetLon
        slewTo(targetLat, targetLon, state.camera.zoom)
      }
    } else if (!dragging) {
      const targetChanged =
        Math.abs(state.camera.lat - lastTargetLat) > 1e-6 ||
        Math.abs(shortestLonDelta(lastTargetLon, state.camera.lon)) > 1e-6 ||
        Math.abs(state.camera.zoom - lastTargetZoom) > 1e-6

      if (targetChanged) {
        slewTo(state.camera.lat, state.camera.lon, state.camera.zoom)
      }

      if (state.camera.autoSpin) {
        const dtSec = Math.min(0.1, Math.max(0, frame.delta / 1000))
        const spinDelta = AUTO_SPIN_DEG_PER_SEC * dtSec
        if (spinDelta > 0) {
          state.camera.lon = wrapLon(state.camera.lon + spinDelta)
          if (lonSpring.moving) {
            lonSpring.to(lonSpring.target + spinDelta)
          } else {
            lonSpring.set(lonSpring.value + spinDelta)
          }
        }
        frame.animate()
      }
    }

    const nextLat = latSpring.update(frame)
    const nextLon = lonSpring.update(frame)
    const nextZoom = zoomSpring.update(frame)

    if (!lonSpring.moving && (nextLon > 180 || nextLon < -180)) {
      lonSpring.set(wrapLon(nextLon))
    }

    state.liveLat = clampLat(nextLat)
    state.liveLon = wrapLon(lonSpring.value)
    state.liveZoom = clampZoom(nextZoom)

    lastTargetLat = state.camera.lat
    lastTargetLon = state.camera.lon
    lastTargetZoom = state.camera.zoom
  }

  function pickClosestEvent(
    clickX: number,
    clickY: number,
    rect: Rect,
    state: EarthOpsState,
  ): GlobeEvent | null {
    const geom = computeGlobeGeometry(rect, state.liveZoom)
    const camLatRad = state.liveLat * RADIANS
    const camLonRad = state.liveLon * RADIANS
    const cosLat = Math.cos(camLatRad)
    const sinLat = Math.sin(camLatRad)
    const cosLon = Math.cos(camLonRad)
    const sinLon = Math.sin(camLonRad)

    let bestEvent: GlobeEvent | null = null
    let bestDist2 = CLICK_HIT_RADIUS_CELLS * CLICK_HIT_RADIUS_CELLS

    for (let i = 0; i < state.events.length; i++) {
      const ev = state.events[i]
      if (!ev || !isEventLayerEnabled(ev, state)) {
        continue
      }
      const scale = eventAltitudeScale(ev)
      const wx = unitX(ev.lat, ev.lon) * scale
      const wy = unitY(ev.lat) * scale
      const wz = unitZ(ev.lat, ev.lon) * scale

      const visible = projectWorldPoint(
        wx,
        wy,
        wz,
        cosLat,
        sinLat,
        cosLon,
        sinLon,
        geom.centerX,
        geom.centerY,
        geom.radius,
        rect.x,
        rect.y,
        hitProbe,
      )
      if (!visible || hitProbe.depth <= 0.02) {
        continue
      }

      const dx = hitProbe.cellX - clickX
      const dy = hitProbe.cellY - clickY
      const dist2 = dx * dx + dy * dy
      if (dist2 <= bestDist2) {
        bestDist2 = dist2
        bestEvent = ev
      }
    }

    return bestEvent
  }

  function handleMouse(
    key: Key,
    rect: Rect,
    state: EarthOpsState,
    actions: EarthOpsActions,
  ): boolean {
    if (key.name !== "mouse" || !key.mouse) {
      return false
    }
    if (rect.columns < 4 || rect.rows < 4) {
      return false
    }

    const { action, button, x, y } = key.mouse
    const inside =
      x >= rect.x && x < rect.x + rect.columns && y >= rect.y && y < rect.y + rect.rows

    if (action === "scroll-up" && inside) {
      const nextZoom = clampZoom(state.camera.zoom + WHEEL_ZOOM_STEP)
      actions.setCameraZoom(nextZoom, "user")
      zoomSpring.to(nextZoom)
      lastTargetZoom = nextZoom
      return true
    }

    if (action === "scroll-down" && inside) {
      const nextZoom = clampZoom(state.camera.zoom - WHEEL_ZOOM_STEP)
      actions.setCameraZoom(nextZoom, "user")
      zoomSpring.to(nextZoom)
      lastTargetZoom = nextZoom
      return true
    }

    if (action === "press" && button === "left" && inside) {
      dragging = true
      dragMoved = false
      dragStartX = x
      dragStartY = y
      dragLastX = x
      dragLastY = y
      return true
    }

    if (action === "drag" && dragging) {
      const dx = x - dragLastX
      const dy = y - dragLastY
      dragLastX = x
      dragLastY = y

      if (
        !dragMoved &&
        (Math.abs(x - dragStartX) >= 1 || Math.abs(y - dragStartY) >= 1)
      ) {
        dragMoved = true
        if (state.camera.autoSpin) {
          actions.toggleAutoSpin("user")
        }
        state.camera.trackingId = null
      }

      if (dx !== 0 || dy !== 0) {
        const geom = computeGlobeGeometry(rect, state.liveZoom)
        const degPerPx = ((180 / Math.PI) / Math.max(8, geom.radius)) * 1.15
        const nextLon = wrapLon(lonSpring.value - dx * degPerPx)
        const nextLat = clampLat(latSpring.value + dy * 2 * degPerPx)

        latSpring.set(nextLat)
        lonSpring.set(nextLon)
        state.camera.lat = nextLat
        state.camera.lon = nextLon
        state.liveLat = nextLat
        state.liveLon = nextLon
        lastTargetLat = nextLat
        lastTargetLon = nextLon
      }
      return true
    }

    if (action === "release" && dragging) {
      const wasDrag = dragMoved
      dragging = false
      dragMoved = false

      if (wasDrag) {
        actions.setCameraLat(state.liveLat, "user")
        actions.setCameraLon(state.liveLon, "user")
        lastTargetLat = state.camera.lat
        lastTargetLon = state.camera.lon
        return true
      }

      if (inside) {
        const hit = pickClosestEvent(x, y, rect, state)
        if (hit !== null) {
          actions.selectEvent(hit.id, "user", true)
          return true
        }
      }
      return inside
    }

    return false
  }

  return {
    lonSpring,
    latSpring,
    zoomSpring,
    get isDragging() {
      return dragging
    },
    slewTo,
    step,
    handleMouse,
  }
}
