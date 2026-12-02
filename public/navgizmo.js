// 🧭 Navigation gizmo (top-right of the viewport): labelled X / Y / Z axes that follow the view.
// Click an axis to look along it, drag the gizmo to orbit, double-click it for the ¾ view.
import * as THREE from "three";

const NS = "http://www.w3.org/2000/svg";
const AXES = [
  { key: "x", label: "X", dir: [1, 0, 0], color: "#ff5a6e" }, { key: "-x", label: "", dir: [-1, 0, 0], color: "#ff5a6e" },
  { key: "y", label: "Y", dir: [0, 1, 0], color: "#7ee07e" }, { key: "-y", label: "", dir: [0, -1, 0], color: "#7ee07e" },
  { key: "z", label: "Z", dir: [0, 0, 1], color: "#5aa0ff" }, { key: "-z", label: "", dir: [0, 0, -1], color: "#5aa0ff" },
];
const NAMES = { x: "Right (+X)", "-x": "Left (−X)", y: "Top (+Y)", "-y": "Bottom (−Y)", z: "Front (+Z)", "-z": "Back (−Z)" };
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function createNavGizmo({ host, camera, controls, enabled = () => true, onView = () => {} }) {
  const R = 33; // axis length in the 100-unit viewBox
  const el = document.createElement("div");
  el.id = "navGizmo";
  el.title = "Click an axis to look along it · drag to orbit · double-click for the ¾ view";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "-50 -50 100 100");
  const bg = document.createElementNS(NS, "circle");
  bg.setAttribute("r", "47"); bg.setAttribute("class", "ngBg");
  svg.append(bg);
  const parts = AXES.map((a) => {
    const g = document.createElementNS(NS, "g");
    g.setAttribute("class", "ngAxis" + (a.label ? " pos" : " neg"));
    g.dataset.axis = a.key;
    const line = document.createElementNS(NS, "line");
    line.setAttribute("stroke", a.color); line.setAttribute("stroke-width", a.label ? "3" : "0");
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("r", a.label ? "9.5" : "7.5");
    if (a.label) dot.setAttribute("fill", a.color);
    else { dot.setAttribute("fill", "rgba(10,12,20,.55)"); dot.setAttribute("stroke", a.color); dot.setAttribute("stroke-width", "2.5"); }
    const text = document.createElementNS(NS, "text");
    text.textContent = a.label;
    text.setAttribute("text-anchor", "middle"); text.setAttribute("dominant-baseline", "central");
    const title = document.createElementNS(NS, "title"); title.textContent = NAMES[a.key];
    g.append(title, line, dot, text);
    svg.append(g);
    return { a, g, line, dot, text, v: new THREE.Vector3() };
  });
  el.append(svg);
  host.append(el);

  const inv = new THREE.Quaternion(), lastQ = new THREE.Quaternion(1, 1, 1, 1);
  let anim = null, drag = null;
  const damping = controls.enableDamping; // the user's setting, restored whenever an animation ends or is cancelled

  // ---------- drawing ----------
  function draw(force = false) {
    if (!force && lastQ.equals(camera.quaternion)) return;
    lastQ.copy(camera.quaternion);
    inv.copy(camera.quaternion).invert();
    for (const p of parts) p.v.fromArray(p.a.dir).applyQuaternion(inv); // view space: x right, y up, z toward the viewer
    [...parts].sort((p, q) => p.v.z - q.v.z).forEach((p) => {
      const x = p.v.x * R, y = -p.v.y * R;
      p.line.setAttribute("x1", "0"); p.line.setAttribute("y1", "0"); p.line.setAttribute("x2", (x * 0.78).toFixed(2)); p.line.setAttribute("y2", (y * 0.78).toFixed(2));
      p.dot.setAttribute("cx", x.toFixed(2)); p.dot.setAttribute("cy", y.toFixed(2));
      p.text.setAttribute("x", x.toFixed(2)); p.text.setAttribute("y", (y + 0.5).toFixed(2));
      p.g.style.opacity = p.v.z < -0.2 ? (p.a.label ? "0.55" : "0.4") : "1";
      svg.append(p.g); // back to front
    });
  }

  // ---------- camera moves (keep the distance and the orbit target) ----------
  const sph = () => new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
  function moveTo(phi, theta, seconds = 0.38) {
    const s = sph();
    phi = THREE.MathUtils.clamp(phi, Math.max(0.0005, controls.minPolarAngle), Math.min(Math.PI - 0.0005, controls.maxPolarAngle));
    let dTheta = theta - s.theta;
    dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta)); // shortest way round
    anim = { t: 0, dur: seconds, r: s.radius, phi0: s.phi, theta0: s.theta, phi1: phi, theta1: s.theta + dTheta };
    controls.enableDamping = false;
  }
  function lookAlong(key) {
    const s = sph();
    const theta = { x: Math.PI / 2, "-x": -Math.PI / 2, z: 0, "-z": Math.PI }[key];
    if (key === "y") moveTo(0, s.theta);
    else if (key === "-y") moveTo(Math.PI, s.theta);
    else moveTo(Math.PI / 2, theta);
    onView(NAMES[key]);
  }
  function step(dt) {
    if (!anim) return;
    anim.t = Math.min(1, anim.t + dt / anim.dur);
    const k = ease(anim.t);
    const s = new THREE.Spherical(anim.r, anim.phi0 + (anim.phi1 - anim.phi0) * k, anim.theta0 + (anim.theta1 - anim.theta0) * k);
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(s));
    camera.lookAt(controls.target);
    if (anim.t >= 1) { controls.enableDamping = damping; anim = null; }
    controls.update();
  }

  // ---------- input ----------
  el.addEventListener("pointerdown", (e) => {
    if (!enabled()) return;
    e.preventDefault(); e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, moved: false, axis: e.target.closest?.("[data-axis]")?.dataset.axis || null };
  });
  el.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    drag.moved = true;
    if (anim) { anim = null; controls.enableDamping = damping; }
    drag.x = e.clientX; drag.y = e.clientY;
    const s = sph();
    s.theta -= dx * 0.012;
    s.phi = THREE.MathUtils.clamp(s.phi - dy * 0.012, Math.max(0.0005, controls.minPolarAngle), controls.maxPolarAngle);
    camera.position.copy(controls.target).add(new THREE.Vector3().setFromSpherical(s));
    camera.lookAt(controls.target);
    controls.update();
    el.classList.add("dragging");
  });
  el.addEventListener("pointerup", (e) => {
    if (!drag) return;
    const d = drag; drag = null;
    el.classList.remove("dragging");
    try { el.releasePointerCapture(e.pointerId); } catch {}
    if (!d.moved && d.axis) lookAlong(d.axis);
  });
  el.addEventListener("dblclick", (e) => { e.preventDefault(); if (enabled()) { moveTo(Math.PI / 3, Math.PI / 4, 0.45); onView("¾ view"); } });
  el.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });

  draw(true);
  return {
    el,
    update(dt) { step(dt); draw(); },
    lookAlong, moveTo,
    get animating() { return Boolean(anim); },
    setVisible(v) { el.hidden = !v; },
    setTop(px) { el.style.top = px + "px"; },
  };
}
