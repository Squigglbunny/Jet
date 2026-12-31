// Minimal arcade HUD: airspeed, altitude, throttle, G-force, pitch ladder,
// artificial horizon, crosshair, stall warning, missile lock indicator.
export class Hud {
  constructor() {
    this.buildLadder();
    this.stallEl = document.getElementById('stallWarning');
    this.lockEl = document.getElementById('missileLock');
    this.altEl = document.getElementById('altitude');
    this.speedEl = document.getElementById('airspeed');
    this.gEl = document.getElementById('gForce');
    this.throttleFill = document.getElementById('throttleFill');
    this.throttleAB = document.getElementById('throttleAB');
  }

  buildLadder() {
    const cont = document.getElementById('pitchLadder');
    if (!cont) return;
    cont.innerHTML = '';
    const range = 45; // degrees, -45..45
    for (let d = -range; d <= range; d += 5) {
      const div = document.createElement('div');
      div.className = 'ladder-line' + (d % 10 === 0 ? ' major' : '') + (d < 0 ? ' zero' : '');
      div.textContent = d === 0 ? '0°' : (d > 0 ? '+' + d + '°' : d + '°');
      cont.appendChild(div);
    }
    // pitch indicator (follows current pitch)
    const ind = document.createElement('div');
    ind.id = 'pitchIndicator';
    ind.style.position = 'absolute';
    ind.style.left = '50%';
    ind.style.top = '50%';
    ind.style.width = '2px';
    ind.style.height = '0px';
    ind.style.background = '#ffd4a0';
    ind.style.marginLeft = '-1px';
    ind.style.transition = 'top 0.1s';
    cont.appendChild(ind);
    // artificial horizon: horizontal bar tilted by roll
    const horiz = document.createElement('div');
    horiz.id = 'artificialHorizon';
    horiz.style.position = 'absolute';
    horiz.style.left = '50%';
    horiz.style.top = '50%';
    horiz.style.width = '180px';
    horiz.style.height = '2px';
    horiz.style.marginLeft = '-90px';
    horiz.style.marginTop = '-1px';
    horiz.style.background = 'rgba(212,165,116,0.8)';
    horiz.style.transformOrigin = '50% 50%';
    cont.appendChild(horiz);
  }

  update(physics, jet) {
    // airspeed (knots)
    const knots = physics.airspeed * 1.94384;
    this.speedEl.textContent = Math.round(knots);
    // altitude (feet)
    const altFt = physics.altitude * 3.28084;
    this.altEl.textContent = Math.round(altFt);

    // throttle bar
    const pct = physics.throttle * 100;
    this.throttleFill.style.height = Math.round(pct) + '%';
    this.throttleAB.style.display = physics.afterburnerOn ? 'block' : 'none';

    // G-force
    this.gEl.textContent = physics.gForce.toFixed(1);

    // stall warning
    if (physics.stall) this.stallEl.classList.add('show');
    else this.stallEl.classList.remove('show');

    // pitch ladder indicator follows pitch
    if (physics.pitchAngle !== undefined) {
      const cont = document.getElementById('pitchLadder');
      const ind = document.getElementById('pitchIndicator');
      if (ind && cont) {
        const range = 45;
        const deg = physics.pitchAngle * 180 / Math.PI;
        const frac = Math.max(-1, Math.min(1, deg / range));
        ind.style.top = (50 + frac * range * 0.5) + '%';
      }
    }

    // artificial horizon tilts with roll
    if (jet && jet.rollTilt !== undefined) {
      const h = document.getElementById('artificialHorizon');
      if (h) {
        h.style.transform = 'rotate(' + jet.rollTilt.toFixed(3) + 'rad)';
      }
    }

    // missile lock indicator
    if (jet && jet.lockedTarget) {
      this.lockEl.classList.add('locked');
    } else {
      this.lockEl.classList.remove('locked');
    }
  }
}
