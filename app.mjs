import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const modelFileQueue = [];
let appReady = false;

window.__loadModelFile = (file) => {
  if (appReady && typeof window.__loadModelFileImpl === "function") {
    return window.__loadModelFileImpl(file);
  }
  modelFileQueue.push(file);
  window.setModelStatusEarly?.(`已选择 ${file.name}，正在准备引擎…`);
};
window.__loadModelFileImpl = window.__loadModelFile;
window.__particleAppBooted = true;

const MODEL_URL = "./duduniao.glb";
const MAX_PARTICLES = 380000;
const app = document.querySelector("#app");
const statusEl = document.querySelector("#status");
const progressSlider = document.querySelector("#progressSlider");
const progressText = document.querySelector("#progressText");
const fileInput = document.querySelector("#fileInput");
const cameraButton = document.querySelector("#cameraButton");
const gestureLabel = document.querySelector("#gestureLabel");
const countLabel = document.querySelector("#countLabel");
const emptyState = document.querySelector("#emptyState");
const emptyStateHint = document.querySelector("#emptyStateHint");
const modelStatusLine = document.querySelector("#modelStatusLine");
const EMPTY_HINT =
  "模型还没有载入。请点击右下角面板里的「选择 GLB」，选择同目录的 duduniao.glb。";
const videoEl = document.querySelector("#video");
const modeScale = document.querySelector("#modeScale");
const modeFist = document.querySelector("#modeFist");
const modeRotate = document.querySelector("#modeRotate");
const modeRoll = document.querySelector("#modeRoll");
const controlPanel = document.querySelector("#controlPanel");
const panelBody = document.querySelector("#panelBody");
const panelToggle = document.querySelector("#panelToggle");
const panelHandle = document.querySelector("#panelHandle");
const panelHandleText = document.querySelector("#panelHandleText");
const palettePicker = document.querySelector("#palettePicker");
const PANEL_COLLAPSED_KEY = "duduniao-panel-collapsed";
const PALETTE_STORAGE_KEY = "duduniao-palette";

const PALETTES = [
  { id: "A", name: "霓虹", colors: ["#22D3EE", "#A855F7", "#6366F1"] },
  { id: "B", name: "极光", colors: ["#34D399", "#38BDF8", "#C084FC"] },
  { id: "C", name: "晚霞", colors: ["#FB7185", "#FBBF24", "#E879F9"] },
  { id: "D", name: "彩虹", colors: ["#EF4444", "#EAB308", "#22C55E", "#3B82F6", "#A855F7"] },
  { id: "E", name: "糖果", colors: ["#F9A8D4", "#FDE68A", "#A7F3D0"] }
];

let currentPalette = 3;
let points = null;
let material = null;
let ripplePoints = null;
let rippleMaterial = null;
let bridgePoints = null;
let bridgeMaterial = null;
let modelBounds = null;
let idleIntensity = 0;
let targetIdleIntensity = 1;
let lastHandDriveAt = 0;
let lastSliderDriveAt = 0;
let targetProgress = 0;
let currentProgress = 0;
let manualProgress = 0;
let handControlActive = false;
let handsInstance = null;
let cameraStream = null;
let handLoopRunning = false;
let lastHandSeenAt = 0;
let activeGestureMode = "scale";
let previousIndexTip = null;
let previousRollAngle = null;
let resetPoseActive = false;
let modelStatus = "模型还没有载入。请点击「选择 GLB」，选择 duduniao.glb。";
let handStatus = "手势：未开启";
let renderer = null;
let controls = null;

function setPanelCollapsed(collapsed) {
  controlPanel.classList.toggle("collapsed", collapsed);
  panelToggle.setAttribute("aria-expanded", String(!collapsed));
  panelToggle.title = collapsed ? "展开面板" : "收起面板";
  panelHandleText.textContent = collapsed ? "向上展开" : "向下收起";
  try {
    localStorage.setItem(PANEL_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch (_) {}
}

function togglePanelCollapsed() {
  setPanelCollapsed(!controlPanel.classList.contains("collapsed"));
}

panelToggle.addEventListener("click", togglePanelCollapsed);
panelHandle.addEventListener("click", togglePanelCollapsed);

try {
  if (localStorage.getItem(PANEL_COLLAPSED_KEY) === "1") {
    setPanelCollapsed(true);
  }
  const savedPalette = Number(localStorage.getItem(PALETTE_STORAGE_KEY));
  if (savedPalette >= 0 && savedPalette < PALETTES.length) {
    currentPalette = savedPalette;
  }
} catch (_) {}

function applyPalette(index) {
  currentPalette = index;
  if (material?.uniforms?.uPalette) {
    material.uniforms.uPalette.value = index;
  }
  if (rippleMaterial?.uniforms?.uPalette) {
    rippleMaterial.uniforms.uPalette.value = index;
  }
  if (bridgeMaterial?.uniforms?.uPalette) {
    bridgeMaterial.uniforms.uPalette.value = index;
  }
  palettePicker.querySelectorAll("[data-palette]").forEach((button) => {
    button.classList.toggle("active", Number(button.dataset.palette) === index);
  });
  try {
    localStorage.setItem(PALETTE_STORAGE_KEY, String(index));
  } catch (_) {}
}

PALETTES.forEach((palette, index) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "palette-btn";
  button.dataset.palette = String(index);
  button.title = `${palette.id} · ${palette.name}`;
  const swatch = document.createElement("div");
  swatch.className = "palette-swatch";
  palette.colors.forEach((color) => {
    const span = document.createElement("span");
    span.style.background = color;
    swatch.appendChild(span);
  });
  const label = document.createElement("span");
  label.textContent = palette.id;
  button.append(swatch, label);
  button.addEventListener("click", () => applyPalette(index));
  palettePicker.appendChild(button);
});
applyPalette(currentPalette);

window.__particleAppBooted = true;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x05070b, 0.032);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.01, 120);
const defaultCameraPosition = new THREE.Vector3(0, 0.75, 7.2);
const defaultControlsTarget = new THREE.Vector3(0, 0, 0);
camera.position.copy(defaultCameraPosition);

const loader = new GLTFLoader();
const clock = new THREE.Clock();
const particleGroup = new THREE.Group();
scene.add(particleGroup);

const idleGroup = new THREE.Group();
particleGroup.add(idleGroup);
const HAND_RELEASE_HOLD = 1000;
const POSE_RESET_SPEED = 0.14;
const CAMERA_RESET_SPEED = 0.1;
const rotationVelocity = new THREE.Vector3();

