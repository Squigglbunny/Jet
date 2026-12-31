import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Tunables — feel / physics constants
// ---------------------------------------------------------------------------
export const TUNABLES = {
  MASS: 9000,              // kg
  GRAVITY: 9.81,          // m/s^2
  MIN_SPEED: 70,          // m/s — below this the jet is "stalled"
  STALL_ANGLE: 0.5,       // rad (~28.6°) — max useful AoA before stall
  PITCH_GAIN: 1.0,        // rad/s per unit pitch input (strong pitch authority)
  ROLL_GAIN: 3.0,          // rad/s per unit roll input
  YAW_GAIN: 0.4,           // rad/s per unit yaw input
  MAX_ROLL: Math.PI,
  MAX_YAW: Math.PI,
  ASSIST_BLEND: 2.0,      // strength of roll leveling assist
  LIFT_COEF: 20,           // lift (N) = LIFT_COEF * v^2 * sin(AoA)
  DRAG_PARASITIC: 1.4,   // parasitic drag (N) = DRAG_PARASITIC * v^2
  DRAG_INDUCED_K: 0.02,  // induced drag (N) = K * L^2 / v^2
  MAX_THRUST: 12,          // m/s^2 of acceleration at full throttle (T/W ~1.2)
  ENERGY_MAX: 1,
  ENERGY_MIN: 0.04,
  ENERGY_BURN: 0.9,       // energy/s consumed while boosting
  ENERGY_REGEN: 0.12,     // energy/s regenerated when not boosting
  AIRBRAKE_K: 8.0,        // velocity decay per second while airbraking
  STALL_DROP: 1.2,        // nose-down tendency (rad/s) while stalled
};

export function wrapAngle(a) {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
}

// Rotate `quat` about the body-frame axis `axisLocal` (x=right, y=down, z=forward)
// by `angle` radians. Quaternion composition keeps gimbal lock away.
function rotateAboutBodyAxis(quat, axisLocal, angle) {
  if (angle === 0) return;
  // multiply() applies dq in the body frame, so the axis stays local
  const dq = new THREE.Quaternion().setFromAxisAngle(axisLocal, angle);
  quat.multiply(dq);
}

// ---------------------------------------------------------------------------
// FlightPhysics — pure flight model (forces in, state updated)
// ---------------------------------------------------------------------------
export class FlightPhysics {
  constructor() {
    this.pos = new THREE.Vector3(0, 1500, 0);
    this.vel = new THREE.Vector3(0, 0, 150); // start already flying
    this.quat = new THREE.Quaternion(); // identity: nose +z, up +y

    this.mass = TUNABLES.MASS;
    this.gravity = TUNABLES.GRAVITY;

    // control state
    this.throttle = 0.5;
    this.afterburnerOn = false;
    this.energy = TUNABLES.ENERGY_MAX;
    this.assistRoll = true; // toggle with R

    // diagnostics
    this.stall = false;
    this.rollAngle = 0; // current bank, rad
    this.pitchAngle = 0; // current pitch, rad
    this.gLoad = 1; // current g-force (internal)

    // cached scratch vectors
    this._nose = new THREE.Vector3(0, 0, 1);
    this._velDir = new THREE.Vector3();
    this._downDir = new THREE.Vector3();
    this._liftDir = new THREE.Vector3();
  }

  // -- input handling ------------------------------------------------------

  setInput(pitch, roll, yaw, throttle, afterburner, airbrake) {
    this._input = { pitch, roll, yaw, throttle, afterburner, airbrake };
  }

  getInput() {
    return this._input || { pitch: 0, roll: 0, yaw: 0, afterburner: false, airbrake: false };
  }

  // -- main update ----------------------------------------------------------

