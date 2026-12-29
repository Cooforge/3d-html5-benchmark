(() => {
  'use strict';

  const WIDTH = 1920;
  const HEIGHT = 1080;
  const FIXED_COUNT = 24000;
  const FIXED_LIGHT_COUNT = 256;
  const FIXED_REFRACTION_COUNT = 2000;
  const MEGA_CITY_COUNTS = { buildings: 10000, vehicles: 5000, lights: 2000 };
  const DURATION_MS = 30000;

  const TESTS = [
    { id: 'fishtank', name: 'Fish Tank', count: FIXED_COUNT, durationMs: DURATION_MS },
    { id: 'bubbles', name: 'Bubble Rendering', count: FIXED_COUNT, durationMs: DURATION_MS },
    { id: 'volumetric', name: 'Volumetric Light', count: FIXED_LIGHT_COUNT, durationMs: DURATION_MS },
    { id: 'caustics', name: 'Caustics', count: FIXED_LIGHT_COUNT, durationMs: DURATION_MS },
    { id: 'refraction', name: 'Refraction Rendering', count: FIXED_REFRACTION_COUNT, durationMs: DURATION_MS },
    {
      id: 'megacity',
      name: 'Mega City',
      count: MEGA_CITY_COUNTS.buildings + MEGA_CITY_COUNTS.vehicles + MEGA_CITY_COUNTS.lights,
      durationMs: DURATION_MS,
    },
  ];

  // --- Utilities ---
  function createRng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function perspective(out, fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy * 0.5);
    out.fill(0);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = (far + near) / (near - far);
    out[11] = -1;
    out[14] = (2 * far * near) / (near - far);
  }

  function lookAt(out, ex, ey, ez, tx, ty, tz, ux, uy, uz) {
    let zx = ex - tx, zy = ey - ty, zz = ez - tz;
    const zl = Math.hypot(zx, zy, zz) || 1;
    zx /= zl; zy /= zl; zz /= zl;
    let xx = uy * zz - uz * zy, xy = uz * zx - ux * zz, xz = ux * zy - uy * zx;
    const xl = Math.hypot(xx, xy, xz) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx * ex + xy * ey + xz * ez);
    out[13] = -(yx * ex + yy * ey + yz * ez);
    out[14] = -(zx * ex + zy * ey + zz * ez);
    out[15] = 1;
  }

  function multiply(out, a, b) {
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];
    for (let c = 0; c < 4; c++) {
      const i = c * 4;
      const b0 = b[i], b1 = b[i + 1], b2 = b[i + 2], b3 = b[i + 3];
      out[i] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
      out[i + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
      out[i + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
      out[i + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
    }
  }

  function createProgram(gl, vsSrc, fsSrc) {
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || 'Shader compile error');
      }
      return sh;
    };
    const vs = compile(gl.VERTEX_SHADER, vsSrc);
    const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || 'Program link error');
    }
    return prog;
  }

  function detectGpu(gl) {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      const name = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
      if (name) return String(name);
    }
    return String(gl.getParameter(gl.RENDERER) || 'WebGL 2 Device');
  }

  function fmtInt(n) {
    return n.toLocaleString('vi-VN');
  }

  function round1(n) {
    return Math.round(n * 10) / 10;
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function fmtClock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }

  // --- Fish Tank Scene (24,000 fixed fish) ---
  function createFishTankScene(gl, count) {
    const fishVs = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aInstA;
layout(location = 4) in vec4 aInstB;
uniform mat4 uViewProj;
uniform float uTime;
out vec3 vNormal; out vec3 vWorldPos; out vec2 vUv; out float vSpecies; out float vTint;
void main() {
  float angle = aInstA.y + uTime * aInstA.z;
  float wave = aInstB.z + uTime * (6.2 + abs(aInstA.z) * 14.0);
  vec3 local = aPos;
  float tail = clamp((0.35 - local.z) / 1.45, 0.0, 1.0);
  local.x += sin(wave - local.z * 3.8) * (0.04 + tail * tail * 0.24);
  local *= aInstB.x;
  float dir = aInstA.z >= 0.0 ? 1.0 : -1.0;
  float r = aInstA.x + sin(uTime * 0.45 + aInstB.z) * 1.15;
  float y = aInstA.w + sin(uTime * 0.6 + aInstB.z * 1.3) * aInstB.w;
  vec3 center = vec3(cos(angle) * r, y, sin(angle) * r);
  vec3 fwd = normalize(vec3(-sin(angle) * dir, cos(uTime * 0.6 + aInstB.z * 1.3) * 0.07, cos(angle) * dir));
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), fwd));
  vec3 up = cross(fwd, right);
  vec3 wp = center + right * local.x + up * local.y + fwd * local.z;
  vec3 nl = aNormal; nl.x -= cos(wave - aPos.z * 3.8) * tail * 0.22;
  vNormal = normalize(right * nl.x + up * nl.y + fwd * nl.z);
  vWorldPos = wp; vUv = aUv; vSpecies = aInstB.y; vTint = fract(aInstB.z * 7.13);
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;

    const fishFs = `#version 300 es
precision highp float;
in vec3 vNormal; in vec3 vWorldPos; in vec2 vUv; in float vSpecies; in float vTint;
uniform vec3 uCamPos; uniform float uTime;
out vec4 fragColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCamPos - vWorldPos);
  vec3 L = normalize(vec3(0.18, 0.94, 0.28));
  float diff = max(dot(N, L), 0.0);
  float spec = pow(max(dot(N, normalize(L + V)), 0.0), 34.0);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float dm = smoothstep(0.32, 0.85, vUv.y);
  float stripe = sin(vUv.x * 34.0 + vUv.y * 9.0) * 0.5 + 0.5;
  vec3 col;
  if (vSpecies < 0.56) {
    col = mix(vec3(0.78, 0.86, 0.92), vec3(0.46, 0.62, 0.78), smoothstep(0.18, 0.56, vUv.y));
    col = mix(col, vec3(0.12, 0.24, 0.42), dm);
    col = mix(col, vec3(0.08, 0.14, 0.26), smoothstep(0.55, 0.9, stripe) * smoothstep(0.45, 0.75, vUv.y) * smoothstep(0.85, 0.2, vUv.x) * 0.65);
  } else if (vSpecies < 0.9) {
    col = mix(vec3(0.92, 0.66, 0.56), vec3(0.84, 0.34, 0.25), smoothstep(0.15, 0.52, vUv.y));
    col = mix(col, vec3(0.54, 0.14, 0.12), dm) * (0.86 + vTint * 0.22);
  } else {
    col = mix(vec3(0.54, 0.44, 0.42), vec3(0.18, 0.22, 0.28), smoothstep(0.2, 0.82, vUv.y));
  }
  float eye = length(vec2((vUv.x - 0.85) * 2.4, vUv.y - 0.58));
  if (eye < 0.062) col = eye < 0.036 ? vec3(0.03, 0.04, 0.06) : vec3(0.84, 0.90, 0.93);
  float caustic = sin(vWorldPos.x * 0.45 + uTime * 1.4) * cos(vWorldPos.z * 0.42 - uTime * 1.1) * 0.5 + 0.5;
  vec3 hemi = mix(vec3(0.10, 0.26, 0.34), vec3(0.55, 0.88, 0.98), N.y * 0.5 + 0.5);
  vec3 lit = col * (hemi * 0.88 + vec3(0.75, 0.92, 1.0) * diff * 0.78) + vec3(0.70, 0.94, 1.0) * spec * 0.55 + vec3(0.22, 0.68, 0.82) * fres * 0.28 + vec3(0.12, 0.32, 0.38) * caustic * smoothstep(0.1, 0.9, N.y) * 0.32;
  float fog = clamp((length(uCamPos - vWorldPos) - 12.0) / 56.0, 0.0, 0.86);
  vec3 fogCol = mix(vec3(0.07, 0.36, 0.46), vec3(0.28, 0.78, 0.90), clamp((vWorldPos.y + 8.0) / 28.0, 0.0, 1.0));
  fragColor = vec4(mix(lit, fogCol, fog), 1.0);
}`;

    const envVs = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in float aKind;
