/* Cortex 3D journey.
   One story clock (p, 0..1), played by a looping timer. Laptop, through the screen, the brain, into the neurons.
   The governing metaphor: the forgotten chat turns into memory. The words on the screen lift off as light,
   fly into a brain and settle on it; inside, every part of the business lights up and stays lit.
   The cursor does nothing (house rule: the cursor may not drive motion). */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.min.js';

const root = document.documentElement;
const canvas = document.getElementById('stage');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const SMALL = innerWidth < 760 || innerHeight < 560;   // decided once: geometry budgets
const portrait = () => innerWidth / innerHeight < 1.05;

/* ---------- utils ---------- */
const TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const ease = t => { t = clamp(t); return t * t * t * (t * (t * 6 - 15) + 10); };
function rngFor(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const hash3 = (x, y, z) => { const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); };
function vnoise(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  return lerp(
    lerp(lerp(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), lerp(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v),
    lerp(lerp(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), lerp(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v), w);
}
const fbm3 = (x, y, z) => vnoise(x, y, z) * 0.55 + vnoise(x * 2.03 + 5.1, y * 2.03, z * 2.03) * 0.3 + vnoise(x * 4.1, y * 4.1 + 3.3, z * 4.1) * 0.15;
/* gyri: iso-lines of a warped noise field, so the folds meander like a real cortex.
   0 = deep in a sulcus (groove), 1 = top of a gyrus (ridge) */
function foldAt(x, y, z, k) {
  const w = fbm3(x * 1.3 + 11, y * 1.3, z * 1.3);
  const f = fbm3(x * 2.1 + w * 1.3, y * 2.1 - w, z * 2.1 + w * 0.8);
  return Math.sqrt(Math.abs(Math.sin(f * k)));
}
/* cyan -> violet -> magenta, linear-light, used everywhere so it reads as one system */
const GA = [0.13, 0.78, 1.0], GB = [0.42, 0.25, 1.0], GC = [1.0, 0.16, 0.45];
function grad(t, out) {
  t = clamp(t);
  const m = t < 0.5 ? t / 0.5 : (t - 0.5) / 0.5, p = t < 0.5 ? GA : GB, q = t < 0.5 ? GB : GC;
  out[0] = p[0] + (q[0] - p[0]) * m; out[1] = p[1] + (q[1] - p[1]) * m; out[2] = p[2] + (q[2] - p[2]) * m;
  return out;
}
const GLSL_GRAD = `vec3 grad(float t){ t=clamp(t,0.,1.); vec3 a=vec3(.13,.78,1.), b=vec3(.42,.25,1.), c=vec3(1.,.16,.45); return t<.5 ? mix(a,b,t*2.) : mix(b,c,t*2.-1.); }`;

/* ---------- renderer ---------- */
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
} catch (e) { renderer = null; }
if (!renderer || !renderer.capabilities.isWebGL2) { root.classList.add('static'); throw new Error('no webgl2'); }
const BG = 0x05060a;
{ // the clear goes into a linear render target here, so hand it the linear value
  const c = new THREE.Color(BG);
  renderer.setClearColor(new THREE.Color().setRGB(c.r, c.g, c.b, THREE.SRGBColorSpace), 1);
}
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const ui = new THREE.Scene();                   // crisp labels, drawn after bloom
const camera = new THREE.PerspectiveCamera(40, 1, 0.03, 120);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;   // stand-in until the studio light loads
scene.environmentIntensity = 0.5;
/* the studio: a CC0 studio HDRI (Poly Haven, via @pmndrs/assets), used only for reflections on the laptop */
const envReady = new Promise(res => {
  new EXRLoader().load(new URL('./vendor/hdri/studio.exr', import.meta.url).href, tex => {
    tex.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = pmrem.fromEquirectangular(tex).texture; tex.dispose();
    scene.environmentIntensity = 1.0;
    res();
  }, undefined, () => res());
  setTimeout(res, 4000);   // never hold the film for it
});
scene.environmentRotation.set(0, THREE.MathUtils.degToRad(-35), 0);

const U = { uTime: { value: 0 }, uScale: { value: 600 } };

/* ---------- post: one restrained bloom, so light reads as light ---------- */
const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: SMALL ? 2 : 4 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
/* a gentle depth of field on the laptop shots only (desktop): the far corner and the floor soften, screen and keys stay sharp */
const bokeh = SMALL ? null : new BokehPass(scene, camera, { focus: 7, aperture: 0, maxblur: 0.0012 });
if (bokeh) composer.addPass(bokeh);
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.55, 0.62);
composer.addPass(bloom);
/* a very slight vignette, laptop stage only */
const vignette = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uAmt: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uAmt; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec2 q = vUv - .5; gl_FragColor = vec4(c.rgb * (1. - uAmt * smoothstep(.12, .5, dot(q, q))), c.a); }`,
});
composer.addPass(vignette);
composer.addPass(new OutputPass());

/* ---------- laptop ---------- */
const laptop = new THREE.Group();
scene.add(laptop);
const FONT = '"Google Sans Flex", "Google Sans", system-ui, sans-serif';
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
/* A MacBook Pro 14 style unibody, built to its proportions (1 unit is about 98 mm): a bead-blasted aluminium
   base with a thumb scoop and polished, diamond-cut edges, a full-height lettered keyboard, a glass trackpad,
   speaker grilles, side ports, feet, a dark hinge cover and a thin lid with a black glass front and a notched display.
   No logo or wordmark anywhere. Everything is drawn here; the only image is the studio light (an HDRI). */
const ANISO = renderer.capabilities.getMaxAnisotropy();
// a height canvas (red channel) to a tangent-space normal map
function normalFromHeight(hc, strength, wrap) {
  const w = hc.width, h = hc.height, src = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const out = document.createElement('canvas'); out.width = w; out.height = h;
  const ox = out.getContext('2d'), img = ox.createImageData(w, h), d = img.data;
  const H = (x, y) => {
    if (wrap) { x = (x + w) % w; y = (y + h) % h; } else { x = x < 0 ? 0 : x >= w ? w - 1 : x; y = y < 0 ? 0 : y >= h ? h - 1 : y; }
    return src[(y * w + x) * 4] / 255;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) * strength, dy = (H(x, y + 1) - H(x, y - 1)) * strength;
    const l = Math.sqrt(dx * dx + dy * dy + 1), i = (y * w + x) * 4;
    d[i] = (-dx / l * 0.5 + 0.5) * 255; d[i + 1] = (dy / l * 0.5 + 0.5) * 255; d[i + 2] = (0.5 / l + 0.5) * 255; d[i + 3] = 255;
  }
  ox.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(out); t.anisotropy = ANISO;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function noiseCanvas(n, lo, hi, seed) {
  const c = document.createElement('canvas'); c.width = c.height = n;
  const x = c.getContext('2d'), img = x.createImageData(n, n), r = rngFor(seed);
  for (let i = 0; i < img.data.length; i += 4) { const v = lo + r() * (hi - lo); img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255; }
  x.putImageData(img, 0, 0); return c;
}
/* bead blast: a fine random height (normal map) and a fine random roughness, tiled about every 10 mm */
const NOISE = SMALL ? 128 : 256, BLAST_REP = 10;
const blastN = normalFromHeight(noiseCanvas(NOISE, 90, 165, 77), 0.8, true);
const blastR = new THREE.CanvasTexture(noiseCanvas(NOISE, 205, 255, 78)); blastR.wrapS = blastR.wrapT = THREE.RepeatWrapping; blastR.anisotropy = ANISO;
[blastN, blastR].forEach(t => t.repeat.set(BLAST_REP, BLAST_REP));
/* diamond cut: where the surface turns from a face into its edge chamfer, the metal is polished, so those
   bands take a crisp highlight. Found from the object-space normal, so it needs no extra geometry. */
function diamondCut(m, axis) {
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObjN;')
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nvObjN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vObjN;')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        { vec3 on = normalize(vObjN); float a = abs(on.${axis}); float cut = smoothstep(.08, .32, a) * smoothstep(.04, .26, 1. - a);
          roughnessFactor = mix(roughnessFactor, .07, cut); }`);
  };
  m.customProgramCacheKey = () => 'diamond-' + axis;
  return m;
}
const aluParams = { color: 0xc4c7cd, metalness: 1, roughness: 0.36, roughnessMap: blastR, normalMap: blastN, normalScale: new THREE.Vector2(0.14, 0.14), envMapIntensity: 1 };
const alu = diamondCut(new THREE.MeshPhysicalMaterial(aluParams), 'y');
const aluLid = diamondCut(new THREE.MeshPhysicalMaterial(aluParams), 'z');
const black = new THREE.MeshPhysicalMaterial({ color: 0x020203, metalness: 0, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.1 });   // black glass
const wellMat = new THREE.MeshStandardMaterial({ color: 0x060709, metalness: 0.2, roughness: 0.75 });
const hingeMat = new THREE.MeshPhysicalMaterial({ color: 0x15161a, metalness: 0.3, roughness: 0.45, clearcoat: 0.3 });
const portMat = new THREE.MeshStandardMaterial({ color: 0x030304, metalness: 0.2, roughness: 0.7 });
const footMat = new THREE.MeshStandardMaterial({ color: 0x1a1b1e, metalness: 0, roughness: 0.85 });

/* smooth normals across bevels and rounded corners, keep the big flat faces flat (no shading drift across them) */
function smoothBevel(g, axis) {
  const p = g.attributes.position, n = g.attributes.normal, cnt = p.count, fn = new Float32Array(cnt * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ai = axis === 'y' ? 1 : 2;
  for (let i = 0; i < cnt; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a); b.cross(c);
    const l = b.length() || 1; for (let k = 0; k < 3; k++) { fn[(i + k) * 3] = b.x / l; fn[(i + k) * 3 + 1] = b.y / l; fn[(i + k) * 3 + 2] = b.z / l; }
  }
  const groups = new Map();
  for (let i = 0; i < cnt; i++) { const k = Math.round(p.getX(i) * 2e4) + ',' + Math.round(p.getY(i) * 2e4) + ',' + Math.round(p.getZ(i) * 2e4); let gr = groups.get(k); if (!gr) groups.set(k, gr = []); gr.push(i); }
  const lim = Math.cos(THREE.MathUtils.degToRad(42));
  for (const ids of groups.values()) for (const i of ids) {
    const fx = fn[i * 3], fy = fn[i * 3 + 1], fz = fn[i * 3 + 2];
    let sx = fx, sy = fy, sz = fz;
    if (Math.abs(fn[i * 3 + ai]) < 0.999) {
      sx = sy = sz = 0;
      for (const j of ids) { if (fx * fn[j * 3] + fy * fn[j * 3 + 1] + fz * fn[j * 3 + 2] > lim) { sx += fn[j * 3]; sy += fn[j * 3 + 1]; sz += fn[j * 3 + 2]; } }
    }
    const l = Math.hypot(sx, sy, sz) || 1; n.setXYZ(i, sx / l, sy / l, sz / l);
  }
  n.needsUpdate = true; return g;
}
// a rounded rectangle centred on the origin; optional thumb scoop centred on the y = -d/2 edge
function rrShape(w, d, r, notch) {
  const s = new THREE.Shape(), x0 = -w / 2, y0 = -d / 2, x1 = w / 2, y1 = d / 2;
  s.moveTo(x0 + r, y0);
  if (notch) notchPath(s, notch, y0);
  s.lineTo(x1 - r, y0); s.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(x1, y1 - r); s.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  s.lineTo(x0 + r, y1); s.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(x0, y0 + r); s.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return s;
}
function notchPath(s, [nw, nd], y0) {
  s.lineTo(-nw / 2 - nd * 2, y0);
  s.bezierCurveTo(-nw / 2 - nd * 0.6, y0, -nw / 2 - nd * 0.2, y0 + nd, -nw / 2 + nd * 1.2, y0 + nd);
  s.lineTo(nw / 2 - nd * 1.2, y0 + nd);
  s.bezierCurveTo(nw / 2 + nd * 0.2, y0 + nd, nw / 2 + nd * 0.6, y0, nw / 2 + nd * 2, y0);
}
function slab(shape, thick, bev, segs, axis) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: thick - 2 * bev, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: 0, bevelSegments: segs, curveSegments: 20 });
  g.translate(0, 0, bev);                       // z from 0 to thick
  if (axis === 'y') g.rotateX(-Math.PI / 2);    // lay it flat: shape y becomes world -z, thickness becomes +y
  return smoothBevel(g, axis);
}

