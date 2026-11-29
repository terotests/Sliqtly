// web/r3dscene.js: a program's <scene3d engine="ranger3d"> as Ranger3D takes it.
import test from "node:test";
import assert from "node:assert/strict";
import { valueOf, toRanger3D, wantsRanger3D, commandDiff } from "../r3dscene.js";

test("props come back from their text", () => {
  assert.deepEqual(valueOf("position", "1,0,-2"), [1, 0, -2]);
  assert.deepEqual(valueOf("args", "1"), [1]);
  assert.equal(valueOf("scale", "2"), 2);
  assert.equal(valueOf("fov", "45"), 45);
  assert.equal(valueOf("color", "#ff0000"), "#ff0000");
  assert.equal(valueOf("name", "12"), "12");
  assert.equal(valueOf("castShadow", "true"), true);
  assert.deepEqual(valueOf("args", "#9fd3ff,14,40"), ["#9fd3ff", 14, 40]);
});

test("the tree, Sliqtly's pieces and <three> commands", () => {
  const scene = { t: "scene3d", a: { engine: "ranger3d", shadows: "true" }, c: [
    { t: "perspectiveCamera", a: { position: "0,2,6", fov: "45", lookAt: "0,0,0" }, c: [] },
    { t: "mesh", id: "b", a: { position: "1,0,0" }, c: [{ t: "boxGeometry", a: { args: "1,1,1" }, c: [] }] },
    { t: "three", a: { op: "add", id: "p", shape: "particles", count: "200" }, c: [] },
    { t: "sliqGltf", a: { src: "data/r.glb", clip: "0", time: "1.5" }, c: [] },
  ] };
  assert.ok(wantsRanger3D(scene));
  assert.ok(!wantsRanger3D({ t: "scene3d", a: {}, c: [] }));
  const later = toRanger3D(scene, () => false);
  assert.deepEqual(later.files, ["data/r.glb"]);
  assert.equal(later.tree.c.length, 2, "a model not loaded yet is left out");
  const got = toRanger3D(scene);
  assert.equal(got.tree.c[1].a.name, "b");
  assert.deepEqual(got.tree.c[2], { t: "primitive", a: { object: { model: "data/r.glb", anim: [[0, 1.5, 1]] } }, c: [] });
  assert.deepEqual(got.commands[0], ["camera", { x: 0, y: 2, z: 6, lookAt: [0, 0, 0], fov: 45 }]);
  assert.deepEqual(got.commands[1], ["scene", { shadows: true }]);
  assert.deepEqual(got.commands[2], ["add", { id: "p", shape: "particles", count: 200 }]);
});

test("commands move the scene graph from one frame to the next", () => {
  const a = [["add", { id: "a", shape: "box", x: 0 }], ["add", { id: "b", shape: "box" }], ["camera", { x: 1 }]];
  const b = [["add", { id: "a", shape: "box", x: 2 }], ["add", { id: "c", shape: "sphere" }], ["camera", { x: 1 }]];
  assert.deepEqual(commandDiff(a, b), [["set", { id: "a", shape: "box", x: 2 }], ["add", { id: "c", shape: "sphere" }], ["remove", { id: "b" }]]);
  assert.deepEqual(commandDiff(b, b), []);
  assert.deepEqual(commandDiff([["add", { id: "a", shape: "box" }]], [["add", { id: "a", shape: "sphere" }]]),
    [["remove", { id: "a" }], ["add", { id: "a", shape: "sphere" }]]);
});
