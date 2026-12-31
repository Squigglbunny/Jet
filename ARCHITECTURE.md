# JET — Architecture Map

## Module Overview

| File | Lines | Role | Key Exports |
|------|-------|------|-------------|
| `src/physics.js` | 216 | Pure flight model (no Three.js deps in logic) | `FlightPhysics` class, `TUNABLES` constants |
| `src/jet.js` | 353 | Visual jet mesh + weapons + trails | `Jet` class |
| `src/world.js` | 368 | Procedural world (sky, clouds, ocean, targets) | `World` class, `createWorld()` factory |
| `src/hud.js` | 100 | DOM HUD (pitch ladder, speed, altitude, throttle, G, warnings) | `Hud` class |
| `src/main.js` | 170 | App bootstrap, input, game loop, camera, missile lock | — |

---

## Data Flow (per frame)

```mermaid
flowchart TD
    A[main.js: animate loop] --> B[getInput() keys → input object]
    B --> C[physics.update(dt, input)]
    C --> D[physics: pos, vel, quat, airspeed, altitude, stall, gForce, throttle, afterburnerOn]
    D --> E[world.update(dt, physics.pos)]
    D --> F[jet.update(dt, physics, world.targets)]
    D --> G[hud.update(physics, jet)]
    D --> H[updateMissileLock()]
    H --> I[jet.lockedTarget getter]
    D --> J[chase camera logic]
    J --> K[renderer.render()]
```

---

## Module Interfaces

### `FlightPhysics` (physics.js)
**Input per tick:**
- `dt` (number, clamped ≤ 0.05)
- `input`: `{ pitch, roll, yaw, afterburner, airbrake }` (each -1/0/1, bools)

**State it owns (readable as getters):**
- `pos` (THREE.Vector3) — world position
- `vel` (THREE.Vector3) — world velocity
- `quat` (THREE.Quaternion) — body orientation
- `airspeed` → `vel.length()`
- `altitude` → `pos.y`
- `stall` (bool) — below `MIN_SPEED`
- `gForce` (number) — for HUD / camera shake
- `throttle` (0–1)
- `afterburnerOn` (bool)
- `energy` (0–1)
- `rollAngle`, `pitchAngle` (rad) — for HUD pitch ladder / artificial horizon
- `assistRoll` (bool) — toggled by R key

**Methods:**
- `setInput(pitch, roll, yaw, afterburner, airbrake)` — called internally by `update`
- `getInput()` — returns last input object
- `update(dt, input)` — main step

**Tunable constants** (`TUNABLES`): all physics feel params (mass, lift, drag, thrust, stall, energy, etc.)

---

### `Jet` (jet.js)
**Constructor:** `new Jet(scene)` — builds mesh, adds to scene

**Per-frame `update(dt, physics, targets)`:**
- Reads `physics.vel` → `_planeVel` (for bullet/missile inheritance)
- Syncs `group.position` ← `physics.pos`, `group.quaternion` ← `physics.quat`
- Updates afterburner visuals from `physics.afterburnerOn`
- Spawns/updates contrails (airspeed > 60)
- Updates bullets, homing missiles, explosions

**Weapon methods:**
- `fireAutocannon(dt)` — returns bool, cooldown 0.09s, muzzle 900 m/s
- `fireMissile(target)` — needs locked target, 12 total, lead pursuit
- `spawnExplosion(pos, scale)`

**Exposed for HUD/camera (via defineProperty in main.js):**
- `jet.lockedTarget` → current missile lock target
- `jet.rollTilt` → `physics.rollAngle`

---

### `World` (world.js)
**Constructor:** `new World(scene)` — builds sky dome, 5 cloud layers, halo ring, ocean, 6 drone targets

**Factory:** `createWorld(scene)` → World instance

**Per-frame `update(dt, playerPos)`:**
- Keeps sky dome centered on player
- Snaps ocean to texture period (no swim)
- Drifts cloud layers slowly
- Rotates halo ring
- Updates 6 drone targets in loop orbits (alive/dead, hitPoints)

**Targets array:** each target has:
- `mesh` (THREE.Group), `pos` (Vector3), `vel` (Vector3)
- `radius` (for collision), `alive` (bool), `hitPoints`
- `hit(damage)` method

---

### `Hud` (hud.js)
**Constructor:** reads DOM elements by ID (see index.html)

**`update(physics, jet)`** reads:
- `physics.airspeed` → knots
- `physics.altitude` → feet
- `physics.throttle`, `physics.afterburnerOn`
- `physics.gForce`
- `physics.stall`
- `physics.pitchAngle` → pitch ladder indicator
- `jet.rollTilt` → artificial horizon tilt
- `jet.lockedTarget` → missile lock indicator

---

### `main.js` — Orchestrator
**Responsibilities:**
- Three.js setup (renderer, scene, camera)
- Instantiates `physics`, `world`, `jet`, `hud`
- Input handling (keydown/keyup → `keys` Set)
- `getInput()` — maps keys to input object
- Missile lock logic (front 70° cone, nearest by distance/dot)
- Game loop (`animate`):
  1. `physics.update`
  2. Toggle roll assist (R)
  3. Weapons fire
  4. `updateMissileLock`
  5. `world.update`, `jet.update`
  6. `hud.update`
  7. Chase camera (lag, zoom on boost, G-force shake)
  8. `renderer.render`

---

## Key Design Decisions

1. **Physics is pure** — no Three.js in `FlightPhysics` except `Vector3`/`Quaternion` math. Makes it testable and portable.
2. **Quaternions only** — `rotateAboutBodyAxis` avoids gimbal lock; body axes: x=right (pitch), y=down (roll), z=forward (yaw).
3. **One-way data flow** — physics → (jet, world, hud, camera). No module mutates physics state except physics itself.
4. **DOM HUD** — keeps HUD crisp at any resolution; only reads physics/jet, never writes.
5. **Procedural world** — no assets; textures generated at runtime (canvas noise, radial gradients).
6. **Chase camera** — lerps to target behind/above jet; distance zooms on afterburner; lag increases with speed; shake from G-force and firing.

---

## Where to Make Common Changes

| Want to… | Edit |
|----------|------|
| Flight feel (stall speed, turn rate, lift, drag, thrust) | `physics.js` → `TUNABLES` |
| Jet model (shape, materials, afterburner look) | `jet.js` → `buildMesh()` |
| Weapons (firerate, missile count, turn rate, damage) | `jet.js` → `setupWeapons()`, `fireAutocannon()`, `fireMissile()` |
| World look (sky colors, cloud count, ocean size, drone orbits) | `world.js` → `buildSkyDome()`, `buildCloudLayers()`, `spawnTargets()` |
| HUD layout / units / colors | `hud.js` + `index.html` CSS |
| Camera behavior (distance, lag, shake) | `main.js` → chase camera block |
| Input mapping (keys) | `main.js` → `getInput()` |

---

## Running / Building

```bash
npm run dev    # Vite dev server
npm run build  # Production build to dist/
npm run preview
```