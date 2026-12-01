// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Worlds a program asks Ranger3D to draw (<scene3d engine="ranger3d">,
// web/r3dscene.js): terotests/Ranger3D's core (rg3d.wasm, r3d.js, copied in
// by the build) painting with WebGL2 through rg_gl on a canvas of its own.
// web/three3d.js hands it those worlds and copies each picture out as it
// does the Three port's; the rest of the slide's worlds stay there.
//
// The world is drawn in its element's box (as fit="box"): the picture is
// the whole slide's and the box's part of it is painted.

import { toRanger3D, commandDiff } from "./r3dscene.js";
import { siteUrl } from "./sitescript.js";

/**
 * readFile(path) → Blob | string | null (the deck's file); toast(text).
 * { draw(s, view, dt, again) → canvas | null, moving(scene), keepOnly(srcs), reset(), problem() }
 */
export function createRanger3d({ readFile, toast }) {
  let loading = null;
  let r3d = null;
  let failed = "";
  let canvas = null;
  const worlds = new Map(); // src -> { w, last: [[op, args]], tree }
  const files = new Map(); // path -> "loading" | "in" | "none"
  const bytesOf = new Map(); // path -> its bytes, for worlds made later
  let gen = 0;

  function load() {
    if (!loading) {
      loading = (async () => {
        const mod = await import(siteUrl("r3d.js"));
        canvas = document.createElement("canvas");
        canvas.width = 64;
        canvas.height = 64;
        r3d = await mod.loadRanger3D(siteUrl("rg3d.wasm"), { canvas });
      })().catch((e) => {
        failed = "Ranger3D did not start: " + String((e && e.message) || e);
        console.error(failed);
        if (toast) toast(failed);
      });
    }
    return loading;
  }

  function fetchFile(path, again) {
    if (files.has(path) || !readFile) return;
    files.set(path, "loading");
    const g = gen;
    Promise.resolve(readFile(path)).then(async (got) => {
      if (g !== gen) return;
      if (got == null) { files.set(path, "none"); return; }
      const bytes = typeof got === "string" ? new TextEncoder().encode(got) : new Uint8Array(await got.arrayBuffer());
      if (g !== gen) return;
      for (const x of worlds.values()) x.w.addFile(path, bytes);
      bytesOf.set(path, bytes);
      files.set(path, "in");
      again();
    }).catch((e) => { files.set(path, "none"); console.warn("ranger3d: " + path, e); });
  }

  /**
   * World s ({src, scene, x, y, w, h, clip, sw, sh}) drawn into a picture of
   * w × h device pixels whose box part is `view` [x, y, w, h], dt seconds
   * on. The canvas holding the box's pixels, or null (not ready yet).
   */
  function draw(s, view, dt, again) {
    if (failed) return null;
    if (!r3d) { load().then(again); return null; }
    let x = worlds.get(s.src);
    if (!x) {
      x = { w: r3d.world(), last: [], why: "", tree: "" };
      for (const [path, bytes] of bytesOf) x.w.addFile(path, bytes);
      worlds.set(s.src, x);
    }
    const got = toRanger3D(s.scene, (path) => files.get(path) === "in");
    for (const path of got.files) fetchFile(path, again);
    if (got.why && got.why !== x.why) console.warn("scene3d (ranger3d): " + got.why);
    x.why = got.why;
    const json = JSON.stringify(got.tree);
    if (json !== x.tree) {
      x.w.setScene(json);
      x.tree = json;
    }
    for (const [op, args] of commandDiff(x.last, got.commands)) x.w.patch(op, args);
    x.last = got.commands;
    const bw = Math.max(1, Math.round(view[2]));
    const bh = Math.max(1, Math.round(view[3]));
    const dpr = s.w > 0 ? bw / s.w : 1;
    if (!x.w.draw(bw, bh, dpr, dt)) return null;
    return canvas;
  }

  /** Whether world `scene` moves by itself (particles, bursts, clouds): drawn every frame. */
  function moving(scene) {
    return toRanger3D(scene).commands.some(([op, a]) => op === "clouds" || a.shape === "particles" || a.shape === "burst");
  }

  function keepOnly(keys) {
    for (const [src, x] of worlds) if (!keys.includes(src)) { x.w.drop(); worlds.delete(src); }
  }

  function reset() {
    keepOnly([]);
    files.clear();
    bytesOf.clear();
    gen++;
  }

  return { draw, moving, keepOnly, reset, problem: () => failed || null, ready: () => !!r3d };
}