const vertexShader = `
  attribute vec3 aOrigin;
  attribute vec3 aScatter;
  attribute vec3 aScreenScatter;
  attribute float aDistanceFactor;
  attribute float aLayer;
  attribute float aSizeScale;
  attribute vec3 aSeed;
  varying float vAlpha;
  varying float vLayer;
  varying float vDispersed;
  varying vec3 vColor;
  attribute float aFootWeight;
  uniform float uTime;
  uniform float uProgress;
  uniform float uIdle;
  uniform float uPalette;
  uniform float uPointSize;
  uniform vec3 uScreenScale;

  float easeInOutCubic(float x) {
    return x < 0.5 ? 4.0 * x * x * x : 1.0 - pow(-2.0 * x + 2.0, 3.0) * 0.5;
  }

  vec3 hsv2rgb(vec3 c) {
    vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
    return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
  }

  vec3 paletteLayerColor(float layer, float palette) {
    if (palette < 0.5) {
      vec3 core = vec3(0.133, 0.827, 0.933);
      vec3 mid = vec3(0.659, 0.333, 0.969);
      vec3 dust = vec3(0.388, 0.400, 0.945);
      return layer < 0.34 ? core : (layer < 0.67 ? mid : dust);
    }
    if (palette < 1.5) {
      vec3 core = vec3(0.204, 0.827, 0.600);
      vec3 mid = vec3(0.220, 0.745, 0.984);
      vec3 dust = vec3(0.753, 0.518, 0.988);
      return layer < 0.34 ? core : (layer < 0.67 ? mid : dust);
    }
    if (palette < 2.5) {
      vec3 core = vec3(0.984, 0.443, 0.522);
      vec3 mid = vec3(0.984, 0.749, 0.141);
      vec3 dust = vec3(0.910, 0.474, 0.976);
      return layer < 0.34 ? core : (layer < 0.67 ? mid : dust);
    }
    vec3 core = vec3(0.976, 0.659, 0.831);
    vec3 mid = vec3(0.992, 0.902, 0.541);
    vec3 dust = vec3(0.655, 0.953, 0.816);
    return layer < 0.34 ? core : (layer < 0.67 ? mid : dust);
  }

  vec3 paletteParticleColor(float layer, vec3 seed, float eased, float palette) {
    if (palette > 2.5 && palette < 3.5) {
      float hue = fract(seed.x * 0.937 + seed.y * 0.619 + seed.z * 0.401 + layer * 0.035);
      float sat = mix(0.92, 0.52, eased);
      float val = mix(1.0 - layer * 0.12, 0.76, eased * 0.22);
      vec3 rainbow = hsv2rgb(vec3(hue, sat, val));
      vec3 mist = vec3(0.9, 0.93, 1.0);
      return mix(rainbow, mix(rainbow, mist, 0.4), eased * 0.48);
    }
    vec3 layerColor = paletteLayerColor(layer, palette);
    if (palette < 0.5) {
      return mix(layerColor, mix(vec3(0.16, 0.84, 0.97), vec3(0.62, 0.38, 0.96), eased + layer * 0.12), eased * 0.74);
    }
    if (palette < 1.5) {
      return mix(layerColor, mix(vec3(0.2, 0.85, 0.75), vec3(0.55, 0.65, 0.95), eased), eased * 0.7);
    }
    if (palette < 2.5) {
      return mix(layerColor, mix(vec3(0.98, 0.55, 0.45), vec3(0.92, 0.45, 0.78), eased), eased * 0.72);
    }
    return mix(layerColor, mix(vec3(0.98, 0.82, 0.88), vec3(0.85, 0.92, 0.75), eased), eased * 0.65);
  }

  void main() {
    float eased = easeInOutCubic(uProgress);
    float layer = aLayer;
    float layerSpread = 1.0 + layer * 1.42;
    float layerShell = layer * 0.52;
    vLayer = layer;
    vDispersed = eased;

    vec3 floatOffset = vec3(
      sin(uTime * 1.32 + aSeed.x * 31.7),
      cos(uTime * 1.08 + aSeed.y * 26.1),
      sin(uTime * 1.46 + aSeed.z * 34.3)
    );
    float idleMask = uIdle * (1.0 - eased);
    float footBoost = 1.0 + aFootWeight * 0.7;
    vec3 idleFlow = vec3(
      sin(uTime * 0.9 + aSeed.x * 22.0 + aOrigin.y * 3.0),
      sin(uTime * 0.65 + aSeed.y * 18.0) * 0.42,
      cos(uTime * 0.82 + aSeed.z * 24.0 + aOrigin.x * 2.0)
    ) * idleMask * footBoost * 0.038;
    vec3 tangentFlow = vec3(
      cos(uTime * 0.45 + aOrigin.z * 6.0),
      0.0,
      sin(uTime * 0.45 + aOrigin.x * 6.0)
    ) * idleMask * footBoost * 0.024;
    vec3 modelPosition = aOrigin + floatOffset * (0.02 + layer * 0.01) + idleFlow + tangentFlow;

    float expansionBoost = 1.0 + eased * pow(aDistanceFactor, 1.15) * (2.8 + layer * 2.1);
    vec3 nebulaTarget = aScreenScatter * uScreenScale * expansionBoost * layerSpread;
    nebulaTarget += aScatter * eased * (0.42 + layerShell);
    nebulaTarget.y += sin(uTime * 0.9 + aSeed.y * 18.0) * eased * (0.08 + layer * 0.14);

    float swirl = uTime * (0.16 + aSeed.x * 0.24 + layer * 0.12) + aDistanceFactor * (2.2 + layer);
    float cs = cos(swirl * eased);
    float sn = sin(swirl * eased);
    nebulaTarget.xz = vec2(
      nebulaTarget.x * cs - nebulaTarget.z * sn,
      nebulaTarget.x * sn + nebulaTarget.z * cs
    );

    vec3 microJitter = vec3(
      sin(uTime * 5.4 + aSeed.x * 71.0),
      cos(uTime * 4.8 + aSeed.y * 63.0),
      sin(uTime * 5.9 + aSeed.z * 79.0)
    ) * eased * (0.018 + layer * 0.032);

    vec3 turbulence = vec3(
      sin(uTime * 3.1 + aSeed.x * 44.0),
      cos(uTime * 2.7 + aSeed.y * 39.0),
      sin(uTime * 3.6 + aSeed.z * 51.0)
    ) * (0.03 + eased * (0.48 + layer * 0.36));

    vec3 finalPosition = mix(modelPosition, nebulaTarget + turbulence + microJitter, eased);

    vec4 mvPosition = modelViewMatrix * vec4(finalPosition, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float regroupedBoost = 1.0 + (1.0 - eased) * 0.62;
    float tierSize = mix(1.34, mix(0.86, 0.45, layer), eased);
    float sizeBoost = 0.92 + eased * (1.45 + layer * 0.85);
    gl_PointSize = uPointSize * aSizeScale * tierSize * sizeBoost * regroupedBoost * (440.0 / max(0.18, -mvPosition.z));

    float coreAlpha = mix(0.92, 0.82, eased);
    float midAlpha = mix(0.78, 0.58, eased);
    float dustAlpha = mix(0.62, 0.46, eased);
    float layerAlpha = layer < 0.34 ? coreAlpha : (layer < 0.67 ? midAlpha : dustAlpha);
    vAlpha = layerAlpha * (0.96 + eased * 0.24) * (1.0 + idleMask * 0.06 * sin(uTime * 2.2 + aSeed.x * 9.0));

    vColor = paletteParticleColor(layer, aSeed, eased, uPalette);
  }
`;

