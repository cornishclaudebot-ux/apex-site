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
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.38;

const U = { uTime: { value: 0 }, uScale: { value: 600 } };

/* ---------- post: one restrained bloom, so light reads as light ---------- */
const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: SMALL ? 2 : 4 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.55, 0.62);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* ---------- laptop ---------- */
const laptop = new THREE.Group();
scene.add(laptop);
const alu = new THREE.MeshStandardMaterial({ color: 0x9ea3ad, metalness: 1, roughness: 0.38, envMapIntensity: 0.65 });
const aluDark = new THREE.MeshStandardMaterial({ color: 0x2a2d34, metalness: 0.85, roughness: 0.45 });
const black = new THREE.MeshPhysicalMaterial({ color: 0x050608, metalness: 0.2, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08 });
const keyMat = new THREE.MeshStandardMaterial({ color: 0x14161b, metalness: 0.15, roughness: 0.62 });

const base = new THREE.Mesh(new RoundedBoxGeometry(3.2, 0.1, 2.2, 4, 0.045), alu);
base.position.set(0, 0.05, 0);
laptop.add(base);
const well = new THREE.Mesh(new RoundedBoxGeometry(2.98, 0.02, 1.16, 2, 0.008), aluDark);
well.position.set(0, 0.097, -0.32);
laptop.add(well);
{ // keys
  const cols = 14, rows = 6, kg = new RoundedBoxGeometry(0.172, 0.03, 0.155, 2, 0.02);
  const keys = new THREE.InstancedMesh(kg, keyMat, cols * rows);
  const m = new THREE.Matrix4();
  let i = 0;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    m.makeTranslation(-1.339 + c * 0.206, 0.108, -0.82 + r * 0.1);
    m.makeScale(1, 1, r === 0 ? 0.42 : 0.6).setPosition(-1.339 + c * 0.206, 0.108, r === 0 ? -0.84 : -0.78 + r * 0.098);
    keys.setMatrixAt(i++, m);
  }
  laptop.add(keys);
  const pad = new THREE.Mesh(new RoundedBoxGeometry(1.16, 0.006, 0.66, 2, 0.003), new THREE.MeshPhysicalMaterial({ color: 0x8d929c, metalness: 0.9, roughness: 0.22, clearcoat: 0.6 }));
  pad.position.set(0, 0.1, 0.6);
  laptop.add(pad);
}
const hinge = new THREE.Group();
hinge.position.set(0, 0.1, -1.08);
hinge.rotation.x = -THREE.MathUtils.degToRad(12);
laptop.add(hinge);
const LID_H = 2.1;
const lid = new THREE.Mesh(new RoundedBoxGeometry(3.2, LID_H, 0.05, 4, 0.024), alu);
lid.position.set(0, LID_H / 2, 0);
hinge.add(lid);
const bezel = new THREE.Mesh(new THREE.PlaneGeometry(3.12, 2.02), black);
bezel.position.set(0, LID_H / 2, 0.0262);
hinge.add(bezel);

