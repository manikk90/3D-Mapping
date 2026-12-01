import * as THREE from "three";
import { ASPECTS, poseCamera } from "./cameras.js";

// Offscreen renderer for stills, video and the shot sheet (shots only see layer 0).
let off = null;
function offscreen(w, h) {
  if (!off) {
    off = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    off.shadowMap.enabled = true;
    off.shadowMap.type = THREE.PCFSoftShadowMap;
    off.toneMapping = THREE.ACESFilmicToneMapping;
  }
  off.setPixelRatio(1);
  off.setSize(w, h, false);
  return off;
}

export function sizeFor(aspectKey, height) {
  const a = ASPECTS[aspectKey] || 16 / 9;
  // height = the short side so 9:16 stays sharp
  return a >= 1 ? [Math.round(height * a), height] : [height, Math.round(height / a)];
}

function drawLabels(g, cam, labels, w, h) {
  const scale = h / 720;
  g.font = `600 ${Math.round(18 * scale)}px system-ui, sans-serif`;
  g.textBaseline = "middle";
  for (const { text, pos } of labels) {
    const v = pos.clone().project(cam);
    if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) continue;
    const x = (v.x * 0.5 + 0.5) * w, y = (-v.y * 0.5 + 0.5) * h;
    const tw = g.measureText(text).width, pad = 9 * scale, bh = 30 * scale;
    g.fillStyle = "rgba(40,44,52,.82)";
    g.beginPath();
    g.roundRect(x - tw / 2 - pad, y - bh / 2, tw + pad * 2, bh, 7 * scale);
    g.fill();
    g.fillStyle = "#fff";
    g.fillText(text, x - tw / 2, y);
  }
}

// Render any camera into a fresh 2D canvas (used by the export passes).
export function renderPass(scene, cam, w, h, exposure = 1) {
  const r = offscreen(w, h);
  r.toneMappingExposure = exposure;
  r.render(scene, cam);
  const out = document.createElement("canvas");
  out.width = w; out.height = h;
  out.getContext("2d").drawImage(r.domElement, 0, 0);
  return out;
}

// Render one frame of a shot camera into a 2D canvas (with optional burnt-in labels).
export function renderShot({ scene, entry, ctx, height = 1080, labels = [], t = 0, exposure = 1, canvas2d = null }) {
  const [w, h] = sizeFor(entry.aspect, height);
  const r = offscreen(w, h);
  r.toneMappingExposure = exposure;
  const cam = poseCamera(new THREE.PerspectiveCamera(), entry, ctx, t);
  cam.layers.set(0);
  r.render(scene, cam);
  const out = canvas2d || document.createElement("canvas");
  if (out.width !== w || out.height !== h) { out.width = w; out.height = h; }
  const g = out.getContext("2d");
  g.drawImage(r.domElement, 0, 0);
  if (labels.length) drawLabels(g, cam, labels, w, h);
  return out;
}

// Record a camera move to WebM in real time.
export async function recordShot({ scene, entry, ctx, height = 720, getLabels, exposure, onProgress }) {
  const seconds = Math.max(1, Math.min(30, entry.move_seconds || 4));
  const canvas = document.createElement("canvas");
  renderShot({ scene, entry, ctx, height, labels: getLabels(), exposure, canvas2d: canvas });
  const stream = canvas.captureStream(30);
  const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((res) => (rec.onstop = res));
  rec.start();
  const t0 = performance.now();
  await new Promise((resolve) => {
    const step = () => {
      const t = Math.min(1, (performance.now() - t0) / (seconds * 1000));
      renderShot({ scene, entry, ctx, height, labels: getLabels(), t, exposure, canvas2d: canvas });
      onProgress?.(t);
      if (t < 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
  rec.stop();
  await done;
  return new Blob(chunks, { type: "video/webm" });
}

// Contact sheet of all shots: "SHOT 1 — name" over each frame.
export function shotSheet({ scene, cameras, ctx, getLabels, exposure }) {
  const cellH = 360, cols = Math.min(3, cameras.length), rows = Math.ceil(cameras.length / cols);
  const cells = cameras.map((entry) => renderShot({ scene, entry, ctx, height: cellH, labels: getLabels(), exposure }));
  const cellW = Math.max(...cells.map((c) => c.width * (cellH / c.height)));
  const gap = 28, head = 46;
  const W = cols * cellW + (cols + 1) * gap, H = rows * (cellH + head) + (rows + 1) * gap;
  const out = document.createElement("canvas");
  out.width = W; out.height = H;
  const g = out.getContext("2d");
  g.fillStyle = "#14193a"; g.fillRect(0, 0, W, H);
  g.textAlign = "center"; g.textBaseline = "middle";
  cells.forEach((c, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = gap + col * (cellW + gap), y = gap + row * (cellH + head + gap);
    g.fillStyle = "#fff"; g.font = "600 22px system-ui, sans-serif";
    g.fillText(`SHOT ${i + 1}`, x + cellW / 2, y + 14);
    g.fillStyle = "#aab"; g.font = "15px system-ui, sans-serif";
    g.fillText(`${cameras[i].name} · ${cameras[i].focal_mm}mm`, x + cellW / 2, y + 36);
    const w = c.width * (cellH / c.height);
    g.drawImage(c, x + (cellW - w) / 2, y + head, w, cellH);
  });
  return out;
}
