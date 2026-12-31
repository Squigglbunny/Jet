import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Procedural fighter jet mesh + weapons (autocannon, homing missiles) + trails
// Body axes (must match physics.js): x = right, y = down, z = forward (nose)
// ---------------------------------------------------------------------------

function makeRadialTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  return tex;
}

export class Jet {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.buildMesh();
    this.setupWeapons();
    this.setupTrails();

    // state
    this.gunCooldown = 0;
    this.missileCount = 12;
    this.firingShake = 0; // read by camera for shake
  }

  // -- mesh ---------------------------------------------------------------

  buildMesh() {
    const mat = new THREE.MeshStandardMaterial({
      color: 0x2b2f3a, metalness: 0.85, roughness: 0.35,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x14161d, metalness: 0.9, roughness: 0.5,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0a1420, metalness: 1.0, roughness: 0.1, transparent: true, opacity: 0.85,
    });
    const glowMat = new THREE.MeshBasicMaterial({ color: 0xff5a1f });

    // fuselage (cylinder along z)
    const fus = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.55, 7.5, 12), mat);
    fus.rotation.x = Math.PI / 2; // y axis -> z axis
    this.group.add(fus);

    // nose cone
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.42, 2.2, 12), mat);
    nose.rotation.x = Math.PI / 2; // apex -> +z
    nose.position.z = 4.6;
    this.group.add(nose);

    // delta wing (one full-span piece)
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, 2.6);
    wingShape.lineTo(-5.2, -2.6);
    wingShape.lineTo(-0.9, -3.3);
    wingShape.lineTo(0.9, -3.3);
    wingShape.lineTo(5.2, -2.6);
    wingShape.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.1, bevelEnabled: false });
    wingGeo.rotateX(-Math.PI / 2); // shape XY -> XZ plane
    const wing = new THREE.Mesh(wingGeo, mat);
    wing.position.y = 0.05;
    this.group.add(wing);

    // twin vertical stabilizers (canted inward)
    for (const s of [-1, 1]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.6, 1.7), mat);
      fin.position.set(s * 0.85, -0.7, -2.9);
      fin.rotation.z = s * 0.35;
      this.group.add(fin);
    }

    // canopy
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), glassMat);
    canopy.scale.set(1, 0.75, 2.2);
    canopy.position.set(0, -0.3, 1.6);
    this.group.add(canopy);

    // engine nozzles
    for (const s of [-1, 1]) {
      const noz = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.8, 10), darkMat);
      noz.rotation.x = Math.PI / 2;
      noz.position.set(s * 0.42, 0.1, -3.9);
      this.group.add(noz);
    }

    // afterburner cones (glow, flicker when boosting)
    this.burnerTex = makeRadialTexture('rgba(255,190,120,1)', 'rgba(255,80,10,0)');
    this.burners = [];
    for (const s of [-1, 1]) {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 2.6, 10, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xff8c3a, transparent: true, opacity: 0.9,
          blending: THREE.AdditiveBlending, depthWrite: false,
        })
      );
      cone.rotation.x = -Math.PI / 2; // apex -> -z (rear)
      cone.position.set(s * 0.42, 0.1, -5.1);
      cone.visible = false;
      this.group.add(cone);
      this.burners.push(cone);
    }

    // wingtip nav lights
    for (const s of [-1, 1]) {
      const light = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), glowMat);
      light.position.set(s * 5.1, 0.05, -2.4);
      this.group.add(light);
    }
  }

  // -- weapons --------------------------------------------------------------

  setupWeapons() {
    this.bullets = [];
    this.missiles = [];
    this.explosions = [];

    this.bulletTex = makeRadialTexture('rgba(255,240,200,1)', 'rgba(255,160,40,0)');
    this.bulletGeo = new THREE.PlaneGeometry(2.2, 0.18);
    this.bulletMat = new THREE.MeshBasicMaterial({
      color: 0xffd9a0, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });

    this.missileGeo = new THREE.ConeGeometry(0.14, 1.4, 8);
    this.missileMat = new THREE.MeshStandardMaterial({ color: 0xd8dde6, metalness: 0.7, roughness: 0.4 });
    this.missileFlameTex = makeRadialTexture('rgba(255,220,150,1)', 'rgba(255,100,20,0)');
  }

  getNoseWorldPos(target = new THREE.Vector3()) {
    return target.set(0, 0, 5.4).applyMatrix4(this.group.matrixWorld);
  }

  getWingtipWorldPos(side, target = new THREE.Vector3()) {
    return target.set(side * 5.1, 0.05, -2.4).applyMatrix4(this.group.matrixWorld);
  }

  fireAutocannon(dt) {
    this.gunCooldown -= dt;
    if (this.gunCooldown > 0) return false;
    this.gunCooldown = 0.09;

    const pos = this.getNoseWorldPos(new THREE.Vector3());
    // bullet inherits plane velocity + muzzle velocity along nose
    const dir = new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion);
    const vel = dir.multiplyScalar(900).add(this._planeVel);

    const b = new THREE.Mesh(this.bulletGeo, this.bulletMat);
    b.position.copy(pos);
    b.quaternion.copy(this.group.quaternion);
    b.lookAt(pos.clone().add(vel));
    this.scene.add(b);
    this.bullets.push({ mesh: b, vel, life: 2.5 });
    this.firingShake = Math.min(1, this.firingShake + 0.5);
    return true;
  }

  fireMissile(target) {
    if (!target || !target.alive || this.missileCount <= 0) return false;
    this.missileCount--;

    const pos = this.getNoseWorldPos(new THREE.Vector3());
    const dir = new THREE.Vector3(0, 0, 1).applyQuaternion(this.group.quaternion);
    const vel = dir.clone().multiplyScalar(220).add(this._planeVel);

    const m = new THREE.Mesh(this.missileGeo, this.missileMat);
    m.position.copy(pos);
    m.quaternion.copy(this.group.quaternion);
    m.rotateX(Math.PI / 2); // cone apex -> +z
    // exhaust glow
    const flame = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.missileFlameTex, color: 0xffa050,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    }));
    flame.scale.set(1.4, 1.4, 1);
    flame.position.set(0, 0, -0.9);
    m.add(flame);
    this.scene.add(m);
    this.missiles.push({ mesh: m, vel, target, life: 8, turnRate: 3.2 });
    this.firingShake = Math.min(1, this.firingShake + 0.7);
    return true;
  }

  spawnExplosion(pos, scale = 1) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.burnerTex, color: 0xff7030,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    }));
    s.position.copy(pos);
    s.scale.setScalar(2 * scale);
    this.scene.add(s);
    this.explosions.push({ mesh: s, life: 0.8, scale });
  }

  updateProjectiles(dt, targets) {
    // --- bullets ---
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.mesh.position.addScaledVector(b.vel, dt);
      b.life -= dt;
      let hit = false;
      for (const t of targets) {
        if (!t.alive) continue;
        if (b.mesh.position.distanceTo(t.pos) < t.radius + 1.5) {
          this.spawnExplosion(t.pos, 0.8);
          t.hit(25);
          hit = true;
          break;
        }
      }
      if (hit || b.life <= 0) {
        this.scene.remove(b.mesh);
        this.bullets.splice(i, 1);
      }
    }

    // --- missiles (homing) ---
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const m = this.missiles[i];
      const speed = Math.max(280, m.vel.length());
      let dir = m.vel.clone().normalize();
      if (m.target && m.target.alive) {
        // lead pursuit: aim at where the target will be
        const toT = m.target.pos.clone().sub(m.mesh.position);
        const dist = toT.length();
        const tImpact = dist / speed;
        const aim = m.target.pos.clone().addScaledVector(m.target.vel, tImpact * 0.6).sub(m.mesh.position).normalize();
        // steer velocity direction toward aim, limited by turn rate
        const angle = dir.angleTo(aim);
        const maxTurn = m.turnRate * dt;
        if (angle > 1e-4) {
          const t = Math.min(1, maxTurn / angle);
          dir.lerp(aim, t).normalize();
        }
      }
      m.vel.copy(dir).multiplyScalar(speed);
      m.mesh.position.addScaledVector(m.vel, dt);
      // orient missile along velocity
      m.mesh.lookAt(m.mesh.position.clone().add(m.vel));
      m.life -= dt;

      let done = m.life <= 0;
      if (m.target && m.target.alive && m.mesh.position.distanceTo(m.target.pos) < m.target.radius + 4) {
        this.spawnExplosion(m.target.pos, 2.2);
        m.target.hit(100);
        done = true;
      }
      if (done) {
        this.scene.remove(m.mesh);
        this.missiles.splice(i, 1);
      }
    }

    // --- explosions ---
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const e = this.explosions[i];
      e.life -= dt;
      const k = 1 - e.life / 0.8;
      e.mesh.scale.setScalar((2 + k * 26) * e.scale);
      e.mesh.material.opacity = Math.max(0, 1 - k);
      if (e.life <= 0) {
        this.scene.remove(e.mesh);
        e.mesh.material.dispose();
        this.explosions.splice(i, 1);
      }
    }
  }

  // -- contrails --------------------------------------------------------------

  setupTrails() {
    this.trailTex = makeRadialTexture('rgba(255,255,255,0.9)', 'rgba(255,255,255,0)');
    this.trails = [[], []]; // [left, right] arrays of sprites
    this.trailTimer = 0;
  }

  updateTrails(dt, airspeed) {
    this.trailTimer -= dt;
    if (airspeed < 60) return;
    const interval = 0.02;
    if (this.trailTimer > 0) return;
    this.trailTimer = interval;

    for (const side of [-1, 1]) {
      const list = this.trails[side < 0 ? 0 : 1];
      const pos = this.getWingtipWorldPos(side, new THREE.Vector3());
      const s = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.trailTex, color: 0xdfe6ee,
        transparent: true, opacity: 0.55, depthWrite: false,
      }));
      s.position.copy(pos);
      s.scale.setScalar(0.8);
      this.scene.add(s);
      list.push({ mesh: s, life: 1.6 });
    }

    // fade all trail sprites
    for (const list of this.trails) {
      for (let i = list.length - 1; i >= 0; i--) {
        const t = list[i];
        t.life -= interval;
        t.mesh.material.opacity = Math.max(0, t.life / 1.6) * 0.55;
        t.mesh.scale.setScalar(0.8 + (1.6 - t.life) * 1.4);
        if (t.life <= 0) {
          this.scene.remove(t.mesh);
          t.mesh.material.dispose();
          list.splice(i, 1);
        }
      }
    }
  }

  // -- per-frame sync -----------------------------------------------------------

  update(dt, physics, targets) {
    this._planeVel = physics.vel;

    // sync transform
    this.group.position.copy(physics.pos);
    this.group.quaternion.copy(physics.quat);
    this.group.updateMatrixWorld();

    // afterburner visuals
    for (const b of this.burners) {
      b.visible = physics.afterburnerOn;
      if (b.visible) {
        const f = 0.85 + Math.random() * 0.35;
        b.scale.set(1, f, 1);
        b.material.opacity = 0.75 + Math.random() * 0.25;
      }
    }

    // dim engine glow when throttle low
    this.updateTrails(dt, physics.airspeed);
    this.updateProjectiles(dt, targets);

    // decay firing shake
    this.firingShake = Math.max(0, this.firingShake - dt * 4);
  }
}