const fragmentShader = `
  varying float vAlpha;
  varying float vLayer;
  varying float vDispersed;
  varying vec3 vColor;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float dist = length(uv);
    float grain = 0.88 + 0.12 * fract(sin(dot(uv * 140.0, vec2(12.9898, 78.233))) * 43758.5453);

    float coreR = mix(0.11, 0.06 + vLayer * 0.025, vDispersed);
    float haloR = mix(0.32, 0.52 + vLayer * 0.07, vDispersed);

    float core = (1.0 - smoothstep(0.0, coreR, dist)) * mix(1.05, 0.42, vLayer);
    float halo = (1.0 - smoothstep(0.05, haloR, dist)) * 0.44;
    float ring = (1.0 - smoothstep(0.16, 0.28, abs(dist - (0.24 + vLayer * 0.1)))) * vDispersed * (0.32 + vLayer * 0.22);
    float speckle = (1.0 - smoothstep(0.0, 0.1, dist)) * mix(0.22, 0.28, vDispersed) * grain;

    float alpha = (core + halo + ring + speckle) * vAlpha * grain;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(vColor * (1.1 + core * 0.5), min(alpha * 1.08, 1.0));
  }
`;

const rippleVertexShader = `
  attribute float aRing;
  attribute float aPhase;
  attribute float aRadiusNorm;
  uniform float uTime;
  uniform float uIdle;
  uniform float uPalette;
  uniform float uFootY;
  uniform vec2 uRadii;
  varying float vAlpha;
  varying float vCrest;
  varying vec3 vColor;

  vec3 hsv2rgb(vec3 c) {
    vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
    return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
  }

  vec3 paletteRippleColor(float angle, float r0, float crest, float bandGain, float uTime, float aRing, float palette) {
    if (palette > 2.5 && palette < 3.5) {
      float hue = fract(angle * 0.159 + uTime * 0.055 + aRing * 0.018 + r0 * 0.08);
      return hsv2rgb(vec3(hue, 0.62 + crest * 0.22, 0.8 + bandGain * 0.12));
    }
    if (palette < 0.5) {
      return mix(vec3(0.12, 0.72, 0.96), vec3(0.48, 0.4, 0.95), bandGain + crest * 0.22);
    }
    if (palette < 1.5) {
      return mix(vec3(0.15, 0.78, 0.68), vec3(0.45, 0.62, 0.95), bandGain + crest * 0.2);
    }
    if (palette < 2.5) {
      return mix(vec3(0.95, 0.45, 0.55), vec3(0.85, 0.55, 0.75), bandGain + crest * 0.2);
    }
    return mix(vec3(0.92, 0.7, 0.82), vec3(0.75, 0.88, 0.7), bandGain + crest * 0.18);
  }

  void main() {
    float angle = aPhase;
    float r0 = aRadiusNorm;
    float wavePhase = r0 * 14.0 - uTime * 2.1 + aRing;
    float crest = 0.5 + 0.5 * sin(wavePhase);
    float spread = sin(r0 * 10.0 - uTime * 1.55 + aPhase * 0.3);
    float travel = fract(uTime * 0.34 - r0 * 0.72);
    float ringPulse = exp(-pow((travel - 0.5) * 5.5, 2.0));
    float r = r0 + spread * 0.04 * uIdle;

    vec3 pos;
    pos.x = cos(angle) * r * uRadii.x;
    pos.z = sin(angle) * r * uRadii.y;
    pos.y = uFootY + sin(wavePhase) * 0.032 * uIdle;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float centerDim = mix(0.62, 1.0, smoothstep(0.0, 0.22, r0));
    float bandGain = smoothstep(0.04, 0.2, r0) * (1.0 - smoothstep(0.86, 1.02, r0));
    float outerFade = 1.0 - smoothstep(0.94, 1.06, r0);
    float spreadBoost = 0.95 + r0 * 0.55;
    gl_PointSize = 0.027 * spreadBoost * (0.78 + crest * 0.52 + ringPulse * 0.22) * uIdle * (440.0 / max(0.2, -mvPosition.z));

    vCrest = crest;
    vAlpha = (0.42 + crest * 0.48 + ringPulse * 0.3) * centerDim * (0.72 + bandGain * 0.32) * outerFade * uIdle;
    vColor = paletteRippleColor(angle, r0, crest, bandGain, uTime, aRing, uPalette);
  }
`;

const rippleFragmentShader = `
  varying float vAlpha;
  varying float vCrest;
  varying vec3 vColor;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float dist = length(uv);
    float core = 1.0 - smoothstep(0.0, 0.2, dist);
    float halo = (1.0 - smoothstep(0.05, 0.38, dist)) * 0.35;
    float alpha = (core * 0.7 + halo * 0.5) * (0.75 + vCrest * 0.35) * vAlpha;
    if (alpha < 0.006) discard;
    gl_FragColor = vec4(vColor * (1.05 + core * 0.4), min(alpha * 1.1, 1.0));
  }
`;

const bridgeVertexShader = `
  attribute vec3 aStart;
  attribute vec3 aEnd;
  attribute float aAlong;
  attribute float aSeed;
  uniform float uTime;
  uniform float uIdle;
  uniform float uPalette;
  varying float vAlpha;
  varying vec3 vColor;

  vec3 hsv2rgb(vec3 c) {
    vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
    return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
  }

  vec3 paletteBridgeColor(float along, float seed, float pulse, float uTime, float palette) {
    if (palette > 2.5 && palette < 3.5) {
      float hue = fract(seed * 0.71 + along * 0.29 + uTime * 0.045);
      return hsv2rgb(vec3(hue, 0.82 + pulse * 0.1, 0.88));
    }
    if (palette < 0.5) {
      return mix(vec3(0.14, 0.84, 0.98), vec3(0.66, 0.34, 0.96), along * 0.55 + pulse * 0.12);
    }
    if (palette < 1.5) {
      return mix(vec3(0.18, 0.88, 0.78), vec3(0.5, 0.55, 0.95), along * 0.5 + pulse * 0.1);
    }
    if (palette < 2.5) {
      return mix(vec3(0.98, 0.5, 0.55), vec3(0.9, 0.6, 0.75), along * 0.5 + pulse * 0.1);
    }
    return mix(vec3(0.98, 0.72, 0.85), vec3(0.72, 0.9, 0.72), along * 0.5 + pulse * 0.1);
  }

  void main() {
    vec3 pos = mix(aStart, aEnd, aAlong);
    vec3 dir = normalize(aEnd - aStart);
    float pulse = sin(uTime * 1.55 - aAlong * 14.0 + aSeed * 6.283);
    pos += dir * pulse * 0.028 * uIdle;
    vec3 side = vec3(-dir.z, 0.0, dir.x);
    float sideLen = length(side);
    if (sideLen > 0.001) {
      side /= sideLen;
    } else {
      side = vec3(1.0, 0.0, 0.0);
    }
    pos += side * sin(uTime * 2.1 + aSeed * 12.0) * 0.012 * uIdle * (1.0 - aAlong);

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = 0.014 * (0.88 + 0.58 * (0.5 + 0.5 * pulse)) * uIdle * (330.0 / max(0.2, -mvPosition.z));

    vAlpha = (0.5 + 0.58 * (0.5 + 0.5 * pulse)) * uIdle * (1.0 - abs(aAlong - 0.5) * 0.3);
    vColor = paletteBridgeColor(aAlong, aSeed, pulse, uTime, uPalette);
  }
`;