uniform mat4 uViewProj; uniform float uTime;
out vec3 vNormal; out vec3 vWorldPos; out vec3 vColor; out float vKind;
void main() {
  vec3 p = aPos;
  if (aKind > 2.5) {
    float s = clamp((p.y + 11.2) / 9.5, 0.0, 1.0);
    p.x += sin(uTime * 1.5 + p.y * 0.45 + p.z * 0.2) * s * 0.55;
  }
  vNormal = aNormal; vWorldPos = p; vColor = aColor; vKind = aKind;
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

    const envFs = `#version 300 es
precision highp float;
in vec3 vNormal; in vec3 vWorldPos; in vec3 vColor; in float vKind;
uniform vec3 uCamPos; uniform float uTime;
out vec4 fragColor;
void main() {
  if (vKind > 0.5 && vKind < 1.5) {
    vec3 d = normalize(vWorldPos - vec3(0.0, -4.0, 0.0));
    float elev = clamp(d.y, -0.45, 1.0);
    float az = atan(d.z, d.x);
    vec3 col = mix(vec3(0.06, 0.28, 0.38), vec3(0.18, 0.62, 0.78), smoothstep(-0.32, 0.26, elev));
    col = mix(col, vec3(0.68, 0.96, 1.0), smoothstep(0.28, 0.92, elev));
    float rib = smoothstep(0.96, 0.992, abs(sin(az * 12.0)));
    float ring = smoothstep(0.94, 0.985, abs(sin(elev * 22.0))) * smoothstep(-0.1, 0.85, elev);
    float truss = smoothstep(0.92, 0.97, abs(sin(az * 18.0 + elev * 14.0))) * smoothstep(0.02, 0.82, elev);
    col += vec3(0.08, 0.22, 0.26) * (sin(az * 10.0 + uTime * 0.7) * cos(elev * 16.0 - uTime * 0.9) * 0.5 + 0.5) * smoothstep(0.0, 0.9, elev);
    col = mix(col, vec3(0.09, 0.25, 0.33), max(max(rib, ring * 0.85), truss * 0.45) * 0.78);
    col += vec3(0.42, 0.65, 0.72) * pow(max(dot(d, normalize(vec3(0.06, 0.98, -0.14))), 0.0), 12.0);
    fragColor = vec4(col, 1.0);
    return;
  }
  vec3 N = normalize(vNormal);
  float diff = max(dot(N, normalize(vec3(0.18, 0.94, 0.28))), 0.0);
  float caustic = smoothstep(0.18, 0.88, (sin(vWorldPos.x * 0.42 + uTime * 1.15) * cos(vWorldPos.z * 0.38 - uTime * 0.92) + sin((vWorldPos.x - vWorldPos.z) * 0.32 - uTime * 0.85)) * 0.5 + 0.5) * smoothstep(-0.2, 0.95, N.y);
  vec3 lit = vColor * (0.42 + diff * 0.68) + vec3(0.22, 0.58, 0.68) * caustic * 0.34;
  float fog = clamp((length(uCamPos - vWorldPos) - 14.0) / 52.0, 0.0, 0.82);
  fragColor = vec4(mix(lit, vec3(0.09, 0.42, 0.52), fog), 1.0);
}`;

    const fishProg = createProgram(gl, fishVs, fishFs);
    const envProg = createProgram(gl, envVs, envFs);
    const buffers = [];

    const makeAttr = (data, loc, size, div = 0) => {
      const b = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      if (div > 0) gl.vertexAttribDivisor(loc, div);
      buffers.push(b);
    };

    // Build sculpted fish geometry
    const rings = [
      { z: 0.62, rx: 0.015, rt: 0.02, rb: 0.015, u: 1.0 },
      { z: 0.24, rx: 0.115, rt: 0.21, rb: 0.16, u: 0.72 },
      { z: -0.22, rx: 0.088, rt: 0.16, rb: 0.13, u: 0.36 },
      { z: -0.56, rx: 0.024, rt: 0.055, rb: 0.052, u: 0.12 },
    ];
    const segs = 5, fPos = [], fNorm = [], fUv = [], fIdx = [];
    for (let ri = 0; ri < rings.length; ri++) {
      const r = rings[ri];
      for (let si = 0; si <= segs; si++) {
        const th = (si / segs) * Math.PI * 2;
        const sx = Math.sin(th), cy = Math.cos(th);
        fPos.push(sx * r.rx, cy >= 0 ? cy * r.rt : cy * r.rb, r.z);
        const nx = sx / Math.max(r.rx, 0.03), ny = cy / Math.max(cy >= 0 ? r.rt : r.rb, 0.03), nz = ri === 0 ? 1.2 : 0.12;
        const nl = Math.hypot(nx, ny, nz) || 1;
        fNorm.push(nx / nl, ny / nl, nz / nl);
        fUv.push(r.u, cy * 0.5 + 0.5);
      }
    }
    const stride = segs + 1;
    for (let ri = 0; ri < rings.length - 1; ri++) {
      for (let si = 0; si < segs; si++) {
        const a = ri * stride + si, b = a + 1, c = (ri + 1) * stride + si, d = c + 1;
        fIdx.push(a, c, b, b, c, d);
      }
    }
    const pushFin = (p0, u0, p1, u1, p2, u2) => {
      let base = fPos.length / 3;
      fPos.push(...p0, ...p1, ...p2); fNorm.push(1, 0, 0, 1, 0, 0, 1, 0, 0); fUv.push(...u0, ...u1, ...u2); fIdx.push(base, base + 1, base + 2);
      base = fPos.length / 3;
      fPos.push(...p0, ...p2, ...p1); fNorm.push(-1, 0, 0, -1, 0, 0, -1, 0, 0); fUv.push(...u0, ...u2, ...u1); fIdx.push(base, base + 1, base + 2);
    };
    pushFin([0, 0.04, -0.54], [0.16, 0.58], [0, 0.24, -0.88], [0, 0.85], [0, 0, -0.70], [0.05, 0.5]);
    pushFin([0, -0.04, -0.54], [0.16, 0.42], [0, 0, -0.70], [0.05, 0.5], [0, -0.22, -0.86], [0, 0.16]);
    pushFin([0, 0.19, 0.24], [0.66, 0.92], [0, 0.34, 0.02], [0.48, 1], [0, 0.15, -0.24], [0.34, 0.88]);

    const fishVao = gl.createVertexArray();
    gl.bindVertexArray(fishVao);
    makeAttr(new Float32Array(fPos), 0, 3);
    makeAttr(new Float32Array(fNorm), 1, 3);
    makeAttr(new Float32Array(fUv), 2, 2);
    const fIdxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, fIdxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(fIdx), gl.STATIC_DRAW);
    buffers.push(fIdxBuf);

    const rng = createRng(24000);
    const instA = new Float32Array(count * 4);
    const instB = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const band = rng();
      let radius, scale, height;
      if (band < 0.03) {
        radius = 15 + rng() * 3.8; scale = 0.85 + rng() * 0.42; height = -1.6 + rng() * 4.8;
      } else if (band < 0.65) {
        radius = 7.2 + rng() * 11.2; scale = 0.34 + rng() * 0.28; height = -1.8 + rng() * 6.8;
      } else {
        radius = 11.5 + rng() * 8.5; scale = 0.22 + rng() * 0.20; height = 0.2 + rng() * 7.8;
      }
      const j = i * 4;
      instA[j] = radius;
      instA[j + 1] = rng() * Math.PI * 2;
      instA[j + 2] = (rng() < 0.78 ? 1 : -1) * (0.14 + rng() * 0.24);
      instA[j + 3] = height;
      instB[j] = scale;
      instB[j + 1] = rng();
      instB[j + 2] = rng() * Math.PI * 2;
      instB[j + 3] = 0.35 + rng() * 1.15;
    }
    makeAttr(instA, 3, 4, 1);
    makeAttr(instB, 4, 4, 1);

    // Environment mesh
    const ePos = [], eNorm = [], eCol = [], eKind = [], eIdx = [];
    const pushTri = (a, b, c, r, g, bl, k) => {
      const base = ePos.length / 3;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      ePos.push(...a, ...b, ...c);
      eNorm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      eCol.push(r, g, bl, r, g, bl, r, g, bl);
      eKind.push(k, k, k);
      eIdx.push(base, base + 1, base + 2);
    };

    const domeR = 46;
    for (let i = 0; i < 20; i++) {
      const t0 = -0.34 * Math.PI + (i / 20) * 0.84 * Math.PI;
      const t1 = -0.34 * Math.PI + ((i + 1) / 20) * 0.84 * Math.PI;
      for (let j = 0; j < 32; j++) {
        const p0 = (j / 32) * Math.PI * 2, p1 = ((j + 1) / 32) * Math.PI * 2;
        const v00 = [Math.cos(t0) * Math.cos(p0) * domeR, Math.sin(t0) * domeR * 0.72 - 1, Math.cos(t0) * Math.sin(p0) * domeR];
        const v10 = [Math.cos(t1) * Math.cos(p0) * domeR, Math.sin(t1) * domeR * 0.72 - 1, Math.cos(t1) * Math.sin(p0) * domeR];
        const v01 = [Math.cos(t0) * Math.cos(p1) * domeR, Math.sin(t0) * domeR * 0.72 - 1, Math.cos(t0) * Math.sin(p1) * domeR];
        const v11 = [Math.cos(t1) * Math.cos(p1) * domeR, Math.sin(t1) * domeR * 0.72 - 1, Math.cos(t1) * Math.sin(p1) * domeR];
        pushTri(v00, v10, v01, 0.2, 0.7, 0.85, 1);
        pushTri(v01, v10, v11, 0.2, 0.7, 0.85, 1);
      }
    }

    const seaY = (x, z) => -11.4
      + Math.exp(-((x - 6) ** 2 + (z - 2) ** 2) / 48) * 5.2
      + Math.exp(-((x + 11) ** 2 + (z + 4) ** 2) / 62) * 4.4
      + Math.exp(-((x - 17) ** 2 + (z + 6) ** 2) / 54) * 5.6
      + Math.exp(-((x + 2) ** 2 + (z + 18) ** 2) / 72) * 3.8
      + Math.sin(x * 0.35) * Math.cos(z * 0.32) * 0.55;

    for (let gx = 0; gx < 32; gx++) {
      for (let gz = 0; gz < 32; gz++) {
        const x0 = -38 + (gx / 32) * 76, x1 = -38 + ((gx + 1) / 32) * 76;
        const z0 = -38 + (gz / 32) * 76, z1 = -38 + ((gz + 1) / 32) * 76;
        const y00 = seaY(x0, z0), y10 = seaY(x1, z0), y01 = seaY(x0, z1), y11 = seaY(x1, z1);
        const m = Math.min(1, Math.max(0, ((y00 + y10 + y01 + y11) * 0.25 + 10.6) / 4.2));
        pushTri([x0, y00, z0], [x0, y01, z1], [x1, y10, z0], 0.14 + m * 0.1, 0.45 + m * 0.07, 0.52 + m * 0.04, 0);
        pushTri([x1, y10, z0], [x0, y01, z1], [x1, y11, z1], 0.14 + m * 0.1, 0.45 + m * 0.07, 0.52 + m * 0.04, 0);
      }
    }

    const addBox = (cx, cy, cz, sx, sy, sz, rotZ, r, g, bl, k) => {
      const c = Math.cos(rotZ), s = Math.sin(rotZ);
      const tf = (x, y, z) => [cx + x * c - y * s, cy + x * s + y * c, cz + z];
      const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
      const v = [
        tf(-hx, -hy, -hz), tf(hx, -hy, -hz), tf(hx, hy, -hz), tf(-hx, hy, -hz),
        tf(-hx, -hy, hz), tf(hx, -hy, hz), tf(hx, hy, hz), tf(-hx, hy, hz),
      ];
      [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [3, 7, 6, 2], [0, 1, 5, 4]].forEach(([a, b, cc, d]) => {
        pushTri(v[a], v[b], v[cc], r, g, bl, k);
        pushTri(v[a], v[cc], v[d], r * 0.92, g * 0.94, bl * 0.94, k);
      });
    };
    addBox(-17.5, -8.3, -7.2, 11.5, 3, 4.4, 0.14, 0.11, 0.28, 0.30, 2);
    addBox(-12.2, -7.2, -7.2, 3.6, 2.6, 3.8, 0.36, 0.12, 0.30, 0.32, 2);
    addBox(-22.2, -6.9, -7.2, 3.2, 3.8, 4, -0.08, 0.10, 0.25, 0.28, 2);
    addBox(-16, -4.8, -7.2, 0.5, 6.4, 0.5, 0.22, 0.10, 0.24, 0.26, 2);

    const addPillar = (px, pz, h, rad) => {
      const by = seaY(px, pz) - 0.3;
      for (let i = 0; i < 10; i++) {
        const a0 = (i / 10) * Math.PI * 2, a1 = ((i + 1) / 10) * Math.PI * 2;
        const x0 = px + Math.cos(a0) * rad, z0 = pz + Math.sin(a0) * rad;
        const x1 = px + Math.cos(a1) * rad, z1 = pz + Math.sin(a1) * rad;
        pushTri([x0, by, z0], [x0, by + h, z0], [x1, by + h, z1], 0.42, 0.72, 0.78, 2);
        pushTri([x0, by, z0], [x1, by + h, z1], [x1, by, z1], 0.38, 0.66, 0.72, 2);
      }
      addBox(px, by + h + 0.35, pz, rad * 2.5, 0.7, rad * 2.5, 0, 0.46, 0.76, 0.82, 2);
    };
    addPillar(-5.5, -14.5, 9.2, 0.68);
    addPillar(-2.6, -15.2, 8.6, 0.65);
    addPillar(1.2, -16.8, 7.2, 0.62);
    addPillar(4.0, -15.6, 5.4, 0.60);

    const envRng = createRng(4207);
    [[-16.5, 4.5, 1.35], [-10.2, 6.2, 1.1], [8.2, 3.8, 1.45], [14.5, 5.2, 1.25], [20.2, 3, 1.3], [4, -4.2, 1.1]].forEach(([cx, cz, sc]) => {
      const by = seaY(cx, cz) - 0.25;
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2 + envRng() * 0.4;
        const h = (1.8 + envRng() * 1.6) * sc, w = 0.14 * sc;
        const tx = cx + Math.cos(ang) * 0.9 * sc, tz = cz + Math.sin(ang) * 0.9 * sc;
        pushTri([cx - w, by, cz], [cx + w, by, cz], [tx, by + h, tz], 0.76, 0.20, 0.26, 2);
        pushTri([cx, by, cz - w], [cx, by, cz + w], [tx, by + h, tz], 0.68, 0.16, 0.22, 2);
      }
    });

    [[-0.5, -9.5, 8.8], [0.4, -10.1, 7.6], [10.4, -8.5, 8], [-11.8, -9.2, 7.2]].forEach(([kx, kz, h]) => {
      const by = seaY(kx, kz) - 0.2;
      for (let s = 0; s < 4; s++) {
        const y0 = by + (s / 4) * h, y1 = by + ((s + 1) / 4) * h;
        const ox0 = Math.sin(s * 0.8) * 0.25, ox1 = Math.sin((s + 1) * 0.8) * 0.25;
        pushTri([kx - 0.22 + ox0, y0, kz], [kx + 0.22 + ox0, y0, kz], [kx + 0.18 + ox1, y1, kz], 0.14, 0.56, 0.36, 3);
        pushTri([kx - 0.22 + ox0, y0, kz], [kx + 0.18 + ox1, y1, kz], [kx - 0.18 + ox1, y1, kz], 0.18, 0.62, 0.40, 3);
      }
    });

    const envVao = gl.createVertexArray();
    gl.bindVertexArray(envVao);
    makeAttr(new Float32Array(ePos), 0, 3);
    makeAttr(new Float32Array(eNorm), 1, 3);
    makeAttr(new Float32Array(eCol), 2, 3);
    makeAttr(new Float32Array(eKind), 3, 1);
    const eIdxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eIdxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(eIdx), gl.STATIC_DRAW);
    buffers.push(eIdxBuf);
    gl.bindVertexArray(null);

    const proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);
    const uFVP = gl.getUniformLocation(fishProg, 'uViewProj');
    const uFT = gl.getUniformLocation(fishProg, 'uTime');
    const uFC = gl.getUniformLocation(fishProg, 'uCamPos');
    const uEVP = gl.getUniformLocation(envProg, 'uViewProj');
    const uET = gl.getUniformLocation(envProg, 'uTime');
    const uEC = gl.getUniformLocation(envProg, 'uCamPos');

    return {
      render(timeSec, w, h) {
        gl.viewport(0, 0, w, h);
        gl.clearColor(0.08, 0.42, 0.54, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);

        const ca = Math.sin(timeSec * 0.08) * 0.22;
        const cx = Math.sin(ca) * 26.8, cy = -4.2 + Math.sin(timeSec * 0.16) * 0.7, cz = Math.cos(ca) * 26.8;
        perspective(proj, 1.04, w / h, 0.5, 130);
        lookAt(view, cx, cy, cz, Math.sin(ca * 0.6) * 2.5, 2.8, -10, 0, 1, 0);
        multiply(vp, proj, view);

        gl.useProgram(envProg);
        gl.uniformMatrix4fv(uEVP, false, vp);
        gl.uniform1f(uET, timeSec);
        gl.uniform3f(uEC, cx, cy, cz);
        gl.bindVertexArray(envVao);
        gl.drawElements(gl.TRIANGLES, eIdx.length, gl.UNSIGNED_INT, 0);

        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
        gl.frontFace(gl.CW);
        gl.useProgram(fishProg);
        gl.uniformMatrix4fv(uFVP, false, vp);
        gl.uniform1f(uFT, timeSec);
        gl.uniform3f(uFC, cx, cy, cz);
        gl.bindVertexArray(fishVao);
        gl.drawElementsInstanced(gl.TRIANGLES, fIdx.length, gl.UNSIGNED_SHORT, 0, count);
        gl.frontFace(gl.CCW);
        gl.disable(gl.CULL_FACE);
        gl.bindVertexArray(null);
      },
      dispose() {
        buffers.forEach((b) => gl.deleteBuffer(b));
        gl.deleteVertexArray(fishVao);
        gl.deleteVertexArray(envVao);
        gl.deleteProgram(fishProg);
        gl.deleteProgram(envProg);
      },
    };
  }

  // --- Bubble Rendering Scene (24,000 fixed translucent iridescent bubbles) ---
  function createBubbleScene(gl, count) {
    const vs = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aInstA;
layout(location = 2) in vec4 aInstB;
uniform float uTime; uniform float uAspect;
out vec2 vUv; out float vHue; out float vAlpha; out float vPhase; out float vDepth;
void main() {
  float t = uTime; float p = aInstB.y;
  float ang = t * (0.08 + aInstB.x * 0.25) + p * 0.35;
  float bx = aInstA.x * cos(ang) - aInstA.z * sin(ang) + sin(t * 0.72 + p) * aInstB.w;
  float bz = aInstA.x * sin(ang) + aInstA.z * cos(ang) + cos(t * 0.65 + p * 1.13) * aInstB.w;
  float by = mod(aInstA.y + t * aInstB.x * 1.35 + 1.8, 3.6) - 1.8;
  float zDist = max(0.55, 3.4 - bz);
  float persp = 1.65 / zDist;
  float wx = 1.0 + sin(t * 2.4 + p * 2.1) * 0.032;
  float wy = 1.0 + cos(t * 2.2 + p * 1.7) * 0.032;
  float r = aInstA.w * persp;
  vUv = aCorner;
  vHue = aInstB.z + t * 0.06 + bz * 0.14;
  vAlpha = smoothstep(0.45, 1.05, zDist) * smoothstep(6.2, 2.2, zDist);
  vPhase = p;
  vDepth = clamp((zDist - 0.6) / 5.2, 0.0, 1.0);
  gl_Position = vec4((bx * persp + aCorner.x * wx * r) / uAspect, by * persp + aCorner.y * wy * r, vDepth * 0.9 - 0.1, 1.0);
}`;

    const fs = `#version 300 es
precision highp float;
in vec2 vUv; in float vHue; in float vAlpha; in float vPhase; in float vDepth;
uniform float uTime;
out vec4 fragColor;
vec3 pal(float t) {
  return vec3(0.56, 0.56, 0.60) + vec3(0.44, 0.44, 0.40) * cos(6.28318 * (t + vec3(0.08, 0.34, 0.62)));
}
void main() {
  float r2 = dot(vUv, vUv);
  if (r2 > 1.0) discard;
  float r = sqrt(r2);
  float aa = smoothstep(1.0, 0.95, r);
  float nz = sqrt(max(0.0, 1.0 - r2));
  vec3 N = vec3(vUv.x, vUv.y, nz);
  float fres = pow(1.0 - nz, 2.55);
  float inner = pow(1.0 - nz, 4.8);
  float shift = vHue + (1.0 - nz) * 0.92 + sin(vUv.x * 3.2 + uTime * 0.9 + vPhase) * 0.11;
  vec3 c1 = pal(shift), c2 = pal(shift + 0.36);
  vec3 H1 = vec3(-0.313, 0.347, 0.862);
  vec3 H2 = vec3(0.318, -0.263, 0.911);
  float s1 = pow(max(dot(N, H1), 0.0), 56.0);
  float s1b = pow(max(dot(N, H1), 0.0), 12.0);
  float s2 = pow(max(dot(N, H2), 0.0), 32.0);
  float arc1 = smoothstep(0.34, 0.94, dot(vUv, vec2(-0.585, 0.811))) * smoothstep(0.52, 0.86, r) * smoothstep(0.99, 0.89, r);
  float arc2 = smoothstep(0.30, 0.92, dot(vUv, vec2(0.629, -0.777))) * smoothstep(0.56, 0.88, r) * smoothstep(0.99, 0.89, r);
  vec3 rim = mix(c1, c2, smoothstep(-0.6, 0.6, vUv.y));
  vec3 col = rim * (fres * 1.15 + inner * 0.72) + c1 * s1b * 0.24 + mix(vec3(1.0), c1, 0.2) * (s1 * 1.35 + arc1 * 0.62) + mix(vec3(0.92), c2, 0.45) * (s2 * 0.62 + arc2 * 0.38) + c1 * 0.038 * (1.0 - r * 0.35);
  float alpha = aa * vAlpha * (1.0 - vDepth * 0.22) * (0.07 + fres * 0.74 + s1 * 0.78 + arc1 * 0.42);
  fragColor = vec4(col * alpha, alpha);
}`;

    const prog = createProgram(gl, vs, fs);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buffers = [];

    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    buffers.push(quad);

    const rng = createRng(28000);
    const gauss = () => Math.sqrt(-2 * Math.log(Math.max(1e-6, rng()))) * Math.cos(2 * Math.PI * rng());
    const instA = new Float32Array(count * 4);
    const instB = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const tier = rng();
      let x, y, z, rad;
      if (tier < 0.004) {
        x = (rng() < 0.5 ? -1 : 1) * (0.95 + rng() * 0.95);
        y = (rng() - 0.5) * 1.45; z = 1.25 + rng() * 0.65; rad = 0.16 + rng() * 0.15;
      } else if (tier < 0.06) {
        x = gauss() * 0.82; y = (rng() - 0.5) * 2.7; z = -0.35 + rng() * 1.85; rad = 0.048 + rng() * 0.065;
      } else if (tier < 0.35) {
        x = gauss() * 0.65; y = (rng() - 0.5) * 3.4; z = -1.6 + rng() * 2.6; rad = 0.018 + rng() * 0.028;
      } else {
        x = gauss() * 0.78; y = (rng() - 0.5) * 3.6; z = -2.4 + rng() * 3.1; rad = 0.008 + rng() * 0.014;
      }
      const j = i * 4;
      instA[j] = x; instA[j + 1] = y; instA[j + 2] = z; instA[j + 3] = rad;
      instB[j] = 0.05 + rng() * 0.22; instB[j + 1] = rng() * Math.PI * 2; instB[j + 2] = rng(); instB[j + 3] = 0.03 + rng() * 0.14;
    }

    const bA = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bA);
    gl.bufferData(gl.ARRAY_BUFFER, instA, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    buffers.push(bA);

    const bB = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bB);
    gl.bufferData(gl.ARRAY_BUFFER, instB, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);
    buffers.push(bB);
    gl.bindVertexArray(null);

    const uT = gl.getUniformLocation(prog, 'uTime');
    const uAsp = gl.getUniformLocation(prog, 'uAspect');

    return {
      render(timeSec, w, h) {
        gl.viewport(0, 0, w, h);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(prog);
        gl.uniform1f(uT, timeSec);
        gl.uniform1f(uAsp, w / h);
        gl.bindVertexArray(vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
        gl.bindVertexArray(null);
      },
      dispose() {
        buffers.forEach((b) => gl.deleteBuffer(b));
        gl.deleteVertexArray(vao);
        gl.deleteProgram(prog);
      },
    };
  }

  // --- Volumetric Light Scene (256 fixed light shafts through misty forest) ---
  function createVolumetricScene(gl, lightCount) {
    const skyVs = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.999, 1.0);
}`;

    const skyFs = `#version 300 es
precision highp float;
in vec2 vUv;
uniform float uTime;
uniform float uAspect;
out vec4 fragColor;
const mat2 ROT = mat2(0.80, 0.60, -0.60, 0.80);
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.52;
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = ROT * p * 2.06 + vec2(3.1, 1.7); a *= 0.48; }
  return v;
}
float birdShape(vec2 p, float flap) {
  float wing = abs(p.x) * (0.28 + flap * 0.42) - p.x * p.x * 3.8;
  return smoothstep(0.0040, 0.0010, abs(p.y - wing)) * smoothstep(0.020, 0.003, abs(p.x));
}
void main() {
  vec2 uv = vUv;
  float sway = sin(uTime * 0.14) * 0.012;
  vec2 sunPos = vec2(0.68 + sway, 0.61);
  vec3 sky = mix(vec3(0.96, 0.82, 0.58), vec3(0.77, 0.69, 0.56), smoothstep(0.28, 0.64, uv.y));
  sky = mix(sky, vec3(0.46, 0.49, 0.57), smoothstep(0.64, 0.98, uv.y));
  float sunDist = length(vec2((uv.x - sunPos.x) * uAspect, uv.y - sunPos.y));
  if (uv.y > 0.24) {
    vec2 cUv = vec2((uv.x - 0.5) * uAspect * 1.45 + uTime * 0.01, uv.y * 2.6);
    float c1 = fbm(cUv + vec2(1.4, 0.3));
    float c2 = fbm(cUv * 1.85 - vec2(uTime * 0.008, 2.1));
    float cloudMask = smoothstep(0.36, 0.78, c1 * 0.70 + c2 * 0.36) * smoothstep(0.24, 0.58, uv.y);
    vec3 cloudCol = mix(vec3(0.34, 0.26, 0.19), vec3(0.99, 0.89, 0.66), clamp(c2 * 0.68 + exp(-sunDist * 2.8) * 0.74, 0.0, 1.0));
    sky = mix(sky, cloudCol, cloudMask * 0.76);
  }
  sky += vec3(1.0, 0.91, 0.68) * (exp(-sunDist * 13.0) * 1.15 + exp(-sunDist * 2.6) * 0.52);
  if (uv.y > 0.70 && uv.y < 0.92) {
    vec2 b1 = vec2(fract(uTime * 0.02 + 0.47) * 0.85 + 0.08, 0.84 + sin(uTime * 0.55) * 0.008);
    vec2 b2 = vec2(fract(uTime * 0.015 + 0.49) * 0.85 + 0.08, 0.77 + cos(uTime * 0.48) * 0.008);
    float birds = birdShape(vec2((uv.x - b1.x) * uAspect, uv.y - b1.y) * 1.35, sin(uTime * 4.8))
                + birdShape(vec2((uv.x - b2.x) * uAspect, uv.y - b2.y) * 0.92, cos(uTime * 5.6));
    sky = mix(sky, vec3(0.20, 0.15, 0.12), clamp(birds, 0.0, 0.82));
  }
  if (uv.y < 0.54) {
    float ridgeFar = 0.34 + fbm(vec2(uv.x * 5.0, 1.2)) * 0.15;
    if (uv.y < ridgeFar) sky = mix(sky, vec3(0.68, 0.54, 0.40), smoothstep(ridgeFar, ridgeFar - 0.12, uv.y) * 0.42);
    float groundY = 0.25 + sin(uv.x * 2.9 + 0.5) * 0.03 + fbm(vec2(uv.x * 7.5, 0.7)) * 0.04;
    if (uv.y < groundY) {
      vec3 meadow = mix(vec3(0.08, 0.07, 0.06), vec3(0.28, 0.20, 0.12), smoothstep(0.0, groundY, uv.y));
      meadow += vec3(0.48, 0.34, 0.17) * exp(-pow((uv.x - 0.55) / 0.26, 2.0)) * smoothstep(0.02, groundY, uv.y) * 0.58;
      sky = mix(sky, meadow, smoothstep(groundY, groundY - 0.08, uv.y));
    }
    float mistBand = exp(-pow((uv.y - 0.30) / 0.14, 2.0)) * (0.48 + fbm(vec2(uv.x * 4.2 - uTime * 0.04, uv.y * 4.5)) * 0.52);
    sky = mix(sky, vec3(0.95, 0.83, 0.60), mistBand * 0.68);
  }
  if (uv.x > 0.52 && uv.y < 0.78) {
    float hillTop = 0.24 + smoothstep(0.54, 1.0, uv.x) * 0.50 + fbm(vec2(uv.x * 8.0, 2.1)) * 0.07;
    float hillMask = smoothstep(0.54, 0.84, uv.x) * smoothstep(hillTop + 0.08, hillTop - 0.12, uv.y);
    sky = mix(sky, vec3(0.05, 0.09, 0.13), hillMask * 0.92);
  }
  if (uv.x < 0.50 && uv.y > 0.18 && uv.y < 0.80) {
    float leftHaze = smoothstep(0.48, 0.04, uv.x) * smoothstep(0.20, 0.72, uv.y);
    sky = mix(sky, vec3(0.24, 0.16, 0.11), leftHaze * smoothstep(0.32, 0.68, fbm(vec2(uv.x * 11.0, uv.y * 4.5))) * 0.70);
  }
  fragColor = vec4(sky, 1.0);
}`;

    const beamVs = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aInstA;
layout(location = 2) in vec4 aInstB;
uniform float uTime;
out vec2 vLocal; out float vIntensity; out float vColorMix; out float vPhase;
void main() {
  float t = uTime, phase = aInstB.z;
  float angle = aInstA.z + sin(t * 0.26 + phase) * 0.025 + sin(t * 0.14) * 0.012;
  vec2 dir = vec2(cos(angle), sin(angle));
  vec2 perp = vec2(-dir.y, dir.x);
  vec2 origin = vec2(aInstA.x + sin(t * 0.14) * 0.012, aInstA.y);
  float along = aCorner.y;
  float halfWidth = aInstB.x * mix(0.14, 1.65, along);
  vec2 pos = origin + dir * (along * aInstA.w) + perp * (aCorner.x * halfWidth);
  vLocal = vec2(aCorner.x, along);
  vIntensity = aInstB.y * (0.76 + 0.24 * sin(t * 0.85 + phase * 1.7));
  vColorMix = aInstB.w;
  vPhase = phase;
  gl_Position = vec4((pos - 0.5) * 2.0, 0.2, 1.0);
}`;

    const beamFs = `#version 300 es
precision highp float;
in vec2 vLocal; in float vIntensity; in float vColorMix; in float vPhase;
uniform float uTime;
out vec4 fragColor;
void main() {
  float across = abs(vLocal.x), along = vLocal.y;
  float lateral = (exp(-across * across * 11.5) + exp(-across * across * 3.0) * 0.45) * smoothstep(1.0, 0.15, across);
  float tipFade = smoothstep(0.0, 0.07, along) * pow(1.0 - along, 1.15);
  float dust = 0.82 + 0.18 * sin(along * 10.0 - uTime * 0.75 + vPhase * 2.1);
  vec3 col = mix(vec3(1.0, 0.87, 0.60), vec3(0.66, 0.80, 0.94), vColorMix);
  float alpha = lateral * tipFade * dust * vIntensity;
  fragColor = vec4(col * alpha, alpha);
}`;

    const fgVs = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}`;

    const fgFs = `#version 300 es
precision highp float;
in vec2 vUv;
uniform float uTime;
out vec4 fragColor;
const mat2 ROT = mat2(0.80, 0.60, -0.60, 0.80);
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm3(vec2 p) {
  float v = 0.0, a = 0.52;
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = ROT * p * 2.12 + vec2(1.7, 9.2); a *= 0.48; }
  return v;
}
float branchMask(vec2 p, vec2 a, vec2 b, float r0, float r1, float bow) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  vec2 nrm = normalize(vec2(-ba.y, ba.x));
  vec2 center = a + ba * h + nrm * (sin(h * 3.14159) * bow);
  float r = mix(r0, r1, h);
  return smoothstep(r, r * 0.42, length(p - center));
}
float fernMask(vec2 uv, vec2 base, float tilt, float height, float swayAmt) {
  vec2 p = uv - base;
  if (p.y < -0.01 || p.y > height || abs(p.x) > 0.28) return 0.0;
  p.x -= p.y * tilt + p.y * p.y * swayAmt;
  float t = clamp(p.y / height, 0.0, 1.0);
  float serrated = sin(pow(t, 0.65) * 3.14159) * 0.072 * (0.40 + 0.60 * smoothstep(-0.2, 0.8, sin(t * 62.0 - abs(p.x) * 46.0)));
  return max(smoothstep(0.004 * (1.0 - t * 0.6), 0.001, abs(p.x)), smoothstep(serrated, serrated * 0.58, abs(p.x)));
}
void main() {
  vec2 uv = vUv;
  float alpha = 0.0;
  vec3 col = vec3(0.05, 0.05, 0.06);
  vec2 wuv = vec2(uv.x + sin(uTime * 0.75 + uv.x * 4.0) * 0.0025 * uv.y, uv.y);
  if (uv.x < 0.58 && uv.y > 0.0) {
    float leftCanopy = max(max(
      smoothstep(0.32, 0.04, length(vec2((wuv.x - 0.14) * 1.15, (wuv.y - 0.68) * 0.98))),
      smoothstep(0.25, 0.04, length(vec2((wuv.x - 0.29) * 1.24, (wuv.y - 0.56) * 1.06)))),
      smoothstep(0.22, 0.03, length(vec2((wuv.x - 0.04) * 1.32, (wuv.y - 0.42) * 0.90))));
    if (leftCanopy > 0.08) {
      float n1 = fbm3(wuv * vec2(26.0, 22.0));
      float n2 = fbm3(wuv * vec2(68.0, 56.0) + 3.7);
      float leftMask = smoothstep(0.42, 0.54, leftCanopy * (0.58 + n1 * 0.68 + n2 * 0.36));
      col = mix(col, mix(vec3(0.055, 0.04, 0.035), vec3(0.38, 0.22, 0.11), smoothstep(0.16, 0.50, uv.x) * (0.30 + 0.70 * n2) * 0.88), leftMask);
      alpha = max(alpha, leftMask * 0.95);
    }
    float tLeft = max(max(
      branchMask(uv, vec2(0.17, -0.02), vec2(0.185, 0.68), 0.020, 0.008, -0.006),
      branchMask(uv, vec2(0.26, -0.02), vec2(0.28, 0.64), 0.014, 0.006, 0.005)),
      max(max(branchMask(uv, vec2(0.32, -0.02), vec2(0.325, 0.48), 0.013, 0.005, -0.004),
              branchMask(uv, vec2(0.324, 0.40), vec2(0.365, 0.53), 0.006, 0.002, 0.008)),
              branchMask(uv, vec2(0.324, 0.39), vec2(0.288, 0.51), 0.006, 0.002, -0.007)));
    if (tLeft > 0.01) { col = mix(col, vec3(0.14, 0.10, 0.07), tLeft * 0.92); alpha = max(alpha, tLeft * 0.92); }
  }
  if (uv.x > 0.44 && uv.y > 0.38) {
    float rCanopy = max(max(
      smoothstep(0.34, 0.05, length(vec2((wuv.x - 0.91) * 0.92, (wuv.y - 0.78) * 1.15))),
      smoothstep(0.23, 0.04, length(vec2((wuv.x - 0.72) * 1.08, (wuv.y - 0.67) * 1.55)))),
      smoothstep(0.20, 0.03, length(vec2((wuv.x - 0.84) * 1.02, (wuv.y - 0.59) * 1.48))));
    if (rCanopy > 0.08) {
      float n1 = fbm3(wuv * vec2(28.0, 24.0) + 1.9);
      float n2 = fbm3(wuv * vec2(74.0, 62.0) + 5.3);
      float rMask = smoothstep(0.42, 0.54, rCanopy * (0.56 + n1 * 0.70 + n2 * 0.38));
      col = mix(col, mix(vec3(0.05, 0.055, 0.06), vec3(0.52, 0.37, 0.19), smoothstep(0.88, 0.58, uv.x) * smoothstep(0.86, 0.54, uv.y) * (0.35 + 0.65 * n2)), rMask);
      alpha = max(alpha, rMask * 0.95);
    }
  }
  if (uv.x > 0.45 && uv.x < 0.74 && uv.y > 0.08 && uv.y < 0.60) {
    float snag = max(max(
      max(branchMask(uv, vec2(0.565, 0.08), vec2(0.576, 0.37), 0.0085, 0.0042, 0.008),
          branchMask(uv, vec2(0.576, 0.37), vec2(0.568, 0.48), 0.0040, 0.0014, -0.007)),
      max(branchMask(uv, vec2(0.576, 0.37), vec2(0.628, 0.46), 0.0036, 0.0012, -0.011),
          branchMask(uv, vec2(0.628, 0.46), vec2(0.652, 0.53), 0.0015, 0.0007, 0.005))),
      max(max(branchMask(uv, vec2(0.573, 0.33), vec2(0.528, 0.43), 0.0036, 0.0012, 0.009),
              branchMask(uv, vec2(0.528, 0.43), vec2(0.506, 0.49), 0.0015, 0.0006, -0.004)),
          max(branchMask(uv, vec2(0.598, 0.41), vec2(0.592, 0.50), 0.0014, 0.0006, 0.006),
              branchMask(uv, vec2(0.70, 0.06), vec2(0.692, 0.31), 0.010, 0.0036, -0.005))));
    if (snag > 0.01) {
      float mistFade = smoothstep(0.14, 0.36, uv.y);
      col = mix(col, mix(vec3(0.46, 0.36, 0.25), vec3(0.24, 0.18, 0.14), mistFade), snag * 0.65);
      alpha = max(alpha, snag * (0.18 + mistFade * 0.40));
    }
  }
  if (uv.y < 0.36) {
    float ferns = max(max(
      fernMask(uv, vec2(0.28, -0.02), -0.18, 0.29, -0.45),
      fernMask(uv, vec2(0.60, -0.02), 0.14, 0.24, 0.55)),
      max(fernMask(uv, vec2(0.80, -0.02), -0.32, 0.33, -0.38),
          fernMask(uv, vec2(0.91, -0.02), -0.48, 0.27, -0.22)));
    float gWave = fbm3(vec2(uv.x * 78.0 + sin(uTime * 1.1) * 0.35, uv.y * 7.5));
    float gEdge = 0.09 + gWave * 0.16 + sin(uv.x * 52.0) * 0.018;
    float fg = max(ferns, smoothstep(gEdge, gEdge - 0.045, uv.y) * smoothstep(0.22, 0.90, gWave + (1.0 - uv.y * 4.5)) * 0.86);
    if (fg > 0.01) {
      col = mix(col, mix(vec3(0.03, 0.03, 0.035), vec3(0.36, 0.25, 0.13), smoothstep(0.04, 0.22, uv.y) * exp(-pow((uv.x - 0.56) / 0.26, 2.0))), fg);
      alpha = max(alpha, fg * 0.96);
    }
  }
  col *= mix(0.72, 1.0, smoothstep(0.95, 0.35, length((uv - 0.5) * vec2(1.15, 1.35))));
  if (alpha < 0.01) discard;
  fragColor = vec4(col, alpha);
}`;

    const skyProg = createProgram(gl, skyVs, skyFs);
    const beamProg = createProgram(gl, beamVs, beamFs);
    const fgProg = createProgram(gl, fgVs, fgFs);
    const buffers = [];

    const emptyVao = gl.createVertexArray();
    const beamVao = gl.createVertexArray();
    gl.bindVertexArray(beamVao);

    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 0, 1, 0, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    buffers.push(quadBuf);

    const rng = createRng(256256);
    const instA = new Float32Array(lightCount * 4);
    const instB = new Float32Array(lightCount * 4);
    for (let i = 0; i < lightCount; i++) {
      const idx = i * 4;
      if (i < 34) {
        const t = i / 33;
        instA[idx] = 0.66 + (rng() - 0.5) * 0.08;
        instA[idx + 1] = 0.62 + (rng() - 0.5) * 0.06;
        instA[idx + 2] = -2.62 + t * 1.32 + (rng() - 0.5) * 0.05;
        instA[idx + 3] = 0.70 + rng() * 0.38;
        instB[idx] = 0.016 + rng() * 0.026;
        instB[idx + 1] = 0.055 + rng() * 0.065;
        instB[idx + 2] = rng() * Math.PI * 2;
        instB[idx + 3] = t > 0.55 ? 0.35 + rng() * 0.45 : rng() * 0.25;
      } else {
        instA[idx] = 0.48 + (rng() - 0.35) * 0.46;
        instA[idx + 1] = 0.54 + rng() * 0.24;
        instA[idx + 2] = -2.68 + rng() * 1.42;
        instA[idx + 3] = 0.44 + rng() * 0.50;
        instB[idx] = 0.018 + rng() * 0.044;
        instB[idx + 1] = 0.010 + rng() * 0.018;
        instB[idx + 2] = rng() * Math.PI * 2;
        instB[idx + 3] = rng() * 0.52;
      }
    }

    const bA = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bA);
    gl.bufferData(gl.ARRAY_BUFFER, instA, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    buffers.push(bA);

    const bB = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bB);
    gl.bufferData(gl.ARRAY_BUFFER, instB, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);
    buffers.push(bB);
    gl.bindVertexArray(null);

    const uSkyT = gl.getUniformLocation(skyProg, 'uTime');
    const uSkyAsp = gl.getUniformLocation(skyProg, 'uAspect');
    const uBeamT = gl.getUniformLocation(beamProg, 'uTime');
    const uFgT = gl.getUniformLocation(fgProg, 'uTime');

    return {
      render(timeSec, w, h) {
        gl.viewport(0, 0, w, h);
        gl.clearColor(0.06, 0.07, 0.09, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.BLEND);
        gl.useProgram(skyProg);
        gl.uniform1f(uSkyT, timeSec);
        gl.uniform1f(uSkyAsp, w / Math.max(1, h));
        gl.bindVertexArray(emptyVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.useProgram(beamProg);
        gl.uniform1f(uBeamT, timeSec);
        gl.bindVertexArray(beamVao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lightCount);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(fgProg);
        gl.uniform1f(uFgT, timeSec);
        gl.bindVertexArray(emptyVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindVertexArray(null);
      },
      dispose() {
        buffers.forEach((b) => gl.deleteBuffer(b));
        gl.deleteVertexArray(emptyVao);
        gl.deleteVertexArray(beamVao);
        gl.deleteProgram(skyProg);
        gl.deleteProgram(beamProg);
        gl.deleteProgram(fgProg);
      },
    };
  }

  // --- Caustics Scene (256 fixed pool light-effect zones) ---
  function createCausticsScene(gl, zoneCount) {
    const skyVs = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vUv = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.999, 1.0);
}`;
    const skyFs = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;
void main() {
  fragColor = vec4(mix(vec3(0.68, 0.85, 0.98), vec3(0.24, 0.54, 0.86), smoothstep(0.48, 1.0, vUv.y)), 1.0);
}`;
    const patchVs = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aLocal;
