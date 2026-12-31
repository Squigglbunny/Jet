import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Procedural world: sky dome, cloud layers, halo ring, ocean, drone targets
// ---------------------------------------------------------------------------

function makeCloudTexture(size = 256, octaves = 4) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const data = ctx.createImageData(size, size);
  // simple fractal noise
  const scale = 0.012;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      let amp = 1, freq = scale;
      for (let o = 0; o < octaves; o++) {
        const n = simplex2D(x * freq, y * freq);
        v += n * amp;
        amp *= 0.5;
        freq *= 2;
      }
      const val = Math.max(0, Math.min(1, v * 0.6 + 0.4));
      const alpha = val * 0.7;
      const idx = (y * size + x) * 4;
      data.data[idx] = 220;
      data.data[idx + 1] = 215;
      data.data[idx + 2] = 210;
      data.data[idx + 3] = Math.round(alpha * 255);
    }
  }
  ctx.putImageData(data, 0, 0);
  return new THREE.CanvasTexture(c);
}

function simplex2D(x, y) {
  // simple value noise (integer grid + bilerp)
  const X = Math.floor(x), Y = Math.floor(y);
  const xf = x - X, yf = y - Y;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const rand = (i, j) => {
    const n = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
    return n - Math.floor(n);
  };
  const a = rand(X, Y);
  const b = rand(X + 1, Y);
  const c = rand(X, Y + 1);
  const d = rand(X + 1, Y + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function makeRadialTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

function makeRingTexture(size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const data = ctx.createImageData(size, size);
  const cx = size / 2, cy = size / 2, outer = size * 0.48, inner = size * 0.32;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx, dy = y - cy;
      const r = Math.sqrt(dx * dx + dy * dy);
      if (r > inner && r < outer) {
        const t = (r - inner) / (outer - inner);
        // soft ring: brightest at center of ring
        const v = 1 - Math.abs(t - 0.5) * 2;
        const alpha = v * 0.45;
        const idx = (y * size + x) * 4;
        data.data[idx] = 255;
        data.data[idx + 1] = 210;
        data.data[idx + 2] = 180;
        data.data[idx + 3] = Math.round(alpha * 255);
      }
    }
  }
  ctx.putImageData(data, 0, 0);
  return new THREE.CanvasTexture(c);
}

function makeOceanTexture(size = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const data = ctx.createImageData(size, size);
  const scale = 0.008;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v = 0;
      let amp = 1, freq = scale;
      for (let o = 0; o < 4; o++) {
        v += simplex2D(x * freq, y * freq) * amp;
        amp *= 0.5; freq *= 2;
      }
      // dark ocean with subtle variation
      const val = Math.max(0, Math.min(1, v * 0.3 + 0.25));
      const idx = (y * size + x) * 4;
      const base = 8;
      data.data[idx] = Math.round(base * val);
      data.data[idx + 1] = Math.round((base + 2) * val);
      data.data[idx + 2] = Math.round((base + 6) * val);
      data.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(data, 0, 0);
  return new THREE.CanvasTexture(c);
}

export class World {
  constructor(scene) {
    this.scene = scene;
    this.targets = [];

    this.buildLighting();
    this.buildSkyDome();
    this.buildCloudLayers();
    this.buildHaloRing();
    this.buildOcean();
    this.spawnTargets();
  }

  buildLighting() {
    // Hemisphere for ambient: dark slate zenith, very dark ground
    const hemi = new THREE.HemisphereLight(0x2a2f3a, 0x080a0d, 0.6);
    this.scene.add(hemi);

    // Distant sun: low on horizon, warm dusk
    const sun = new THREE.DirectionalLight(0xff8c4a, 1.1);
    sun.position.set(0, -1200, 8000); // low negative y (below horizon), far away
    sun.target.position.set(0, 0, 0);
    this.scene.add(sun);
    this.scene.add(sun.target);

    // Faint fill from above (high-altitude glow)
    const high = new THREE.DirectionalLight(0x3a4460, 0.35);
    high.position.set(0, 8000, 0);
    this.scene.add(high);
  }