  update(dt, input) {
    dt = Math.min(dt, 0.05); // clamp for stability
    this.setInput(input.pitch, input.roll, input.yaw, input.throttle, input.afterburner, input.airbrake);
    this.updateControls(dt);

    // --- aerodynamic state ------------------------------------------------
    const vel = this.vel;
    const airspeed = vel.length();
    const nose = this._nose.set(0, 0, 1).applyQuaternion(this.quat).normalize();
    const velDir = this._velDir;
    if (airspeed > 0.001) velDir.copy(vel).divideScalar(airspeed);
    else velDir.set(0, 0, 1);
    const downDir = this._downDir.set(0, 1, 0).applyQuaternion(this.quat).normalize();

    // Angle of attack: between nose and velocity direction
    const cosA = Math.max(-1, Math.min(1, nose.dot(velDir)));
    // signed: positive when the nose is above the flight path
    const AoA = Math.atan2(-velDir.dot(downDir), cosA); // downDir is really body UP

    // Lift: proportional to airspeed^2, soft falloff past stall angle/speed
    let lift = 0;
    let liftDir = this._liftDir.set(0, 0, 1);
    // soft speed factor: full lift at/above MIN_SPEED, linear falloff below
    const speedFactor = Math.min(1, airspeed / TUNABLES.MIN_SPEED);
    // soft AoA factor: full lift under STALL_ANGLE, linear falloff for 0.4 rad beyond
    let aoaFactor = 1;
    if (Math.abs(AoA) > TUNABLES.STALL_ANGLE) {
      aoaFactor = Math.max(0, 1 - (Math.abs(AoA) - TUNABLES.STALL_ANGLE) / 0.4);
    }
    if (speedFactor > 0 && aoaFactor > 0) {
      lift = TUNABLES.LIFT_COEF * airspeed * airspeed * Math.sin(AoA) * speedFactor * aoaFactor;
      // lift acts perpendicular to velocity, in the plane of velocity and down
      const dPerp = downDir.clone().addScaledVector(velDir, -downDir.dot(velDir));
      if (dPerp.lengthSq() > 1e-6) liftDir.copy(dPerp).normalize();
      else liftDir.copy(downDir).normalize();
    }
    // Stall warning: below min speed (but partial lift still available)
    this.stall = airspeed < TUNABLES.MIN_SPEED;

    // Drag: parasitic (v^2) + induced (L^2 / v^2)
    let drag = TUNABLES.DRAG_PARASITIC * airspeed * airspeed;
    if (airspeed > 0.001 && lift !== 0) {
      drag += TUNABLES.DRAG_INDUCED_K * lift * lift / (airspeed * airspeed);
    }

    // Airbrake: strong velocity decay, no attitude change
    if (input.airbrake) {
      const k = TUNABLES.AIRBRAKE_K;
      vel.multiplyScalar(Math.exp(-k * dt));
    }

    // Thrust: along nose, modulated by throttle and afterburner
    // throttle: -1 = decrease, 0 = hold, 1 = increase (applied as rate)
    if (input.throttle > 0) {
      this.throttle += 0.6 * dt;
    } else if (input.throttle < 0) {
      this.throttle -= 0.6 * dt;
    }
    this.throttle = Math.max(0, Math.min(1, this.throttle));

    let boost = false;
    if (input.afterburner && this.energy > TUNABLES.ENERGY_MIN) {
      boost = true;
    }
    this.afterburnerOn = boost;

    // Energy management: burn while boosting, regen otherwise
    if (boost) this.energy = Math.max(0, this.energy - TUNABLES.ENERGY_BURN * dt);
    else this.energy = Math.min(TUNABLES.ENERGY_MAX, this.energy + TUNABLES.ENERGY_REGEN * dt);

    // Net acceleration (forces / mass)
    const a = new THREE.Vector3();
    const thrustAccel = TUNABLES.MAX_THRUST * this.throttle * (boost ? 1.4 : 1);
    a.addScaledVector(nose, thrustAccel); // thrust along nose
    if (lift !== 0) a.addScaledVector(liftDir, lift / this.mass);
    if (drag > 0 && airspeed > 0.001) a.addScaledVector(velDir, -drag / this.mass);
    a.y -= this.gravity; // gravity (world down)

    // integrate velocity + position
    vel.addScaledVector(a, dt);
    this.pos.addScaledVector(vel, dt);

    // expose g-force for HUD / camera shake
    const gForce = Math.min(9, Math.max(0.5, (Math.abs(a.x) + Math.abs(a.y) + Math.abs(a.z)) / this.gravity));
    this.gLoad = gForce;
  }

  // -- controls -------------------------------------------------------------

  updateControls(dt) {
    const input = this.getInput();

    // current g-force drives pitch authority for high-G turns
    const g = this.gLoad;
    const pitchGain = TUNABLES.PITCH_GAIN * (1 + Math.max(0, g - 1) * 1.5);

    let pitchRate = 0;
    if (input.pitch > 0) pitchRate = pitchGain;
    else if (input.pitch < 0) pitchRate = -pitchGain;

    // Stall: nose drops (pitch down tendency) when too slow
    if (this.stall && input.pitch === 0) {
      // +X rotation is nose DOWN; stop once well below the horizon
      pitchRate = this._nose.y > -0.5 ? TUNABLES.STALL_DROP : 0;
    }

    let rollRate = 0;
    if (input.roll > 0) rollRate = TUNABLES.ROLL_GAIN;
    else if (input.roll < 0) rollRate = -TUNABLES.ROLL_GAIN;

    // Roll leveling assist: gently level LARGE banks only, and only when
    // hands off roll. Banks within the deadband persist, so turns can
    // be held instead of the assist constantly fighting the player.
    if (this.assistRoll && input.roll === 0) {
      const deadband = 0.15; // rad — banks under ~9° are left alone
      if (Math.abs(this.rollAngle) > deadband) {
        rollRate = -Math.sign(this.rollAngle) * TUNABLES.ASSIST_BLEND * 0.4;
      }
    }

    let yawRate = 0;
    if (input.yaw > 0) yawRate = TUNABLES.YAW_GAIN;
    else if (input.yaw < 0) yawRate = -TUNABLES.YAW_GAIN;

    // Coordinated turn: bank angle naturally turns the nose (roll and yaw
    // work together instead of fighting). Roll into a bank and the nose
    // follows; Q/E yaw remains for fine alignment on target.
    yawRate += Math.sin(this.rollAngle) * 0.5;

    // Apply rotations (body axes: x (pitch), y=up (yaw), z=forward (roll))
    rotateAboutBodyAxis(this.quat, new THREE.Vector3(1, 0, 0), pitchRate * dt);
    this.pitchAngle = wrapAngle(this.pitchAngle + pitchRate * dt);
    rotateAboutBodyAxis(this.quat, new THREE.Vector3(0, 0, 1), rollRate * dt);
    this.rollAngle = wrapAngle(this.rollAngle + rollRate * dt);
    rotateAboutBodyAxis(this.quat, new THREE.Vector3(0, 1, 0), -yawRate * dt);
  }

  // -- getters ---------------------------------------------------------------

  get airspeed() { return this.vel.length(); }

  get altitude() { return this.pos.y; }

  get gForce() { return this.gLoad || 1; }
}