layout(location = 1) in vec4 aPatchPos;
layout(location = 2) in vec4 aPatchOri;
uniform mat4 uViewProj;
out vec3 vWorldPos; out vec2 vTileUv; out float vWallKind; out float vShade; out float vSeed;
void main() {
  float pw = aPatchPos.w, ph = aPatchOri.w, kind = aPatchOri.x;
  vec3 wp; vec2 uv;
  if (kind < 0.5) { wp = vec3(aPatchPos.x + aLocal.x * pw, 0.0, aPatchPos.z + aLocal.y * ph); uv = wp.xz; }
  else if (kind < 1.5) { wp = vec3(aPatchPos.x + aLocal.x * pw, aPatchPos.y + aLocal.y * ph, aPatchPos.z); uv = wp.xy; }
  else { wp = vec3(aPatchPos.x, aPatchPos.y + aLocal.y * ph, aPatchPos.z + aLocal.x * pw); uv = wp.zy; }
  vWorldPos = wp; vTileUv = uv; vWallKind = kind; vShade = aPatchOri.z; vSeed = aPatchOri.y;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;
    const patchFs = `#version 300 es
precision highp float;
in vec3 vWorldPos; in vec2 vTileUv; in float vWallKind; in float vShade; in float vSeed;
uniform float uTime; uniform vec3 uCamPos;
out vec4 fragColor;
vec2 hash22(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
float causticLayer(vec2 uv, float t) {
  vec2 n = floor(uv), f = fract(uv);
  float d1 = 8.0, d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 r = g + (0.5 + 0.42 * sin(t + 6.2831 * hash22(n + g))) - f;
      float d = dot(r, r);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
  }
  return pow(clamp(1.0 - (sqrt(d2) - sqrt(d1)) * 2.55, 0.0, 1.0), 3.4);
}
void main() {
  vec2 gridUv = vTileUv * 1.65;
  vec2 cellId = floor(gridUv), cellF = fract(gridUv);
  float tileTone = fract(sin(dot(cellId, vec2(41.7, 93.1))) * 1521.7);
  float grout = smoothstep(0.05, 0.0, min(min(cellF.x, 1.0 - cellF.x), min(cellF.y, 1.0 - cellF.y)));
  vec3 tileCol = mix(mix(vec3(0.03, 0.28, 0.52), vec3(0.08, 0.43, 0.72), tileTone * 0.65 + 0.18), vec3(0.06, 0.18, 0.30), grout * 0.62);
  float t = uTime * 1.25;
  vec2 flow = vTileUv * 0.48 + vec2(sin(vTileUv.y * 0.35 + t * 0.45), cos(vTileUv.x * 0.32 - t * 0.38)) * 0.28;
  vec3 caustic = vec3(causticLayer(flow + vec2(0.012, 0.008), t) * 0.92, causticLayer(flow, t) * 0.98, causticLayer(flow - vec2(0.012, 0.008), t) * 1.06) * 0.92
               + vec3(0.75, 0.92, 1.0) * causticLayer(flow * 1.85 + vec2(2.4, -1.7), -t * 1.15) * 0.38;
  float wallLight = vShade;
  if (vWallKind > 0.5) {
    tileCol += vec3(0.18, 0.36, 0.46) * smoothstep(2.8, 3.8, vWorldPos.y) * 0.65;
    wallLight *= mix(0.86, 1.06, clamp(vWorldPos.y / 3.8, 0.0, 1.0));
  }
  vec3 col = tileCol * wallLight + caustic * (0.28 + wallLight * 0.85);
  col = mix(col, vec3(0.18, 0.54, 0.78), clamp((length(uCamPos - vWorldPos) - 14.0) / 36.0, 0.0, 0.42));
  col *= 1.0 + sin(vSeed * 6.2831 + uTime) * 0.008;
  fragColor = vec4(col, 1.0);
}`;

    const skyProg = createProgram(gl, skyVs, skyFs);
    const patchProg = createProgram(gl, patchVs, patchFs);
    const buffers = [];
    const skyVao = gl.createVertexArray();
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    buffers.push(quadBuf);

    const patchPos = new Float32Array(zoneCount * 4);
    const patchOri = new Float32Array(zoneCount * 4);
    let cursor = 0;
    const pushPatch = (x, y, z, pw, ph, kind, shade) => {
      if (cursor >= zoneCount) return;
      const i = cursor * 4;
      patchPos[i] = x; patchPos[i + 1] = y; patchPos[i + 2] = z; patchPos[i + 3] = pw;
      patchOri[i] = kind; patchOri[i + 1] = cursor / zoneCount; patchOri[i + 2] = shade; patchOri[i + 3] = ph;
      cursor += 1;
    };
    const poolHalf = 12.0, wallH = 3.8;
    const fSize = (poolHalf * 2) / 12;
    for (let gx = 0; gx < 12; gx++) for (let gz = 0; gz < 12; gz++) pushPatch(-poolHalf + gx * fSize, 0, -poolHalf + gz * fSize, fSize + 0.015, fSize + 0.015, 0, 1.05);
    const bwW = (poolHalf * 2) / 16, bwH = wallH / 3;
    for (let c = 0; c < 16; c++) for (let r = 0; r < 3; r++) pushPatch(-poolHalf + c * bwW, r * bwH, -poolHalf, bwW + 0.015, bwH + 0.01, 1, 0.94);
    const swW = (poolHalf * 2) / 16, swH = wallH / 2;
    for (let c = 0; c < 16; c++) for (let r = 0; r < 2; r++) pushPatch(-poolHalf, r * swH, -poolHalf + c * swW, swW + 0.015, swH + 0.01, 2, 0.34);
    for (let c = 0; c < 16; c++) for (let r = 0; r < 2; r++) pushPatch(poolHalf, r * swH, -poolHalf + c * swW, swW + 0.015, swH + 0.01, 3, 0.98);

    const pBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, pBuf);
    gl.bufferData(gl.ARRAY_BUFFER, patchPos, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    buffers.push(pBuf);

    const oBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, oBuf);
    gl.bufferData(gl.ARRAY_BUFFER, patchOri, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);
    buffers.push(oBuf);
    gl.bindVertexArray(null);

    const uVP = gl.getUniformLocation(patchProg, 'uViewProj');
    const uT = gl.getUniformLocation(patchProg, 'uTime');
    const uCam = gl.getUniformLocation(patchProg, 'uCamPos');
    const proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);

    return {
      render(timeSec, w, h) {
        gl.viewport(0, 0, w, h);
        gl.clearColor(0.24, 0.54, 0.86, 1);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.BLEND);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.DEPTH_TEST);
        gl.depthMask(false);
        gl.useProgram(skyProg);
        gl.bindVertexArray(skyVao);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.DEPTH_TEST);
        gl.depthMask(true);
        const sway = Math.sin(timeSec * 0.22) * 1.1;
        const cx = 0.8 + sway, cy = 3.25 + Math.sin(timeSec * 0.35) * 0.14, cz = 10.6;
        perspective(proj, 1.02, w / Math.max(1, h), 0.2, 90);
        lookAt(view, cx, cy, cz, -0.4 + sway * 0.35, 1.35, -10.5, 0, 1, 0);
        multiply(vp, proj, view);
        gl.useProgram(patchProg);
        gl.uniformMatrix4fv(uVP, false, vp);
        gl.uniform1f(uT, timeSec);
        gl.uniform3f(uCam, cx, cy, cz);
        gl.bindVertexArray(vao);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, zoneCount);
        gl.bindVertexArray(null);
      },
      dispose() {
        buffers.forEach((b) => gl.deleteBuffer(b));
        gl.deleteVertexArray(skyVao);
        gl.deleteVertexArray(vao);
        gl.deleteProgram(skyProg);
        gl.deleteProgram(patchProg);
      },
    };
  }

  // --- Refraction Rendering Scene (2,000 fixed ray-traced glass & reflective spheres) ---
  function createRefractionScene(gl, sphereCount) {
    const envVs = `#version 300 es
precision highp float;
out vec2 vNdc;
void main() {
  vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
  vNdc = pos;
  gl_Position = vec4(pos, 0.9999, 1.0);
}`;
    const envFs = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform float uAspect; uniform vec3 uCamPos, uCamForward, uCamRight, uCamUp, uHeroGlassPos, uHeroMirrorPos, uCubePos;
out vec4 fragColor;
vec3 skyColor(vec3 rd) { return mix(vec3(0.58, 0.63, 0.67), vec3(0.16, 0.34, 0.50), smoothstep(0.0, 0.14, clamp(rd.y, 0.0, 1.0))); }
float checker(vec2 p) { vec2 cell = floor(p * 0.92); return mod(cell.x + cell.y, 2.0); }
float intersectBox(vec3 ro, vec3 rd, vec3 center, vec3 hs, out vec3 outN) {
  vec3 inv = 1.0 / (rd + vec3(1e-7));
  vec3 t0 = (center - hs - ro) * inv, t1 = (center + hs - ro) * inv;
  vec3 tmin = min(t0, t1), tmax = max(t0, t1);
  float tn = max(max(tmin.x, tmin.y), tmin.z), tf = min(min(tmax.x, tmax.y), tmax.z);
  if (tn > tf || tf < 0.0) return -1.0;
  float t = tn > 0.0 ? tn : tf;
  vec3 p = ro + rd * t - center, d = abs(p) / hs;
  outN = (d.x > d.y && d.x > d.z) ? vec3(sign(p.x), 0.0, 0.0) : (d.y > d.z ? vec3(0.0, sign(p.y), 0.0) : vec3(0.0, 0.0, sign(p.z)));
  return t;
}
float intersectSphere(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = ro - c; float b = dot(oc, rd), h = b * b - (dot(oc, oc) - r * r);
  if (h < 0.0) return -1.0; float s = sqrt(h), t = -b - s; return t > 0.0 ? t : (-b + s > 0.0 ? -b + s : -1.0);
}
vec3 shadeFloor(vec3 hp, vec3 rd) {
  vec3 base = mix(vec3(0.18, 0.25, 0.35), vec3(0.92, 0.93, 0.95), checker(hp.xz));
  vec3 ld = normalize(vec3(0.32, 0.78, 0.54));
  float gd = length((hp.xz - uHeroGlassPos.xz + ld.xz * 0.55) * vec2(0.90, 1.0));
  base = mix(base, base * vec3(0.56, 0.62, 0.78), smoothstep(2.05, 1.55, gd) * 0.50);
  base += vec3(0.86, 0.88, 0.80) * exp(-pow((gd - 0.50) / 0.72, 2.0)) * 0.24 + vec3(0.42, 0.54, 0.80) * exp(-pow((gd - 1.66) / 0.16, 2.0)) * 0.14;
  float md = length((hp.xz - uHeroMirrorPos.xz + ld.xz * 0.52) * vec2(0.94, 1.0));
  base = mix(base, base * vec3(0.46, 0.52, 0.72), smoothstep(1.88, 1.42, md) * 0.52);
  base += vec3(0.68, 0.72, 0.62) * exp(-pow((md - 0.42) / 0.68, 2.0)) * 0.16;
  vec3 reflDir = reflect(rd, vec3(0.0, 1.0, 0.0)), bN;
  if (intersectBox(hp + vec3(0.0, 0.002, 0.0), reflDir, uCubePos, vec3(0.78), bN) > 0.0) {
    base = mix(base, mix(vec3(0.44, 0.36, 0.32), vec3(0.82, 0.73, 0.60), max(0.0, bN.y)), 0.34);
  }
  float tMR = intersectSphere(hp + vec3(0.0, 0.002, 0.0), reflDir, uHeroMirrorPos, 1.44);
  if (tMR > 0.0) {
    vec3 hm = hp + reflDir * tMR, mn = normalize(hm - uHeroMirrorPos), rr = reflect(reflDir, mn);
    vec3 mc = rr.y < 0.0 ? mix(vec3(0.18, 0.24, 0.40), vec3(0.86, 0.88, 0.94), checker((hm + rr * (-hm.y / min(rr.y, -0.02))).xz)) : mix(vec3(0.56, 0.58, 0.84), vec3(0.46, 0.49, 0.76), rr.y);
    base = mix(base, mc, 0.30 * smoothstep(0.0, 0.22, max(0.0, dot(mn, -reflDir))));
  }
  float dist = length(hp.xz - uCamPos.xz);
  return mix(base, vec3(0.55, 0.60, 0.64), clamp(1.0 - exp(-dist * dist * 0.0014), 0.0, 1.0));
}
void main() {
  vec2 p = vec2(vNdc.x * uAspect * 0.58, vNdc.y * 0.58);
  vec3 rd = normalize(uCamForward + p.x * uCamRight + p.y * uCamUp), col = skyColor(rd);
  float tF = rd.y < -0.001 ? -uCamPos.y / rd.y : -1.0;
  if (tF > 0.0) col = shadeFloor(uCamPos + rd * tF, rd);
  vec3 bN; float tB = intersectBox(uCamPos, rd, uCubePos, vec3(0.78), bN);
  if (tB > 0.0 && (tF < 0.0 || tB < tF)) {
    col = mix(vec3(0.56, 0.47, 0.43), vec3(0.84, 0.76, 0.64), max(0.0, bN.y)) * (0.62 + 0.44 * max(0.0, dot(bN, normalize(vec3(0.32, 0.78, 0.54)))));
  }
  fragColor = vec4(col, 1.0);
}`;
    const spVs = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aInstA;
layout(location = 2) in vec4 aInstB;
uniform float uTime; uniform mat4 uViewProj; uniform vec3 uCamRight, uCamUp;
out vec2 vLocal; out vec3 vCenter; out float vRadius, vMatType, vHue;
void main() {
  vec3 c = aInstA.xyz;
  if (gl_InstanceID < 2) { c.y += sin(uTime * 0.75 + aInstB.y) * 0.08; c.x += sin(uTime * 0.42 + aInstB.y) * 0.05; }
  else {
    float t = uTime * aInstB.x + aInstB.y, r = length(aInstA.xz), ang = atan(aInstA.z, aInstA.x) + t * 0.22;
    c = vec3(cos(ang) * r, max(aInstA.w + 0.12, aInstA.y + sin(t * 1.4) * 0.35), sin(ang) * r);
  }
  vLocal = aCorner * 1.03; vCenter = c; vRadius = aInstA.w; vMatType = aInstB.z; vHue = aInstB.w;
  gl_Position = uViewProj * vec4(c + (uCamRight * aCorner.x + uCamUp * aCorner.y) * (aInstA.w * 1.03), 1.0);
}`;
    const spFs = `#version 300 es
precision highp float;
in vec2 vLocal; in vec3 vCenter; in float vRadius, vMatType, vHue;
uniform vec3 uCamPos;
out vec4 fragColor;
vec3 sampleW(vec3 ro, vec3 rd) {
  if (rd.y < -0.002) {
    float t = -ro.y / rd.y;
    if (t > 0.0 && t < 120.0) {
      vec2 cell = floor((ro + rd * t).xz * 0.92);
      return mix(mix(vec3(0.18, 0.25, 0.35), vec3(0.93, 0.94, 0.96), mod(cell.x + cell.y, 2.0)), vec3(0.56, 0.61, 0.66), clamp(1.0 - exp(-t * t * 0.0012), 0.0, 1.0));
    }
  }
  return mix(vec3(0.58, 0.63, 0.67), vec3(0.16, 0.34, 0.50), smoothstep(0.0, 0.16, clamp(rd.y, 0.0, 1.0)));
}
void main() {
  float r2 = dot(vLocal, vLocal); if (r2 > 1.0) discard;
  vec3 sZ = normalize(uCamPos - vCenter), sX = normalize(cross(vec3(0.0, 1.0, 0.0), sZ)), sY = cross(sZ, sX);
  vec3 n = normalize(sX * vLocal.x + sY * vLocal.y + sZ * sqrt(max(0.0, 1.0 - r2)));
  vec3 hp = vCenter + n * vRadius, rd = normalize(hp - uCamPos);
  float ndv = max(0.0, dot(n, -rd)), spec = pow(max(0.0, dot(n, normalize(normalize(vec3(0.32, 0.78, 0.54)) - rd))), 84.0), fr = pow(1.0 - ndv, 3.8);
  vec3 col; float alpha = 1.0;
  if (vMatType > 0.5 && vMatType < 1.5) {
    vec3 refl = reflect(rd, n), tint = mix(vec3(0.58, 0.60, 0.88), vec3(0.76, 0.78, 0.96), smoothstep(-0.2, 0.9, n.y));
    col = mix(sampleW(hp, refl) * tint * 1.15, tint * 0.92, smoothstep(-0.08, 0.06, refl.y) * 0.72) + vec3(0.98, 0.98, 1.0) * (spec * 1.15 + fr * 0.22);
    alpha = 0.99;
  } else {
    vec3 rR = refract(rd, n, 1.0 / 1.515), rG = refract(rd, n, 1.0 / 1.520), rB = refract(rd, n, 1.0 / 1.525);
    vec3 ep = hp + rG * (vRadius * 1.55), bn = normalize(ep - vCenter);
    vec3 oG = refract(rG, -bn, 1.520); if (dot(oG, oG) < 0.01) oG = reflect(rG, -bn);
    vec3 oR = refract(rR, -bn, 1.515); if (dot(oR, oR) < 0.01) oR = oG;
    vec3 oB = refract(rB, -bn, 1.525); if (dot(oB, oB) < 0.01) oB = oG;
    vec3 refr = vec3(sampleW(ep, oR).r, sampleW(ep, oG).g, sampleW(ep, oB).b);
    col = mix(refr * mix(vec3(0.95, 0.96, 0.98), vec3(0.88, 0.93, 0.98), vHue * 0.35), sampleW(hp, reflect(rd, n)), clamp(0.16 + fr * 0.72, 0.0, 0.90));
    col = col * mix(0.76, 1.0, smoothstep(0.0, 0.24, ndv)) + vec3(0.98, 0.99, 1.0) * (spec * 1.05 + fr * 0.14);
    alpha = clamp(0.84 + fr * 0.14, 0.84, 0.99);
  }
  fragColor = vec4(col, alpha * smoothstep(1.0, 0.975, r2));
}`;
    const envProg = createProgram(gl, envVs, envFs);
    const spProg = createProgram(gl, spVs, spFs);
    const buffers = [], emptyVao = gl.createVertexArray(), spVao = gl.createVertexArray();
    gl.bindVertexArray(spVao);
    const qBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, qBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    buffers.push(qBuf);

    const rng = createRng(2000), instA = new Float32Array(sphereCount * 4), instB = new Float32Array(sphereCount * 4);
    instA.set([-2.45, 1.62, 0.65, 1.58, 2.45, 1.52, -1.25, 1.44], 0);
    instB.set([0, 0.2, 0, 0.1, 0, 1.8, 1, 0.8], 0);
    for (let i = 2; i < sphereCount; i++) {
      const k = i * 4, b = rng(), ang = rng() * Math.PI * 2;
      const r = b < 0.18 ? 11.4 + rng() * 7.8 : b < 0.58 ? 17 + rng() * 19 : 28 + rng() * 32;
      const y = b < 0.18 ? 0.28 + rng() * 2.2 : b < 0.58 ? 0.22 + rng() * 4.0 : 0.20 + rng() * 6.0;
      instA[k] = Math.cos(ang) * r; instA[k + 1] = y; instA[k + 2] = Math.sin(ang) * r; instA[k + 3] = b < 0.18 ? 0.16 + rng() * 0.22 : b < 0.58 ? 0.10 + rng() * 0.16 : 0.08 + rng() * 0.13;
      instB[k] = 0.18 + rng() * 0.55; instB[k + 1] = rng() * Math.PI * 2; instB[k + 2] = rng() < 0.78 ? 0 : 1; instB[k + 3] = rng();
    }
    const pushInst = (arr, loc) => { const bf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bf); gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(loc, 1); buffers.push(bf); };
    pushInst(instA, 1); pushInst(instB, 2);
    gl.bindVertexArray(null);

    const proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);
    const uEA = gl.getUniformLocation(envProg, 'uAspect'), uEC = gl.getUniformLocation(envProg, 'uCamPos');
    const uEF = gl.getUniformLocation(envProg, 'uCamForward'), uER = gl.getUniformLocation(envProg, 'uCamRight'), uEU = gl.getUniformLocation(envProg, 'uCamUp');
    const uEG = gl.getUniformLocation(envProg, 'uHeroGlassPos'), uEM = gl.getUniformLocation(envProg, 'uHeroMirrorPos'), uECu = gl.getUniformLocation(envProg, 'uCubePos');
    const uST = gl.getUniformLocation(spProg, 'uTime'), uSVP = gl.getUniformLocation(spProg, 'uViewProj');
    const uSR = gl.getUniformLocation(spProg, 'uCamRight'), uSU = gl.getUniformLocation(spProg, 'uCamUp'), uSC = gl.getUniformLocation(spProg, 'uCamPos');

    return {
      render(timeSec, w, h) {
        const aspect = w / Math.max(1, h), sway = 0.22 + Math.sin(timeSec * 0.24) * 0.12;
        const cx = Math.sin(sway) * 7.6, cy = 2.65 + Math.sin(timeSec * 0.18) * 0.14, cz = Math.cos(sway) * 7.6;
        let fx = -cx, fy = 1.05 - cy, fz = -0.35 - cz; const fL = Math.hypot(fx, fy, fz) || 1; fx /= fL; fy /= fL; fz /= fL;
        let rx = -fz, rz = fx; const rL = Math.hypot(rx, rz) || 1; rx /= rL; rz /= rL;
        const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
        perspective(proj, 1.05, aspect, 0.25, 120); lookAt(view, cx, cy, cz, 0, 1.05, -0.35, 0, 1, 0); multiply(vp, proj, view);
        gl.viewport(0, 0, w, h); gl.clearColor(0.16, 0.34, 0.5, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
        gl.useProgram(envProg); gl.uniform1f(uEA, aspect); gl.uniform3f(uEC, cx, cy, cz);
        gl.uniform3f(uEF, fx, fy, fz); gl.uniform3f(uER, rx, 0, rz); gl.uniform3f(uEU, ux, uy, uz);
        gl.uniform3f(uEG, -2.45 + Math.sin(timeSec * 0.42 + 0.2) * 0.05, 1.62 + Math.sin(timeSec * 0.75 + 0.2) * 0.08, 0.65);
        gl.uniform3f(uEM, 2.45 + Math.sin(timeSec * 0.42 + 1.8) * 0.05, 1.52 + Math.sin(timeSec * 0.75 + 1.8) * 0.08, -1.25);
        gl.uniform3f(uECu, 0, 0.78, -0.35);
        gl.bindVertexArray(emptyVao); gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(spProg); gl.uniform1f(uST, timeSec); gl.uniformMatrix4fv(uSVP, false, vp);
        gl.uniform3f(uSR, rx, 0, rz); gl.uniform3f(uSU, ux, uy, uz); gl.uniform3f(uSC, cx, cy, cz);
        gl.bindVertexArray(spVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, sphereCount); gl.bindVertexArray(null);
      },
      dispose() {
        buffers.forEach((b) => gl.deleteBuffer(b));
        gl.deleteVertexArray(emptyVao); gl.deleteVertexArray(spVao); gl.deleteProgram(envProg); gl.deleteProgram(spProg);
      },
    };
  }

  // --- Mega City Scene (10,000 buildings, 5,000 vehicles, 2,000 light sources) ---
  function createMegaCityScene(gl, counts) {
    const gVs = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos; uniform mat4 uViewProj; out vec3 vWorldPos;
void main() { vWorldPos = vec3(aPos.x, 0.0, aPos.y); gl_Position = uViewProj * vec4(vWorldPos, 1.0); }`;
    const gFs = `#version 300 es
precision highp float;
in vec3 vWorldPos; uniform vec3 uCamPos; uniform float uTime; out vec4 fragColor;
void main() {
  vec2 p = vWorldPos.xz; float dist = length(p - uCamPos.xz);
  vec2 cell = abs(fract(p / 18.0 + 0.5) - 0.5) * 18.0;
  float road = smoothstep(2.9, 2.2, min(cell.x, cell.y));
  vec3 col = mix(vec3(0.052, 0.068, 0.105), vec3(0.032, 0.042, 0.068), road);
  col += vec3(0.55, 0.72, 0.92) * smoothstep(2.75, 2.55, min(cell.x, cell.y)) * smoothstep(2.15, 2.38, min(cell.x, cell.y)) * 0.42;
  col += vec3(0.88, 0.92, 1.0) * smoothstep(0.18, 0.05, min(abs(cell.x - 1.3), abs(cell.y - 1.3))) * road * step(0.45, fract((p.x + p.y) * 0.14)) * 0.25;
  col += mix(vec3(0.08, 0.34, 0.58), vec3(0.42, 0.10, 0.45), 0.5 + 0.5 * sin(p.x * 0.05 + p.y * 0.04 + uTime * 0.15)) * exp(-dot(p, p) * 0.00018) * (0.28 + road * 0.35);
  fragColor = vec4(mix(col, vec3(0.07, 0.10, 0.18), clamp(1.0 - exp(-dist * dist * 0.000038), 0.0, 1.0)), 1.0);
}`;
    const bVs = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos; layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aInstA; layout(location = 3) in vec4 aInstB;
uniform mat4 uViewProj; out vec3 vNormal, vWorldPos, vLocalUv; out vec4 vStyle;
void main() {
  vec3 wp = vec3(aPos.x * aInstA.z + aInstA.x, aPos.y * aInstB.x, aPos.z * aInstA.w + aInstA.y);
  vNormal = aNormal; vWorldPos = wp; vLocalUv = vec3(aPos.x + 0.5, aPos.y, aPos.z + 0.5); vStyle = aInstB;
  gl_Position = uViewProj * vec4(wp, 1.0);
}`;
    const bFs = `#version 300 es
precision highp float;
in vec3 vNormal, vWorldPos, vLocalUv; in vec4 vStyle;
uniform vec3 uCamPos; uniform float uTime; out vec4 fragColor;
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
void main() {
  vec3 n = normalize(vNormal); float diff = max(0.0, dot(n, normalize(vec3(0.42, 0.76, 0.48))));
  float seed = vStyle.y, cIdx = vStyle.z, neon = vStyle.w, dist = length(vWorldPos - uCamPos);
  vec3 baseWall = mix(vec3(0.055, 0.080, 0.130), vec3(0.115, 0.145, 0.215), cIdx), col = baseWall * (0.52 + 0.60 * diff);
  float fog = clamp(1.0 - exp(-dist * dist * 0.000028), 0.0, 1.0);
  if (n.y > 0.5) {
    float rim = clamp((max(abs(vLocalUv.x - 0.5), abs(vLocalUv.z - 0.5)) * 2.0 - 0.84) * 8.0, 0.0, 1.0);
    col = baseWall * (0.80 + 0.32 * diff) + (neon > 0.52 ? mix(vec3(0.16, 0.80, 1.0), vec3(0.95, 0.24, 0.78), fract(seed * 7.3)) * 0.72 : vec3(0.24, 0.34, 0.48) * 0.35) * rim;
  } else if (fog < 0.92) {
    float uAxis = abs(n.x) > 0.5 ? vLocalUv.z : vLocalUv.x;
    vec2 fUv = vec2(uAxis * 10.0, vWorldPos.y * 1.65), gv = fract(fUv);
    float pane = clamp(min(gv.x - 0.14, 0.86 - gv.x) * 10.0, 0.0, 1.0) * clamp(min(gv.y - 0.20, 0.82 - gv.y) * 9.0, 0.0, 1.0);
    float lp = hash2(floor(fUv) + vec2(seed * 41.0, seed * 17.0)), lit = step(0.40 - cIdx * 0.18, lp);
    if (neon > 0.82) { float d = abs(sin(fUv.x * 0.65 + fUv.y * 0.45)); lit *= step(0.28, d); col += vec3(0.16, 0.64, 0.92) * clamp((0.30 - d) * 5.0, 0.0, 1.0) * 0.24; }
    vec3 wc = mix(vec3(0.54, 0.82, 1.0), vec3(1.0, 0.83, 0.52), step(0.52, fract(lp * 13.7)));
    col += wc * mix(0.22 * lit, pane * lit * (0.48 + 0.40 * fract(lp * 5.9)), 0.30 + 0.70 * clamp((200.0 - dist) * 0.008, 0.0, 1.0));
    if (neon > 0.48) {
      vec3 nc = seed > 0.72 ? mix(vec3(0.24, 0.96, 0.64), vec3(1.0, 0.50, 0.18), fract(seed * 19.3)) : mix(vec3(0.10, 0.82, 1.0), vec3(0.98, 0.18, 0.72), fract(seed * 11.7));
      col += nc * clamp((abs(uAxis - 0.5) * 2.0 - 0.935) * 25.0, 0.0, 1.0) * 0.68 * (0.82 + 0.18 * sin(uTime * 1.4 + seed * 18.0));
      col += nc * step(0.34, vLocalUv.y) * step(vLocalUv.y, 0.47) * step(0.20, uAxis) * step(uAxis, 0.80) * 0.46 * step(0.70, seed);
    }
    col = col * mix(0.45, 1.0, clamp(vWorldPos.y * 0.11, 0.0, 1.0)) + mix(vec3(0.08, 0.38, 0.66), vec3(0.48, 0.12, 0.46), fract(seed * 5.7)) * max(0.0, 1.0 - vWorldPos.y * 0.10) * (0.14 + 0.16 * step(0.5, neon));
  }
  fragColor = vec4(mix(col, vec3(0.08, 0.12, 0.23), fog), 1.0);
}`;
    const cVs = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos; layout(location = 1) in vec4 aInstA; layout(location = 2) in vec4 aInstB;
uniform mat4 uViewProj; uniform float uTime; out vec3 vColor; out float vF, vR;
void main() {
  float tr = mod(aInstA.y + uTime * aInstB.x * aInstB.y + 135.0, 270.0) - 135.0;
  vec3 l = aPos * vec3(0.28 * aInstB.w, 0.12 * aInstB.w, 1.45 * aInstB.w);
  vec3 p = aInstA.w < 0.5 ? vec3(tr + l.z * aInstB.y, aInstA.z + l.y, aInstA.x + l.x) : vec3(aInstA.x + l.x, aInstA.z + l.y, tr + l.z * aInstB.y);
  vF = step(0.40, aPos.z); vR = step(0.40, -aPos.z); vColor = mix(vec3(0.55, 0.84, 1.0), vec3(1.0, 0.22, 0.34), aInstB.z);
  gl_Position = uViewProj * vec4(p, 1.0);
}`;
    const cFs = `#version 300 es
precision highp float;
in vec3 vColor; in float vF, vR; out vec4 fragColor;
void main() { fragColor = vec4(vec3(0.08, 0.12, 0.22) + vec3(0.70, 0.90, 1.0) * vF * 0.85 + vec3(1.0, 0.20, 0.34) * vR * 0.78 + vColor * 0.16, 1.0); }`;
    const lVs = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aCorner; layout(location = 1) in vec4 aInstA; layout(location = 2) in vec4 aInstB;
uniform mat4 uViewProj; uniform vec3 uCamRight, uCamUp; uniform float uTime; out vec2 vUv; out vec3 vColor;
void main() {
  float pu = 0.78 + 0.22 * sin(uTime * 1.9 + aInstB.w); vUv = aCorner; vColor = aInstB.rgb * pu;
  gl_Position = uViewProj * vec4(aInstA.xyz + (uCamRight * aCorner.x + uCamUp * aCorner.y) * (aInstA.w * pu), 1.0);
}`;
    const lFs = `#version 300 es
precision highp float;
in vec2 vUv; in vec3 vColor; out vec4 fragColor;
void main() { float d = length(vUv); if (d > 1.0) discard; float g = exp(-d * d * 4.8) * 0.75 + exp(-d * d * 18.0) * 0.85; fragColor = vec4(vColor * g, g); }`;

    const groundProg = createProgram(gl, gVs, gFs), buildProg = createProgram(gl, bVs, bFs), carProg = createProgram(gl, cVs, cFs), lightProg = createProgram(gl, lVs, lFs);
    const buffers = [];
    const addAttr = (data, loc, sz, div = 0) => {
      const bf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, bf); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, 0, 0); if (div) gl.vertexAttribDivisor(loc, div); buffers.push(bf);
    };
    const bp = new Float32Array([-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 1, 0.5, -0.5, 1, 0.5, 0.5, 0, -0.5, -0.5, 0, -0.5, -0.5, 1, -0.5, 0.5, 1, -0.5, 0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 1, -0.5, 0.5, 1, 0.5, -0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 1, 0.5, -0.5, 1, -0.5, -0.5, 1, 0.5, 0.5, 1, 0.5, 0.5, 1, -0.5, -0.5, 1, -0.5]);
    const bn = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
    const biArr = []; for (let f = 0; f < 5; f++) { const o = f * 4; biArr.push(o, o + 1, o + 2, o, o + 2, o + 3); }
    const bIdx = new Uint16Array(biArr);

    const gVao = gl.createVertexArray(); gl.bindVertexArray(gVao); addAttr(new Float32Array([-320, -320, 320, -320, -320, 320, 320, 320]), 0, 2);

    const bVao = gl.createVertexArray(); gl.bindVertexArray(bVao); addAttr(bp, 0, 3); addAttr(bn, 1, 3);
    const boxI = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, boxI); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, bIdx, gl.STATIC_DRAW); buffers.push(boxI);
    const rng = createRng(105020), bA = new Float32Array(counts.buildings * 4), bB = new Float32Array(counts.buildings * 4);
    let bi = 0;
    for (let gx = -50; gx < 50; gx++) {
      for (let gz = -50; gz < 50; gz++) {
        if (bi >= counts.buildings) break;
        const px = (Math.floor((gx + 50) / 5) - 9.5) * 18 + (((gx + 50) % 5) - 2) * 2.55;
        const pz = (Math.floor((gz + 50) / 5) - 9.5) * 18 + (((gz + 50) % 5) - 2) * 2.55;
        const rad = Math.hypot(px, pz), cb = Math.exp(-rad * rad * 0.00038);
        let h = 2.2 + rng() * 8.5 + cb * (16 + rng() * 34); if (rng() < 0.045 && rad < 58) h *= 1.45;
        if (rad > 74 && rad < 118) h = Math.min(h, 14 + rng() * 8);
        const k = bi * 4; bA[k] = px; bA[k + 1] = pz; bA[k + 2] = 1.65 + rng() * 0.85; bA[k + 3] = 1.65 + rng() * 0.85;
        bB[k] = h; bB[k + 1] = rng(); bB[k + 2] = rng(); bB[k + 3] = rng() < 0.34 ? 0.5 + rng() * 0.5 : rng() * 0.35; bi++;
      }
    }
    addAttr(bA, 2, 4, 1); addAttr(bB, 3, 4, 1);

    const cVao = gl.createVertexArray(); gl.bindVertexArray(cVao); addAttr(bp, 0, 3);
    const carI = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, carI); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, bIdx, gl.STATIC_DRAW); buffers.push(carI);
    const cA = new Float32Array(counts.vehicles * 4), cB = new Float32Array(counts.vehicles * 4);
    for (let i = 0; i < counts.vehicles; i++) {
      const k = i * 4, air = i >= 3800, av = air ? Math.floor(rng() * 7) - 3 : Math.floor(rng() * 19) - 9, dir = rng() < 0.5 ? 1 : -1;
      cA[k] = av * 18 + dir * (0.75 + rng() * 1.15); cA[k + 1] = air ? (rng() - 0.5) * 120 : (rng() - 0.5) * 270; cA[k + 2] = air ? 9 + rng() * 20 : 0.14; cA[k + 3] = rng() < 0.5 ? 0 : 1;
      cB[k] = air ? 8.5 + rng() * 9.5 : 4.5 + rng() * 5.8; cB[k + 1] = dir; cB[k + 2] = rng(); cB[k + 3] = air ? 0.65 + rng() * 0.28 : 0.80 + rng() * 0.30;
    }
    addAttr(cA, 1, 4, 1); addAttr(cB, 2, 4, 1);

    const lVao = gl.createVertexArray(); gl.bindVertexArray(lVao); addAttr(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), 0, 2);
    const lA = new Float32Array(counts.lights * 4), lB = new Float32Array(counts.lights * 4);
    const pal = [[0.14, 0.84, 1], [0.98, 0.2, 0.72], [1, 0.76, 0.32], [0.34, 0.62, 1], [0.24, 0.96, 0.62]];
    for (let i = 0; i < counts.lights; i++) {
      const k = i * 4;
      if (i < 1200) {
        const av = (Math.floor(rng() * 15) - 7) * 18, al = (rng() - 0.5) * 240, ax = rng() < 0.5;
        lA[k] = ax ? av : al; lA[k + 1] = 0.8 + rng() * 5.2; lA[k + 2] = ax ? al : av; lA[k + 3] = 1.1 + rng() * 1.6;
      } else {
        const r = rng() * 115, a = rng() * Math.PI * 2;
        lA[k] = Math.cos(a) * r; lA[k + 1] = 10 + rng() * 44; lA[k + 2] = Math.sin(a) * r; lA[k + 3] = 0.9 + rng() * 1.8;
      }
      const p = pal[Math.floor(rng() * pal.length)]; lB[k] = p[0]; lB[k + 1] = p[1]; lB[k + 2] = p[2]; lB[k + 3] = rng() * Math.PI * 2;
    }
    addAttr(lA, 1, 4, 1); addAttr(lB, 2, 4, 1); gl.bindVertexArray(null);

    const proj = new Float32Array(16), view = new Float32Array(16), vp = new Float32Array(16);
    const uGvp = gl.getUniformLocation(groundProg, 'uViewProj'), uGc = gl.getUniformLocation(groundProg, 'uCamPos'), uGt = gl.getUniformLocation(groundProg, 'uTime');
    const uBvp = gl.getUniformLocation(buildProg, 'uViewProj'), uBc = gl.getUniformLocation(buildProg, 'uCamPos'), uBt = gl.getUniformLocation(buildProg, 'uTime');
    const uCvp = gl.getUniformLocation(carProg, 'uViewProj'), uCt = gl.getUniformLocation(carProg, 'uTime');
    const uLvp = gl.getUniformLocation(lightProg, 'uViewProj'), uLr = gl.getUniformLocation(lightProg, 'uCamRight'), uLu = gl.getUniformLocation(lightProg, 'uCamUp'), uLt = gl.getUniformLocation(lightProg, 'uTime');

    return {
      render(timeSec, w, h) {
        const aspect = w / Math.max(1, h), orb = timeSec * 0.075 + 0.52;
        const cx = Math.sin(orb) * 92, cy = 38 + Math.sin(timeSec * 0.16) * 4.5, cz = Math.cos(orb) * 92;
        const tx = Math.sin(orb + 0.25) * 8, ty = 14, tz = Math.cos(orb + 0.25) * 8;
        let fx = tx - cx, fy = ty - cy, fz = tz - cz; const fL = Math.hypot(fx, fy, fz) || 1; fx /= fL; fy /= fL; fz /= fL;
        let rx = -fz, rz = fx; const rL = Math.hypot(rx, rz) || 1; rx /= rL; rz /= rL;
        const ux = -rz * fy, uy = rz * fx - rx * fz, uz = rx * fy;
        perspective(proj, 0.92, aspect, 0.8, 420); lookAt(view, cx, cy, cz, tx, ty, tz, 0, 1, 0); multiply(vp, proj, view);
        gl.viewport(0, 0, w, h); gl.clearColor(0.065, 0.105, 0.205, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
        gl.useProgram(groundProg); gl.uniformMatrix4fv(uGvp, false, vp); gl.uniform3f(uGc, cx, cy, cz); gl.uniform1f(uGt, timeSec);
        gl.bindVertexArray(gVao); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.useProgram(buildProg); gl.uniformMatrix4fv(uBvp, false, vp); gl.uniform3f(uBc, cx, cy, cz); gl.uniform1f(uBt, timeSec);
        gl.bindVertexArray(bVao); gl.drawElementsInstanced(gl.TRIANGLES, bIdx.length, gl.UNSIGNED_SHORT, 0, counts.buildings);
        gl.useProgram(carProg); gl.uniformMatrix4fv(uCvp, false, vp); gl.uniform1f(uCt, timeSec);
        gl.bindVertexArray(cVao); gl.drawElementsInstanced(gl.TRIANGLES, bIdx.length, gl.UNSIGNED_SHORT, 0, counts.vehicles); gl.disable(gl.CULL_FACE);
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false); gl.useProgram(lightProg);
        gl.uniformMatrix4fv(uLvp, false, vp); gl.uniform3f(uLr, rx, 0, rz); gl.uniform3f(uLu, ux, uy, uz); gl.uniform1f(uLt, timeSec);
        gl.bindVertexArray(lVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, counts.lights);
        gl.depthMask(true); gl.disable(gl.BLEND); gl.bindVertexArray(null);
      },
      dispose() {
        buffers.forEach((b) => gl.deleteBuffer(b));
        gl.deleteVertexArray(gVao); gl.deleteVertexArray(bVao); gl.deleteVertexArray(cVao); gl.deleteVertexArray(lVao);
        gl.deleteProgram(groundProg); gl.deleteProgram(buildProg); gl.deleteProgram(carProg); gl.deleteProgram(lightProg);
      },
    };
  }

  // --- DOM bindings & runner ---
  const $ = (id) => document.getElementById(id);
  const stageSection = $('stageSection');
  const stageMeta = $('stageMeta');
  const stageTitle = $('stageTitle');
  const canvas = $('glCanvas');
  const hudFps = $('hudFps');
  const hudFrames = $('hudFrames');
  const hudFrameTime = $('hudFrameTime');
  const hudCount = $('hudCount');
  const hudClock = $('hudClock');
  const hudPct = $('hudPct');
  const progressFill = $('progressFill');
  const gpuNameEl = $('gpuName');
  const liveSparkline = $('liveSparkline');
  const webglErrorEl = $('webglError');
  const resultsEmpty = $('resultsEmpty');
  const resultsContent = $('resultsContent');
  const resultsBody = $('resultsBody');
  const totalScoreEl = $('totalScore');
  const reportFramesEl = $('reportFrames');
  const reportGpuEl = $('reportGpu');
  const exportActions = $('exportActions');

  let gl = null;
  let activeScene = null;
  let rafId = 0;
  let queue = [];
  let queueIdx = 0;
  let paused = false;
  let results = [];
  let gpuName = 'WebGL 2 Device';
  let samples = [];
  let totalFrames = 0;
  let elapsedMs = 0;
  let animSec = 0;
  let lastTs = 0;
  let lastHudTs = 0;

  function computeStats(arr) {
    if (!arr.length) return { avgFps: 0, minFps: 0, low1: 0, avgMs: 0, p95Ms: 0 };
    let sum = 0, maxMs = 0;
    for (const v of arr) { sum += v; if (v > maxMs) maxMs = v; }
    const avgMs = sum / arr.length;
    const sorted = [...arr].sort((a, b) => a - b);
    const p95Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    const wc = Math.max(1, Math.ceil(sorted.length * 0.01));
    let wSum = 0;
    for (let i = sorted.length - wc; i < sorted.length; i++) wSum += sorted[i];
    return {
      avgFps: round1(1000 / avgMs),
      minFps: round1(1000 / maxMs),
      low1: round1(1000 / (wSum / wc)),
      avgMs: round2(avgMs),
      p95Ms: round2(p95Ms),
    };
  }

  function renderSparkline(arr) {
    const slice = arr.slice(-80);
    if (slice.length < 2) {
      liveSparkline.innerHTML = '';
      return;
    }
    const maxV = Math.max(24, ...slice) * 1.1;
    const pts = slice.map((v, i) => `${((i / (slice.length - 1)) * 320).toFixed(1)},${(58 - (v / maxV) * 52).toFixed(1)}`).join(' ');
    liveSparkline.innerHTML = `<polygon points="0,60 ${pts} 320,60" fill="rgba(6,182,212,0.14)" /><polyline fill="none" stroke="#06b6d4" stroke-width="1.8" points="${pts}" />`;
  }

  function finishCurrent(early) {
    const spec = queue[queueIdx];
    const st = computeStats(samples);
    const elapsedSec = elapsedMs / 1000;
    const frameRate = elapsedSec > 0 ? totalFrames / elapsedSec : 0;
    const p95Fps = st.p95Ms > 0 ? 1000 / st.p95Ms : 0;
    const score =
      samples.length === 0 || elapsedSec <= 0
        ? 0
        : Math.round(((frameRate * 0.55 + st.low1 * 0.25 + p95Fps * 0.2) / 60) * 1000);
    results.push({
      id: spec.id,
      name: spec.name,
      count: spec.count,
      width: WIDTH,
      height: HEIGHT,
      elapsedSec: round1(elapsedMs / 1000),
      totalFrames,
      avgFps: st.avgFps,
      minFps: st.minFps,
      onePercentLowFps: st.low1,
      avgFrameTimeMs: st.avgMs,
      p95FrameTimeMs: st.p95Ms,
      score,
      early,
    });
    if (activeScene) { activeScene.dispose(); activeScene = null; }
    queueIdx += 1;
    if (queueIdx < queue.length) {
      startActiveTest();
    } else {
      cancelAnimationFrame(rafId);
      stageSection.classList.add('hidden');
      renderResults();
      $('results').scrollIntoView({ behavior: 'smooth' });
    }
  }

  function renderResults() {
    if (!results.length) return;
    resultsEmpty.classList.add('hidden');
    resultsContent.classList.remove('hidden');
    exportActions.classList.remove('hidden');
    const total = results.reduce((a, b) => a + b.score, 0);
    const sumFrames = results.reduce((a, b) => a + b.totalFrames, 0);
    totalScoreEl.textContent = fmtInt(total);
    reportFramesEl.textContent = `Frame đã xử lý: ${fmtInt(sumFrames)}`;
    reportGpuEl.textContent = gpuName;
    resultsBody.innerHTML = results.map((r) => `
      <tr>
        <td>${r.name}${r.early ? ` <span style="color:#fcd34d;font-size:12px">(dừng sớm · ${r.elapsedSec}s)</span>` : ''}</td>
        <td class="num">${fmtInt(r.count)}</td>
        <td class="num">${fmtInt(r.totalFrames)}</td>
        <td class="num">${r.onePercentLowFps.toFixed(1)}</td>
        <td class="num">${r.avgFrameTimeMs.toFixed(2)} ms</td>
        <td class="num">${r.p95FrameTimeMs.toFixed(2)} ms</td>
        <td class="num"><strong>${fmtInt(r.score)}</strong></td>
      </tr>
    `).join('');
  }

  function loop(now) {
    if (!activeScene) return;
    const raw = now - lastTs;
    lastTs = now;
    if (!paused) {
      const dt = raw > 0 ? Math.min(raw, 5000) : 16.67;
      animSec += Math.min(dt, 100) * 0.001;
      elapsedMs += dt;
      activeScene.render(animSec, WIDTH, HEIGHT);
      totalFrames += 1;
      if (totalFrames > 3 && raw > 0) samples.push(Math.min(raw, 10000));

      if (now - lastHudTs >= 100 || elapsedMs >= DURATION_MS) {
        lastHudTs = now;
        const tail = samples.slice(-6);
        const curFps = tail.length ? round1(1000 / (tail.reduce((a, b) => a + b, 0) / tail.length)) : 0;
        const lastMs = samples.length ? samples[samples.length - 1] : 0;
        hudFps.textContent = curFps.toFixed(1);
        hudFrames.textContent = fmtInt(totalFrames);
        hudFrameTime.textContent = `${lastMs.toFixed(1)} ms`;
        hudClock.textContent = fmtClock(DURATION_MS - elapsedMs);
        const pct = Math.min(100, Math.round((elapsedMs / DURATION_MS) * 100));
        progressFill.style.width = `${pct}%`;
        hudPct.textContent = `${pct}%`;
        renderSparkline(samples);
      }

      if (elapsedMs >= DURATION_MS) {
        finishCurrent(false);
        return;
      }
    }
    rafId = requestAnimationFrame(loop);
  }

  function startActiveTest() {
    const spec = queue[queueIdx];
    stageMeta.textContent = `Bài ${queueIdx + 1}/${queue.length} · WebGL 2 · ${fmtInt(spec.count)} cố định · 1920 × 1080`;
    stageTitle.textContent = spec.name;
    hudCount.textContent = fmtInt(spec.count);
    hudFrames.textContent = '0';
    samples = []; totalFrames = 0; elapsedMs = 0; animSec = 0; paused = false;
    $('btnPause').textContent = 'Tạm dừng';
    $('btnSkip').textContent = queueIdx + 1 < queue.length ? 'Chuyển bài' : 'Kết thúc';
    webglErrorEl.classList.add('hidden');

    if (!gl) {
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: true, powerPreference: 'high-performance' });
      if (!gl) {
        webglErrorEl.textContent = 'Trình duyệt không hỗ trợ WebGL 2.';
        webglErrorEl.classList.remove('hidden');
        return;
      }
      gpuName = detectGpu(gl);
      gpuNameEl.textContent = gpuName;
    }

    if (activeScene) activeScene.dispose();
    if (spec.id === 'fishtank') {
      activeScene = createFishTankScene(gl, spec.count);
    } else if (spec.id === 'bubbles') {
      activeScene = createBubbleScene(gl, spec.count);
    } else if (spec.id === 'volumetric') {
      activeScene = createVolumetricScene(gl, spec.count);
    } else if (spec.id === 'caustics') {
      activeScene = createCausticsScene(gl, spec.count);
    } else if (spec.id === 'refraction') {
      activeScene = createRefractionScene(gl, spec.count);
    } else {
      activeScene = createMegaCityScene(gl, MEGA_CITY_COUNTS);
    }
    lastTs = performance.now();
    lastHudTs = 0;
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(loop);
  }

  function startSuite(ids) {
    queue = ids ? TESTS.filter((t) => ids.includes(t.id)) : [...TESTS];
    queueIdx = 0;
    results = [];
    stageSection.classList.remove('hidden');
    stageSection.scrollIntoView({ behavior: 'smooth' });
    startActiveTest();
  }

  $('btnStartTop').addEventListener('click', () => startSuite());
  $('btnStartHero').addEventListener('click', () => startSuite());
  $('btnRunFish').addEventListener('click', () => startSuite(['fishtank']));
  $('btnRunBubbles').addEventListener('click', () => startSuite(['bubbles']));
  $('btnRunVolumetric').addEventListener('click', () => startSuite(['volumetric']));
  $('btnRunCaustics').addEventListener('click', () => startSuite(['caustics']));
  $('btnRunRefraction').addEventListener('click', () => startSuite(['refraction']));
  $('btnRunMegaCity').addEventListener('click', () => startSuite(['megacity']));
  $('btnRerun').addEventListener('click', () => startSuite());
  $('btnPause').addEventListener('click', () => {
    paused = !paused;
    $('btnPause').textContent = paused ? 'Tiếp tục' : 'Tạm dừng';
  });
  $('btnSkip').addEventListener('click', () => finishCurrent(true));
  $('btnStop').addEventListener('click', () => {
    cancelAnimationFrame(rafId);
    if (activeScene) { activeScene.dispose(); activeScene = null; }
    stageSection.classList.add('hidden');
    if (results.length) renderResults();
  });
  $('btnExportJson').addEventListener('click', () => {
    const payload = {
      timestampIso: new Date().toISOString(),
      gpuRenderer: gpuName,
      resolution: `${WIDTH}x${HEIGHT}`,
      totalScore: results.reduce((a, b) => a + b.score, 0),
      results,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `3d-html5-benchmark-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
})();