  buildSkyDome() {
    // Large sphere with a dusk-gradient shader (renders the sky)
    const geo = new THREE.SphereGeometry(25000, 32, 24);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        varying vec3 vWorldPos;
        void main() {
          vec3 dir = normalize(vWorldPos);
          float horizon = smoothstep(-0.15, 0.15, dir.y);
          vec3 zenith = vec3(0.05, 0.055, 0.07);
          vec3 mid = vec3(0.08, 0.06, 0.07);
          vec3 horizonColor = vec3(0.35, 0.12, 0.1); // deep crimson
          vec3 sky = mix(zenith, mid, smoothstep(-0.3, 0.5, dir.y));
          vec3 col = mix(sky, horizonColor, horizon);
          // subtle vignette at zenith
          col *= 1.0 - 0.15 * dir.y * dir.y;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.skyDome = new THREE.Mesh(geo, skyMat);
    this.scene.add(this.skyDome);
  }

  buildCloudLayers() {
    this.cloudTex = makeCloudTexture(256, 5);
    this.cloudLayers = [];
    const layerCount = 5;
    for (let i = 0; i < layerCount; i++) {
      const size = 12000 + i * 4000;
      const y = 1200 + i * 600 + Math.random() * 200;
      const geo = new THREE.PlaneGeometry(size, size, 8, 8);
      // subtle displacement via vertex shader would be nice but keep simple
      const mat = new THREE.MeshBasicMaterial({
        map: this.cloudTex,
        transparent: true,
        opacity: 0.22 + Math.random() * 0.1,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const cloud = new THREE.Mesh(geo, mat);
      cloud.rotation.x = -Math.PI / 2;
      cloud.rotation.z = Math.random() * Math.PI;
      cloud.position.y = y;
      this.scene.add(cloud);
      this.cloudLayers.push({ mesh: cloud, baseY: y, speed: 0.3 + Math.random() * 0.4 });
    }
  }

  buildHaloRing() {
    // Massive faint ring of clouds overhead (like a weather system)
    const ringTex = makeRingTexture(512);
    const geo = new THREE.RingGeometry(6000, 9500, 64, 1, 0, Math.PI * 2);
    const mat = new THREE.MeshBasicMaterial({
      map: ringTex,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.haloRing = new THREE.Mesh(geo, mat);
    this.haloRing.rotation.x = -Math.PI / 2;
    this.haloRing.position.y = 3200;
    this.scene.add(this.haloRing);
  }

  buildOcean() {
    const tex = makeOceanTexture(512);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(80, 80);
    const geo = new THREE.PlaneGeometry(40000, 40000, 16, 16);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: 0x0a0f1a,
      metalness: 0.8,
      roughness: 0.7,
    });
    this.ocean = new THREE.Mesh(geo, mat);
    this.ocean.rotation.x = -Math.PI / 2;
    this.ocean.position.y = 0;
    this.scene.add(this.ocean);
  }

  spawnTargets() {
    const droneMat = new THREE.MeshBasicMaterial({
      color: 0xff3a2e,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const glowMat = new THREE.SpriteMaterial({
      map: this.makeGlowTex(),
      color: 0xff3a2e,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // 6 drones in different loop orbits
    const centers = [
      new THREE.Vector3(2000, 1800, -500),
      new THREE.Vector3(-2500, 2200, 1000),
      new THREE.Vector3(1200, 1500, 3000),
      new THREE.Vector3(-1800, 1300, -3000),
      new THREE.Vector3(0, 2500, 0),
      new THREE.Vector3(3000, 2000, -1000),
    ];
    for (let i = 0; i < centers.length; i++) {
      const c = centers[i];
      const drone = new THREE.Group();
      // main body: small octahedron
      const body = new THREE.Mesh(new THREE.OctahedronGeometry(0.8, 0), droneMat);
      drone.add(body);
      // glow sprite
      const glow = new THREE.Sprite(glowMat);
      glow.scale.set(4, 4, 1);
      drone.add(glow);
      // orbit params
      const radius = 800 + i * 300;
      const speed = 0.08 + i * 0.02;
      const phase = Math.random() * Math.PI * 2;
      const axis = new THREE.Vector3(
        Math.random() * 0.4 - 0.2,
        0.9 + Math.random() * 0.2,
        Math.random() * 0.4 - 0.2
      ).normalize();
      drone.position.copy(c);
      this.scene.add(drone);
      this.targets.push({
        mesh: drone,
        body,
        glow,
        center: c,
        pos: drone.position,
        vel: new THREE.Vector3(),
        radius: 4,
        alive: true,
        orbitRadius: radius,
        orbitSpeed: speed,
        orbitPhase: phase,
        orbitAxis: axis,
        hitPoints: 100,
        hit(t) {
          this.hitPoints -= t;
          if (this.hitPoints <= 0) {
            this.alive = false;
            this.mesh.visible = false;
          }
        },
      });
    }
  }

  makeGlowTex() {
    return makeRadialTexture('rgba(255,80,50,1)', 'rgba(255,50,20,0)');
  }

  update(dt, playerPos) {
    // keep sky dome centered on player
    this.skyDome.position.copy(playerPos);

    // keep ocean under the player (snapped to texture period so it doesn't swim)
    const period = 40000 / 80; // plane size / texture repeat
    this.ocean.position.x = Math.round(playerPos.x / period) * period;
    this.ocean.position.z = Math.round(playerPos.z / period) * period;

    // animate cloud layers slow drift
    for (const cl of this.cloudLayers) {
      cl.mesh.position.x += cl.speed * dt * 0.3;
      cl.mesh.position.z += cl.speed * dt * 0.2;
      // wrap if too far
      if (cl.mesh.position.x > 15000) cl.mesh.position.x = -15000;
      if (cl.mesh.position.x < -15000) cl.mesh.position.x = 15000;
    }

    // halo ring slow rotation
    this.haloRing.rotation.z += dt * 0.008;

    // update targets (loop orbits)
    for (const t of this.targets) {
      if (!t.alive) continue;
      t.orbitPhase += t.orbitSpeed * dt;
      const cos = Math.cos(t.orbitPhase);
      const sin = Math.sin(t.orbitPhase);
      // orbit around center in plane perpendicular to axis
      // find two orthonormal vectors in the orbit plane
      const up = new THREE.Vector3(0, 1, 0);
      let u = new THREE.Vector3().crossVectors(t.orbitAxis, up);
      if (u.length() < 0.001) u = new THREE.Vector3(1, 0, 0).cross(t.orbitAxis);
      u.normalize();
      const v = new THREE.Vector3().crossVectors(t.orbitAxis, u);
      const offset = u.clone().multiplyScalar(cos).addScaledVector(v, sin).multiplyScalar(t.orbitRadius);
      t.pos.copy(t.center).add(offset);
      // velocity from position delta (for lead pursuit)
      // we'll approximate vel as angular velocity cross radius
      t.vel.copy(t.orbitAxis).cross(offset).multiplyScalar(t.orbitSpeed);
      t.mesh.position.copy(t.pos);
    }
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------
export function createWorld(scene) {
  return new World(scene);
}
