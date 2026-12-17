# EARTH-OPS // Global Telemetry Command

A live 60 fps 3D Earth telemetry terminal written in TypeScript with [`tui-sdk.dev`](https://tui-sdk.dev/) (`vercel-labs/tui`) and compiled to a single standalone ~4.8 MB native executable with `scriptc`.

No browser. No Electron. Five live public planetary feeds, Retina HD pixel graphics in Ghostty/kitty (with automatic half-block fallback everywhere else), 100,000+ rows filtered in under a millisecond, and a built-in MCP server so an AI agent can fly the globe live.

![EARTH-OPS Full-Screen Orbital Theater](assets/theater.png)

## Live Planetary Feeds (Zero API Keys)

On startup, `earth-ops` boots in `< 2 ms` and syncs 5 real-time public feeds in parallel in the background (pass `--offline` for deterministic offline simulation):

1. **USGS Real-Time Earthquakes** (`earthquake.usgs.gov`) — live M2.5+ quakes, pulsing 3D shockwaves, depth & tsunami advisories
2. **NASA EONET Active Natural Hazards** (`eonet.gsfc.nasa.gov`) — live tropical cyclones, active volcanoes, wildfires & sea ice rendered as animated 3D Coriolis spirals / thermal pulses
3. **Live Military & Government ADS-B** (`api.adsb.lol/v2/mil`) — real airborne transponders with callsigns, aircraft types, squawks, baro altitude, groundspeed & 3D heading contrails
4. **Live ISS (ZARYA) GPS** (`api.wheretheiss.at`) — real-time lat/lon, altitude, daylight/eclipsed status, ~4,500 km surface radio footprint circle & 90-minute orbital ground track
5. **NOAA Space Weather Kp-Index** (`services.swpc.noaa.gov`) — real-time + 72h geomagnetic storm curve driving 3D Polar Aurora Borealis & Australis curtains around Earth's tilted magnetic dipole

| Live ADS-B + 3D Geodesic Ruler (`A ↔ B`) | NASA Cyclone + Live 2×4 Braille Chart |
| --- | --- |
| ![Live ADS-B and Geodesic Ruler](assets/ruler-adsb.png) | ![NASA Cyclone and Braille Chart](assets/cyclone-chart.png) |

## Features

- **NASA Blue Marble / Black Marble 3D Shader:** Natural Earth 1:110m (`360×180`) coastlines, 3D mountain hillshading, swirling trade-wind clouds with ocean drop-shadows, real UTC solar terminator with coral-gold dusk rim, pinpoint golden night-side city constellations, and a sun-lit 3D orbiting Moon in deep space.
- **4 Orbital Optics Modes (`V`):** `OPTICAL`, `NIGHT-OPS`, `THERMAL` IR, and `RADAR`.
- **Retina HD + Half-Block Fallback (`P`):** Renders native RGBA pixels in Ghostty/kitty via `tui`'s `drawImage` Unicode placeholders while keeping all TUI text overlays, reticles, and city pins crisp on top.
- **Spring-Animated Full-Screen Orbital Theater (`F`):** Glides sidebars smoothly out of view with `createSpring` to expand Earth across the full terminal.
- **`Ctrl+K` Fuzzy Command Palette:** Instant Spotlight-style jump across all commands, optics modes, and live targets.
- **3D Great-Circle Geodesic Ruler (`X`):** Pin target `A`, select target `B` to project an animated emerald 3D geodesic arc with live Haversine distance (`km`), Mach 0.84 flight time, and optical-fiber latency (`ms`).
- **100,000+ Instant-Filter Archive (`createFilter`):** Sub-millisecond keystroke search across 100k+ historical & live streaming telemetry records.
- **3-Tab Target Inspector (`I`):** `TELEMETRY` (sparkline, severity meter, clickable Haversine nearby contacts), `CHART` (2×4 Braille multi-series `createChart` plotting live signal + 72h NOAA Kp trend), and `PLANET` (5-feed status & geomagnetic storm gauge).
- **Built-In MCP Server (`./earth-ops mcp`):** Connect `fx`, Claude Code, or Codex to spin the globe, switch optics, filter 100k+ rows, pin geodesic rulers, or track the ISS live.

## Quick Start

Requires Node.js 24+ (and `clang` to build the standalone native binary with `scriptc`).

```bash
git clone https://github.com/BilalAtique/earth-ops.git
cd earth-ops
npm install

# Run directly on Node.js 24
npm run dev

# Or compile to a standalone ~4.8 MB native executable
npm run build
./earth-ops

# Launch the 8-beat MCP Auto-Pilot Showcase Tour
./earth-ops --demo

# Run offline without network calls
./earth-ops --offline
```

## Connect an AI Agent Over MCP

```bash
# Start EARTH-OPS in one terminal
./earth-ops

# Register its built-in MCP server in your agent
fx mcp add earth-ops -- /path/to/earth-ops mcp
claude mcp add earth-ops -- /path/to/earth-ops mcp
```

Then ask your agent: *"Lock onto today's largest USGS earthquake, switch to Night-Ops, filter flights, and pin a geodesic ruler to the live ISS."*

## Controls

| Key / Input | Action |
| --- | --- |
| Mouse Drag / `← → ↑ ↓` | Spin & tilt 3D Earth |
| Mouse Wheel / `+` `-` | Smooth spring zoom (`0.85x`–`2.20x`) |
| Click on Globe | Select & lock nearest front-facing telemetry contact |
| `F` | Toggle Full-Screen Orbital Theater (spring layout) |
| `Ctrl+K` | Open Fuzzy Command Palette |
| `X` | Pin / unpin Reference A for 3D Geodesic Ruler (`A ↔ B`) |
| `I` | Cycle Inspector view (`TELEMETRY` / `CHART` / `PLANET`) |
| `V` | Cycle Optics (`OPTICAL` / `NIGHT-OPS` / `THERMAL` / `RADAR`) |
| `P` | Toggle Retina `HD` (`drawImage`) ↔ Half-Block (`BLK`) |
| `[` / `]` | Scrub solar terminator `-1h` / `+1h` |
| `1`–`5` | Toggle Quakes / Flights / Orbits / Cables / Hazards layers |
| `A` / `C` / `G` / `L` / `N` | Toggle Aurora / Clouds / Grid / City Labels / Night Lights |
| `U` | Sync all 5 live feeds on demand |
| `Space` / `R` / `D` | Pause auto-spin / Reset orbit / Toggle Auto-Pilot Demo |
| `H` / `?` / `Q` | Help modal / Quit |

## Scripts

```bash
npm run dev     # Run with Node.js 24
npm run check   # Typecheck + scriptc 100% static native coverage check
npm run build   # Compile standalone native ./earth-ops executable
npm test        # Run full node --test suite (17 tests across 6 suites)
```
