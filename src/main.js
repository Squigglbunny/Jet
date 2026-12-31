import * as THREE from 'three';
import { FlightPhysics, TUNABLES } from './physics.js';
import { Jet } from './jet.js';
import { createWorld } from './world.js';
import { Hud } from './hud.js';

// ---------------------------------------------------------------------------
// Three.js setup
// ---------------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d0e12);

// Chase camera: starts behind jet, lags behind turns, zooms out on boost
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, 50000);
camera.position.set(0, 1500, -30);

let camTargetPos = new THREE.Vector3();
let camOffset = new THREE.Vector3(0, 0, 0);
let camShake = 0;

// ---------------------------------------------------------------------------
// Game objects
// ---------------------------------------------------------------------------
const physics = new FlightPhysics();
const world = createWorld(scene);
const jet = new Jet(scene);
const hud = new Hud();

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
const keys = new Set();
let rPressed = false;
window.addEventListener('keydown', e => {
  if (e.code === 'ArrowUp' || e.code === 'ArrowDown') e.preventDefault();
  keys.add(e.code);
});
window.addEventListener('keyup', e => {
  keys.delete(e.code);
  if (e.code === 'KeyR') rPressed = false;
});

function getInput() {
  return {
    pitch: keys.has('KeyW') ? 1 : (keys.has('KeyS') ? -1 : 0),
    roll: keys.has('KeyD') ? 1 : (keys.has('KeyA') ? -1 : 0),
    yaw: keys.has('KeyE') ? 1 : (keys.has('KeyQ') ? -1 : 0),
    throttle: keys.has('ArrowUp') ? 1 : (keys.has('ArrowDown') ? -1 : 0),
    afterburner: keys.has('ShiftLeft') || keys.has('ShiftRight'),
    airbrake: keys.has('ControlLeft') || keys.has('ControlRight'),
    fireGun: keys.has('Space'),
    fireMissile: keys.has('KeyF'),
    toggleAssist: keys.has('KeyR'), // handle toggle separately
  };
}

// ---------------------------------------------------------------------------
// Missile lock: find nearest alive target within front cone
// ---------------------------------------------------------------------------
let missileLocked = null;
let lockTimer = 0;
function updateMissileLock() {
  const targets = world.targets.filter(t => t.alive);
  if (targets.length === 0) { missileLocked = null; return; }

  const noseDir = new THREE.Vector3(0, 0, 1).applyQuaternion(jet.group.quaternion);
  let best = null;
  let bestScore = Infinity;
  for (const t of targets) {
    const toT = t.pos.clone().sub(jet.group.position).normalize();
    const dot = noseDir.dot(toT);
    if (dot > 0.3) { // ~70° cone
      const dist = t.pos.distanceTo(jet.group.position);
      const score = dist / dot;
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }
  }
  if (best && lockTimer > 0.8) { // needs brief lock-on
    missileLocked = best;
  } else if (!best) {
    missileLocked = null;
  }
  lockTimer = best ? lockTimer + 0.016 : 0;
}

// expose to HUD/jet for lock indicator
Object.defineProperty(jet, 'lockedTarget', { get: () => missileLocked, configurable: true });
Object.defineProperty(jet, 'rollTilt', { get: () => physics.rollAngle, configurable: true });

// ---------------------------------------------------------------------------
// Frame loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
let lastTime = 0;

function animate(time) {
  const dt = Math.min(0.05, (time - lastTime) / 1000);
  lastTime = time;

  // edge-trigger R toggle: only toggle once per press
  const toggleAssistNow = keys.has('KeyR') && !rPressed;
  rPressed = keys.has('KeyR');

  const input = getInput();
  physics.update(dt, input);

  // toggle roll assist with R (once per press)
  if (toggleAssistNow) {
    physics.assistRoll = !physics.assistRoll;
  }

  // weapons
  if (input.fireGun) jet.fireAutocannon(dt);
  if (input.fireMissile) {
    jet.fireMissile(missileLocked);
  }
  updateMissileLock();

  // update world & jet
  world.update(dt, physics.pos);
  jet.update(dt, physics, world.targets);

  // HUD
  hud.update(physics, jet);

  // --- chase camera ---
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(jet.group.quaternion);
  const up = new THREE.Vector3(0, -1, 0).applyQuaternion(jet.group.quaternion); // body up = -y
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(jet.group.quaternion);

  // distance: base 30m, zoom out to 50m on afterburner
  const baseDist = 30;
  const boostDist = 50;
  const targetDist = physics.afterburnerOn ? boostDist : baseDist;

  // target camera pos: behind + above
  const camTarget = physics.pos
    .clone()
    .addScaledVector(forward, -targetDist)
    .addScaledVector(up, 6);

  // lag factor: more lag at higher speed for cinematic feel
  const lag = Math.max(0.05, 0.15 - physics.airspeed / 600);
  camera.position.lerp(camTarget, lag);
  camera.lookAt(physics.pos.clone().addScaledVector(forward, 10));

  // camera shake: high-G or firing
  let shakeAmp = 0;
  if (physics.gForce > 2) shakeAmp = (physics.gForce - 2) * 0.02;
  shakeAmp = Math.max(shakeAmp, jet.firingShake * 0.05);
  if (shakeAmp > 0) {
    const s = shakeAmp * (Math.random() - 0.5);
    const s2 = shakeAmp * (Math.random() - 0.5);
    camera.position.addScaledVector(right, s);
    camera.position.addScaledVector(up, s2);
  }

  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

requestAnimationFrame(animate);

// ---------------------------------------------------------------------------
// Resize
// ---------------------------------------------------------------------------
window.addEventListener('resize', () => {
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
});