const BASE_W = 3.2, BASE_D = 2.264, BASE_H = 0.1, TOP = BASE_H, CORNER = 0.1, BEV = 0.013;
const SCOOP = [0.62, 0.05], SCOOP_CUT = 0.03;   // thumb scoop: width, depth into the deck, and how far it dips
const base = new THREE.Mesh(slab(rrShape(BASE_W - 2 * BEV, BASE_D - 2 * BEV, CORNER - BEV, SCOOP), BASE_H, BEV, 4, 'y'), alu);
laptop.add(base);
{ // the floor of the scoop: fills the cut up to just below the deck
  const s = new THREE.Shape(), y0 = -BASE_D / 2, [nw, nd] = SCOOP;
  s.moveTo(-nw / 2 - nd * 2 - 0.01, y0); notchPath(s, [nw, nd + 0.006], y0); s.lineTo(nw / 2 + nd * 2 + 0.01, y0); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: BASE_H - SCOOP_CUT, bevelEnabled: false, curveSegments: 16 });
  g.rotateX(-Math.PI / 2);
  laptop.add(new THREE.Mesh(g, alu));
}
// four tapered rubber feet underneath
[[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sz]) => {
  const f = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.06, 0.022, 32), footMat);
  f.position.set(sx * (BASE_W / 2 - 0.26), -0.011, sz * (BASE_D / 2 - 0.22)); laptop.add(f);
});
// side ports as dark recesses: left MagSafe, two USB-C, headphone; right SD, HDMI, USB-C (z runs back to front)
[[-1, -0.78, 0.2, 0.028], [-1, -0.45, 0.095, 0.032], [-1, -0.24, 0.095, 0.032], [-1, 0.66, 0.038, 0.038],
 [1, 0.6, 0.27, 0.02], [1, -0.05, 0.16, 0.044], [1, -0.4, 0.095, 0.032]].forEach(([sd, z, w, h]) => {
  const g = new RoundedBoxGeometry(0.01, h, w, 3, Math.min(w, h) * 0.45);
  const m = new THREE.Mesh(g, portMat);
  m.position.set(sd * (BASE_W / 2 - 0.0035), BASE_H * 0.5, z); laptop.add(m);
});

/* keyboard: one texture for every keycap (legend map, soft backlight map and a dished normal map), planar-mapped
   onto merged caps. Key pitch about 19 mm, function row full height, as on the 14-inch Pro. */
const KU = 0.19, KW = 14.5 * KU, KROWS = 6, KD = KROWS * KU, KGAP = 0.17, KZ0 = -BASE_D / 2 + 0.115;
const KEY_ROWS = [
  { h: 1, keys: [['esc', 1.5], ...Array.from({ length: 12 }, (_, i) => ['F' + (i + 1), 1]), ['touchid', 1]] },
  { h: 1, keys: [['~|`', 1], ['!|1', 1], ['@|2', 1], ['#|3', 1], ['$|4', 1], ['%|5', 1], ['^|6', 1], ['&|7', 1], ['*|8', 1], ['(|9', 1], [')|0', 1], ['_|-', 1], ['+|=', 1], ['delete', 1.5]] },
  { h: 1, keys: [['tab', 1.5], ...'QWERTYUIOP'.split('').map(c => [c, 1]), ['{|[', 1], ['}|]', 1], ['||\\', 1]] },
  { h: 1, keys: [['caps lock', 1.8], ...'ASDFGHJKL'.split('').map(c => [c, 1]), [':|;', 1], ['"|\'', 1], ['return', 1.7]] },
  { h: 1, keys: [['shift', 2.3], ...'ZXCVBNM'.split('').map(c => [c, 1]), ['<|,', 1], ['>|.', 1], ['?|/', 1], ['shift ', 2.2]] },
  { h: 1, keys: [['fn', 1], ['control', 1], ['option', 1], ['command', 1.25], ['space', 5], ['command ', 1.25], ['option ', 1], ['arrows', 3]] },
];
const KEYS = [];   // {label, x0, z0, w, d} in key units, origin top-left of the keyboard
{
  let z = 0;
  KEY_ROWS.forEach(row => {
    let x = 0;
    row.keys.forEach(([label, w]) => {
      if (label === 'arrows') {   // left and right are half height; up and down share the middle column
        KEYS.push({ label: 'left', x0: x, z0: z + 0.5, w: 1, d: 0.5 });
        KEYS.push({ label: 'up', x0: x + 1, z0: z, w: 1, d: 0.5 });
        KEYS.push({ label: 'down', x0: x + 1, z0: z + 0.5, w: 1, d: 0.5 });
        KEYS.push({ label: 'right', x0: x + 2, z0: z + 0.5, w: 1, d: 0.5 });
      } else KEYS.push({ label, x0: x, z0: z, w, d: row.h });
      x += w;
    });
    z += row.h;
  });
}
function drawKeyboard(c, glowOnly, s) {
  const W = c.canvas.width, H = c.canvas.height;
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  const g = KGAP * s;
  KEYS.forEach(k => {
    const x = k.x0 * s + g / 2, y = k.z0 * s + g / 2, w = k.w * s - g, h = k.d * s - g;
    if (!glowOnly) {
      const gr = c.createLinearGradient(0, y, 0, y + h); gr.addColorStop(0, '#0d0e10'); gr.addColorStop(1, '#08090b');
      c.fillStyle = gr; roundRect(c, x, y, w, h, s * 0.09); c.fill();
    }
    const ink = glowOnly ? '#ffffff' : '#b4b7be';   // laser-etched legends: a light grey, lit from below by the backlight
    c.fillStyle = ink; c.strokeStyle = ink; c.textBaseline = 'middle';
    if (glowOnly) { c.shadowColor = 'rgba(170,200,255,.85)'; c.shadowBlur = s * 0.05; }
    const L = k.label.trim(), big = s * 0.36, small = s * 0.17, pad = s * 0.12;
    const word = (t, ax) => { c.font = `500 ${small}px ${FONT}`; c.textAlign = ax; c.fillText(t, ax === 'left' ? x + pad : ax === 'right' ? x + w - pad : x + w / 2, y + h - pad * 1.1); };
    const tri = (cx, cy, r, ang) => { c.beginPath(); for (let i = 0; i < 3; i++) { const a = ang + i * TAU / 3; c.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); } c.closePath(); c.fill(); };
    if (L === 'space') return;
    if (L === 'touchid') {   // the sensor: a few fingerprint rings
      c.lineWidth = s * 0.018; for (let r = 1; r <= 3; r++) { c.beginPath(); c.arc(x + w / 2, y + h / 2, r * s * 0.05, Math.PI * 0.15, Math.PI * 1.85); c.stroke(); }
      return;
    }
    if (L.length === 1) { c.font = `450 ${big}px ${FONT}`; c.textAlign = 'center'; c.fillText(L, x + w / 2, y + h / 2 + s * 0.02); return; }
    if (L.includes('|')) {
      const [top, bot] = L.split('|');
      c.font = `450 ${s * 0.25}px ${FONT}`; c.textAlign = 'center';
      c.fillText(top, x + w / 2, y + h * 0.3); c.fillText(bot, x + w / 2, y + h * 0.7); return;
    }
    if (/^F\d+$/.test(L) || L === 'esc') { c.font = `500 ${s * 0.17}px ${FONT}`; c.textAlign = 'center'; c.fillText(L, x + w / 2, y + h / 2 + s * 0.01); return; }
    if (L === 'left') return tri(x + w / 2, y + h / 2, s * 0.08, Math.PI);
    if (L === 'right') return tri(x + w / 2, y + h / 2, s * 0.08, 0);
    if (L === 'up') return tri(x + w / 2, y + h / 2, s * 0.08, -Math.PI / 2);
    if (L === 'down') return tri(x + w / 2, y + h / 2, s * 0.08, Math.PI / 2);
    const right = ['delete', 'return'].includes(L) || k.label.endsWith(' ');
    word(L, right ? 'right' : 'left');
  });
}
const KS = SMALL ? 132 : 200;   // texture pixels per key unit
function keyTex(glowOnly) {
  const c = document.createElement('canvas'); c.width = Math.round(14.5 * KS); c.height = Math.round(KROWS * KS);
  const x = c.getContext('2d'); drawKeyboard(x, glowOnly, KS);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}
const keyMap = keyTex(false), keyGlow = keyTex(true);
// dished caps: each cap top dips slightly toward its centre (a height map turned into normals)
const keyDish = (() => {
  const s = KS / 2, c = document.createElement('canvas'); c.width = Math.round(14.5 * s); c.height = Math.round(KROWS * s);
  const x = c.getContext('2d'); x.fillStyle = '#808080'; x.fillRect(0, 0, c.width, c.height);
  const g = KGAP * s;
  KEYS.forEach(k => {
    const X = k.x0 * s + g / 2, Y = k.z0 * s + g / 2, w = k.w * s - g, h = k.d * s - g;
    x.save(); roundRect(x, X, Y, w, h, s * 0.09); x.clip();
    x.translate(X + w / 2, Y + h / 2); x.scale(w / 2, h / 2);
    const gr = x.createRadialGradient(0, 0, 0, 0, 0, 1.3); gr.addColorStop(0, '#5a5a5a'); gr.addColorStop(0.7, '#7a7a7a'); gr.addColorStop(1, '#8a8a8a');
    x.fillStyle = gr; x.fillRect(-1.2, -1.2, 2.4, 2.4); x.restore();
  });
  return normalFromHeight(c, 2.2, false);
})();
const keyMat = new THREE.MeshPhysicalMaterial({ map: keyMap, emissiveMap: keyGlow, emissive: 0xaecbff, emissiveIntensity: 0.6, metalness: 0, roughness: 0.62,
  normalMap: keyDish, normalScale: new THREE.Vector2(0.6, 0.6), specularIntensity: 0.4, envMapIntensity: 0.16 });
