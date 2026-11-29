// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A program's <scene3d engine="ranger3d"> as Ranger3D takes it
// (terotests/Ranger3D, web/r3d.js): the tree its frame gave (src/PresPlay.rgr
// keeps every prop as text, "1,0,0" for [1, 0, 0]) with its numbers read
// back, Sliqtly's own pieces turned into Ranger3D's, and the <three>
// children as rg.three commands for Ranger3D's scene graph.
//
//   <scene3d engine="ranger3d" shadows>       the sun's shadow map on the scene graph's meshes
//     <perspectiveCamera position={[0, 3, 8]} lookAt={[0, 0, 0]} />   both scenes' camera
//     <mesh …> <boxGeometry …/> <meshStandardMaterial …/> </mesh>     React Three Fiber's names
//     <SliqGltf src="data/robot.glb" clip={0} time={t} />              a model of the deck (<primitive>), its first clip at t s
//     <three op="add" id="smoke" shape="particles" … />               an rg.three command
//   </scene3d>
//
// toRanger3D(scene) → { tree, commands: [[op, args]], files: [path], why }

// props whose text is always a list of numbers
const LISTS = new Set(["args", "position", "rotation", "scale", "lookAt", "target", "up", "size", "quaternion"]);
// props kept as text even when they look like numbers
const TEXTS = new Set(["name", "id", "src", "op", "shape", "color", "emissive", "skyColor", "groundColor", "engine", "fit", "focus", "attach", "text", "align", "look"]);

/** A prop's text as the value Ranger3D reads: a number, a list of numbers, a flag or the text. */
export function valueOf(key, v) {
  if (typeof v !== "string") return v;
  const s = v.trim();
  if (TEXTS.has(key)) return s;
  if (s === "true") return true;
  if (s === "false") return false;
  const parts = s.split(",");
  const nums = parts.map((p) => (p.trim() === "" ? NaN : Number(p)));
  const numeric = nums.every((n) => Number.isFinite(n));
  if (numeric && (parts.length > 1 || LISTS.has(key))) return LISTS.has(key) && key === "scale" && nums.length === 1 ? nums[0] : nums;
  if (numeric) return nums[0];
  // a list of words: args={["#9fd3ff", 14, 40]} (a fog, a background colour)
  if (key === "args") return parts.map((p) => (Number.isFinite(Number(p)) && p.trim() !== "" ? Number(p) : p.trim()));
  return s;
}

function propsOf(a) {
  const out = {};
  if (a && typeof a === "object") for (const k of Object.keys(a)) out[k] = valueOf(k, a[k]);
  return out;
}

/**
 * The tree and commands. `loaded(path)`: whether the deck's file is in
 * Ranger3D's files yet (a model not in is left out of this frame, so
 * Ranger3D does not remember it as missing). files: the deck's files the
 * scene names.
 */
export function toRanger3D(scene, loaded = () => true) {
  const commands = [];
  const files = [];
  let camera = null;
  const notes = [];
  function node(n) {
    if (!n || typeof n !== "object" || !n.t) return null;
    const t = n.t;
    const a = propsOf(n.a);
    if (n.id && a.name === undefined) a.name = String(n.id);
    if (t === "three") {
      const op = a.op || "add";
      delete a.op;
      commands.push([op, a]);
      return null;
    }
    if (t === "sliqGltf") {
      const src = String(a.src || "");
      if (!src) return null;
      if (!files.includes(src)) files.push(src);
      if (!loaded(src)) return null;
      // clip: the model's animation by its number (0 the first), at `time` seconds
      const anim = typeof a.clip === "number" ? [[a.clip, typeof a.time === "number" ? a.time : 0, 1]] : [];
      if (a.clip !== undefined && typeof a.clip !== "number") notes.push("<SliqGltf clip> is the animation's number (0 the first) with engine=\"ranger3d\"");
      const p = { object: { model: src, anim } };
      for (const k of ["name", "position", "rotation", "scale", "visible", "color", "toon", "spotLit"]) if (a[k] !== undefined) p[k] = a[k];
      return { t: "primitive", a: p, c: [] };
    }
    if (t === "sliqRod") {
      notes.push("<SliqRod> is not drawn by engine=\"ranger3d\" yet: write a <mesh> with a <cylinderGeometry>");
      return null;
    }
    if (t === "perspectiveCamera" && !camera) camera = a;
    const c = [];
    for (const k of n.c || []) {
      const x = node(k);
      if (x) c.push(x);
    }
    return { t, a, c };
  }
  const tree = node(scene);
  if (!tree || tree.t !== "scene3d") return { tree: null, commands, files, why: "not a <scene3d>" };
  const top = tree.a;
  // the scene graph: its shadows, and the same camera as the tree's
  if (top.shadows !== undefined && top.shadows !== false) commands.unshift(["scene", { shadows: true }]);
  if (camera) {
    const p = Array.isArray(camera.position) ? camera.position : [0, 0, 5];
    const look = Array.isArray(camera.lookAt) ? camera.lookAt : [0, 0, 0];
    const cam = { x: p[0] ?? 0, y: p[1] ?? 0, z: p[2] ?? 5, lookAt: look, fov: typeof camera.fov === "number" ? camera.fov : 75 };
    if (Array.isArray(camera.up)) cam.up = camera.up;
    commands.unshift(["camera", cam]);
  }
  return { tree, commands, files, why: notes.join("; ") };
}

/** Whether a program's <scene3d> asks for Ranger3D. */
export function wantsRanger3D(scene) {
  return !!(scene && scene.t === "scene3d" && scene.a && String(scene.a.engine || "").trim().toLowerCase() === "ranger3d");
}

/**
 * The commands that bring a scene graph from `last` to `next` (both lists of
 * [op, args]): objects with an id are added, set or removed by it; the
 * others (camera, scene, light without id, clouds) sent again when they
 * changed. An object whose shape changed is made again.
 */
export function commandDiff(last, next) {
  const out = [];
  const key = ([op, a]) => (op === "add" && a.id !== undefined ? "add:" + a.id : op === "light" && a.id !== undefined ? "light:" + a.id : null);
  const before = new Map();
  const others = new Map();
  for (const c of last) {
    const k = key(c);
    if (k) before.set(k, c);
    else others.set(c[0] + ":" + JSON.stringify(c[1]), c);
  }
  const seen = new Set();
  for (const c of next) {
    const k = key(c);
    if (!k) {
      if (!others.has(c[0] + ":" + JSON.stringify(c[1]))) out.push(c);
      continue;
    }
    seen.add(k);
    const was = before.get(k);
    if (!was) out.push(c);
    else if (JSON.stringify(was[1]) !== JSON.stringify(c[1])) {
      if (c[0] === "add" && was[1].shape !== c[1].shape) out.push(["remove", { id: c[1].id }], c);
      else out.push(c[0] === "add" ? ["set", c[1]] : c);
    }
  }
  for (const [k, c] of before) if (!seen.has(k)) out.push(c[0] === "add" ? ["remove", { id: c[1].id }] : ["light", { ...c[1], intensity: 0 }]);
  return out;
}