const bridgeFragmentShader = `
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float dist = length(uv);
    float core = 1.0 - smoothstep(0.0, 0.35, dist);
    float alpha = core * vAlpha;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

function flushModelFileQueue() {
  window.__loadModelFileImpl = loadModelFromFile;
  window.__loadModelFile = loadModelFromFile;
  appReady = true;
  if (!modelFileQueue.length) return;
  const queued = modelFileQueue.splice(0, modelFileQueue.length);
  for (const file of queued) {
    void loadModelFromFile(file);
  }
}

flushModelFileQueue();

try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 2.4;
  controls.maxDistance = 12;
} catch (error) {
  window.setModelStatusEarly?.(`WebGL 初始化失败：${error.message}。请换 Chrome/Edge 或更新显卡驱动`);
  console.error(error);
}

scene.add(new THREE.AmbientLight(0xffffff, 0.6));

window.addEventListener("error", (event) => {
  setStatus(`页面脚本错误：${event.message}`);
});

window.addEventListener("unhandledrejection", (event) => {
  setStatus(`异步错误：${event.reason?.message || event.reason || "未知错误"}`);
});

function setStatus(message) {
  statusEl.textContent = message;
}

function updateEmptyStateVisibility() {
  if (!emptyState) return;
  emptyState.classList.toggle("hidden", Boolean(points));
}

function setModelStatus(message) {
  modelStatus = message;
  setStatus(message);
  const hasError = /失败|错误|没有可采样/i.test(message);
  const loading = /正在|解析|采样|读入|初始化/i.test(message);

  if (emptyStateHint) {
    emptyStateHint.textContent = message || EMPTY_HINT;
    emptyStateHint.classList.toggle("text-rose-300", hasError);
    emptyStateHint.classList.toggle("text-cyan-200/90", loading && !hasError);
    emptyStateHint.classList.toggle("text-slate-300", !message || (!hasError && !loading));
  }

  if (modelStatusLine) {
    modelStatusLine.textContent = message ? `模型：${message}` : "模型：等待载入";
    modelStatusLine.classList.toggle("text-rose-300", hasError);
    modelStatusLine.classList.toggle("text-cyan-200/90", loading && !hasError);
    modelStatusLine.classList.toggle("text-slate-400", !message);
  }

  updateEmptyStateVisibility();
}

function isInformativeStatus(message) {
  return /失败|错误|file:\/\//i.test(message);
}

function setHandStatus(message) {
  handStatus = message;
  gestureLabel.textContent = message;
}

function setActiveGestureMode(mode) {
  activeGestureMode = mode;
  const activeClass = "text-cyan-200";
  modeScale.classList.toggle(activeClass, mode === "scale");
  modeFist.classList.toggle(activeClass, mode === "fist");
  modeRotate.classList.toggle(activeClass, mode === "rotate");
  modeRoll.classList.toggle(activeClass, mode === "roll");
}

function isFistGesture(state) {
  return state.extendedCount === 0 && state.openness < 0.28;
}

function updatePoseReset() {
  if (!resetPoseActive) return false;

  particleGroup.rotation.x = THREE.MathUtils.lerp(particleGroup.rotation.x, 0, POSE_RESET_SPEED);
  particleGroup.rotation.y = THREE.MathUtils.lerp(particleGroup.rotation.y, 0, POSE_RESET_SPEED);
  particleGroup.rotation.z = THREE.MathUtils.lerp(particleGroup.rotation.z, 0, POSE_RESET_SPEED);
  rotationVelocity.set(0, 0, 0);

  camera.position.lerp(defaultCameraPosition, CAMERA_RESET_SPEED);
  controls.target.lerp(defaultControlsTarget, CAMERA_RESET_SPEED);

  const rotSettled =
    Math.abs(particleGroup.rotation.x) < 0.002 &&
    Math.abs(particleGroup.rotation.y) < 0.002 &&
    Math.abs(particleGroup.rotation.z) < 0.002;
  const camSettled =
    camera.position.distanceTo(defaultCameraPosition) < 0.05 &&
    controls.target.distanceTo(defaultControlsTarget) < 0.02;

  if (rotSettled && camSettled) {
    particleGroup.rotation.set(0, 0, 0);
    camera.position.copy(defaultCameraPosition);
    controls.target.copy(defaultControlsTarget);
    resetPoseActive = false;
  }

  return resetPoseActive;
}

function updateScreenScale() {
  const distance = camera.position.length();
  const visibleHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * distance;
  const visibleWidth = visibleHeight * camera.aspect;

  if (material) {
    material.uniforms.uScreenScale.value.set(
      visibleWidth * 0.92,
      visibleHeight * 0.86,
      Math.max(3.6, visibleHeight * 0.55)
    );
  }

}

const _footWorld = new THREE.Vector3();

function updateRippleUniforms() {
  if (!rippleMaterial || !modelBounds) return;
  rippleMaterial.uniforms.uFootY.value = modelBounds.footY;

  particleGroup.updateMatrixWorld();
  _footWorld.set(0, modelBounds.footY, 0).applyMatrix4(particleGroup.matrixWorld);
  const dist = Math.max(0.5, camera.position.distanceTo(_footWorld));
  const visibleHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * dist;
  const visibleWidth = visibleHeight * camera.aspect;
  const rippleRX = visibleWidth * 0.68;
  const rippleRZ = visibleHeight * 0.66;
  rippleMaterial.uniforms.uRadii.value.set(rippleRX, rippleRZ);

  if (ripplePoints?.geometry?.boundingSphere) {
    ripplePoints.geometry.boundingSphere.center.set(0, modelBounds.footY, 0);
    ripplePoints.geometry.boundingSphere.radius = Math.max(rippleRX, rippleRZ) * 1.08;
  }
}

function createParticleMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0 },
      uIdle: { value: 0 },
      uPalette: { value: currentPalette },
      uPointSize: { value: 0.023 },
      uScreenScale: { value: new THREE.Vector3(6, 3.5, 2.8) }
    },
    vertexShader,
    fragmentShader,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false
  });
}

function createRippleMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIdle: { value: 0 },
      uPalette: { value: currentPalette },
      uFootY: { value: 0 },
      uRadii: { value: new THREE.Vector2(1.2, 0.9) }
    },
    vertexShader: rippleVertexShader,
    fragmentShader: rippleFragmentShader,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false
  });
}

function createBridgeMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIdle: { value: 0 },
      uPalette: { value: currentPalette }
    },
    vertexShader: bridgeVertexShader,
    fragmentShader: bridgeFragmentShader,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false
  });
}

function disposeIdleLayers() {
  if (ripplePoints) {
    idleGroup.remove(ripplePoints);
    ripplePoints.geometry.dispose();
    ripplePoints.material.dispose();
    ripplePoints = null;
  }
  if (bridgePoints) {
    idleGroup.remove(bridgePoints);
    bridgePoints.geometry.dispose();
    bridgePoints.material.dispose();
    bridgePoints = null;
  }
  rippleMaterial = null;
  bridgeMaterial = null;
}

function buildIdleLayers(origins, count, bounds) {
  disposeIdleLayers();

  const RIPPLE_COUNT = 22000;
  const ripplePositions = new Float32Array(RIPPLE_COUNT * 3);
  const aRing = new Float32Array(RIPPLE_COUNT);
  const aPhase = new Float32Array(RIPPLE_COUNT);
  const aRadiusNorm = new Float32Array(RIPPLE_COUNT);
  let rippleIndex = 0;

  while (rippleIndex < RIPPLE_COUNT) {
    const angle = Math.random() * Math.PI * 2;
    const roll = Math.random();
    let radiusNorm;
    if (roll < 0.12) {
      radiusNorm = Math.random() * 0.1;
    } else {
      radiusNorm = 0.08 + Math.sqrt(Math.random()) * 0.96;
    }
    ripplePositions[rippleIndex * 3] = Math.cos(angle) * radiusNorm * bounds.rippleRX;
    ripplePositions[rippleIndex * 3 + 1] = bounds.footY;
    ripplePositions[rippleIndex * 3 + 2] = Math.sin(angle) * radiusNorm * bounds.rippleRZ;
    aRing[rippleIndex] = radiusNorm * 6.0 + Math.random();
    aPhase[rippleIndex] = angle;
    aRadiusNorm[rippleIndex] = radiusNorm;
    rippleIndex += 1;
  }

  const rippleGeometry = new THREE.BufferGeometry();
  rippleGeometry.setAttribute("position", new THREE.BufferAttribute(ripplePositions, 3));
  rippleGeometry.setAttribute("aRing", new THREE.BufferAttribute(aRing, 1));
  rippleGeometry.setAttribute("aPhase", new THREE.BufferAttribute(aPhase, 1));
  rippleGeometry.setAttribute("aRadiusNorm", new THREE.BufferAttribute(aRadiusNorm, 1));
  rippleGeometry.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(0, bounds.footY, 0),
    Math.max(bounds.rippleRX, bounds.rippleRZ) * 1.2
  );

  rippleMaterial = createRippleMaterial();
  ripplePoints = new THREE.Points(rippleGeometry, rippleMaterial);
  ripplePoints.frustumCulled = false;
  ripplePoints.renderOrder = 2;
  idleGroup.add(ripplePoints);
  updateRippleUniforms();

  const footCandidates = [];
  const footThreshold = bounds.minY + bounds.modelHeight * 0.22;
  for (let i = 0; i < count; i += 1) {
    if (origins[i * 3 + 1] <= footThreshold) {
      footCandidates.push(i);
    }
  }

  const STRANDS = 8;
  const PTS_PER_STRAND = 42;
  const bridgeCount = STRANDS * PTS_PER_STRAND;
  const bridgePositions = new Float32Array(bridgeCount * 3);
  const aStart = new Float32Array(bridgeCount * 3);
  const aEnd = new Float32Array(bridgeCount * 3);
  const aAlong = new Float32Array(bridgeCount);
  const aSeed = new Float32Array(bridgeCount);
  const startVec = new THREE.Vector3();
  const endVec = new THREE.Vector3();
  let bridgeIndex = 0;

  for (let strand = 0; strand < STRANDS; strand += 1) {
    const angle = (strand / STRANDS) * Math.PI * 2 + 0.15;
    const pick =
      footCandidates.length > 0
        ? footCandidates[Math.floor(Math.random() * footCandidates.length)]
        : Math.floor(Math.random() * count);
    startVec.set(origins[pick * 3], origins[pick * 3 + 1], origins[pick * 3 + 2]);
    const endR = 0.05 + Math.random() * 0.06;
    endVec.set(0, bounds.footY, 0);
    endVec.x += Math.cos(angle) * endR * bounds.bridgeRX;
    endVec.z += Math.sin(angle) * endR * bounds.bridgeRZ;
    startVec.y = THREE.MathUtils.lerp(startVec.y, bounds.footY + bounds.modelHeight * 0.06, 0.65);

    for (let p = 0; p < PTS_PER_STRAND; p += 1) {
      const along = p / Math.max(1, PTS_PER_STRAND - 1);
      const ix = bridgeIndex * 3;
      aStart[ix] = startVec.x;
      aStart[ix + 1] = startVec.y;
      aStart[ix + 2] = startVec.z;
      aEnd[ix] = endVec.x;
      aEnd[ix + 1] = endVec.y;
      aEnd[ix + 2] = endVec.z;
      bridgePositions[ix] = startVec.x + (endVec.x - startVec.x) * along;
      bridgePositions[ix + 1] = startVec.y + (endVec.y - startVec.y) * along;
      bridgePositions[ix + 2] = startVec.z + (endVec.z - startVec.z) * along;
      aAlong[bridgeIndex] = along;
      aSeed[bridgeIndex] = Math.random();
      bridgeIndex += 1;
    }
  }

  const bridgeGeometry = new THREE.BufferGeometry();
  bridgeGeometry.setAttribute("position", new THREE.BufferAttribute(bridgePositions, 3));
  bridgeGeometry.setAttribute("aStart", new THREE.BufferAttribute(aStart, 3));
  bridgeGeometry.setAttribute("aEnd", new THREE.BufferAttribute(aEnd, 3));
  bridgeGeometry.setAttribute("aAlong", new THREE.BufferAttribute(aAlong, 1));
  bridgeGeometry.setAttribute("aSeed", new THREE.BufferAttribute(aSeed, 1));

  bridgeMaterial = createBridgeMaterial();
  bridgePoints = new THREE.Points(bridgeGeometry, bridgeMaterial);
  bridgePoints.frustumCulled = false;
  bridgePoints.renderOrder = 3;
  idleGroup.add(bridgePoints);
}

function updateIdleIntensity() {
  const now = performance.now();
  const handDriving =
    handControlActive &&
    now - lastHandDriveAt < 450 &&
    (targetProgress > 0.06 || Math.abs(targetProgress - currentProgress) > 0.02);
  const sliderDriving = now - lastSliderDriveAt < 450;
  const dispersed = currentProgress > 0.18 || targetProgress > 0.16;

  if (dispersed || handDriving || sliderDriving) {
    targetIdleIntensity = 0;
  } else if (currentProgress < 0.08) {
    targetIdleIntensity = 1;
  } else {
    targetIdleIntensity = THREE.MathUtils.clamp(1 - (currentProgress - 0.08) / 0.12, 0, 1);
  }

  idleIntensity += (targetIdleIntensity - idleIntensity) * 0.1;
  if (points && targetIdleIntensity > 0.5) {
    idleIntensity = Math.max(idleIntensity, 0.72);
  }
}

function buildSurfaceSamplers(root) {
  root.updateMatrixWorld(true);
  const samplers = [];
  let totalArea = 0;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();

  root.traverse((node) => {
    if (!node.isMesh || !node.geometry?.attributes?.position) return;
    const position = node.geometry.attributes.position;
    const index = node.geometry.index;
    const triangleCount = index ? Math.floor(index.count / 3) : Math.floor(position.count / 3);
    const cumulative = new Float32Array(triangleCount);
    let areaSum = 0;

    for (let i = 0; i < triangleCount; i += 1) {
      const ia = index ? index.getX(i * 3) : i * 3;
      const ib = index ? index.getX(i * 3 + 1) : i * 3 + 1;
      const ic = index ? index.getX(i * 3 + 2) : i * 3 + 2;
      a.fromBufferAttribute(position, ia).applyMatrix4(node.matrixWorld);
      b.fromBufferAttribute(position, ib).applyMatrix4(node.matrixWorld);
      c.fromBufferAttribute(position, ic).applyMatrix4(node.matrixWorld);
      areaSum += ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() * 0.5;
      cumulative[i] = areaSum;
    }

    if (areaSum > 0) {
      totalArea += areaSum;
      samplers.push({ mesh: node, position, index, triangleCount, cumulative, areaSum, totalArea });
    }
  });

  if (!samplers.length) {
    throw new Error("模型中没有可采样的网格表面。");
  }

  return { samplers, totalArea };
}

function binarySearchCumulative(cumulative, value) {
  let low = 0;
  let high = cumulative.length - 1;

  while (low < high) {
    const mid = (low + high) >> 1;
    if (value <= cumulative[mid]) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }

  return low;
}

function pickSampler(samplers, totalArea) {
  const value = Math.random() * totalArea;
  let low = 0;
  let high = samplers.length - 1;

  while (low < high) {
    const mid = (low + high) >> 1;
    if (value <= samplers[mid].totalArea) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }

  return samplers[low];
}

function sampleModelSurface(root, count) {
  const { samplers, totalArea } = buildSurfaceSamplers(root);
  const sampled = new Float32Array(count * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const point = new THREE.Vector3();

  for (let i = 0; i < count; i += 1) {
    const sampler = pickSampler(samplers, totalArea);
    const localAreaValue = Math.random() * sampler.areaSum;
    const triangleIndex = binarySearchCumulative(sampler.cumulative, localAreaValue);
    const ia = sampler.index ? sampler.index.getX(triangleIndex * 3) : triangleIndex * 3;
    const ib = sampler.index ? sampler.index.getX(triangleIndex * 3 + 1) : triangleIndex * 3 + 1;
    const ic = sampler.index ? sampler.index.getX(triangleIndex * 3 + 2) : triangleIndex * 3 + 2;

    a.fromBufferAttribute(sampler.position, ia).applyMatrix4(sampler.mesh.matrixWorld);
    b.fromBufferAttribute(sampler.position, ib).applyMatrix4(sampler.mesh.matrixWorld);
    c.fromBufferAttribute(sampler.position, ic).applyMatrix4(sampler.mesh.matrixWorld);

    let r1 = Math.random();
    let r2 = Math.random();
    if (r1 + r2 > 1) {
      r1 = 1 - r1;
      r2 = 1 - r2;
    }

    point.copy(a).addScaledVector(b.sub(a), r1).addScaledVector(c.sub(a), r2);
    const ix = i * 3;
    sampled[ix] = point.x;
    sampled[ix + 1] = point.y;
    sampled[ix + 2] = point.z;
  }

  return sampled;
}

function normalizeArrayBuffer(data) {
  if (data instanceof ArrayBuffer) return data;
  if (ArrayBuffer.isView(data)) {
    return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  }
  throw new Error("无效的模型二进制数据");
}

function buildPointsFromGLTF(gltf) {
  setModelStatus("正在按模型表面采样粒子...");
  const sampled = sampleModelSurface(gltf.scene, MAX_PARTICLES);
  const count = sampled.length / 3;
  if (!count) {
    throw new Error("采样结果为 0，请换一个包含网格的 GLB/GLTF。");
  }
  const box = new THREE.Box3();
  const temp = new THREE.Vector3();

  for (let i = 0; i < count; i += 1) {
    box.expandByPoint(temp.set(sampled[i * 3], sampled[i * 3 + 1], sampled[i * 3 + 2]));
  }

  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const scale = 2.82 / Math.max(size.x, size.y, size.z);

  const origins = new Float32Array(count * 3);
  const scatters = new Float32Array(count * 3);
  const screenScatters = new Float32Array(count * 3);
  const distanceFactors = new Float32Array(count);
  const layers = new Float32Array(count);
  const sizeScales = new Float32Array(count);
  const footWeights = new Float32Array(count);
  const seeds = new Float32Array(count * 3);
  const positions = new Float32Array(count * 3);
  const outward = new THREE.Vector3();
  const randomDirection = new THREE.Vector3();
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < count; i += 1) {
    const ix = i * 3;
    const x = (sampled[ix] - center.x) * scale;
    const y = (sampled[ix + 1] - center.y) * scale;
    const z = (sampled[ix + 2] - center.z) * scale;
    origins[ix] = positions[ix] = x;
    origins[ix + 1] = positions[ix + 1] = y;
    origins[ix + 2] = positions[ix + 2] = z;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;

    const sx = Math.random();
    const sy = Math.random();
    const sz = Math.random();
    seeds[ix] = sx;
    seeds[ix + 1] = sy;
    seeds[ix + 2] = sz;

    const layerRoll = Math.random();
    const layer = layerRoll < 0.36 ? 0 : (layerRoll < 0.7 ? 0.5 : 1);
    layers[i] = layer;
    sizeScales[i] =
      layer < 0.25
        ? 1.05 + Math.random() * 0.75
        : layer < 0.6
          ? 0.72 + Math.random() * 0.48
          : 0.38 + Math.random() * 0.32;

    outward.set(x, y, z);
    if (outward.lengthSq() < 1e-6) outward.set(sx - 0.5, sy - 0.5, sz - 0.5);
    outward.normalize();
    randomDirection.set(sx - 0.5, sy - 0.5, sz - 0.5).normalize();
    const shellPush = 1.2 + layer * 1.8 + Math.random() * (1.6 + layer);
    outward.multiplyScalar(shellPush).add(randomDirection.multiplyScalar(0.85 + Math.random() * (1.4 + layer * 0.8)));
    scatters[ix] = outward.x;
    scatters[ix + 1] = outward.y;
    scatters[ix + 2] = outward.z;

    const angle = Math.random() * Math.PI * 2;
    const layerSpread = 1.05 + layer * 1.55;
    const radius = Math.pow(Math.random(), 0.32) * (0.38 + Math.random() * 1.15) * layerSpread;
    const band = Math.sin(angle * 2.0 + sx * 6.28) * (0.1 + layer * 0.08);
    const shellWave = Math.sin(angle * (3.0 + layer * 2.0) + sy * 9.4) * (0.06 + layer * 0.1);
    screenScatters[ix] = Math.cos(angle) * radius + shellWave * 0.35;
    screenScatters[ix + 1] = Math.sin(angle) * radius * (0.58 + sy * 0.62 + layer * 0.12) + band;
    screenScatters[ix + 2] = (sz - 0.5) * (1.2 + layer * 0.95) + Math.sin(angle * 3.0) * (0.14 + layer * 0.12);
    distanceFactors[i] = Math.min(1, Math.sqrt(x * x + y * y + z * z) / 1.35);
  }

  const modelHeight = maxY - minY;
  for (let i = 0; i < count; i += 1) {
    const y = origins[i * 3 + 1];
    footWeights[i] = THREE.MathUtils.smoothstep(minY + modelHeight * 0.3, minY + modelHeight * 0.02, y);
  }

  modelBounds = {
    minY,
    maxY,
    modelHeight,
    footY: minY - modelHeight * 0.02,
    rippleRX: Math.max(size.x * scale * 0.92, 1.35),
    rippleRZ: Math.max(size.z * scale * 0.74, 1.05),
    bridgeRX: Math.max(size.x * scale * 0.14, 0.22),
    bridgeRZ: Math.max(size.z * scale * 0.11, 0.18)
  };

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aOrigin", new THREE.BufferAttribute(origins, 3));
  geometry.setAttribute("aScatter", new THREE.BufferAttribute(scatters, 3));
  geometry.setAttribute("aScreenScatter", new THREE.BufferAttribute(screenScatters, 3));
  geometry.setAttribute("aDistanceFactor", new THREE.BufferAttribute(distanceFactors, 1));
  geometry.setAttribute("aLayer", new THREE.BufferAttribute(layers, 1));
  geometry.setAttribute("aSizeScale", new THREE.BufferAttribute(sizeScales, 1));
  geometry.setAttribute("aFootWeight", new THREE.BufferAttribute(footWeights, 1));
  geometry.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 3));
  geometry.computeBoundingSphere();

  if (points) {
    particleGroup.remove(points);
    points.geometry.dispose();
    points.material.dispose();
  }

  material = createParticleMaterial();
  applyPalette(currentPalette);
  updateScreenScale();
  points = new THREE.Points(geometry, material);
  points.renderOrder = 1;
  particleGroup.add(points);
  buildIdleLayers(origins, count, modelBounds);
  applyPalette(currentPalette);
  idleIntensity = 1;
  targetIdleIntensity = 1;
  updateEmptyStateVisibility();
  countLabel.textContent = `粒子：${count.toLocaleString("zh-CN")}`;
  setModelStatus("载入完成");
}

function parseModelBuffer(buffer, path = "") {
  const arrayBuffer = normalizeArrayBuffer(buffer);
  setModelStatus("模型已读入，正在解析顶点...");
  loader.parse(
    arrayBuffer,
    path,
    (gltf) => {
      try {
        buildPointsFromGLTF(gltf);
      } catch (error) {
        setModelStatus(`粒子生成失败：${error.message}`);
      }
    },
    (error) => {
      setModelStatus(`模型解析失败：${error.message || "请确认选择的是 GLB/GLTF 文件"}`);
    }
  );
}

async function loadModelFromFile(file) {
  setModelStatus(`正在读取 ${file.name}...`);
  try {
    const buffer = await file.arrayBuffer();
    parseModelBuffer(buffer, file.name);
  } catch (error) {
    setModelStatus(`文件读取失败：${error.message}`);
  }
}

flushModelFileQueue();

function loadModelFromURL(url) {
  if (window.location.protocol === "file:") {
    setModelStatus("当前是 file:// 打开，请用本地服务访问，或点击「选择 GLB」手动载入。");
    return;
  }

  setModelStatus("正在加载 duduniao.glb...");

  const fallbackTimer = window.setTimeout(() => {
    if (!points) {
      setModelStatus("自动加载超时。请确认根目录有 duduniao.glb，或点击「选择 GLB」手动载入。");
    }
  }, 8000);

  loader.load(
    url,
    (gltf) => {
      window.clearTimeout(fallbackTimer);
      try {
        buildPointsFromGLTF(gltf);
      } catch (error) {
        setModelStatus(`粒子生成失败：${error.message}`);
      }
    },
    (xhr) => {
      if (xhr.lengthComputable) {
        const percent = Math.round((xhr.loaded / xhr.total) * 100);
        setModelStatus(`正在加载 duduniao.glb ${percent}%...`);
      }
    },
    (error) => {
      window.clearTimeout(fallbackTimer);
      const detail = error?.message || String(error);
      setModelStatus(
        `自动加载失败（${detail}）。请把 duduniao.glb 放在项目根目录，或点击「选择 GLB」手动选择文件。`
      );
    }
  );
}

function updateProgressUI(value) {
  progressText.textContent = `${Math.round(value * 100)}%`;
  progressSlider.value = String(value);
}

function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z || 0) - (b.z || 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function getFingerState(landmarks) {
  const wrist = landmarks[0];
  const fingerTips = [8, 12, 16, 20];
  const fingerPips = [6, 10, 14, 18];
  const extended = [];

  for (let i = 0; i < fingerTips.length; i += 1) {
    const tip = landmarks[fingerTips[i]];
    const pip = landmarks[fingerPips[i]];
    extended.push(distance(tip, wrist) > distance(pip, wrist) * 1.16);
  }

  const thumbExtended = distance(landmarks[4], wrist) > distance(landmarks[3], wrist) * 1.12;
  const allExtended = [thumbExtended, ...extended];
  const extendedCount = allExtended.filter(Boolean).length;

  const avgTipDistance = [4, 8, 12, 16, 20].reduce((sum, index) => sum + distance(landmarks[index], wrist), 0) / 5;
  const avgJointDistance = [3, 6, 10, 14, 18].reduce((sum, index) => sum + distance(landmarks[index], wrist), 0) / 5;
  const openness = THREE.MathUtils.clamp((avgTipDistance / Math.max(0.001, avgJointDistance) - 1.0) / 0.42, 0, 1);

  return {
    thumb: thumbExtended,
    index: extended[0],
    middle: extended[1],
    ring: extended[2],
    pinky: extended[3],
    extendedCount,
    openness
  };
}

function normalizeAngleDelta(delta) {
  if (delta > Math.PI) return delta - Math.PI * 2;
  if (delta < -Math.PI) return delta + Math.PI * 2;
  return delta;
}

function handleHandGesture(landmarks) {
  const state = getFingerState(landmarks);
  const indexTip = landmarks[8];
  const middleTip = landmarks[12];

  if (state.index && state.middle && !state.ring && !state.pinky) {
    setActiveGestureMode("roll");
    setHandStatus("手势：双指旋钮");
    const angle = Math.atan2(middleTip.y - indexTip.y, middleTip.x - indexTip.x);
    if (previousRollAngle !== null) {
      rotationVelocity.z += normalizeAngleDelta(angle - previousRollAngle) * 0.55;
    }
    previousRollAngle = angle;
    previousIndexTip = null;
    return;
  }

  if (state.index && !state.middle && !state.ring && !state.pinky) {
    setActiveGestureMode("rotate");
    setHandStatus("手势：食指旋转");
    if (previousIndexTip) {
      const dx = indexTip.x - previousIndexTip.x;
      const dy = indexTip.y - previousIndexTip.y;
      rotationVelocity.y += dx * 2.8;
      rotationVelocity.x += dy * 2.2;
    }
    previousIndexTip = { x: indexTip.x, y: indexTip.y };
    previousRollAngle = null;
    return;
  }

  previousIndexTip = null;
  previousRollAngle = null;

  if (isFistGesture(state)) {
    setActiveGestureMode("fist");
    targetProgress = 0;
    lastHandDriveAt = performance.now();
    resetPoseActive = true;
    rotationVelocity.set(0, 0, 0);
    setHandStatus("手势：握拳归位");
    return;
  }

  setActiveGestureMode("scale");

  if (state.extendedCount >= 4 || state.openness > 0.58) {
    targetProgress = THREE.MathUtils.lerp(targetProgress, state.openness, 0.35);
    lastHandDriveAt = performance.now();
    setHandStatus("手势：五指爆发");
    return;
  }

  setHandStatus("手势：五指张合");
  targetProgress = THREE.MathUtils.lerp(targetProgress, state.openness, 0.18);
  lastHandDriveAt = performance.now();
}

function holdThenRegroupWhenHandLost() {
  const elapsedSinceHand = performance.now() - lastHandSeenAt;
  previousIndexTip = null;
  previousRollAngle = null;

  if (elapsedSinceHand <= HAND_RELEASE_HOLD) {
    setHandStatus("手势：停留");
    return;
  }

  setHandStatus("手势：未检测");
  targetProgress = 0;
  resetPoseActive = true;
}

function waitForHandsLibrary(timeout = 8000) {
  const startedAt = performance.now();

  return new Promise((resolve, reject) => {
    const check = () => {
      if (window.Hands) {
        resolve();
        return;
      }

      if (performance.now() - startedAt > timeout) {
        reject(new Error("MediaPipe 资源加载超时。"));
        return;
      }

      window.setTimeout(check, 120);
    };

    check();
  });
}

async function startHandControl() {
  if (handControlActive) return;
  handControlActive = true;
  setHandStatus("手势：启动中");

  try {
    await waitForHandsLibrary();

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("当前页面环境不支持摄像头权限申请。");
    }

    if (!handsInstance) {
      handsInstance = new window.Hands({
        locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
      });

      handsInstance.setOptions({
        maxNumHands: 1,
        modelComplexity: 1,
        minDetectionConfidence: 0.68,
        minTrackingConfidence: 0.62
      });

      handsInstance.onResults((results) => {
        if (!results.multiHandLandmarks?.length) {
          holdThenRegroupWhenHandLost();
          return;
        }

        lastHandSeenAt = performance.now();
        handleHandGesture(results.multiHandLandmarks[0]);
      });
    }

    if (!cameraStream) {
      if (points) setStatus("正在申请摄像头权限...");
      cameraStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 }
        },
        audio: false
      });
      videoEl.srcObject = cameraStream;
      await videoEl.play();
    }

    if (!handLoopRunning) {
      handLoopRunning = true;
      runHandDetectionLoop();
    }

    setHandStatus("手势：检测中");
    if (!points && modelStatus && isInformativeStatus(modelStatus)) {
      setHandStatus(modelStatus);
    }
  } catch (error) {
    handControlActive = false;
    setHandStatus("手势：不可用");
    const cameraError = `摄像头启动失败：${error.message}。建议在 localhost 或 HTTPS 下打开。`;
    setStatus(cameraError);
    setHandStatus(points ? cameraError : (modelStatus && isInformativeStatus(modelStatus) ? modelStatus : "手势：不可用"));
  }
}

async function runHandDetectionLoop() {
  if (!handControlActive || !handsInstance || !videoEl.srcObject) {
    handLoopRunning = false;
    return;
  }

  if (videoEl.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    try {
      await handsInstance.send({ image: videoEl });
    } catch (error) {
      setHandStatus("手势：识别异常");
    }
  }

  requestAnimationFrame(runHandDetectionLoop);
}

progressSlider.addEventListener("input", () => {
  manualProgress = Number(progressSlider.value);
  if (!handControlActive) targetProgress = manualProgress;
  lastSliderDriveAt = performance.now();
  updateProgressUI(manualProgress);
});

cameraButton.addEventListener("click", startHandControl);

window.addEventListener("resize", () => {
  if (!renderer) return;
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  updateScreenScale();
  updateRippleUniforms();
});

function animate() {
  requestAnimationFrame(animate);
  if (!renderer || !controls) return;
  const elapsed = clock.getElapsedTime();
  const progressSpeed = targetProgress > currentProgress ? 0.13 : 0.055;
  currentProgress += (targetProgress - currentProgress) * progressSpeed;
  const regrouped = 1 - currentProgress;
  const poseResetting = updatePoseReset();

  if (!poseResetting) {
    rotationVelocity.x = THREE.MathUtils.clamp(rotationVelocity.x, -0.055, 0.055);
    rotationVelocity.y = THREE.MathUtils.clamp(rotationVelocity.y, -0.065, 0.065);
    rotationVelocity.z = THREE.MathUtils.clamp(rotationVelocity.z, -0.045, 0.045);
    particleGroup.rotation.y += (0.0015 + regrouped * 0.0018) + rotationVelocity.y;
    particleGroup.rotation.x += Math.sin(elapsed * 0.22) * 0.0008 * regrouped + rotationVelocity.x;
    particleGroup.rotation.z += Math.sin(elapsed * 0.16) * 0.00035 * regrouped + rotationVelocity.z;
    rotationVelocity.multiplyScalar(0.9);
  }

  updateIdleIntensity();

  if (material) {
    material.uniforms.uTime.value = elapsed;
    material.uniforms.uProgress.value = currentProgress;
    material.uniforms.uIdle.value = idleIntensity;
  }

  if (rippleMaterial) {
    updateRippleUniforms();
    rippleMaterial.uniforms.uTime.value = elapsed;
    rippleMaterial.uniforms.uIdle.value = idleIntensity;
  }

  if (bridgeMaterial) {
    bridgeMaterial.uniforms.uTime.value = elapsed;
    bridgeMaterial.uniforms.uIdle.value = idleIntensity;
  }

  if (Math.abs(Number(progressSlider.value) - currentProgress) > 0.004 && handControlActive) {
    updateProgressUI(currentProgress);
  }

  controls.update();
  renderer.render(scene, camera);
}

flushModelFileQueue();
if (!points && modelFileQueue.length === 0) {
  setModelStatus("请点击「选择 GLB」载入模型，或将 duduniao.glb 放在项目根目录");
}

try {
  loadModelFromURL(MODEL_URL);
  animate();
  window.setTimeout(startHandControl, 800);
} catch (error) {
  window.setModelStatusEarly?.(`启动失败：${error?.message || error}`);
  console.error(error);
}
