import * as THREE from "three";
import { EDITOR_LAYER } from "./cameras.js";

// A light the user can select and move. The group holds the real light (lights the
// shot) plus an editor-only bulb / cone that is visible and clickable in the viewport.
export function lightTarget(entry, ctx, out = new THREE.Vector3()) {
  const head = entry.look_at && ctx.heads.get(entry.look_at);
  if (head) return out.copy(head);
  return out.set(entry.tx, ctx.heightAt(entry.tx, entry.tz) + entry.ty, entry.tz);
}

export function buildLight(entry, ctx, selected = false) {
  const g = new THREE.Group();
  g.position.set(entry.x, ctx.heightAt(entry.x, entry.z) + entry.y, entry.z);
  const watts = Math.max(0, entry.intensity) * 12; // ~1 = a bright household lamp
  let light;
  if (entry.type === "spot") {
    light = new THREE.SpotLight(entry.color, watts, entry.distance || 0, THREE.MathUtils.degToRad(entry.angle), entry.penumbra, 1.6);
    const target = lightTarget(entry, ctx);
    light.target.position.copy(g.worldToLocal(target.clone()));
    g.add(light.target);
  } else {
    light = new THREE.PointLight(entry.color, watts, entry.distance || 0, 1.6);
  }
  light.castShadow = Boolean(entry.cast_shadow);
  if (light.castShadow) {
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -0.0008;
    light.shadow.normalBias = 0.02; // no shadow acne on walls and floors
    light.shadow.camera.near = 0.1;
  }
  g.add(light);
  g.userData.light = light;

  // editor gizmo: glowing bulb + (spot) a cone outline toward the target
  const color = selected ? "#ffb86b" : entry.color;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 16, 12), new THREE.MeshBasicMaterial({ color: entry.color }));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.025, 8, 32), new THREE.MeshBasicMaterial({ color }));
  ring.rotation.x = Math.PI / 2;
  g.add(bulb, ring);
  if (entry.type === "spot" && selected) {
    const to = lightTarget(entry, ctx);
    const local = g.worldToLocal(to.clone());
    const len = Math.min(local.length(), 3);
    const dir = local.clone().normalize();
    const r = Math.tan(THREE.MathUtils.degToRad(entry.angle)) * len;
    const cone = new THREE.Mesh(new THREE.ConeGeometry(r, len, 24, 1, true), new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.35 }));
    cone.geometry.translate(0, -len / 2, 0); // apex at the light
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    g.add(cone);
  }
  for (const o of [bulb, ring, ...g.children.filter((c) => c.isMesh && c !== bulb && c !== ring)]) o.layers.set(EDITOR_LAYER);
  return g;
}

// Three-point lighting around a subject, seen from a camera position.
export function threePoint(subjectHead, viewPos, heightAt, name = "") {
  const toCam = new THREE.Vector3(viewPos.x - subjectHead.x, 0, viewPos.z - subjectHead.z).normalize();
  if (toCam.lengthSq() < 0.01) toCam.set(0, 0, 1);
  const side = new THREE.Vector3(-toCam.z, 0, toCam.x);
  const at = (fwd, lat, up, dist) => subjectHead.clone().addScaledVector(toCam, fwd * dist).addScaledVector(side, lat * dist).add(new THREE.Vector3(0, up, 0));
  const mk = (label, p, color, intensity, angle, penumbra, shadow) => ({
    name: `${label}${name ? " · " + name : ""}`, type: "spot", x: +p.x.toFixed(2), y: +(p.y - heightAt(p.x, p.z)).toFixed(2), z: +p.z.toFixed(2),
    color, intensity, distance: 12, look_at: name || null,
    tx: +subjectHead.x.toFixed(2), ty: +(subjectHead.y - heightAt(subjectHead.x, subjectHead.z)).toFixed(2), tz: +subjectHead.z.toFixed(2),
    angle, penumbra, cast_shadow: shadow,
  });
  return [
    mk("Key", at(0.7, 0.7, 1.1, 2.6), "#ffe2c0", 5, 30, 0.5, true),
    mk("Fill", at(0.8, -0.8, 0.2, 2.8), "#c8d8ff", 1.6, 45, 0.9, false),
    mk("Rim", at(-0.9, -0.4, 1.4, 2.4), "#ffffff", 4, 25, 0.4, false),
  ];
}