/* screen texture: the forgetful chat */
const SW = 1280, SH = 800;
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
const FONT = '"Google Sans Flex", "Google Sans", system-ui, sans-serif';
function roundRect(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
function drawScreen(c, shown, textOnly) {
  if (!textOnly) {
    const g = c.createLinearGradient(0, 0, 0, SH);
    g.addColorStop(0, '#0d0f18'); g.addColorStop(1, '#08090f');
    c.fillStyle = g; c.fillRect(0, 0, SW, SH);
    c.fillStyle = 'rgba(255,255,255,.035)'; c.fillRect(0, 0, SW, 62);
    ['#ff5f57', '#febc2e', '#28c840'].forEach((col, i) => { c.beginPath(); c.arc(36 + i * 26, 31, 7.5, 0, TAU); c.fillStyle = col; c.fill(); });
    c.font = `500 21px ${FONT}`; c.fillStyle = '#737889'; c.textAlign = 'center'; c.fillText('New chat', SW / 2, 38); c.textAlign = 'left';
  } else { c.clearRect(0, 0, SW, SH); }
  c.font = `450 34px ${FONT}`;
  let y = 116;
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
      float r = length((vUv - .5) * vec2(1.6, 1.)) + (n2(vUv * vec2(30., 19.)) - .5) * .05;
      float R = uDissolve * 1.05;
      float keep = smoothstep(R, R + .012, r);
      float edge = exp(-pow((r - R) * 70., 2.)) * step(.001, uDissolve) * (1. - smoothstep(.75, 1., uDissolve));
      vec3 col = c.rgb * uBright * keep + grad(vUv.x) * edge * 1.8;
      gl_FragColor = vec4(col, max(keep, edge));
    }`,
});
const SCR_W = 2.92, SCR_H = 1.825;
const screen = new THREE.Mesh(new THREE.PlaneGeometry(SCR_W, SCR_H), screenMat);
screen.position.set(0, LID_H / 2 + 0.03, 0.0272);
screen.renderOrder = 2;
hinge.add(screen);
/* glass: a faint diagonal sheen on top of the screen */
const sheenCan = document.createElement('canvas'); sheenCan.width = 512; sheenCan.height = 320;
{ const c = sheenCan.getContext('2d'); const g = c.createLinearGradient(0, 0, 512, 320);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.38, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,.55)'); g.addColorStop(0.66, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 512, 320); }
const sheenMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sheenCan), transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false });
const sheen = new THREE.Mesh(new THREE.PlaneGeometry(3.12, 2.02), sheenMat);
sheen.position.set(0, LID_H / 2, 0.029); sheen.renderOrder = 3;
hinge.add(sheen);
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
const keyLight = new THREE.DirectionalLight(0xffffff, 1.0); keyLight.position.set(3, 6, 4); scene.add(keyLight);
const rim = new THREE.PointLight(0x8a5cff, 16, 12, 1.8); rim.position.set(-3.4, 2.4, -2.2); scene.add(rim);
const fill = new THREE.PointLight(0x36c8ff, 6, 10, 1.8); fill.position.set(3.6, 0.8, 1.4); scene.add(fill);

/* light spill under the laptop from the screen (a surface, not decoration) */
const floorCan = document.createElement('canvas'); floorCan.width = floorCan.height = 256;
{ const c = floorCan.getContext('2d'); const g = c.createRadialGradient(128, 128, 0, 128, 128, 128); g.addColorStop(0, 'rgba(70,100,220,.34)'); g.addColorStop(.45, 'rgba(70,45,150,.1)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.fillRect(0, 0, 256, 256); }
const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(floorCan), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
floor.rotation.x = -Math.PI / 2; floor.position.set(0, -0.002, -0.3); scene.add(floor);

/* geometry facts, derived not hardcoded */
laptop.updateMatrixWorld(true);
const S = new THREE.Vector3(); screen.getWorldPosition(S);
const N = new THREE.Vector3(0, 0, 1).applyQuaternion(screen.getWorldQuaternion(new THREE.Quaternion())).normalize();
glow.position.copy(S).addScaledVector(N, 0.9);

/* ---------- brain ---------- */
const BRAIN_D = 13;
const B = S.clone().addScaledVector(N, -BRAIN_D);
const brainGroup = new THREE.Group();
brainGroup.position.copy(B); brainGroup.scale.setScalar(1.7);
brainGroup.rotation.y = -Math.PI / 2;        // profile view first: the shape everyone recognises
scene.add(brainGroup);

const shellMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: true,
  uniforms: { uTime: U.uTime, uOpacity: { value: 0 }, uWave: { value: 0 } },
  vertexShader: `
    attribute float aFold; varying vec3 vN, vV, vL; varying float vF;
    void main(){
      vec4 mv = modelViewMatrix * vec4(position,1.);
      vN = normalize(normalMatrix * normal); vV = -mv.xyz; vL = position; vF = aFold;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: `
    uniform float uTime, uOpacity, uWave; varying vec3 vN, vV, vL; varying float vF;
    ${GLSL_GRAD}
    void main(){
      vec3 Nn = normalize(vN), V = normalize(vV);
      float ndv = clamp(dot(Nn, V), 0., 1.);
      float fres = pow(1. - ndv, 2.6);
      vec3 g = grad(.5 - vL.z * .44 + vL.y * .1);
      float sul = 1. - smoothstep(0., .26, vF);
      float crown = smoothstep(.5, 1., vF);
      float lam = clamp(dot(Nn, normalize(vec3(-.35, .8, .5))), 0., 1.);
      float wave = pow(.5 + .5 * sin(vL.z * 5. + vL.y * 2.2 - uTime * 1.1), 10.);
      vec3 col = vec3(.006, .007, .016) + g * (.02 + .12 * lam * lam * crown);
      col += g * fres * .75;
      col += g * sul * (.5 + 2.2 * wave + uWave);
      gl_FragColor = vec4(col, uOpacity);
    }`,
});
const SURF = [];   // surface samples (local), used as landing spots for the chat's words
function buildHemi(side, ws, hs) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  const P = g.attributes.position, fold = new Float32Array(P.count);
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const lat = x * side;
    let px = x * (lat > 0 ? 0.6 : 0.41), py = y * (y > 0 ? 0.76 : 0.5), pz = z * (z > 0 ? 1.06 : 1.14);
    py -= 0.1 * Math.max(0, z) ** 2;                                         // forehead slopes down
    py += 0.05 * Math.max(0, -z) * Math.max(0, y);                            // crown sits back
    const tl = Math.exp(-(((py + 0.3) / 0.2) ** 2)) * Math.exp(-(((pz - 0.12) / 0.48) ** 2)) * Math.max(0, lat);
    px += side * tl * 0.13; py -= tl * 0.15;                                 // temporal lobe
    const h = foldAt(px + side * 0.4, py, pz, 21);
    const sy = py - (-0.08 - 0.3 * pz);                                       // lateral (Sylvian) fissure
    const syl = Math.exp(-((sy / 0.045) ** 2)) * Math.max(0, lat) * sstep(0.62, 0.2, pz) * sstep(-0.62, -0.2, pz);
    const r = 1 + 0.045 * (h - 0.75) - syl * 0.05;
    P.setXYZ(i, side * 0.4 + px * r, py * r + 0.1, pz * r);
    fold[i] = Math.min(h, 1 - syl * 0.45);
  }
  g.setAttribute('aFold', new THREE.BufferAttribute(fold, 1));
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
    const h = Math.sqrt(Math.abs(Math.sin(py * 46 + fbm3(px * 3, py * 3, pz * 3) * 4)));
    const r = 1 + 0.035 * (h - 0.7);
    P.setXYZ(i, px * r, py * r - 0.34, pz * r - 0.7);
    fold[i] = h;
  }
  g.setAttribute('aFold', new THREE.BufferAttribute(fold, 1));
  g.computeVertexNormals();
  return g;
}
{
  const ws = SMALL ? 150 : 230, hs = SMALL ? 100 : 160;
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
  const stem = new THREE.Mesh(stemG, shellMat); stem.position.set(0, -0.55, -0.3); stem.rotation.x = 0.32; stem.scale.set(1, 0.7, 1); stem.renderOrder = 4;
  brainGroup.add(stem);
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
    screen.localToWorld(v);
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
let D_START, R0, R1, laptopRail, orbit, wideRail, O_END, diveDir;
const NL = v => v.clone().applyMatrix4(net.matrixWorld);
const ringCam = th => NL(V(Math.cos(th) * CAM_R, 3.3 + 0.5 * Math.sin(th * 1.5), Math.sin(th) * CAM_R));
const ringLook = th => NL(V(Math.cos(th + LEAD) * RING * 0.55, -1.0, Math.sin(th + LEAD) * RING * 0.55));
function buildRails() {
  const tall = portrait();
  D_START = tall ? 7.6 : 5.4; R0 = tall ? 11.8 : 6.4; R1 = tall ? 10.8 : 5.8;
  laptopRail = keyedSpline([
    { p: 0.0, pos: tall ? V(3.4, 2.7, 8.9) : V(3.55, 1.75, 5.5), look: onN(0).add(V(0, -0.5, 0)) },
    { p: 0.07, pos: tall ? V(2.0, 2.3, 8.6) : V(2.2, 1.45, 5.0), look: onN(0).add(V(0, -0.3, 0)) },
    { p: DOLLY0, pos: onN(D_START), look: onN(0) },
    { p: DOLLY0 + 0.01, pos: onN(D_START - 0.1), look: onN(-1) },
  ]);
  orbit = p => {
    const t = ease((p - DOLLY1) / (ORB1 - DOLLY1));
    return { deg: lerp(0, -62, t), r: lerp(R0, R1, t), h: lerp(0.2, tall ? 5.2 : 3.6, t) };
  };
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
    _p.copy(onN(k)); _l.copy(B); return;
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
  camera.fov = portrait() ? 50 : 40;
  camera.updateProjectionMatrix();
  U.uScale.value = (h * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  if (portrait() !== wasPortrait) { wasPortrait = portrait(); buildRails(); }
}
let lastW = innerWidth;
addEventListener('resize', () => { if (innerWidth !== lastW || Math.abs(innerHeight - canvas.clientHeight) > 120) { lastW = innerWidth; resize(); if (reduced) render(STILL_T); } });
resize();

/* ---------- frame ---------- */
let loopT = 0, lastShown = -1, frozen = false;   // frozen: test hook only
const _v = new THREE.Vector3();

function render(t) {
  const p = pAt(t);

  // the chat retypes at the start of every loop
  const shown = reduced ? 99 : Math.min(4, Math.max(0, (t - 0.7) * 0.8));
  if (shown !== lastShown) { drawScreen(sx, shown); lastShown = shown; }

  rail(p);
  camera.position.copy(_p);
  camera.lookAt(_l);

  const w = innerWidth, h = innerHeight;
  if (!portrait()) camera.setViewOffset(w, h, -w * frameAt(FRAME_D, p), 0, w, h);
  else camera.setViewOffset(w, h, 0, h * frameAt(FRAME_M, p), w, h);

  // laptop: the screen dissolves into light as the camera reaches it
  const d = _p.clone().sub(S).dot(N);
  const dis = sstep(0.155, 0.222, p);
  screenMat.uniforms.uDissolve.value = dis;
  sheenMat.opacity = 0.05 * (1 - dis);
  glow.intensity = 8 * sstep(0.2, 2.5, d) * (1 - dis * 0.6);
  laptop.visible = d > -0.6;
  portal.visible = dis > 0.001;
  floor.visible = laptop.visible && dis < 0.4;
  rim.intensity = 16 * sstep(0.0, 1.0, d); fill.intensity = 6 * sstep(0.0, 1.0, d);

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

  // bloom follows the story: gentle on the hardware, fuller on the light
  bloom.strength = lerp(0.22, 0.7, sstep(0.14, 0.3, p)) - 0.15 * sstep(0.6, 0.68, p);
  bloom.threshold = lerp(0.92, 0.6, sstep(0.14, 0.3, p));

  // seamless loop: fade up from black, fade back to black, then everything resets with t
  canvas.style.opacity = reduced ? '1' : (sstep(0, FADE_IN, t) * (1 - sstep(LOOP - FADE_OUT, LOOP, t))).toFixed(3);

  if (!reduced) paintCaptions(t);
  composer.render();
  renderer.autoClear = false; renderer.clearDepth(); renderer.render(ui, camera); renderer.autoClear = true;
}

/* play only while it can be seen: tab visible and the hero on screen */
const hero = document.getElementById('hero');
let tabOn = !document.hidden, heroOn = true, playing = false, last = 0;
function tick(now) {
  if (!(tabOn && heroOn)) { playing = false; return; }
  const dt = frozen ? 0 : Math.min(0.25, Math.max(0, (now - last) / 1000)); last = now;
  loopT = (loopT + dt) % LOOP;
  U.uTime.value += dt;
  render(loopT);
  requestAnimationFrame(tick);
}
function play() { if (playing || reduced || !(tabOn && heroOn)) return; playing = true; last = performance.now(); requestAnimationFrame(tick); }
document.addEventListener('visibilitychange', () => { tabOn = !document.hidden; play(); });
if (hero && 'IntersectionObserver' in window) new IntersectionObserver(es => { heroOn = es[0].isIntersecting; play(); }, { threshold: 0 }).observe(hero);

/* reduced motion: no autoplay. One composed still: the whole business, lit and connected. */
const STILL_T = 34.5;
root.classList.add('ready');
if (reduced) {
  root.classList.add('still');
  render(STILL_T);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => render(STILL_T));
} else play();
window.__cortex = { seek: (t, hold) => { frozen = !!hold; loopT = ((t % LOOP) + LOOP) % LOOP; render(loopT); }, get t() { return loopT; }, LOOP };