const keyboard = { mesh: null };
{
  const P = [], Nn = [], UV = [], I = [];
  const KX0 = -KW / 2, capH = 0.02;
  KEYS.forEach(k => {
    const w = (k.w - KGAP) * KU, d = (k.d - KGAP) * KU;
    const g = new RoundedBoxGeometry(w, capH, d, 2, Math.min(0.012, d * 0.2));
    const cx = KX0 + (k.x0 + k.w / 2) * KU, cz = KZ0 + (k.z0 + k.d / 2) * KU;
    const p = g.attributes.position, n = g.attributes.normal, off = P.length / 3;
    for (let v = 0; v < p.count; v++) {
      const X = p.getX(v) + cx, Y = p.getY(v) + TOP + 0.004 + capH / 2, Z = p.getZ(v) + cz;
      P.push(X, Y, Z); Nn.push(n.getX(v), n.getY(v), n.getZ(v));
      UV.push((X - KX0) / KW, 1 - (Z - KZ0) / KD);
    }
    const idx = g.index;
    if (idx) for (let q = 0; q < idx.count; q++) I.push(idx.getX(q) + off);
    else for (let q = 0; q < p.count; q++) I.push(q + off);
    g.dispose();
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setIndex(I);
  keyboard.mesh = new THREE.Mesh(g, keyMat);
  laptop.add(keyboard.mesh);
  // the black well the keys sit in
  const well = new THREE.Mesh(new RoundedBoxGeometry(KW + 0.05, 0.004, KD + 0.05, 2, 0.002), wellMat);
  well.position.set(0, TOP + 0.001, KZ0 + KD / 2);
  laptop.add(well);
  // speaker grilles either side: rows of fine holes (colour plus a normal map, so each hole has a lit rim)
  const GW = 0.13, GPX = SMALL ? 64 : 96, GPY = Math.round(GPX * KD / GW);
  const hc = document.createElement('canvas'); hc.width = GPX; hc.height = GPY; const hx = hc.getContext('2d');
  const cc = document.createElement('canvas'); cc.width = GPX; cc.height = GPY; const cx = cc.getContext('2d');
  hx.fillStyle = '#fff'; hx.fillRect(0, 0, GPX, GPY); cx.fillStyle = '#fff'; cx.fillRect(0, 0, GPX, GPY);
  const pitch = GPX / 10, rad = pitch * 0.26;
  for (let row = 0, yy = pitch * 0.6; yy < GPY - pitch * 0.4; yy += pitch * 0.866, row++) for (let xx = pitch * (0.6 + (row % 2) * 0.5); xx < GPX - pitch * 0.4; xx += pitch) {
    hx.fillStyle = '#000'; hx.beginPath(); hx.arc(xx, yy, rad, 0, TAU); hx.fill();
    cx.fillStyle = '#0a0a0c'; cx.beginPath(); cx.arc(xx, yy, rad * 0.8, 0, TAU); cx.fill();
  }
  const gt = new THREE.CanvasTexture(cc); gt.colorSpace = THREE.SRGBColorSpace; gt.anisotropy = ANISO;
  const gm = new THREE.MeshStandardMaterial({ color: 0xc4c7cd, map: gt, normalMap: normalFromHeight(hc, 3, false), metalness: 1, roughness: 0.38,  });
  [-1, 1].forEach(sd => {
    const sp = new THREE.Mesh(new THREE.PlaneGeometry(GW, KD), gm);
    sp.rotation.x = -Math.PI / 2; sp.position.set(sd * (KW / 2 + 0.115), TOP + 0.0006, KZ0 + KD / 2);
    laptop.add(sp);
  });
  // a large glass trackpad with a hairline gap around it
  const PW = 1.33, PD = 0.8, PZ = KZ0 + KD + 0.1 + PD / 2;
  const gap = new THREE.Mesh(new THREE.PlaneGeometry(PW + 0.012, PD + 0.012), wellMat);
  gap.rotation.x = -Math.PI / 2; gap.position.set(0, TOP + 0.0004, PZ); laptop.add(gap);
  const pad = new THREE.Mesh(new RoundedBoxGeometry(PW, 0.004, PD, 3, 0.0019), new THREE.MeshPhysicalMaterial({ color: 0xb6b9bf, metalness: 0.5, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1 }));
  pad.position.set(0, TOP - 0.0012, PZ);
  laptop.add(pad);
  // the dark hinge cover along the back
  const hb = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, BASE_W - 0.62, 32), hingeMat);
  hb.rotation.z = Math.PI / 2; hb.position.set(0, TOP + 0.004, -BASE_D / 2 + 0.05);
  laptop.add(hb);
}
const hinge = new THREE.Group();
hinge.position.set(0, TOP + 0.03, -BASE_D / 2 + 0.05);
hinge.rotation.x = -THREE.MathUtils.degToRad(12);
laptop.add(hinge);
const LID_H = 2.25, LID_T = 0.062, LID_BEV = 0.012;
const lidG = slab(rrShape(BASE_W - 2 * LID_BEV, LID_H - 2 * LID_BEV, CORNER - LID_BEV), LID_T, LID_BEV, 4, 'z');
lidG.translate(0, 0, -LID_T / 2);
const lid = new THREE.Mesh(lidG, aluLid);
lid.position.set(0, LID_H / 2, 0);
hinge.add(lid);
function rrFlat(w, h, r) { return new THREE.ShapeGeometry(rrShape(w, h, r), 12); }
// a thin black gasket, then the black glass front that runs almost to the edge
const gasket = new THREE.Mesh(rrFlat(BASE_W - 0.03, LID_H - 0.03, CORNER - 0.016), new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.8 }));
gasket.position.set(0, LID_H / 2, LID_T / 2 + 0.0004); hinge.add(gasket);
const bezel = new THREE.Mesh(rrFlat(BASE_W - 0.05, LID_H - 0.05, CORNER - 0.026), black);
bezel.position.set(0, LID_H / 2, LID_T / 2 + 0.0008);
hinge.add(bezel);
/* screen texture: the forgetful chat */
const SW = 1280, SH = 832, MENU = 30;   // the 14-inch panel's shape (about 1.54 to 1)
const sc = document.createElement('canvas'); sc.width = SW; sc.height = SH;
const sx = sc.getContext('2d');
const screenTex = new THREE.CanvasTexture(sc);
screenTex.colorSpace = THREE.SRGBColorSpace;
screenTex.anisotropy = 8;
const CHAT = [
  { who: 'you', t: 'Write a post about our weekend special.' },
  { who: 'ai', t: 'Sure. What is your business called?' },
  { who: 'you', t: 'We did this yesterday.' },
  { who: 'ai', t: 'I have no memory of yesterday.' },
];
function drawScreen(c, shown, textOnly) {
  if (!textOnly) {
    const g = c.createLinearGradient(0, 0, 0, SH);
    g.addColorStop(0, '#0d0f18'); g.addColorStop(1, '#08090f');
    c.fillStyle = g; c.fillRect(0, 0, SW, SH);
    c.fillStyle = '#121318'; c.fillRect(0, 0, SW, MENU);                                   // menu bar
    c.fillStyle = '#000'; roundRect(c, SW / 2 - 92, -20, 184, MENU + 20, 14); c.fill();         // the notch
    c.fillStyle = '#0e1626'; c.beginPath(); c.arc(SW / 2, MENU / 2 - 1, 4, 0, TAU); c.fill();
    c.fillStyle = 'rgba(255,255,255,.035)'; c.fillRect(0, MENU, SW, 56);
    ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => { c.beginPath(); c.arc(36 + i * 26, MENU + 28, 7.5, 0, TAU); c.fillStyle = col; c.fill(); });
    c.font = `500 21px ${FONT}`; c.fillStyle = '#737889'; c.textAlign = 'center'; c.fillText('New chat', SW / 2, MENU + 35); c.textAlign = 'left';
  } else { c.clearRect(0, 0, SW, SH); }
  c.font = `450 34px ${FONT}`;
  let y = 116 + MENU - 6;
  CHAT.forEach((m, i) => {
    const k = clamp(shown - i);
    if (k <= 0) return;
    const text = m.t.slice(0, Math.ceil(m.t.length * k));
    const w = Math.min(860, c.measureText(m.t).width + 74), h = 80;
    const x = m.who === 'you' ? SW - 72 - w : 72;
    c.globalAlpha = Math.min(1, k * 3);
    if (!textOnly) {
      c.fillStyle = m.who === 'you' ? '#262b45' : '#12141d';
      roundRect(c, x, y, w, h, 26); c.fill();
      if (m.who === 'ai') { c.strokeStyle = i === 3 ? 'rgba(255,90,140,.5)' : 'rgba(54,224,255,.32)'; c.lineWidth = 2; c.stroke(); }
    }
    c.fillStyle = m.who === 'ai' && i === 3 ? '#ff7aa8' : '#eceef4';
    c.fillText(text, x + 37, y + 52);
    c.globalAlpha = 1;
    y += h + 40;
  });
  if (!textOnly) {
    c.fillStyle = 'rgba(255,255,255,.06)'; roundRect(c, 72, SH - 118, SW - 144, 64, 32); c.fill();
    c.fillStyle = '#555a6a'; c.font = `400 25px ${FONT}`; c.fillText('Message', 108, SH - 78);
    screenTex.needsUpdate = true;
  }
}
drawScreen(sx, 0);

/* the screen dissolves into light: a noise edge sweeps across it, glowing in the brand gradient */
const screenMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  uniforms: { map: { value: screenTex }, uDissolve: { value: 0 }, uBright: { value: 1.05 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
  fragmentShader: `
    uniform sampler2D map; uniform float uDissolve, uBright; varying vec2 vUv;
    ${GLSL_GRAD}
    float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
    float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
      return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
    void main(){
      vec4 c = texture2D(map, vUv);
      // an iris that opens from the centre: the screen becomes a doorway
      float r = length((vUv - .5) * vec2(1.54, 1.)) + (n2(vUv * vec2(30., 19.)) - .5) * .05;
      float R = uDissolve * 1.05;
      float keep = smoothstep(R, R + .012, r);
      float edge = exp(-pow((r - R) * 70., 2.)) * step(.001, uDissolve) * (1. - smoothstep(.75, 1., uDissolve));
      vec3 col = c.rgb * uBright * keep + grad(vUv.x) * edge * 1.8;
      gl_FragColor = vec4(col, max(keep, edge));
    }`,
});
const SCR_W = 3.09, SCR_H = SCR_W * SH / SW;
const screen = new THREE.Mesh(new THREE.PlaneGeometry(SCR_W, SCR_H), screenMat);
screen.position.set(0, LID_H - 0.045 - SCR_H / 2, LID_T / 2 + 0.0016);
screen.renderOrder = 2;
hinge.add(screen);
/* display glass: a black, glossy layer added on top of the chat, so the studio light reflects across it
   (fresnel included) while the picture shows through */
const GLASS = 0.1;
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x000000, metalness: 0, roughness: 0.22, specularIntensity: 1, envMapIntensity: 1,
  transparent: true, opacity: GLASS, blending: THREE.AdditiveBlending, depthWrite: false });
// glass reflects the room, not the little lights around it (those made hot spots on the display)
glassMat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular = vec3(0.); reflectedLight.directDiffuse = vec3(0.);'); };
glassMat.customProgramCacheKey = () => 'display-glass';
const glass = new THREE.Mesh(new THREE.PlaneGeometry(SCR_W, SCR_H), glassMat);
glass.position.copy(screen.position); glass.position.z += 0.0008; glass.renderOrder = 3;
hinge.add(glass);
/* portal: punches the lid out behind the screen so, once the chat dissolves, you see through into the brain */
const portal = new THREE.Mesh(new THREE.PlaneGeometry(SCR_W, SCR_H), new THREE.ShaderMaterial({
  depthFunc: THREE.AlwaysDepth, depthWrite: true,
  uniforms: { uBg: { value: new THREE.Color(BG) } },
  vertexShader: `void main(){ vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.); p.z = p.w * .99999; gl_Position = p; }`,
  fragmentShader: `uniform vec3 uBg; void main(){ gl_FragColor = vec4(uBg, 1.); }`,
}));
portal.position.copy(screen.position); portal.renderOrder = 50;
hinge.add(portal);

const glow = new THREE.PointLight(0x6fa8ff, 0, 7, 1.6);
laptop.add(glow);
/* studio rig: the HDRI is the big soft key; a hard key from above right, a kicker from behind left that draws
   crisp lines along the lid's top edge and the chamfers, and a faint brand-tinted rim and fill */
const keyLight = new THREE.DirectionalLight(0xfff8f0, 1.3); keyLight.position.set(3, 6, 5); scene.add(keyLight);
const kicker = new THREE.DirectionalLight(0xe6edff, 2.6); kicker.position.set(-3, 3.2, -5); scene.add(kicker);
const RIM_I = 5, FILL_I = 2;
const rim = new THREE.PointLight(0x8a5cff, RIM_I, 12, 1.8); rim.position.set(-3.4, 2.4, -2.2); scene.add(rim);
const fill = new THREE.PointLight(0x36c8ff, FILL_I, 10, 1.8); fill.position.set(3.6, 0.8, 1.4); scene.add(fill);

/* floating: the laptop hovers; below it a soft contact shadow inside a faint pool of screen light */
const HOVER = 0.42;
laptop.position.y = HOVER;
// contact shadow: the laptop's own rounded footprint, blurred, inside a faint pool of screen light
const SHW = 5.0, SHD = 4.0;
const shCan = document.createElement('canvas'); shCan.width = 512; shCan.height = 410;
{ const c = shCan.getContext('2d'), W = 512, H = 410;
  const g = c.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W / 2);
  g.addColorStop(0, 'rgba(40,44,100,.10)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  const fw = BASE_W / SHW * W, fd = BASE_D / SHD * H;
  c.filter = 'blur(22px)'; c.fillStyle = 'rgba(0,0,0,.75)'; roundRect(c, (W - fw * 1.02) / 2, (H - fd * 1.02) / 2, fw * 1.02, fd * 1.02, 22); c.fill();
  c.filter = 'blur(9px)'; c.fillStyle = 'rgba(0,0,0,.7)'; roundRect(c, (W - fw * 0.9) / 2, (H - fd * 0.88) / 2, fw * 0.9, fd * 0.88, 14); c.fill();
  c.filter = 'none'; }
const shTex = new THREE.CanvasTexture(shCan);
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false }));
shadow.rotation.x = -Math.PI / 2; shadow.position.set(0, -0.05, 0); shadow.scale.set(SHW, SHD, 1); shadow.renderOrder = 1;
scene.add(shadow);

/* geometry facts, derived not hardcoded */
laptop.updateMatrixWorld(true);
const SCREEN_M = screen.matrixWorld.clone();   // the resting screen, for the words' start points
const S = new THREE.Vector3(); screen.getWorldPosition(S);
const N = new THREE.Vector3(0, 0, 1).applyQuaternion(screen.getWorldQuaternion(new THREE.Quaternion())).normalize();
// the screen's light on the keys comes from the bottom edge of the panel, just behind the glass, so it lights
// the keyboard without painting a hot spot on the display
glow.position.copy(S).addScaledVector(N, -0.03).addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(screen.getWorldQuaternion(new THREE.Quaternion())), -1.12);

/* ---------- brain ---------- */
const BRAIN_D = 13;
const B = S.clone().addScaledVector(N, -BRAIN_D);
const brainGroup = new THREE.Group();
brainGroup.position.copy(B); brainGroup.scale.setScalar(1.7);
brainGroup.rotation.y = -Math.PI / 2;        // profile view first: the shape everyone recognises
scene.add(brainGroup);

/* cortex shading: dark tissue, ambient occlusion deep in the sulci, a soft subsurface glow on the gyri,
   and electrical impulses that run along the grooves and branch where they branch */
const GLSL_NOISE = `
  float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z); }`;
const shellMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: true,
  uniforms: { uTime: U.uTime, uOpacity: { value: 0 }, uWave: { value: 0 } },
  vertexShader: `
    attribute float aFold, aDeep; varying vec3 vN, vV, vL; varying float vF, vD;
    void main(){
      vec4 mv = modelViewMatrix * vec4(position,1.);
      vN = normalize(normalMatrix * normal); vV = -mv.xyz; vL = position; vF = aFold; vD = aDeep;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    uniform float uTime, uOpacity, uWave; varying vec3 vN, vV, vL; varying float vF, vD;
    ${GLSL_GRAD}
    ${GLSL_NOISE}
    void main(){
      vec3 Nn = normalize(vN), V = normalize(vV);
      float ndv = clamp(dot(Nn, V), 0., 1.);
      float fres = pow(1. - ndv, 2.2);
      vec3 g = grad(.5 - vL.z * .44 + vL.y * .1);
      float ao = mix(.06, 1., smoothstep(.04, .7, vF));                 // deep grooves go dark
      float crown = smoothstep(.45, .95, vF);
      vec3 Ld = normalize(vec3(-.35, .75, .55));
      float wrap = clamp((dot(Nn, Ld) + .45) / 1.45, 0., 1.);          // soft, tissue-like light
      float spec = pow(clamp(dot(reflect(-Ld, Nn), V), 0., 1.), 24.) * crown;
      vec3 col = g * (.03 + .22 * wrap * wrap) * ao;
      col += g * fres * (.25 + .85 * crown) * ao;                        // subsurface rim on the ridges
      col += vec3(.75, .8, 1.) * spec * .16;
      // impulses: a moving field, kept only inside the grooves, so light runs along the folds and forks with them
      float groove = (1. - smoothstep(.0, .2, vF)) * (1. - smoothstep(.15, .5, vD));
      float n = vn(vL * 3.4 + vec3(.0, uTime * .25, -uTime * .6)) * .62 + vn(vL * 8.5 - vec3(uTime * .45, .0, .0)) * .38;
      float spark = smoothstep(.6, .74, n) * groove;
      col += g * spark * (2.2 + 3. * uWave) + vec3(1.) * spark * spark * .5;
      float a = uOpacity * mix(.8, 1., smoothstep(.0, .6, fres + spark));   // a touch translucent face-on
      gl_FragColor = vec4(col, a);
    }`,
});
const SURF = [];   // surface samples (local), used as landing spots for the chat's words
const gyrus = (phi, sharp) => Math.pow(0.5 + 0.5 * Math.cos(phi), sharp);   // broad rounded crowns, narrow deep grooves
/* hemisphere: an ellipsoid shaped into frontal, parietal, occipital and temporal lobes, folded by stripe fields
   that follow the real anatomy: gyri parallel to the central sulcus above the lateral fissure, parallel to the
   lateral fissure in the temporal lobe, front to back along the top midline, with short cross sulci that branch. */
function buildHemi(side, ws, hs) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  const P = g.attributes.position, fold = new Float32Array(P.count);
  const deepA = new Float32Array(P.count);
  const K = SMALL ? 32 : 38, sharp = SMALL ? 0.45 : 0.36;
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const lat = x * side;
    let px = x * (lat > 0 ? 0.6 : 0.41), py = y * (y > 0 ? 0.76 : 0.5), pz = z * (z > 0 ? 1.06 : 1.14);
    py -= 0.1 * Math.max(0, z) ** 2;                                         // forehead slopes down
    py += 0.05 * Math.max(0, -z) * Math.max(0, y);                            // crown sits back
    py -= 0.06 * Math.max(0, -z - 0.6) * 2;                                   // occipital pole tucks down
    const tl = Math.exp(-(((py + 0.3) / 0.2) ** 2)) * Math.exp(-(((pz - 0.12) / 0.48) ** 2)) * Math.max(0, lat);
    px += side * tl * 0.13; py -= tl * 0.15;                                 // temporal lobe
    const wx = px + side * 0.4;
    const W1 = fbm3(wx * 2.2 + 7, py * 2.2, pz * 2.2) - 0.5, W2 = fbm3(wx * 4.6 + 3, py * 4.6 + 1, pz * 4.6) - 0.5;
    const sylY = -0.08 - 0.3 * pz;                                            // lateral (Sylvian) fissure line
    const above = sstep(-0.05, 0.05, py - sylY);
    const zc = 0.16 - 0.24 * clamp((py - sylY) / 0.85);                       // central sulcus, slanting forward
    const away = clamp(Math.abs(pz - zc) / 0.5);
    const hA = gyrus(K * (pz - zc) + Math.PI + (W1 * 6.5 + W2 * 2.6) * (0.2 + 0.8 * Math.sqrt(away)), sharp);   // pre/postcentral and beyond
    const hT = gyrus(K * 1.1 * (py - sylY) + Math.PI + W1 * 4.5 + W2 * 2, sharp);                    // temporal gyri
    const mid = clamp(side * px + 0.41);                                      // 0 at the midline
    const wM = sstep(0.42, 0.62, py) * sstep(0.05, 0.3, pz) * (1 - sstep(0.25, 0.45, mid));
    const hM = gyrus(K * 1.1 * mid + W1 * 4 + W2 * 1.5 + Math.PI * 0.2, sharp);          // superior frontal gyri along the midline
    // frontal gyri run front to back, the strip either side of the central sulcus runs top to bottom,
    // parietal and occipital gyri meander
    const hF = gyrus(K * 1.05 * (py - 0.15 * pz) + Math.PI * 0.5 + W1 * 6 + W2 * 2.4, sharp);
    const hP = gyrus(K * 0.85 * (py * 0.7 - pz * 0.7) + W1 * 9 + W2 * 3.5, sharp);
    const wC = 1 - sstep(0.17, 0.3, Math.abs(pz - zc));
    const hUp = lerp(pz > zc ? hF : hP, hA, wC);
    let h = lerp(lerp(hT, hUp, above), hM, wM);
    const hX = gyrus(K * 0.9 * (py - sylY) + W1 * 5 + W2 * 3 + 1.3, sharp);           // short cross sulci, where they branch
    const mask = sstep(0.5, 0.64, fbm3(wx * 5 + 11, py * 5, pz * 5)) * above;
    h = Math.min(h, lerp(1, hX, mask));
    const syl = Math.exp(-(((py - sylY) / 0.04) ** 2)) * Math.max(0, lat) * sstep(0.66, 0.25, pz) * sstep(-0.7, -0.25, pz);
    const cen = Math.exp(-(((pz - zc) / 0.03) ** 2)) * above * sstep(-0.3, 0.1, py - sylY);
    const deep = Math.max(syl, cen * 0.6);
    const r = 1 + 0.04 * (h - 0.72) - deep * 0.06;
    P.setXYZ(i, side * 0.4 + px * r, py * r + 0.1, pz * r);
    fold[i] = h * (1 - deep * 0.9); deepA[i] = deep;
  }
  g.setAttribute('aFold', new THREE.BufferAttribute(fold, 1));
  g.setAttribute('aDeep', new THREE.BufferAttribute(deepA, 1));
  g.computeVertexNormals();
  return g;
}
function buildCerebellum(ws, hs) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  const P = g.attributes.position, fold = new Float32Array(P.count);
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    let px = x * 0.6, py = y * 0.27, pz = z * 0.36;
    px *= 1 - 0.12 * Math.exp(-((x / 0.18) ** 2));
    const h = Math.pow(Math.abs(Math.sin(py * 74 + fbm3(px * 3, py * 3, pz * 3) * 3 + px * px * 9)), 0.4);   // fine folia
    const r = 1 + 0.028 * (h - 0.7);
    P.setXYZ(i, px * r, py * r - 0.34, pz * r - 0.7);
    fold[i] = h;
  }
  g.setAttribute('aFold', new THREE.BufferAttribute(fold, 1));
  g.setAttribute('aDeep', new THREE.BufferAttribute(new Float32Array(P.count), 1));
  g.computeVertexNormals();
  return g;
}
{
  const ws = SMALL ? 190 : 330, hs = SMALL ? 130 : 230;
  [-1, 1].forEach(side => {
    const g = buildHemi(side, ws, hs);
    const m = new THREE.Mesh(g, shellMat); m.renderOrder = 4; brainGroup.add(m);
    const P = g.attributes.position, Nr = g.attributes.normal;
    const rs = rngFor(side + 3);
    for (let n = 0; n < 6000; n++) { const i = Math.floor(rs() * P.count); SURF.push([P.getX(i) + Nr.getX(i) * 0.012, P.getY(i) + Nr.getY(i) * 0.012, P.getZ(i) + Nr.getZ(i) * 0.012]); }
  });
  const cb = new THREE.Mesh(buildCerebellum(SMALL ? 90 : 140, SMALL ? 60 : 90), shellMat); cb.renderOrder = 4; brainGroup.add(cb);
  const stemG = new THREE.CylinderGeometry(0.12, 0.085, 0.62, 24, 1, true);
  stemG.setAttribute('aFold', new THREE.BufferAttribute(new Float32Array(stemG.attributes.position.count).fill(0.75), 1));
  stemG.setAttribute('aDeep', new THREE.BufferAttribute(new Float32Array(stemG.attributes.position.count), 1));
  const stem = new THREE.Mesh(stemG, shellMat); stem.position.set(0, -0.55, -0.3); stem.rotation.x = 0.32; stem.scale.set(1, 0.7, 1); stem.renderOrder = 4;
  brainGroup.add(stem);
}
/* inside: a faint web of neurons and dendrites, seen through the cortex, carrying their own impulses */
const webMats = [];
{
  const r = rngFor(77), nodes = [], n = SMALL ? 170 : 340;
  while (nodes.length < n) {
    const side = r() < 0.5 ? -1 : 1, u = r() * 2 - 1, t = r() * TAU, rr = Math.cbrt(r()) * 0.82, s = Math.sqrt(1 - u * u);
    nodes.push([side * 0.4 + s * Math.cos(t) * rr * 0.5, u * rr * 0.6 + 0.08, s * Math.sin(t) * rr * 1.0]);
  }
  const pos = [], tt = [], ph = [], col = [], c3 = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const d = nodes.map((q, j) => [(q[0] - nodes[i][0]) ** 2 + (q[1] - nodes[i][1]) ** 2 + (q[2] - nodes[i][2]) ** 2, j]).filter(e => e[1] !== i).sort((a, b) => a[0] - b[0]);
    for (let k = 0; k < 3; k++) {
      if (d[k][0] > 0.09 || d[k][1] < i) continue;
      const a = nodes[i], b = nodes[d[k][1]], p0 = r();
      const m = [(a[0] + b[0]) / 2 + (r() - 0.5) * 0.08, (a[1] + b[1]) / 2 + (r() - 0.5) * 0.08, (a[2] + b[2]) / 2 + (r() - 0.5) * 0.08];
      for (let sgm = 0; sgm < 6; sgm++) for (const u of [sgm / 6, (sgm + 1) / 6]) {
        const v = 1 - u; pos.push(v * v * a[0] + 2 * v * u * m[0] + u * u * b[0], v * v * a[1] + 2 * v * u * m[1] + u * u * b[1], v * v * a[2] + 2 * v * u * m[2] + u * u * b[2]);
        tt.push(u); ph.push(p0); grad(0.5 - a[2] * 0.44, c3); col.push(...c3);
      }
    }
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  lg.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1));
  lg.setAttribute('aPh', new THREE.Float32BufferAttribute(ph, 1));
  lg.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  const lm = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: U.uTime, uOpacity: { value: 0 } },
    vertexShader: `attribute float aT, aPh; attribute vec3 aColor; varying float vT, vPh; varying vec3 vC;
      void main(){ vT = aT; vPh = aPh; vC = aColor; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
    fragmentShader: `uniform float uTime, uOpacity; varying float vT, vPh; varying vec3 vC;
      void main(){ float x = fract(uTime * (.35 + vPh * .3) + vPh * 7.);
        float pulse = exp(-pow((vT - x) * 9., 2.)) * step(.5, fract(vPh * 13.1));
        gl_FragColor = vec4(vC * (.5 + pulse * 3.), (.32 + pulse) * uOpacity); }`,
  });
  const web = new THREE.LineSegments(lg, lm); web.renderOrder = 3; web.frustumCulled = false; brainGroup.add(web);
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(nodes.flat(), 3));
  const pm = new THREE.PointsMaterial({ color: new THREE.Color(0.55, 0.6, 1.4), size: 0.045, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const somas = new THREE.Points(pg, pm); somas.renderOrder = 3; brainGroup.add(somas);
  webMats.push(lm, pm);
}
brainGroup.visible = false;

/* ---------- the chat's words become memory ----------
   Every bright pixel of the chat text is a particle. When the screen dissolves they lift off, stream into the
   dark and settle on the brain's surface, where they stay as points of light. */
const morphMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { uTime: U.uTime, uScale: U.uScale, uMorph: { value: 0 }, uOpacity: { value: 0 }, uLand: { value: 1 }, uBrain: { value: new THREE.Matrix4() } },
  vertexShader: `
    attribute vec3 aTarget, aColor, aSwirl; attribute float aDelay, aSeed;
    uniform float uTime, uScale, uMorph, uOpacity, uLand; uniform mat4 uBrain;
    varying vec3 vC; varying float vA;
    ${GLSL_GRAD}
    void main(){
      float t = clamp((uMorph - aDelay * .42) / .58, 0., 1.);
      float e = t * t * (3. - 2. * t);
      vec3 b = (uBrain * vec4(aTarget, 1.)).xyz;
      vec3 p = mix(position, b, e) + aSwirl * sin(3.14159 * e) * (1. - e * .3);
      vec4 mv = modelViewMatrix * vec4(p, 1.);
      gl_Position = projectionMatrix * mv;
      float d = -mv.z;
      float tw = .75 + .25 * sin(uTime * 1.7 + aSeed * 40.);
      float sz = mix(.0085, mix(.03, .017, e), smoothstep(0., .12, t));
      gl_PointSize = clamp(sz * uScale / max(d, .05), 1., 18.);
      vec3 g = grad(fract(aSeed * 3.7) * .9);
      vC = mix(aColor, g * (1.2 + .6 * (1. - e)), smoothstep(.0, .18, t));
      vA = uOpacity * mix(1., tw * uLand, smoothstep(.85, 1., t)) * smoothstep(.12, .5, d);
    }`,
  fragmentShader: `
    varying vec3 vC; varying float vA;
    void main(){ float d = length(gl_PointCoord - .5); float a = smoothstep(.5, .0, d); gl_FragColor = vec4(vC, a * a * vA); }`,
});
let morph;
function sampleChat(count) {
  const c = document.createElement('canvas'); c.width = SW; c.height = SH;
  const x = c.getContext('2d', { willReadFrequently: true });
  drawScreen(x, 99, true);
  const d = x.getImageData(0, 0, SW, SH).data, pts = [];
  for (let py = 0; py < SH; py += 2) for (let px = 0; px < SW; px += 2) {
    const k = (py * SW + px) * 4;
    if (d[k + 3] > 150) pts.push([px, py, d[k] / 255, d[k + 1] / 255, d[k + 2] / 255]);
  }
  const r = rngFor(5), out = [];
  for (let i = 0; i < count; i++) out.push(pts.length ? pts[Math.floor(r() * pts.length)] : [SW / 2, SH / 2, 1, 1, 1]);
  return out;
}
function chatPositions(samples, arr, colArr) {
  const v = new THREE.Vector3();
  samples.forEach((s, i) => {
    v.set((s[0] / SW - 0.5) * SCR_W, (0.5 - s[1] / SH) * SCR_H, 0.002);
    v.applyMatrix4(SCREEN_M);
    arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z;
    const lin = c => Math.pow(c, 2.2) * 1.15;
    colArr[i * 3] = lin(s[2]); colArr[i * 3 + 1] = lin(s[3]); colArr[i * 3 + 2] = lin(s[4]);
  });
}
{
  const n = SMALL ? 3600 : 7000, r = rngFor(9);
  const samples = sampleChat(n);
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), tgt = new Float32Array(n * 3), sw = new Float32Array(n * 3), del = new Float32Array(n), seed = new Float32Array(n);
  chatPositions(samples, pos, col);
  for (let i = 0; i < n; i++) {
    const s = SURF[Math.floor(r() * SURF.length)];
    tgt[i * 3] = s[0]; tgt[i * 3 + 1] = s[1]; tgt[i * 3 + 2] = s[2];
    const a = r() * TAU, rad = 0.05 + r() * r() * 0.45;
    sw[i * 3] = Math.cos(a) * rad; sw[i * 3 + 1] = Math.sin(a) * rad * 0.7; sw[i * 3 + 2] = (r() - 0.5) * 1.5;
    del[i] = (samples[i][1] / SH) * 0.45 + r() * 0.12;    // top lines leave first, like reading
    seed[i] = r();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aTarget', new THREE.BufferAttribute(tgt, 3));
  g.setAttribute('aSwirl', new THREE.BufferAttribute(sw, 3));
  g.setAttribute('aDelay', new THREE.BufferAttribute(del, 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  morph = new THREE.Points(g, morphMat); morph.frustumCulled = false; morph.renderOrder = 6;
  scene.add(morph);
  // once the real font is in, re-sample so the particles sit exactly on the rendered letters
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => {
    const s2 = sampleChat(n); chatPositions(s2, pos, col);
    for (let i = 0; i < n; i++) del[i] = (s2[i][1] / SH) * 0.45 + rngFor(i + 1)() * 0.12;
    g.attributes.position.needsUpdate = g.attributes.aColor.needsUpdate = g.attributes.aDelay.needsUpdate = true;
    lastShown = -1;
  });
}

/* ---------- the business network (inside the brain) ---------- */
const net = new THREE.Group(); net.position.copy(B); scene.add(net);
const LABELS = ['Pricing', 'Quotes', 'Bookings', 'Calls', 'Customers', 'Reviews', 'Your voice', 'Policies', 'Staff', 'Suppliers', 'Hours', 'Common questions'];
const NH = LABELS.length, RING = 5.6, CAM_R = 9.4;
const hubAng = i => i * TAU / NH;
const hubLocal = i => new THREE.Vector3(Math.cos(hubAng(i)) * RING, Math.sin(i * 1.7) * 1.15, Math.sin(hubAng(i)) * RING);
/* timing: the camera sweeps the ring; each part lights as it comes into view, and stays lit */
const FLY0 = 0.625, FLY1 = 0.86, LEAD = THREE.MathUtils.degToRad(24);
const TH0 = hubAng(0) - LEAD - 0.5, TH1 = hubAng(NH - 1) - LEAD + 0.35;
const thAt = p => lerp(TH0, TH1, clamp((p - FLY0) / (FLY1 - FLY0)));
const litAt = i => FLY0 + (FLY1 - FLY0) * ((hubAng(i) - LEAD - 0.05 - TH0) / (TH1 - TH0));
const HUB_P = LABELS.map((_, i) => Math.max(0.6, litAt(i)));

const tubeMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { uTime: U.uTime, uP: { value: 0 }, uOpacity: { value: 0 } },
  vertexShader: `
    attribute float aT, aA, aB, aPh; attribute vec3 aColor;
    varying float vT, vA, vB, vPh, vNear, vRim; varying vec3 vC;
    void main(){
      vec4 mv = modelViewMatrix * vec4(position,1.);
      vec3 n = normalize(normalMatrix * normal);
      vRim = 1. - abs(dot(n, normalize(-mv.xyz)));
      vT = aT; vA = aA; vB = aB; vPh = aPh; vC = aColor; vNear = smoothstep(.6, 2.6, -mv.z);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    uniform float uTime, uP, uOpacity;
    varying float vT, vA, vB, vPh, vNear, vRim; varying vec3 vC;
    void main(){
      float f = clamp((uP - vA) / max(vB - vA, 1e-4), 0., 1.);
      float filled = 1. - smoothstep(f - .01, f, vT);
      float head = exp(-pow((vT - f) * 22., 2.)) * step(.001, f) * step(f, .999);
      float done = step(.999, f);
      float tr = fract(uTime * .16 + vPh);
      float pulse = exp(-pow((vT - tr) * 16., 2.)) * done;
      float core = 1. - vRim * .7;
      vec3 col = vC * .05 + vC * filled * (.42 * core + .14) + vec3(.9, .95, 1.) * head * 1.2 + vC * pulse * .9;
      gl_FragColor = vec4(col, uOpacity * vNear);
    }`,
});
const pointsVS = `
  attribute float aSize, aPhase, aLit; attribute vec3 aColor;
  uniform float uTime, uOpacity, uScale, uP, uFar;
  varying vec3 vC; varying float vA, vLit, vFlash;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position,1.);
    gl_Position = projectionMatrix * mv;
    float d = -mv.z;
    float lit = smoothstep(aLit, aLit + .012, uP);
    vLit = lit; vFlash = exp(-pow((uP - aLit - .006) * 70., 2.));
    float tw = .82 + .18 * sin(uTime * 1.5 + aPhase * 6.2831);
    gl_PointSize = clamp(aSize * (1. + .25 * lit + vFlash) * uScale / max(d, .05), 1., 90.);
    vC = aColor;
    vA = uOpacity * tw * clamp(1. - d / uFar, 0., 1.) * smoothstep(.3, 1.2, d);
  }`;
const hubFS = `
  varying vec3 vC; varying float vA, vLit, vFlash;
  void main(){
    float d = length(gl_PointCoord - .5) * 2.;
    float core = smoothstep(.34, .0, d);
    float halo = smoothstep(1., .1, d);
    float ring = smoothstep(.05, .0, abs(d - .72)) * vLit;
    vec3 dim = vC * .35;
    vec3 lit = mix(vC, vec3(1.), .55) * 2.4;
    vec3 col = mix(dim, lit, vLit) * core + vC * halo * halo * mix(.15, .55, vLit) + vC * ring * 1.1 + vec3(1.) * vFlash * core * 3.;
    float a = max(core, halo * halo * .6) * vA;
    gl_FragColor = vec4(col, a);
  }`;
const dotFS = `
  varying vec3 vC; varying float vA, vLit, vFlash;
  void main(){ float d = length(gl_PointCoord - .5); float a = smoothstep(.5, 0., d); a *= a;
    gl_FragColor = vec4(vC * mix(.45, 1.5, vLit), a * vA * mix(.5, 1., vLit)); }`;
const linesVS = `
  attribute float aLit; attribute vec3 aColor;
  uniform float uOpacity, uFar, uP; varying vec3 vC; varying float vA;
  void main(){
    vec4 mv = modelViewMatrix * vec4(position,1.);
    gl_Position = projectionMatrix * mv;
    float lit = smoothstep(aLit, aLit + .02, uP);
    vC = aColor * mix(.35, 1., lit);
    vA = uOpacity * mix(.16, .42, lit) * clamp(1. - (-mv.z) / uFar, 0., 1.) * smoothstep(.3, 1.5, -mv.z);
  }`;
const linesFS = `varying vec3 vC; varying float vA; void main(){ gl_FragColor = vec4(vC, vA); }`;
const mkMat = (vs, fs, far) => new THREE.ShaderMaterial({
  vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  uniforms: { uTime: U.uTime, uScale: U.uScale, uOpacity: { value: 0 }, uFar: { value: far }, uP: tubeMat.uniforms.uP },
});
const hubMat = mkMat(pointsVS, hubFS, 60), dotMat = mkMat(pointsVS, dotFS, 40), lineMat = mkMat(linesVS, linesFS, 40);
const netMats = [hubMat, dotMat, lineMat, tubeMat];

const hubPos = LABELS.map((_, i) => hubLocal(i));
const hubCol = LABELS.map((_, i) => grad(i / (NH - 1), [0, 0, 0]));
{
  /* main pathways: tubes between parts of the business. Ring neighbours first, then longer links that
     light up once both ends know something, so the web visibly builds up and stays built. */
  const edges = [];
  for (let i = 1; i < NH; i++) edges.push([i - 1, i, HUB_P[i - 1], HUB_P[i], 0.034]);
  edges.push([NH - 1, 0, HUB_P[NH - 1] + 0.004, HUB_P[NH - 1] + 0.05, 0.034]);
  for (let i = 0; i < NH; i++) {
    for (const k of [2, 3]) {
      const j = (i + k) % NH, late = Math.max(HUB_P[i], HUB_P[j]), from = HUB_P[i] > HUB_P[j] ? i : j, to = from === i ? j : i;
      if (k === 2 && i % 2) continue;
      edges.push([from, to, late + 0.006, late + 0.05, 0.02]);
    }
  }
  const P = [], Nn = [], T = [], A = [], Bb = [], Ph = [], C = [], I = [];
  const r = rngFor(31), tmp = [0, 0, 0];
  for (const [a, b, ta, tb, rad] of edges) {
    const pa = hubPos[a], pb = hubPos[b];
    const mid = pa.clone().add(pb).multiplyScalar(0.5);
    const inward = mid.clone().setY(0).multiplyScalar(0.06);
    const ctrl = mid.add(inward).add(new THREE.Vector3(0, (r() - 0.5) * 1.6 + 0.4, 0));
    const curve = new THREE.QuadraticBezierCurve3(pa, ctrl, pb);
    const tg = new THREE.TubeGeometry(curve, 72, rad, 8, false);
    const off = P.length / 3, ph = r();
    const tp = tg.attributes.position, tn = tg.attributes.normal, uv = tg.attributes.uv;
    for (let v = 0; v < tp.count; v++) {
      P.push(tp.getX(v), tp.getY(v), tp.getZ(v)); Nn.push(tn.getX(v), tn.getY(v), tn.getZ(v));
      const t = uv.getX(v); T.push(t); A.push(ta); Bb.push(tb); Ph.push(ph);
      const ca = hubCol[a], cb = hubCol[b];
      C.push(lerp(ca[0], cb[0], t) * 1.25, lerp(ca[1], cb[1], t) * 1.25, lerp(ca[2], cb[2], t) * 1.25);
    }
    const idx = tg.index; for (let k = 0; k < idx.count; k++) I.push(idx.getX(k) + off);
    tg.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(T, 1));
  g.setAttribute('aA', new THREE.Float32BufferAttribute(A, 1));
  g.setAttribute('aB', new THREE.Float32BufferAttribute(Bb, 1));
  g.setAttribute('aPh', new THREE.Float32BufferAttribute(Ph, 1));
  g.setAttribute('aColor', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  const tubes = new THREE.Mesh(g, tubeMat); tubes.frustumCulled = false; tubes.renderOrder = 7;
  net.add(tubes);

  /* the smaller neurons around each part: they belong to their nearest hub and light with it */
  const nMinor = SMALL ? 260 : 520;
  const nodes = [], lit = [], col = [];
  for (let i = 0; i < nMinor; i++) {
    let a, rr, y;
    a = r() * TAU; rr = RING + (r() + r() + r() - 1.5) * 3.2; y = (r() + r() + r() - 1.5) * 2.6;
    if (rr < 2.4) rr = 2.4 + r() * 1.5;
    if (rr > CAM_R - 1.4) rr = CAM_R - 1.4 - r() * 1.5;
    nodes.push([Math.cos(a) * rr, y, Math.sin(a) * rr]);
    let best = 0, bd = 1e9; hubPos.forEach((h, k) => { const dd = (h.x - nodes[i][0]) ** 2 + (h.y - nodes[i][1]) ** 2 + (h.z - nodes[i][2]) ** 2; if (dd < bd) { bd = dd; best = k; } });
    lit.push(HUB_P[best] + 0.004 + r() * 0.02); col.push(hubCol[best]);
  }
  const pos = [], c3 = [], size = [], ph = [], lt = [];
  nodes.forEach((n, i) => { pos.push(...n); c3.push(...col[i]); size.push(0.045 + r() * 0.06); ph.push(r()); lt.push(lit[i]); });
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  pg.setAttribute('aColor', new THREE.Float32BufferAttribute(c3, 3));
  pg.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
  pg.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1));
  pg.setAttribute('aLit', new THREE.Float32BufferAttribute(lt, 1));
  const dots = new THREE.Points(pg, dotMat); dots.frustumCulled = false; dots.renderOrder = 6; net.add(dots);

  // thin dendrites: each small neuron to its two nearest neighbours (hubs included)
  const all = nodes.concat(hubPos.map(h => [h.x, h.y, h.z]));
  const allLit = lit.concat(HUB_P), allCol = col.concat(hubCol);
  const lp = [], lc = [], ll = [], seen = new Set();
  for (let i = 0; i < nodes.length; i++) {
    const d = [];
    for (let j = 0; j < all.length; j++) if (j !== i) d.push([(all[i][0] - all[j][0]) ** 2 + (all[i][1] - all[j][1]) ** 2 + (all[i][2] - all[j][2]) ** 2, j]);
    d.sort((p, q) => p[0] - q[0]);
    for (let k = 0; k < 2; k++) {
      const [dd, j] = d[k]; if (dd > 6.5) break;
      const key = Math.min(i, j) * 100000 + Math.max(i, j); if (seen.has(key)) continue; seen.add(key);
      lp.push(...all[i], ...all[j]); lc.push(...allCol[i], ...allCol[j]);
      const L = Math.max(allLit[i], allLit[j]); ll.push(L, L);
    }
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(lp, 3));
  lg.setAttribute('aColor', new THREE.Float32BufferAttribute(lc, 3));
  lg.setAttribute('aLit', new THREE.Float32BufferAttribute(ll, 1));
  const lines = new THREE.LineSegments(lg, lineMat); lines.frustumCulled = false; lines.renderOrder = 5; net.add(lines);

  // hubs
  const hg = new THREE.BufferGeometry();
  hg.setAttribute('position', new THREE.Float32BufferAttribute(hubPos.flatMap(h => [h.x, h.y, h.z]), 3));
  hg.setAttribute('aColor', new THREE.Float32BufferAttribute(hubCol.flat(), 3));
  hg.setAttribute('aSize', new THREE.Float32BufferAttribute(new Array(NH).fill(0.9), 1));
  hg.setAttribute('aPhase', new THREE.Float32BufferAttribute(LABELS.map(() => r()), 1));
  hg.setAttribute('aLit', new THREE.Float32BufferAttribute(HUB_P, 1));
  const hubs = new THREE.Points(hg, hubMat); hubs.frustumCulled = false; hubs.renderOrder = 8; net.add(hubs);
}
net.visible = false;

/* labels: crisp, constant on-screen size, rendered after the bloom */
function labelTexture(text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const x = c.getContext('2d');
  x.font = `500 42px ${FONT}`;
  const w = Math.min(500, x.measureText(text).width + 100);
  x.fillStyle = 'rgba(9,11,19,.78)'; roundRect(x, 256 - w / 2, 22, w, 84, 42); x.fill();
  x.strokeStyle = 'rgba(255,255,255,.16)'; x.lineWidth = 2; x.stroke();
  x.fillStyle = '#ffffff'; x.beginPath(); x.arc(256 - w / 2 + 40, 64, 9, 0, TAU); x.fill();
  x.fillStyle = '#f1f3f8'; x.textBaseline = 'middle'; x.fillText(text, 256 - w / 2 + 64, 66);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
const labels = LABELS.map((txt, i) => {
  const mat = new THREE.SpriteMaterial({ map: labelTexture(txt), transparent: true, depthWrite: false, depthTest: false, opacity: 0, toneMapped: false });
  const sp = new THREE.Sprite(mat); sp.center.set(0.5, -0.12);
  sp.userData.local = hubPos[i].clone(); sp.userData.col = new THREE.Color(...hubCol[i]);
  ui.add(sp); return sp;
});

/* ---------- camera rail ----------
   Three pieces, joined end to end: a spline around the laptop, an analytic dolly and orbit for the brain
   (a true circle, so it never cuts through the brain), then a spline through the network. */
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const onN = k => S.clone().addScaledVector(N, k);
const Nh = N.clone().setY(0).normalize();
const orbitPos = (deg, r, h) => B.clone().add(Nh.clone().applyAxisAngle(V(0, 1, 0), THREE.MathUtils.degToRad(deg)).multiplyScalar(r)).add(V(0, h, 0));
function keyedSpline(keys) {
  const pc = new THREE.CatmullRomCurve3(keys.map(k => k.pos), false, 'centripetal');
  const lc = new THREE.CatmullRomCurve3(keys.map(k => k.look), false, 'centripetal');
  return (p, P, L) => {
    let i = 0; while (i < keys.length - 2 && p > keys[i + 1].p) i++;
    const u = (i + clamp((p - keys[i].p) / (keys[i + 1].p - keys[i].p))) / (keys.length - 1);
    pc.getPoint(u, P); lc.getPoint(u, L);
  };
}
const DOLLY0 = 0.135, DOLLY1 = 0.3, ORB1 = 0.54;
const _p = new THREE.Vector3(), _l = new THREE.Vector3();
// phones are tall and narrow, so every stage stands further back there
const DOLLY_FIX = new THREE.Vector3();
let D_START, R0, R1, laptopRail, orbit, wideRail, O_END, diveDir;
const NL = v => v.clone().applyMatrix4(net.matrixWorld);
const ringCam = th => NL(V(Math.cos(th) * CAM_R, 3.3 + 0.5 * Math.sin(th * 1.5), Math.sin(th) * CAM_R));
const ringLook = th => NL(V(Math.cos(th + LEAD) * RING * 0.55, -1.0, Math.sin(th + LEAD) * RING * 0.55));
const FOV_D = 40, FOV_M = 50, FOV_LAP_D = 30, FOV_LAP_M = 38;
const lensK = (a, b) => Math.tan(THREE.MathUtils.degToRad(a / 2)) / Math.tan(THREE.MathUtils.degToRad(b / 2));
function buildRails() {
  const tall = portrait();
  const K = tall ? lensK(FOV_M, FOV_LAP_M) : lensK(FOV_D, FOV_LAP_D);   // pull back to keep the framing with the longer lens
  const back = (pos, look) => look.clone().add(pos.clone().sub(look).multiplyScalar(K));
  D_START = (tall ? 7.6 : 5.4) * K; R0 = tall ? 11.8 : 6.4; R1 = tall ? 10.8 : 5.8;
  laptopRail = keyedSpline([
    { p: 0.0, pos: back(tall ? V(3.4, 2.7 + HOVER, 8.9) : V(3.55, 1.75 + HOVER, 5.5), onN(0).add(V(0, -0.5, 0))), look: onN(0).add(V(0, -0.5, 0)) },
    { p: 0.07, pos: back(tall ? V(2.0, 2.3 + HOVER, 8.6) : V(2.2, 1.45 + HOVER, 5.0), onN(0).add(V(0, -0.3, 0))), look: onN(0).add(V(0, -0.3, 0)) },
    { p: DOLLY0, pos: onN(D_START), look: onN(0) },
    { p: DOLLY0 + 0.01, pos: onN(D_START - 0.1), look: onN(-1) },
  ]);
  orbit = p => {
    const t = ease((p - DOLLY1) / (ORB1 - DOLLY1));
    return { deg: lerp(0, -62, t), r: lerp(R0, R1, t), h: lerp(0.2, tall ? 5.2 : 3.6, t) };
  };
  DOLLY_FIX.copy(orbitPos(0, R0, 0.2)).sub(onN(-(BRAIN_D - R0)));
  // the dive leaves the orbit, passes through the brain's centre and comes out in the network
  const oEnd = orbit(ORB1);
  O_END = orbitPos(oEnd.deg, oEnd.r, oEnd.h);
  diveDir = B.clone().sub(O_END).setY(0).normalize();
  // the network sits just beyond the brain: you come out of the dive already tracking the first part
  net.position.copy(B).addScaledVector(diveDir, CAM_R + 0.4).add(V(0, -3.3, 0));
  net.rotation.y = TH0 - Math.atan2(-diveDir.z, -diveDir.x);
  net.updateMatrixWorld(true);
  const keys = [
    { p: ORB1, pos: O_END.clone(), look: B.clone() },
    { p: 0.588, pos: B.clone().addScaledVector(diveDir, -0.4), look: B.clone().addScaledVector(diveDir, 3) },
  ];
  const camR = tall ? 1.35 : 1;
  for (let k = 0; k <= 10; k++) {
    const p = lerp(FLY0, FLY1, k / 10), th = thAt(p), c = ringCam(th);
    if (tall) c.sub(net.position).multiplyScalar(camR).add(net.position);
    keys.push({ p, pos: c, look: ringLook(th) });
  }
  const thE = thAt(FLY1) + 0.5, far = tall ? 15 : 14, up = tall ? 33 : 12;
  keys.push({ p: 0.95, pos: NL(V(Math.cos(thE) * far, up, Math.sin(thE) * far)), look: NL(V(0, -0.6, 0)) });
  keys.push({ p: 1.0, pos: NL(V(Math.cos(thE + 0.12) * far, up, Math.sin(thE + 0.12) * far)), look: NL(V(0, -0.6, 0)) });
  wideRail = keyedSpline(keys);
}
buildRails();
function rail(p) {
  if (p <= DOLLY0) { laptopRail(p, _p, _l); return; }
  if (p <= DOLLY1) {
    const t = (p - DOLLY0) / (DOLLY1 - DOLLY0), k = lerp(D_START, -(BRAIN_D - R0), ease(t));
    // once through the screen, ease off the tilted screen axis onto the orbit's start, so the two join without a jump
    _p.copy(onN(k)).addScaledVector(DOLLY_FIX, sstep(0.55, 1, t)); _l.copy(B); return;
  }
  if (p <= ORB1) { const o = orbit(p); _p.copy(orbitPos(o.deg, o.r, o.h)); _l.copy(B); return; }
  wideRail(p, _p, _l);
}

/* framing: the hero copy sits left (desktop) or on top (phone), so the picture is shifted away from it
   without moving the 3D. Desktop: sideways share of the width. Phone: vertical share of the height. */
const FRAME_D = [[0, 0.22], [0.135, 0.21], [0.2, 0.13], [0.3, 0.19], [0.54, 0.19], [0.62, 0.18], [0.86, 0.23], [1, 0.24]];
const FRAME_M = [[0, -0.2], [0.135, -0.16], [0.22, -0.1], [0.3, -0.12], [0.62, -0.1], [1, -0.12]];
function frameAt(tab, p) {
  for (let i = 0; i < tab.length - 1; i++) if (p <= tab[i + 1][0]) return lerp(tab[i][1], tab[i + 1][1], sstep(tab[i][0], tab[i + 1][0], p));
  return tab[tab.length - 1][1];
}

/* ---------- the loop clock ----------
   The journey plays by itself like a film, about 36 s, then fades through black and starts again.
   Each segment maps loop time to the story position p. Holds give the eye time to read. */
const SEG = [ // [t0, t1, p0, p1, curve]
  [0.0, 7.0, 0.0, 0.135, 'io'],    // laptop: three-quarter view to head-on while the chat types
  [7.0, 8.2, 0.135, 0.135, 'h'],   // hold on "I have no memory of yesterday."
  [8.2, 12.6, 0.135, 0.3, 'l'],    // through the screen, the words fly ahead
  [12.6, 19.2, 0.3, 0.54, 'l'],    // orbit the brain
  [19.2, 21.6, 0.54, 0.625, 'io'], // dive into it
  [21.6, 31.0, 0.625, 0.86, 'io'], // every part lights up and stays lit
  [31.0, 34.0, 0.86, 1.0, 'io'],   // pull back: the whole business, connected
  [34.0, 36.5, 1.0, 1.0, 'h'],
];
const LOOP = 36.5, FADE_IN = 0.9, FADE_OUT = 0.8;
function pAt(t) {
  for (const [a, b, p0, p1, k] of SEG) if (t <= b) { const u = clamp((t - a) / (b - a)); return lerp(p0, p1, k === 'io' ? ease(u) : k === 'l' ? u : 0); }
  return 1;
}
/* one caption per stage, crossfading: [in start, in full, out start, out gone] in loop seconds */
const CAPS = [[0.8, 1.6, 9.4, 10.2], [11.2, 12.0, 20.0, 20.8], [21.8, 22.6, 30.6, 31.4], [32.0, 32.8, 35.6, 36.3]];
const capEls = [...document.querySelectorAll('.cap')];
function paintCaptions(t) {
  capEls.forEach((el, i) => {
    const w = CAPS[i]; if (!w) return;
    const o = sstep(w[0], w[1], t) * (1 - sstep(w[2], w[3], t));
    el.style.opacity = o.toFixed(3);
    el.style.transform = `translate3d(0,${((1 - o) * 8).toFixed(1)}px,0)`;
    el.style.visibility = o < 0.01 ? 'hidden' : 'visible';
  });
}

/* ---------- sizing ---------- */
let wasPortrait = portrait();
function resize() {
  const w = innerWidth, h = innerHeight;
  const dpr = Math.min(devicePixelRatio || 1, SMALL ? 1.5 : 1.75);
  renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
  composer.setPixelRatio(dpr); composer.setSize(w, h);
  if (SMALL) bloom.setSize(Math.round(w * dpr * 0.6), Math.round(h * dpr * 0.6));
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  if (bokeh) bokeh.uniforms.aspect.value = camera.aspect;
  if (portrait() !== wasPortrait) { wasPortrait = portrait(); buildRails(); }
}
let lastW = innerWidth;
addEventListener('resize', () => { if (innerWidth !== lastW || Math.abs(innerHeight - canvas.clientHeight) > 120) { lastW = innerWidth; resize(); if (reduced) render(STILL_T); } });
resize();

/* ---------- frame ---------- */
let loopT = 0, lastShown = -1, frozen = false;
const dbg = {};   // frozen: test hook only
const _v = new THREE.Vector3();

function render(t) {
  const p = pAt(t);
  const w = innerWidth, h = innerHeight;

  // the chat retypes at the start of every loop
  // quantised to about one step per letter, so the 1280x800 screen texture is redrawn and uploaded only when it changes
  const shown = reduced ? 99 : Math.min(4, Math.max(0, Math.floor((t - 0.7) * 0.8 * 36) / 36));
  if (shown !== lastShown) { drawScreen(sx, shown); lastShown = shown; }

  rail(p);
  camera.position.copy(_p);
  camera.lookAt(_l);
  // a longer lens on the laptop (product-shot compression), easing back to the wide lens as the camera goes in
  const lens = sstep(DOLLY0, 0.2, p);
  camera.fov = lerp(portrait() ? FOV_LAP_M : FOV_LAP_D, portrait() ? FOV_M : FOV_D, lens);
  U.uScale.value = (h * renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));

  if (!portrait()) camera.setViewOffset(w, h, -w * frameAt(FRAME_D, p), 0, w, h);
  else camera.setViewOffset(w, h, 0, h * frameAt(FRAME_M, p), w, h);

  // laptop: the screen dissolves into light as the camera reaches it
  const d = _p.clone().sub(S).dot(N);
  const dis = sstep(0.155, 0.222, p);
  screenMat.uniforms.uDissolve.value = dis;
  glassMat.opacity = GLASS * (1 - dis);
  glow.intensity = 8 * sstep(0.2, 2.5, d) * (1 - dis * 0.6);
  laptop.visible = d > -0.6;
  portal.visible = dis > 0.001;
  // a slow hover, driven by the loop clock and settled before the camera reaches the screen
  const bob = 1 - sstep(0.09, 0.135, p), ph = t / (LOOP / 4) * TAU;
  laptop.position.y = HOVER + 0.05 * Math.sin(ph) * bob;
  laptop.rotation.z = 0.012 * Math.sin(ph * 0.75 + 1.1) * bob;
  laptop.rotation.x = 0.01 * Math.sin(ph * 0.5 + 0.4) * bob;
  shadow.visible = laptop.visible && dis < 0.4;
  const lift = (laptop.position.y - HOVER) / 0.05;
  shadow.scale.set(SHW * (1 + 0.04 * lift), SHD * (1 + 0.04 * lift), 1);
  shadow.material.opacity = (1 - 0.12 * lift) * (1 - sstep(0.15, 0.2, p));
  rim.intensity = RIM_I * sstep(0.0, 1.0, d); fill.intensity = FILL_I * sstep(0.0, 1.0, d);

  // the words fly to the brain and settle on it
  brainGroup.rotation.y = -Math.PI / 2 + (p - 0.3) * 0.5;
  brainGroup.updateMatrixWorld();
  morphMat.uniforms.uBrain.value.copy(brainGroup.matrixWorld);
  morphMat.uniforms.uMorph.value = sstep(0.165, 0.285, p);
  const camToB = _p.distanceTo(B);
  const inside = sstep(2.5, 4.8, camToB) * (1 - sstep(0.552, 0.585, p));   // fade out as the camera dives in
  morphMat.uniforms.uOpacity.value = sstep(0.155, 0.175, p) * (p < 0.5 ? 1 : inside);
  morph.visible = p > 0.15 && p < 0.62;

  // brain
  const bOp = sstep(0.18, 0.31, p) * inside;
  brainGroup.visible = bOp > 0.002 && p < 0.62;
  shellMat.uniforms.uOpacity.value = bOp;
  webMats[0].uniforms.uOpacity.value = bOp; webMats[1].opacity = bOp * 0.8;
  shellMat.uniforms.uWave.value = 0.35 * sstep(0.27, 0.34, p) * (1 - sstep(0.34, 0.42, p));  // a flash as the memory lands

  // network: what lights up stays lit for the rest of the loop
  const nOp = sstep(0.55, 0.605, p);
  net.visible = nOp > 0.001;
  tubeMat.uniforms.uP.value = p;
  netMats.forEach(m => { m.uniforms.uOpacity.value = nOp; });
  const lblH = (portrait() ? 25 : 34) / h;                     // label height as a share of the viewport
  const tanF = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  labels.forEach((s, i) => {
    s.visible = net.visible;
    if (!s.visible) return;
    _v.copy(s.userData.local).applyMatrix4(net.matrixWorld);
    s.position.copy(_v);
    const dist = camera.position.distanceTo(_v);
    const sy = lblH * tanF * dist * (128 / 84);
    s.scale.set(sy * 4, sy, 1);
    const lit = sstep(HUB_P[i], HUB_P[i] + 0.012, p);
    s.material.opacity = nOp * sstep(0.6, 1.6, dist) * (0.42 + 0.58 * lit);
    s.material.color.setScalar(0.6 + 0.4 * lit);
  });

  // depth of field and vignette: laptop stage only, faded to nothing before the camera moves in
  const lapOnly = 1 - sstep(0.115, DOLLY0, p);
  if (bokeh) {
    bokeh.enabled = lapOnly > 0;
    bokeh.uniforms.aperture.value = 0.0006 * lapOnly;
    bokeh.uniforms.focus.value = camera.position.distanceTo(_v.set(0, TOP + HOVER, -0.35));
  }
  vignette.uniforms.uAmt.value = 0.22 * (1 - lens);

  // bloom follows the story: gentle on the hardware, fuller on the light
  bloom.strength = lerp(0, 0.7, sstep(0.135, 0.3, p)) - 0.15 * sstep(0.6, 0.68, p);
  // no bloom on the hardware (a product shot has no halo); the light blooms
  bloom.threshold = lerp(0.92, 0.6, sstep(0.14, 0.3, p));

  // seamless loop: fade up from black, fade back to black, then everything resets with t
  canvas.style.opacity = reduced ? '1' : (sstep(0, FADE_IN, t) * (1 - sstep(LOOP - FADE_OUT, LOOP, t))).toFixed(3);

  if (!reduced) paintCaptions(t);
  if (frozen) { dbg.p = p; dbg.cam = camera.position.toArray(); dbg.look = _l.toArray(); dbg.fov = camera.fov; dbg.off = camera.view ? [camera.view.offsetX, camera.view.offsetY] : [0, 0];
  dbg.dis = dis; dbg.morph = morph.visible ? morphMat.uniforms.uOpacity.value : 0; dbg.bOp = brainGroup.visible ? bOp : 0; dbg.nOp = net.visible ? nOp : 0;
  dbg.bloom = [bloom.strength, bloom.threshold]; dbg.laptop = laptop.visible; dbg.d = d; }   // test hook only, never on the playing film
  composer.render();
  renderer.autoClear = false; renderer.clearDepth(); renderer.render(ui, camera); renderer.autoClear = true;
}

/* play only while it can be seen: tab visible and the hero on screen */
const hero = document.getElementById('hero');
let tabOn = !document.hidden, heroOn = true, playing = false, last = 0;
function tick(now) {
  if (!(tabOn && heroOn)) { playing = false; return; }
  // a slow frame slows the film for a moment instead of letting the timeline jump ahead
  const dt = frozen ? 0 : Math.min(1 / 15, Math.max(0, (now - last) / 1000)); last = now;
  loopT = (loopT + dt) % LOOP;
  U.uTime.value += dt;
  render(loopT);
  requestAnimationFrame(tick);
}
let warmed = false;
function play() { if (playing || reduced || !warmed || !(tabOn && heroOn)) return; playing = true; last = performance.now(); requestAnimationFrame(tick); }
document.addEventListener('visibilitychange', () => { tabOn = !document.hidden; play(); });
if (hero && 'IntersectionObserver' in window) new IntersectionObserver(es => { heroOn = es[0].isIntersecting; play(); }, { threshold: 0 }).observe(hero);

/* reduced motion: no autoplay. One composed still: the whole business, lit and connected. */
const STILL_T = 34.5;
root.classList.add('ready');
if (reduced) {
  root.classList.add('still');
  render(STILL_T);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => render(STILL_T));
} else warm().then(() => { warmed = true; play(); });

/* pre-warm: compile every program and upload every buffer and texture at load, so the first frame of the
   brain, the flying words and the network costs nothing extra (on a real device that first frame used to freeze) */
async function warm() {
  const objs = [laptop, brainGroup, morph, net, ...labels], was = objs.map(o => o.visible);
  objs.forEach(o => { o.visible = true; });
  const par = renderer.extensions.has('KHR_parallel_shader_compile');   // compile in the background where the driver can
  try { await Promise.all([envReady, par ? renderer.compileAsync(scene, camera) : renderer.compile(scene, camera), par ? renderer.compileAsync(ui, camera) : renderer.compile(ui, camera)]); } catch (e) { /* older drivers: the warm renders below still compile */ }
  objs.forEach((o, i) => { o.visible = was[i]; });
  scene.traverse(o => { const m = o.material; if (!m) return; [].concat(m).forEach(mm => { for (const k in mm) { const v = mm[k]; if (v && v.isTexture) renderer.initTexture(v); } }); });
  // one hidden frame of each stage (the canvas is still transparent: the fade-in has not started)
  [10.6, 14, 24, 0].forEach(t => render(t));
  canvas.style.opacity = '0';
}// test hooks (used by the screenshot scripts): jump the loop clock, or look at the laptop from any point
window.__cortex = {
  seek: (t, hold) => { frozen = !!hold; loopT = ((t % LOOP) + LOOP) % LOOP; render(loopT); },
  peek: (t, from, to) => { frozen = heroOn = false; render(t); if (bokeh) bokeh.enabled = false; camera.clearViewOffset(); camera.position.fromArray(from); camera.lookAt(new THREE.Vector3().fromArray(to));
    composer.render(); renderer.autoClear = false; renderer.clearDepth(); renderer.render(ui, camera); renderer.autoClear = true; },
  get t() { return loopT; }, LOOP, dbg,
};
