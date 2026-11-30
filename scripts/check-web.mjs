#!/usr/bin/env node
/**
 * npm run check:web — build, serve, and drive the page in headless Chromium.
 *
 * Needs `playwright-core` (npm install) and a Chromium: CHROMIUM_PATH, or
 * the one Playwright keeps under PLAYWRIGHT_BROWSERS_PATH. What it checks is
 * whether the page is WIRED — the chrome, the stage, the timeline, typing,
 * presenting, the two exports and a pasted picture — not how it looks.
 * `--shots=DIR` also writes screenshots. `--part=1` runs only the checks on
 * the editor page every early check shares, `--part=2` only the ones after
 * them that open pages of their own: the Web workflow runs the two side by
 * side.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { distDir, log, ensureRanger, root } from "./lib.mjs";
import { build } from "./build.mjs";

const shotsArg = process.argv.find((a) => a.startsWith("--shots="));
const shots = shotsArg ? path.resolve(shotsArg.split("=")[1]) : "";
const partArg = process.argv.find((a) => a.startsWith("--part="));
const part = partArg ? Number(partArg.split("=")[1]) : 0;
if (partArg && part !== 1 && part !== 2) {
  log(`--part is 1 or 2, not ${partArg.split("=")[1]}`);
  process.exit(1);
}

// CHROMIUM_PATH, a Chromium under PLAYWRIGHT_BROWSERS_PATH, the one
// `npx playwright-core install chromium` put there for this version (the
// Web workflow's check-web job: the whole Chromium, as the others, not the
// headless shell Playwright would pick), else the installed Chrome
function chromium_(chromium) {
  if (process.env.CHROMIUM_PATH) return { executablePath: process.env.CHROMIUM_PATH };
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH || "/opt/pw-browsers";
  const direct = path.join(base, "chromium");
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) return { executablePath: direct };
  if (fs.existsSync(chromium.executablePath())) return { executablePath: chromium.executablePath() };
  return { channel: "chrome" };
}

function serve() {
  const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".md": "text/markdown", ".ttf": "font/ttf" };
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.join(distDir, rel);
    if (!file.startsWith(distDir) || !fs.existsSync(file)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

/** The names and inflated text of a zip's entries (enough for a .pptx). */
function unzip(buf) {
  const out = new Map();
  let at = 0;
  while (at + 30 <= buf.length && buf.readUInt32LE(at) === 0x04034b50) {
    const method = buf.readUInt16LE(at + 8);
    const size = buf.readUInt32LE(at + 18);
    const nameLen = buf.readUInt16LE(at + 26);
    const extra = buf.readUInt16LE(at + 28);
    const name = buf.toString("utf8", at + 30, at + 30 + nameLen);
    const start = at + 30 + nameLen + extra;
    const raw = buf.subarray(start, start + size);
    out.set(name, method === 8 ? zlib.inflateRawSync(raw).toString("utf8") : raw.toString("utf8"));
    at = start + size;
  }
  return out;
}

let failures = 0;
const failed = [];
function check(name, ok, note = "") {
  if (!ok) {
    failures += 1;
    failed.push(`${name}${note ? `  (${note})` : ""}`);
  }
  log(`${ok ? "ok  " : "FAIL"} ${name}${note ? `  (${note})` : ""}`);
}

const { chromium } = await import("playwright-core").catch(() => {
  log("playwright-core is not installed: npm install");
  process.exit(1);
});

build();
// a file a chart reads (`"data": {"url": "data/…"}`), served beside the page
fs.mkdirSync(path.join(distDir, "data"), { recursive: true });
fs.writeFileSync(path.join(distDir, "data", "check-sales.csv"), "month,sales,date\nJan,12,2012-01-01\nFeb,30,2012-02-01\nMar,21,2012-03-01\n");
const server = await serve();
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({
  ...chromium_(chromium),
  args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
});
// The checks read the interface's words as written ("room",
// "presentation"): every page starts with that term unless a check sets
// another. The "topic" words have checks of their own (PresCheck).
const roomWords = () => { try { if (!localStorage.getItem("sliqtly.roomWord")) localStorage.setItem("sliqtly.roomWord", "room"); } catch (_) {} };
// …and opens presentations in Edit (Settings → Presentations open in), as
// the editor did before View; "a deck opens in View" checks it on its own
const openInEdit = () => { try { if (!localStorage.getItem("sliqtly.openIn")) localStorage.setItem("sliqtly.openIn", "edit"); } catch (_) {} };
// Google's sign-in scripts are not fetched: the page goes on without
// sign-in at once, as it does wherever they cannot be had, rather than
// after however long this network takes to fail (a load behind a proxy can
// outlast a check's timeout). The PRO checks route them to stand-ins of
// their own, which are asked first.
const signInScripts = /^https:\/\/(www\.gstatic\.com\/firebasejs|apis\.google\.com)\//;
const plainContext = browser.newContext.bind(browser);
browser.newContext = async (opts) => {
  const c = await plainContext(opts);
  await c.route(signInScripts, (r) => r.abort());
  // a page loads as long as it takes on a busy machine, as its start is
  // waited for (__pageStarted, 90 s), not Playwright's 30 s
  c.setDefaultNavigationTimeout(90000);
  await c.addInitScript(roomWords);
  await c.addInitScript(openInEdit);
  return c;
};
browser.newPage = async (opts) => {
  const c = await browser.newContext(opts);
  const p = await c.newPage();
  p.once("close", () => c.close().catch(() => {}));
  return p;
};

// A check that presented hands the page back as editing: the presentation
// ended and its requests dropped, and out of full screen. The page's own
// "exit-fullscreen" is among the requests dropped, and a page left in full
// screen while editing leaves it whenever the browser decides to, its
// fullscreenchange then taking the keyboard from whatever had it.
async function leavePresenting(p) {
  await p.evaluate(async () => {
    if (JSON.parse(window.__app.layoutJson()).mode === "present") window.__app.endPresent();
    while (window.__app.takeRequest());
    document.body.classList.remove("presenting");
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
  });
  await p.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 }).catch(() => {});
}
// Why the bar's controls are not in the screen reader's mirror, when a
// keyboard check finds none: the bar's height, the mode, the toolbar's own
// rows and how many were laid out with a size (read first, as they are),
// then whether the page draws frames at all (none while it is held in the
// background)
const toolbarA11y = (p) => p.evaluate(async () => {
  const a = window.__app;
  const h = a.toolbar.host;
  const page = h.lastPage;
  const rows = h.allRows();
  const sized = page ? rows.filter((r) => { const e = h.findEl(page, r.tid); return e && e.calculatedWidth > 0 && e.calculatedHeight > 0; }).length : -1;
  const tree = JSON.parse(a.a11yJson()).nodes;
  const out = { err: (document.getElementById("err")?.textContent || "").slice(0, 300), visible: document.visibilityState, focused: document.hasFocus(), barH: a.barH, mode: JSON.parse(a.layoutJson()).mode, page: !!page, rows: rows.length, sized, inTree: tree.filter((n) => /^tb-/.test(n.id)).length, focusable: tree.filter((n) => /^tb-/.test(n.id) && n.focusable && !n.disabled).length };
  out.frames = await new Promise((done) => {
    let n = 0;
    const t0 = performance.now();
    const f = () => { n += 1; if (performance.now() - t0 < 250) requestAnimationFrame(f); else done(n); };
    requestAnimationFrame(f);
    setTimeout(() => done(n), 400);
  });
  return out;
});
try {
  // part 1: the editor page `page` and the checks that go on with it, in
  // order (not indented, to keep the checks' lines as they were)
  if (part !== 2) {
  // A phone: the filmstrip swipes, a tap picks a thumbnail, two fingers
  // zoom the slide (clipped to the stage) and a double tap goes back out.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true });
    const phone = await ctx.newPage();
    await phone.goto(url + "?sample=esittely");
    await phone.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const cdp = await ctx.newCDPSession(phone);
    const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const lay = () => phone.evaluate(() => JSON.parse(window.__app.layoutJson()));
    let l = await lay();
    const sy = l.thumbs[0][2] + 30;
    await touch("touchStart", [[300, sy]]);
    for (let x = 300; x >= 60; x -= 20) await touch("touchMove", [[x, sy]]);
    await touch("touchEnd", []);
    const l1 = await lay();
    check("a swipe scrolls the filmstrip without picking a slide", l1.thumbs[0][0] > 0 && l1.slide === 0, `first ${l1.thumbs[0][0]}`);
    check("a thumbnail cut by the strip's edge is still drawn", l1.thumbs.some((t) => t[5] === 1), JSON.stringify(l1.thumbs.map((t) => [t[0], t[5]])));
    const th = l1.thumbs.find((t) => !t[5]);
    await touch("touchStart", [[th[1] + 40, th[2] + 20]]);
    await touch("touchEnd", []);
    l = await lay();
    check("a tap on a thumbnail picks its slide", l.slide === th[0], `${l.slide}`);
    const cx = l.clip[0] + l.clip[2] / 2, cy = l.clip[1] + l.clip[3] / 2;
    await touch("touchStart", [[cx - 20, cy], [cx + 20, cy]]);
    for (let d = 30; d <= 80; d += 10) await touch("touchMove", [[cx - d, cy], [cx + d, cy]]);
    await touch("touchEnd", []);
    const l2 = await lay();
    check("a pinch zooms the slide", l2.stage[2] > l.stage[2] * 3, `${l.stage[2].toFixed(2)} → ${l2.stage[2].toFixed(2)}`);
    const clipped = await phone.evaluate(() => JSON.parse(window.__app.stageJson()).list.cmds?.[0]?.k);
    check("the zoomed slide is clipped to the stage", clipped === 4, String(clipped));
    await phone.evaluate(([x, y]) => {
      const c = document.getElementById("c");
      const r = c.getBoundingClientRect();
      for (let k = 0; k < 2; k++) {
        const o = { pointerId: 90 + k, pointerType: "touch", clientX: r.left + x, clientY: r.top + y, bubbles: true, isPrimary: true };
        c.dispatchEvent(new PointerEvent("pointerdown", o));
        c.dispatchEvent(new PointerEvent("pointerup", o));
      }
    }, [cx, cy]);
    const l3 = await lay();
    check("a double tap goes back to the whole slide", Math.abs(l3.stage[2] - l.stage[2]) < 1e-6, `${l3.stage[2].toFixed(2)}`);
    // a little zoom near the slide's left side: on a portrait phone the
    // fitted slide has room beside it, which must not show as a stripe
    await touch("touchStart", [[cx - 120, cy], [cx - 80, cy]]);
    for (let d = 22; d <= 28; d += 2) await touch("touchMove", [[cx - 100 - d, cy], [cx - 100 + d, cy]]);
    await touch("touchEnd", []);
    const l4 = await lay();
    const pageW = await phone.evaluate(() => JSON.parse(window.__app.stageJson()).width);
    const right = l4.stage[0] + l4.stage[2] * pageW;
    check("a small zoom still covers the stage's edges", l4.stage[2] > l.stage[2] * 1.1 && l4.stage[0] <= l4.clip[0] + 0.5 && right >= l4.clip[0] + l4.clip[2] - 0.5,
      `${l4.stage[0].toFixed(1)}..${right.toFixed(1)} vs ${l4.clip[0]}..${l4.clip[0] + l4.clip[2]}, scale ${(l4.stage[2] / l.stage[2]).toFixed(2)}`);
    // the slide is drawn at the scale the clip was worked out from (a scale
    // rounded to 0.01 drew it short of the stage's edge, a stripe that
    // flickered as the zoom changed)
    const meet = await phone.evaluate(() => {
      const L = JSON.parse(window.__app.layoutJson());
      const c = JSON.parse(window.__app.stageJson()).list.cmds[0];
      return [L.stage[0] + (c.x + c.w) * L.stage[2], L.clip[0] + L.clip[2]];
    });
    check("the zoomed slide's clip meets the stage's edge", Math.abs(meet[0] - meet[1]) < 0.05, `${meet[0].toFixed(3)} vs ${meet[1]}`);
    await ctx.close();
  }

  // A window taller than the screen (Document settings on a phone, or on a
  // low desktop window) stays on the page: its body scrolls by a finger or
  // the wheel, a tap still presses, and its last button can be reached.
  {
    const frame = (p) => p.evaluate(() => {
      const a = window.__app;
      a.chartJson();
      const f = a.chart.win.frameEl, b = a.chart.win.bodyEl;
      return { open: a.chart.isOpen, x: f.calculatedX, y: f.calculatedY, w: f.calculatedWidth, h: f.calculatedHeight, max: b.maxScrollTop(), scroll: a.chart.win.scroll.top };
    });
    const doneAt = (p) => p.evaluate(() => {
      const a = window.__app;
      a.chartJson();
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const d = walk(a.chart.host.lastPage, "ds-done");
      return d ? [d.calculatedX + d.calculatedWidth / 2, d.calculatedY + d.calculatedHeight / 2] : null;
    });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true });
    const phone = await ctx.newPage();
    await phone.goto(url + "?sample=esittely");
    await phone.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await phone.evaluate(() => window.__app.openDocSettings(""));
    const cdp = await ctx.newCDPSession(phone);
    const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const f0 = await frame(phone);
    check("a window on a phone fits the screen", f0.x >= 0 && f0.x + f0.w <= 390.5 && f0.y + f0.h <= 700.5 && f0.max > 0, JSON.stringify(f0));
    await touch("touchStart", [[200, 600]]);
    for (let y = 600; y >= 200; y -= 20) await touch("touchMove", [[200, y]]);
    await touch("touchEnd", []);
    const f1 = await frame(phone);
    check("a finger drawn up scrolls its body to the end", f1.open && Math.abs(f1.scroll - f1.max) < 0.5, JSON.stringify(f1));
    const done = await doneAt(phone);
    const inside = done && done[1] < f1.y + f1.h;
    if (inside) {
      await touch("touchStart", [done]);
      await touch("touchEnd", []);
    }
    const f2 = await frame(phone);
    check("…and a tap on its last button presses it", inside && !f2.open, JSON.stringify({ done, open: f2.open }));
    // the panels' dialogs (File → Settings here): as wide as the phone at
    // most, a finger scrolls them, a tap still presses
    const dlg = (p) => p.evaluate(() => {
      const a = window.__app;
      a.panelsJson && a.panelsJson();
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const pg = a.panels.host.lastPage;
      const d = pg && a.panels.shareOpen ? walk(pg, "pn-dialog") : null;
      const inner = d ? walk(d, "pn-dscroll") : null;
      return d ? { x: d.calculatedX, y: d.calculatedY, w: d.calculatedWidth, h: d.calculatedHeight, max: inner.maxScrollTop(), scroll: a.panels.dlgScroll.top } : null;
    });
    await phone.evaluate(() => window.__app.openSettings(true));
    const s0 = await dlg(phone);
    check("a dialog on a phone fits the screen", s0 && s0.x >= 0 && s0.x + s0.w <= 390.5 && s0.y >= 0 && s0.y + s0.h <= 700.5, JSON.stringify(s0));
    await touch("touchStart", [[200, 500]]);
    for (let y = 500; y >= 300; y -= 20) await touch("touchMove", [[200, y]]);
    await touch("touchEnd", []);
    const s1 = await dlg(phone);
    check("…a finger scrolls it when it does not fit", s1 && (s0.max === 0 || s1.scroll > 0), JSON.stringify(s1));
    // outside: in the margin above it (a dialog taller than the phone
    // keeps only its margins free)
    await touch("touchStart", [[Math.max(1, s1.x / 2), Math.max(1, s1.y / 2)]]);
    await touch("touchEnd", []);
    check("…and a tap outside it closes it", (await dlg(phone)) === null);
    await ctx.close();

    const low = await browser.newPage({ viewport: { width: 1280, height: 480 } });
    await low.goto(url + "?sample=esittely");
    await low.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await low.evaluate(() => window.__app.openDocSettings(""));
    const l0 = await frame(low);
    await low.mouse.move(l0.x + 100, l0.y + 150);
    for (let i = 0; i < 8; i++) await low.mouse.wheel(0, 100);
    await low.waitForTimeout(100);
    const l1 = await frame(low);
    check("a low desktop window: the window fits and the wheel scrolls it", l0.y + l0.h <= 480.5 && l0.max > 0 && Math.abs(l1.scroll - l1.max) < 0.5, JSON.stringify([l0, l1]));
    await low.keyboard.press("Escape");
    await low.evaluate(() => window.__app.openSettings(true));
    const d0 = await dlg(low);
    await low.mouse.move(d0.x + 100, d0.y + 150);
    for (let i = 0; i < 8; i++) await low.mouse.wheel(0, 100);
    await low.waitForTimeout(100);
    const d1 = await dlg(low);
    check("…and so does a dialog of the panels", d0.y >= 0 && d0.y + d0.h <= 480.5 && d0.max > 0 && Math.abs(d1.scroll - d1.max) < 0.5, JSON.stringify([d0, d1]));
    await low.close();
  }

  const page = await browser.newPage({ viewport: { width: 1400, height: 820 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
    const el = document.getElementById("brandIntro");
    window.__loadScreen = !el.hidden && !!el.querySelector(".name")?.textContent && !document.getElementById("hint");
  }));
  await page.goto(url + "?sample=esittely");
  await page.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
  await page.waitForFunction(() => document.getElementById("brandIntro").hidden, null, { timeout: 20000 }).catch(() => {});
  const loading = await page.evaluate(() => ({ screen: window.__loadScreen === true, gone: document.getElementById("brandIntro").hidden }));
  check("the editor loads behind Sliqtly's logo and name, which then go", loading.screen && loading.gone, JSON.stringify(loading));
  await page.waitForTimeout(500);
  const shot = async (name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, name) }); } };
  await shot("1-editor.png");

  // The retro skin (File → Settings → Look): its sheets read cleanly, it
  // changes the chrome, its base colour (--retro-hue) re-colours it, and the
  // standard look comes back exactly.
  {
    const r = await page.evaluate(() => {
      const a = window.__app;
      const errs = a.chromeCssErrors();
      // the baseline is a rebuilt bar too: the first build at start-up can
      // differ from any rebuild by a fraction of a pixel
      const k = window.__skin;
      k.set("");
      const std = a.toolbarJson();
      k.set("retro");
      const lime = a.toolbarJson();
      k.hue(200);
      const ice = a.toolbarJson();
      const errs2 = a.chromeCssErrors();
      k.hue(88);
      const lime2 = a.toolbarJson();
      k.set("");
      return { errs: errs + errs2, changed: lime !== std, hue: ice !== lime, hueBack: lime2 === lime, back: a.toolbarJson() === std };
    });
    check("the chrome sheets and skins read without errors", r.errs === "", r.errs);
    check("the retro skin changes the bar", r.changed);
    check("…its base colour re-colours it, and comes back", r.hue && r.hueBack, JSON.stringify({ hue: r.hue, hueBack: r.hueBack }));
    check("the standard look comes back as it was", r.back);
  }

  // The dark look (File → Settings → Look, the bar's 🌙): derived from the
  // light sheets, it reads cleanly, changes the chrome, follows the device
  // under "system", stays out of the retro skin, and the light look comes
  // back exactly.
  {
    const r = await page.evaluate(() => {
      const a = window.__app;
      const k = window.__skin;
      k.set("");
      k.mode("light");
      const light = a.toolbarJson();
      k.mode("dark");
      const dark = a.toolbarJson();
      const errs = a.chromeCssErrors();
      const attr = document.documentElement.dataset.mode;
      k.set("retro");
      const retroDark = a.toolbarJson();
      k.mode("light");
      const retroLight = a.toolbarJson();
      k.set("");
      const back = a.toolbarJson();
      k.mode("system");
      const sys = a.toolbarJson();
      const deviceDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      k.mode("light");
      return { errs, changed: dark !== light, attr, retro: retroDark === retroLight, back: back === light, sys: sys === (deviceDark ? dark : light) };
    });
    check("the dark look's sheets read without errors", r.errs === "", r.errs);
    check("the dark look changes the bar, and the page around it", r.changed && r.attr === "dark", JSON.stringify(r));
    check("…the retro skin is the same in either", r.retro);
    check("…the light look comes back as it was, and system follows the device", r.back && r.sys, JSON.stringify(r));
  }

  // A window carried by its title bar keeps the skin: the handle is not
  // painted chart-editor.css's white while dragging.
  {
    const r = await page.evaluate(() => {
      const a = window.__app;
      const k = window.__skin;
      k.set("retro");
      a.openDocSettings("");
      a.chartJson();
      const walk = (e, id) => { if ((e.className || "").split(" ").includes(id)) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const h = walk(a.chart.host.lastPage, "ui-window-handle");
      const x = h.calculatedX + 40, y = h.calculatedY + 20;
      a.pointerDown(x, y, false, 1);
      a.pointerMove(x + 30, y + 10);
      const json = a.chartJson();
      const dragging = !!walk(a.chart.host.lastPage, "ui-window-handle-dragging");
      a.pointerUp();
      a.key("escape", false, false);
      k.set("");
      return { dragging, white: json.includes("[250,250,250,1.00]") };
    });
    check("a window dragged by its title bar keeps the retro skin", r.dragging && !r.white, JSON.stringify(r));
  }

  // Document settings: the default styles of charts and diagrams, picked
  // from their dropdowns, go into the front matter.
  {
    const r = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      a.setSource("# D\n\n## A\n\nx\n");
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const tap = (id) => { a.chartJson(); const el = walk(a.chart.host.lastPage, id); if (!el) return false; a.pointerDown(el.calculatedX + 8, el.calculatedY + 8, false, 1); a.pointerUp(); return true; };
      a.openDocSettings("");
      const opened = tap("ds-cs-trigger") && tap("ds-cs-item-cartoon") && tap("ds-fs-trigger") && tap("ds-fs-item-romantic");
      const md = a.source();
      a.key("escape", false, false);
      a.setSource(src0);
      return { opened, chart: /\nchart-style: cartoon\n/.test(md), diagram: /\ndiagram-style: romantic\n/.test(md), md: md.slice(0, 80) };
    });
    check("Document settings: the charts' and diagrams' default styles from their dropdowns", r.opened && r.chart && r.diagram, JSON.stringify(r));
  }

  // The slide menu's Background image…: one slide's own picture, `bg=` in
  // its heading, picked as in Document settings → Background; None takes
  // it out. The other slides are left as they were.
  {
    const r = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      a.setSource("# D\n\n## A\n\nx\n\n## B {phase=review}\n\ny\n");
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const tap = (id) => { a.chartJson(); const el = walk(a.chart.host.lastPage, id); if (!el) return false; a.pointerDown(el.calculatedX + 8, el.calculatedY + 8, false, 1); a.pointerUp(); return true; };
      a.selectSlide(2);
      const opened = a.openSlideBg("media/a.png\nmedia/b.svg");
      const picked = tap("sb-bg-1");
      const set = a.source();
      const cleared = tap("sb-bg-none");
      const none = a.source();
      a.key("escape", false, false);
      a.setSource(src0);
      return { opened, picked, cleared, set, none };
    });
    check("a slide's own background picture from the slide menu's window", r.opened && r.picked && r.set.includes("## B {phase=review bg=media/b.svg}") && r.set.includes("## A\n"), JSON.stringify(r));
    check("…None takes it out of the heading", r.cleared && r.none.includes("## B {phase=review}\n"), JSON.stringify(r));
  }

  // A text field in a window (InputCtl draws its own caret and selection):
  // the caret shows after what was typed, Ctrl+A's band covers exactly the
  // text, a double click takes a word, a triple click all of it, a drag
  // selects. The bug: no caret, and a band that stopped 16px short.
  {
    const r = await page.evaluate(() => {
      const a = window.__app;
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const el = (id) => { a.chartJson(); return walk(a.chart.host.lastPage, id); };
      const near = (x, y) => Math.abs(x - y) < 1;
      a.openDocSettings("");
      let t = el("ds-tabs-tab-header");
      a.pointerDown(t.calculatedX + 6, t.calculatedY + 6, false, 1); a.pointerUp();
      const f = el("ds-t-2");
      a.pointerDown(f.calculatedX + 20, f.calculatedY + 10, false, 1); a.pointerUp();
      a.text("{page} / {pages}");
      const txt = el("ds-t-2-text"), car = el("ds-t-2-caret");
      const out = { caret: car.calculatedWidth > 0 && car.calculatedHeight > 0 && near(car.calculatedX, txt.calculatedX + txt.calculatedWidth) };
      a.chord("a");
      const band = el("ds-t-2-sel");
      out.band = near(band.calculatedX, txt.calculatedX) && near(band.calculatedWidth, txt.calculatedWidth) && el("ds-t-2-caret").calculatedWidth === 0;
      const ic = a.chart.inputFor("ds-t-2");
      const sel = () => ic.value.slice(ic.selStart(), ic.selEnd());
      const x = (frac) => txt.calculatedX + txt.calculatedWidth * frac, y = txt.calculatedY + 5;
      a.pointerDown(x(0.75), y, false, 2); a.pointerUp();
      out.word = sel();
      a.pointerDown(x(0.75), y, false, 3); a.pointerUp();
      out.all = sel();
      a.pointerDown(txt.calculatedX + 1, y, false, 1); a.pointerMove(x(0.4), y); a.pointerUp();
      out.drag = [ic.selStart(), ic.selEnd()];
      a.key("escape", false, false);
      a.undo();
      return out;
    });
    check("a field's caret shows after the text typed", r.caret, JSON.stringify(r));
    check("…Ctrl+A's band covers exactly the text", r.band, JSON.stringify(r));
    check("…a double click takes the word, a triple click all of it", r.word === "pages" && r.all === "{page} / {pages}", JSON.stringify(r));
    check("…a drag selects from where it was pressed", r.drag[0] === 0 && r.drag[1] > 2 && r.drag[1] < 10, JSON.stringify(r));
  }

  // Commenting is always there in the editor: review mode is on without any
  // choice made, and the rail's Review only opens and closes the list of
  // comments. The bug: the rail's Review turned review mode off, and the
  // pins and + Add comment disappeared with it.
  {
    const r = await page.evaluate(() => {
      const a = window.__app, rv = a.review;
      const out = { onAtStart: a.reviewMode() };
      a.request("rail:review");
      out.listOpen = rv.listing && a.reviewMode();
      a.request("rail:review");
      out.listClosed = !rv.listing && a.reviewMode();
      const asked = [];
      for (let q = a.takeRequest(); q; q = a.takeRequest()) asked.push(q);
      out.asked = asked.join(" ");
      return out;
    });
    check("review mode is on in the editor and the rail's Review only opens and closes the list", r.onAtStart && r.listOpen && r.listClosed && !/rail:review/.test(r.asked || ""), JSON.stringify(r));
  }

  // The comment box while presenting (review mode, the dark callout): the
  // hint reads as a hint, not as text typed; it goes once the box has the
  // keys, and the caret shows. The bugs: .chat-draft's white won over the
  // hint's colour, the hint stayed on focus and the caret was dark on dark
  // with no height in an empty box.
  {
    const r = await page.evaluate(() => {
      const a = window.__app, rv = a.review;
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const el = (id) => { a.reviewJson(); return walk(rv.host.lastPage, id); };
      const wasOn = a.reviewMode();
      a.setReviewMode(true);
      a.present(true);
      a.takeRequest();
      rv.startDraft(a.slideShown(), 0.5, 0.5);
      const out = {};
      let txt = el("rv-chat-field-text"), car = el("rv-chat-field-caret");
      out.focusedText = txt && txt.textContent;
      out.caret = !!car && car.calculatedWidth > 0 && car.calculatedHeight > 8;
      out.caretLight = !!car && car.backgroundColor.r > 200;
      // a long comment wraps: the box grows and the caret stays in it;
      // Shift+Enter breaks the line and does not send
      const f0 = el("rv-chat-field").calculatedHeight;
      a.text("This comment is long enough to run past the end of the box, so it has to wrap onto more lines");
      const f1 = el("rv-chat-field"), c1 = el("rv-chat-field-caret");
      out.grew = [f0, f1.calculatedHeight];
      out.caretIn = c1.calculatedWidth > 0 && c1.calculatedY >= f1.calculatedY && c1.calculatedY + c1.calculatedHeight <= f1.calculatedY + f1.calculatedHeight + 0.5;
      // every line shows: the text's view is as tall as its lines (it
      // stayed one line high and cut the rest)
      const v1 = el("rv-chat-field-view"), n1 = rv.chat.input.placed ? rv.chat.input.placed.count() : 0;
      out.lines = [n1, v1.calculatedHeight, rv.chat.input.lineBox];
      a.key("enter", true, false);
      out.newline = rv.chat.input.value.includes("\n");
      rv.chat.input.setValue("");
      rv.chat.build();
      rv.typing = false;
      rv.changed();
      txt = el("rv-chat-field-text");
      out.hint = txt && txt.textContent;
      out.ph = rv.chat.placeholder;
      out.hintAlpha = txt && txt.color.a;
      rv.closePanel();
      a.key("escape", false, false);
      a.setReviewMode(wasOn);
      return out;
    });
    check("a comment box with the keys hides its hint and shows a light caret", r.focusedText === "" && r.caret && r.caretLight, JSON.stringify(r));
    check("…a long comment wraps and the box grows, the caret in it", r.grew[1] > r.grew[0] + 5 && r.caretIn, JSON.stringify(r));
    check("…and every line of it shows", r.lines[0] >= 2 && r.lines[1] + 0.5 >= r.lines[0] * r.lines[2], JSON.stringify(r));
    check("…Shift+Enter breaks the line instead of sending", r.newline, JSON.stringify(r));
    check("…without the keys its hint is faint, not the text's white", r.hint === r.ph && !!r.ph && r.hintAlpha < 0.6, JSON.stringify(r));
  }

  // A new comment while editing is written in a callout by its pin, as when
  // presenting: the slide keeps its width (no panel opens on the right), it
  // can be marked how serious it is (the pin takes that colour), and once
  // sent the callout closes and leaves the pin. The bar reads "+ Add comment".
  {
    const r = await page.evaluate(() => {
      const a = window.__app, rv = a.review;
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const el = (id) => { a.reviewJson(); return walk(rv.host.lastPage, id); };
      const wasOn = a.reviewMode();
      a.setReviewMode(true);
      a.takeRequest();
      const out = {};
      const words = (e) => (e.textContent || "") + (e.children || []).map(words).join("");
      out.add = el("rv-add") && words(el("rv-add"));
      const ad = el("rv-add");
      out.tip = ad && a.tipAt(ad.calculatedX + ad.calculatedWidth / 2, ad.calculatedY + ad.calculatedHeight / 2);
      const n0 = rv.model.threads.length;
      rv.startDraft(a.slideShown(), 0.3, 0.4);
      out.dock = rv.dockW();
      out.callout = !!el(rv.co.frameTid()) && !el("rv-dock");
      rv.chat.activate("rv-chat-act-sev-high");
      rv.takeChat();
      out.sev = rv.draftSev;
      a.reviewJson();
      out.pinFill = rv.pins.map((p) => p.color);
      a.text("The total is wrong");
      a.key("enter", false, false);
      const t = rv.model.threads[rv.model.threads.length - 1];
      out.made = rv.model.threads.length === n0 + 1 && t.severity === "high";
      out.open = rv.panelOpen();
      out.pin = !!el("rv-pin-" + t.id);
      if (t) { rv.model.setClosed(t.id, true, "", 0); rv.model.remove(t.id); rv.save(); }
      a.setReviewMode(wasOn);
      return out;
    });
    check("the review bar reads \"+ Add comment\" and its tip says what it does", r.add === "+ Add comment" && /click where it goes/.test(r.tip), JSON.stringify(r));
    check("…a new comment while editing is a callout by its pin, no panel", r.dock === 0 && r.callout, JSON.stringify(r));
    check("…it can be marked serious, and its pin turns red", r.sev === "high" && r.pinFill.includes("#b8625b"), JSON.stringify(r));
    check("…sent, the callout closes and leaves the pin", r.made && !r.open && r.pin, JSON.stringify(r));
  }

  // An open comment docked on the right: its buttons (Resolve, Minor,
  // Moderate, Serious, Copy, All) wrap onto two rows in the narrow panel, and
  // the first message starts under the last of them, not over it.
  {
    const r = await page.evaluate(() => {
      const a = window.__app, rv = a.review;
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const el = (id) => walk(rv.host.lastPage, id);
      const wasOn = a.reviewMode();
      a.setReviewMode(true);
      a.takeRequest();
      rv.startDraft(a.slideShown(), 0.3, 0.4);
      a.text("The total is wrong");
      a.key("enter", false, false);
      const t = rv.model.threads[rv.model.threads.length - 1];
      rv.openThread(t.id);
      a.reviewJson();
      const acts = ["resolve", "sev-low", "sev-medium", "sev-high", "copy", "list"].map((v) => el("rv-chat-act-" + v)).filter(Boolean);
      const first = el(rv.chat.msgTid(0));
      const out = {
        n: acts.length,
        rows: new Set(acts.map((e) => Math.round(e.calculatedY))).size,
        lowest: Math.max(...acts.map((e) => e.calculatedY + e.calculatedHeight)),
        first: first ? first.calculatedY : -1,
      };
      rv.model.setClosed(t.id, true, "", 0); rv.model.remove(t.id); rv.save();
      a.setReviewMode(wasOn);
      return out;
    });
    check("an open comment's buttons all show, the first message under the last of them", r.n === 6 && r.first >= r.lowest, JSON.stringify(r));
  }

  // A comment's Markdown is drawn, not shown as typed (EVGUI ChatCtl
  // markup): **bold** bold without its stars, `code` as code; while
  // presenting the words are light on the dark callout. The bug: comments
  // showed ** and ` as they were typed.
  {
    const r = await page.evaluate(() => {
      const a = window.__app, rv = a.review;
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const el = (id) => { a.reviewJson(); return walk(rv.host.lastPage, id); };
      const wasOn = a.reviewMode();
      a.setReviewMode(true);
      a.takeRequest();
      rv.startDraft(a.slideShown(), 0.3, 0.4);
      a.text("**Fix** the `title` first");
      a.key("enter", false, false);
      const t = rv.model.threads[rv.model.threads.length - 1];
      rv.openThread(t.id);
      const m = rv.chat.msgTid(0);
      const b = el(m + "-b0-s0"), c = el(m + "-b0-s2");
      const out = {
        rich: !!el(m + "-rich"),
        bold: b && [b.textContent, b.fontWeight],
        code: c && [c.textContent, c.className],
      };
      rv.closePanel();
      a.present(true);
      a.takeRequest();
      rv.openThread(t.id);
      const w = el(m + "-b0-s0");
      out.light = w && w.color.r > 200;
      rv.closePanel();
      a.key("escape", false, false);
      rv.model.setClosed(t.id, true, "", 0); rv.model.remove(t.id); rv.save();
      a.setReviewMode(wasOn);
      return out;
    });
    check("a comment's **bold** and `code` are drawn, not typed out", r.rich && r.bold && r.bold[0] === "Fix" && /bold|700/.test(String(r.bold[1])) && r.code && r.code[0] === "title" && /ch-icode/.test(r.code[1]), JSON.stringify(r));
    check("…and read light on the dark callout while presenting", r.light, JSON.stringify(r));
  }

  // Tips: hovering a button says what it does, the presenting bar's (its
  // title, sooner and larger than the browser's) and review mode's
  {
    const r = await page.evaluate(async () => {
      const b = document.getElementById("vNext");
      b.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
      await new Promise((res) => setTimeout(res, 500));
      const tip = document.getElementById("tip");
      const out = { shown: !tip.hidden, text: tip.textContent, noTitle: !b.hasAttribute("title") };
      b.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
      out.gone = tip.hidden && b.getAttribute("title") === out.text;
      return out;
    });
    check("hovering a presenting button shows a tip with what it does", r.shown && /Next/.test(r.text) && r.noTitle, JSON.stringify(r));
    check("…and it goes when the pointer leaves, the title back", r.gone, JSON.stringify(r));
  }

  // Text the reader needs elsewhere can be selected and copied (EVGUI
  // TextCtl): About's build line, a toast. A double click takes the build
  // hash, a drag selects, Ctrl+C (the copy event on the page's key field)
  // copies it, Ctrl+X cuts nothing from the editor then, and a toast stays
  // while its text is selected. The bug: drawn text could not be selected.
  {
    const r = await page.evaluate(() => {
      const a = window.__app;
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const el = (id) => { a.chartJson(); return walk(a.chart.host.lastPage, id); };
      const copy = () => {
        const dt = new DataTransfer();
        document.getElementById("keys").dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true }));
        return dt.getData("text/plain");
      };
      a.openAbout("About", "Sliqtly\nBuild e22e565d1e (2026-10-04)");
      const run = el("ce-t-line1-text");
      const y = run.calculatedY + 6;
      const out = {};
      // "Build " is 6 characters: a third of the way in is inside the hash
      a.pointerDown(run.calculatedX + run.calculatedWidth * 0.35, y, false, 2); a.pointerUp();
      out.word = copy();
      out.band = el("ce-t-line1-sel0").calculatedWidth > 0;
      a.pointerDown(run.calculatedX + 1, y, false, 1);
      a.pointerMove(run.calculatedX + run.calculatedWidth + 20, y); a.pointerUp();
      out.drag = copy();
      const src = a.source();
      out.cut = a.cutSelection();
      out.kept = a.source() === src;
      a.key("escape", false, false);
      a.toast("Could not reach the server (503)");
      const pw = (id) => walk(a.panels.page(), id);
      const t = pw("pn-toast-text-text");
      a.pointerDown(t.calculatedX + 2, t.calculatedY + 6, false, 3); a.pointerUp();
      out.toast = copy();
      out.held = a.toastHeld();
      a.pointerDown(300, 300, false, 1); a.pointerUp();
      out.dropped = a.toastHeld() === false;
      a.toast("");
      return out;
    });
    check("About's build hash: a double click takes it and Ctrl+C copies it", r.word === "e22e565d1e" && r.band, JSON.stringify(r));
    check("…a drag over the line copies all of it", r.drag === "Build e22e565d1e (2026-10-04)", JSON.stringify(r));
    check("…Ctrl+X then cuts nothing from the editor", r.cut === "" && r.kept, JSON.stringify(r));
    check("a toast's text can be selected and copied, and stays while selected", r.toast === "Could not reach the server (503)" && r.held && r.dropped, JSON.stringify(r));
  }

  // The AI drawer's answers are painted over and copied like a page's text:
  // a drag from a formatted answer's first word down into its code block
  // copies the words without the markers and the code as written, a double
  // click takes a word, a press elsewhere lets it go. The bug: presses on the
  // drawer's messages went nowhere, so nothing in an answer could be copied.
  {
    const r = await page.evaluate(() => {
      const a = window.__app;
      const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
      const copy = () => {
        const dt = new DataTransfer();
        document.getElementById("keys").dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true }));
        return dt.getData("text/plain");
      };
      a.aiOpen(true);
      const c = a.panels.aiChat;
      c.add("copy-check", "ai", "AI", "#7c3aed", "Sure, a **darker** one:\n\n```\n## Q3 {bg=#1e222a}\n```", "", false);
      c.toEnd();
      a.panels.rebuild();
      const i = c.count() - 1;
      const pg = a.panels.page();
      const first = walk(pg, c.blockTid(i, 0) + "-s0");
      const bold = walk(pg, c.blockTid(i, 0) + "-s1");
      const code = walk(pg, c.blockTid(i, 2) + "-code");
      const out = { found: !!(first && bold && code) };
      if (!out.found) return out;
      const y = first.calculatedY + first.calculatedHeight / 2;
      a.pointerDown(first.calculatedX + 1, y, false, 1);
      a.pointerMove(code.calculatedX + code.calculatedWidth - 4, code.calculatedY + code.calculatedHeight / 2);
      a.pointerUp();
      out.drag = copy();
      a.pointerDown(bold.calculatedX + 4, bold.calculatedY + bold.calculatedHeight / 2, false, 2); a.pointerUp();
      out.word = copy();
      a.pointerDown(300, 300, false, 1); a.pointerUp();
      out.dropped = copy();
      a.aiOpen(false);
      return out;
    });
    check("the AI drawer: a drag over an answer copies it without markers, code as written", r.found && r.drag === "Sure, a darker one:\n\n## Q3 {bg=#1e222a}", JSON.stringify(r));
    check("…a double click takes a word, a press elsewhere lets it go", r.word === "darker" && r.dropped === "", JSON.stringify(r));
  }

  // "Your name" opens with the name selected, so typing replaces it; an
  // emoji typed in one go lands whole. The bug: the window's rebuild made a
  // new field with the caret at the end, and text went in one UTF-16 unit
  // at a time.
  {
    const r = await page.evaluate(() => {
      const a = window.__app;
      a.openAskName("Anonymous Narwhal");
      a.chartJson();
      a.text("Ada");
      a.text("\u{1F44D}\u{1F3FD}");
      const ic = a.chart.inputFor("nd-name");
      const out = { value: ic.value, caret: ic.caret };
      a.key("escape", false, false);
      return out;
    });
    check("\"Your name\" opens with the name selected: typing replaces it", r.value === "Ada\u{1F44D}\u{1F3FD}", JSON.stringify(r));
  }

  // Real keys, not calls: letters arrive through beforeinput, Backspace
  // through keydown, and a composition left open (a dead key, an IME
  // cancelled by a click) must not switch typing off.
  await page.mouse.click(300, 300);
  const len0 = await page.evaluate(() => window.__app.source().length);
  await page.keyboard.type("ab");
  const len1 = await page.evaluate(() => window.__app.source().length);
  await page.keyboard.press("Backspace");
  const len2 = await page.evaluate(() => window.__app.source().length);
  await page.evaluate(() => document.getElementById("keys").dispatchEvent(new CompositionEvent("compositionstart", { data: "" })));
  await page.keyboard.type("cd");
  const len3 = await page.evaluate(() => window.__app.source().length);
  // text that lands in the field without a beforeinput is carried over too
  await page.evaluate(() => {
    const k = document.getElementById("keys");
    const at = k.selectionStart;
    k.value = k.value.slice(0, at) + "e" + k.value.slice(at);
    k.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "e" }));
  });
  const len4 = await page.evaluate(() => window.__app.source().length);
  check("typed letters reach the editor", len1 === len0 + 2, `${len0} → ${len1}`);
  check("backspace deletes one", len2 === len1 - 1, `${len1} → ${len2}`);
  check("typing works after a composition that never ended", len3 === len2 + 2, `${len2} → ${len3}`);
  check("text that bypassed beforeinput is carried over", len4 === len3 + 1, `${len3} → ${len4}`);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  check("and the document is back as it was", (await page.evaluate(() => window.__app.source().length)) === len0);

  // A dead key (` on a Nordic Mac) waits in a composition for the next key.
  // Enter then belongs to the composition: the editor takes the line break
  // and the ` as the browser delivers them, loses neither, and typing goes
  // on after it (a composition that ended without compositionend used to
  // leave the page deaf to the commit and to the keys after it).
  {
    const cdp = await page.context().newCDPSession(page);
    const before = await page.evaluate(() => window.__app.source());
    const ticks = (s) => s.split("`").length - 1;
    await cdp.send("Input.imeSetComposition", { text: "`", selectionStart: 1, selectionEnd: 1 });
    await page.keyboard.press("Enter");
    await cdp.send("Input.insertText", { text: "`" });
    const after = await page.evaluate(() => window.__app.source());
    await page.keyboard.type("z");
    const typed = await page.evaluate(() => window.__app.source());
    check("a dead key's ` is kept when Enter ends its composition", ticks(after) === ticks(before) + 1, JSON.stringify(after.length - before.length));
    check("…and typing goes on after it", typed.length === after.length + 1);
    for (let i = 0; i < 10 && (await page.evaluate(() => window.__app.source())).length > before.length; i += 1) await page.keyboard.press("Backspace");
    check("…and Backspace takes them out", (await page.evaluate(() => window.__app.source())) === before);
    await cdp.detach();
  }

  // Ctrl + plus / minus / 0 in the editor size its text, not the page, and
  // the size is kept; Ctrl + wheel over the editor does the same
  {
    const size = () => page.evaluate(() => window.__app.editorFontSize());
    const s0 = await size();
    await page.keyboard.press("Control+Equal");
    await page.keyboard.press("Control+Equal");
    const s1 = await size();
    await page.keyboard.press("Control+Minus");
    const s2 = await size();
    const kept = await page.evaluate(() => localStorage.getItem("sliqtly.editorFontSize"));
    await page.mouse.move(300, 300);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    const s3 = await size();
    await page.keyboard.press("Control+0");
    const s4 = await size();
    const zoom = await page.evaluate(() => window.visualViewport ? window.visualViewport.scale : 1);
    check("Ctrl + plus makes the editor's text bigger", s1 === s0 + 2, `${s0} → ${s1}`);
    check("…Ctrl + minus smaller", s2 === s1 - 1, `${s1} → ${s2}`);
    check("…the size is kept by the browser", kept === String(s2), String(kept));
    check("…a Ctrl + wheel notch over the editor is one step", s3 === s2 + 1, `${s2} → ${s3}`);
    check("…Ctrl + 0 goes back to the default", s4 === s0 && zoom === 1, `${s4}`);
  }

  // Ctrl+F over the editor: EVGUI's FindBarCtl in the corner (VS Code's
  // find widget). Typing searches and counts, Enter / F3 step, Alt+C matches
  // case, Ctrl+H opens the replace row, replace all is one edit (one Ctrl+Z),
  // Esc closes the bar and gives the keys back to the text.
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const want = (src0.match(/## /g) || []).length;
    await page.keyboard.press("Control+f");
    const open = await page.evaluate(() => [window.__app.findIsOpen(), window.__app.focusTarget()]);
    await page.keyboard.type("## ");
    await page.waitForTimeout(50);
    const bar = () => page.evaluate(() => ({ status: window.__app.find.bar.status, query: window.__app.find.bar.query(), sel: window.__app.editor.selectionText(), line: window.__app.editor.sel.caret.line }));
    const b1 = await bar();
    await page.keyboard.press("Enter");
    const b2 = await bar();
    await page.keyboard.press("Shift+Enter");
    const b3 = await bar();
    await page.keyboard.press("Alt+KeyC");
    const caseOn = await page.evaluate(() => window.__app.find.bar.matchCase);
    await page.keyboard.press("Alt+KeyC");
    check("Ctrl+F opens the find bar with the keys", open[0] && open[1] === "find", open.join(" "));
    check("…typing searches and counts", b1.query === "## " && b1.status.endsWith(` ${want}`) && b1.sel === "## ", JSON.stringify(b1));
    check("…Enter goes to the next match", b2.line > b1.line && b2.status.startsWith("2 "), JSON.stringify(b2));
    check("…Shift+Enter back", b3.line === b1.line, JSON.stringify(b3));
    check("…Alt+C switches match case", caseOn === true);
    if (shots) {
      await page.keyboard.press("Control+h");
      await page.keyboard.type("### ");
      await page.screenshot({ path: path.join(shots, "find-bar.png") });
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+f");
    }
    await page.keyboard.press("Control+h");
    await page.keyboard.press("Control+a");
    await page.keyboard.type("#### ");
    await page.keyboard.press("Control+Enter");
    const src1 = await page.evaluate(() => window.__app.source());
    const status1 = await page.evaluate(() => window.__app.find.bar.status);
    await page.keyboard.press("Escape");
    const after = await page.evaluate(() => [window.__app.findIsOpen(), window.__app.focusTarget()]);
    await page.keyboard.press("Control+z");
    const src2 = await page.evaluate(() => window.__app.source());
    check("…Ctrl+Enter in the replace field replaces all", src1 === src0.replaceAll("## ", "#### "), status1);
    check("…Esc closes it and the text has the keys", !after[0] && after[1] === "editor", after.join(" "));
    check("…one Ctrl+Z takes replace all back", src2 === src0);
    // the checks after this read the top of the text and slide 1
    await page.evaluate(() => {
      const a = window.__app;
      a.editor.moveCaret(0, 0, false);
      a.editor.layout.scrollLine = 0;
      a.selectSlide(0);
    });
  }

  // ⌃⌘Space (Ctrl+Shift+Space off a Mac): EVGUI's emoji picker at the
  // caret. Typing searches, Enter writes the emoji where the caret is (one
  // edit: Ctrl+Z takes it back), Esc closes it, a click on a cell picks it.
  {
    const src0 = await page.evaluate(() => window.__app.source());
    await page.keyboard.press("Control+Shift+Space");
    const open = await page.evaluate(() => window.__app.emojiIsOpen());
    await page.keyboard.type("thumbs up");
    await page.waitForTimeout(100);
    await shot("emoji-picker.png");
    const kept = await page.evaluate(() => window.__app.source());
    await page.keyboard.press("Enter");
    const src1 = await page.evaluate(() => window.__app.source());
    const at = [...src0].findIndex((c, i) => c !== [...src1][i]);
    const closed = !(await page.evaluate(() => window.__app.emojiIsOpen()));
    check("the emoji key opens the picker", open);
    check("…typing goes to its search, not the text", kept === src0);
    check("…Enter writes the emoji at the caret and closes it", src1.length === src0.length + "👍️".length && src1.includes("👍️") && closed, JSON.stringify(src1.slice(Math.max(0, at - 5), at + 8)));
    check("…and the caret is after it", await page.evaluate(() => { const a = window.__app; return a.currentLine().slice(0, a.caretCol()).endsWith("👍️"); }));
    check("…Recent is kept by the browser", (await page.evaluate(() => localStorage.getItem("sliqtly.emoji.recent"))) === "👍️");
    await page.keyboard.press("Control+z");
    check("…Ctrl+Z takes it back", (await page.evaluate(() => window.__app.source())) === src0);
    await page.keyboard.press("Control+Shift+Space");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Escape");
    check("Esc closes the picker and writes nothing", !(await page.evaluate(() => window.__app.emojiIsOpen())) && (await page.evaluate(() => window.__app.source())) === src0);
    await page.keyboard.press("Control+Shift+Space");
    await page.evaluate(() => window.__app.hintJson());
    const cell = await page.evaluate(() => {
      const walk = (e) => { if (e.id === "hp-emoji-e-0") return e; for (const c of e.children || []) { const f = walk(c); if (f) return f; } return null; };
      const el = walk(window.__app.hint.host.lastPage);
      return el ? [el.calculatedX + el.calculatedWidth / 2, el.calculatedY + el.calculatedHeight / 2, window.__app.hint.emoji.emojiAt(0)] : null;
    });
    const r = await page.evaluate(() => document.getElementById("c").getBoundingClientRect().toJSON());
    if (cell) await page.mouse.click(r.x + cell[0], r.y + cell[1]);
    const src2 = await page.evaluate(() => window.__app.source());
    check("a click on an emoji writes it", !!cell && src2.length === src0.length + cell[2].length && src2.includes(cell[2]), JSON.stringify(cell));
    await page.keyboard.press("Control+z");
    check("…and the document is back as it was", (await page.evaluate(() => window.__app.source())) === src0);
  }

  // Slides | Document over the stage: the deck as one page that scrolls
  // (src/PresDocView.rgr), its press on a block selecting that slide, a
  // double click back on the slides
  {
    const cv = await page.evaluate(() => document.getElementById("c").getBoundingClientRect().toJSON());
    const tab = await page.evaluate(() => {
      const t = window.__app.laidViewTabs.items.find((it) => it.value === "doc");
      return t ? [t.el.calculatedX + t.el.calculatedWidth / 2, t.el.calculatedY + t.el.calculatedHeight / 2] : null;
    });
    if (tab) await page.mouse.click(cv.x + tab[0], cv.y + tab[1]);
    await page.waitForTimeout(200);
    const doc = await page.evaluate(() => {
      const a = window.__app;
      const L = JSON.parse(a.layoutJson());
      const words = JSON.parse(a.stageJson()).list.cmds.filter((c) => c.k === 3).map((c) => c.text);
      return { view: L.view, words: words.length, slides: a.deck.slideCount(), shown: a.docView.flow.slideTops.filter((t) => t >= 0).length };
    });
    check("the Document tab shows the deck as one page", !!tab && doc.view === "doc" && doc.words > 10, JSON.stringify(doc));
    check("…every slide on it", doc.shown === doc.slides, JSON.stringify(doc));
    await shot("document-view.png");
    const area = await page.evaluate(() => { const s = window.__app.stageArea; return [s.x + s.w / 2, s.y + s.h / 2]; });
    const before = await page.evaluate(() => window.__app.docPane.scroll);
    await page.mouse.move(cv.x + area[0], cv.y + area[1]);
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(200);
    const scrolled = await page.evaluate(() => [window.__app.docPane.scroll, JSON.parse(window.__app.layoutJson()).slide]);
    check("…the wheel scrolls it and the selected slide follows", scrolled[0] > before && scrolled[1] > 0, JSON.stringify(scrolled));
    await page.mouse.dblclick(cv.x + area[0], cv.y + area[1]);
    await page.waitForTimeout(200);
    const back = await page.evaluate(() => [window.__app.stageViewName(), JSON.parse(window.__app.layoutJson()).view]);
    check("…a double click on it shows that slide", back[0] === "slides" && back[1] === "slides", back.join(" "));
    await page.evaluate(() => window.__app.selectSlide(0));
  }

  const r = await page.evaluate(() => {
    const a = window.__app;
    const out = {};
    const texts = (doc) => doc.list.cmds.filter((c) => c.k === 3).map((c) => c.text);
    const chrome = JSON.parse(a.chromeJson());
    out.chromeTracks = texts(chrome).includes("Text") && texts(chrome).includes("Animation");
    out.editorText = texts(chrome).some((t) => t.startsWith("# Gemini"));
    out.slides = a.deck.slideCount();
    const stage = JSON.parse(a.stageJson());
    out.stageTitle = texts(stage).includes("Gemini-botti palaverissa");
    out.stageFx = (stage.list.effects || []).map((e) => e.kind).join(",");
    // slide 2 before and after its first build step
    a.selectSlide(1);
    a.localT = 0.2;
    out.beforeStep = texts(JSON.parse(a.stageJson())).some((t) => t.startsWith("Liittyy"));
    a.localT = -1;
    out.afterAll = texts(JSON.parse(a.stageJson())).filter((t) => /^\d\.$/.test(t)).length;
    // the same time is the same frame
    out.deterministic = a.frameAtJson(9.3) === a.frameAtJson(9.3) && a.frameAtJson(9.3) !== a.frameAtJson(4.0);
    // typing a new slide at the end
    a.setFocus("editor");
    a.key("pageDown", false, true);
    for (let i = 0; i < 400; i += 1) a.key("down", false, false);
    a.key("end", false, false);
    a.text("\n\n## Uusi dia {transition=slide}\n\nKirjoitettu testissä\n");
    out.slidesAfterTyping = a.deck.slideCount();
    out.selectedAfterTyping = a.slideShown();
    // presenting: steps by click, then the next slide
    a.present(true);
    a.takeRequest();
    out.presentMode = JSON.parse(a.layoutJson()).mode;
    a.next();
    a.next();
    out.afterTwoClicks = a.slideShown();
    a.next();
    out.stepOnSecond = a.pStep;
    a.setTime(1000);
    out.heldAt = a.currentTime();
    // held, frame after frame as the host asks: the deck clock stays and the
    // slide's effect goes on
    const fx0 = JSON.parse(a.layoutJson()).fxTime;
    for (let i = 0; i < 10; i += 1) a.setTime(a.currentTime() + 0.1);
    out.heldStill = a.currentTime() === out.heldAt;
    out.fxOnBy = JSON.parse(a.layoutJson()).fxTime - fx0;
    a.key("escape", false, false);
    out.backToEdit = JSON.parse(a.layoutJson()).mode;
    return out;
  });
  check("chrome draws the three tracks", r.chromeTracks);
  check("editor draws the markdown", r.editorText);
  check("the sample is six slides", r.slides === 6, String(r.slides));
  check("stage draws slide 1", r.stageTitle);
  check("slide 1 carries its starfield", r.stageFx === "starfield", r.stageFx);
  check("a build item is hidden before its step", !r.beforeStep);
  check("all four numbers at the end", r.afterAll === 4, String(r.afterAll));
  check("a frame is a function of its time", r.deterministic);
  // the video export's frames (web/videoexport.js): drawn at n / fps, the
  // same pixels on a second run (the sample's starfield too), and in a deck
  // without an effect a frame like the one before is not drawn again
  {
    const pv = await browser.newPage({ viewport: { width: 1000, height: 700 } });
    await pv.goto(url + "?sample=esittely");
    await pv.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const run = (n) => pv.evaluate((n) => {
      const v = window.__video;
      const sum = (a) => {
        let h = 0;
        for (let i = 0; i < a.length; i += 61) h = (h * 31 + a[i]) >>> 0;
        return h;
      };
      const tl = v.begin({ width: 320, height: 180, fps: 10 }, false);
      const out = [];
      for (let i = 0; i < Math.min(tl.frames, n); i++) {
        const f = v.frame(i);
        out.push([sum(f.rgba), f.same, f.rgba.length]);
      }
      v.close();
      return out;
    }, n);
    const a = await run(30);
    const b = await run(30);
    check("a video frame is RGBA of the asked size", a[0][2] === 320 * 180 * 4, String(a[0][2]));
    check("…the same pixels on a second run", a.every((x, i) => x[0] === b[i][0]));
    await pv.evaluate(() => window.__app.setSource("---\nfx: none\nstep: 1.0\nhold: 1.5\n---\n\n## Yksi\n\nTeksti\n\n## Kaksi\n\n1. eka\n2. toka\n{.build}\n"));
    const c = await run(60);
    const still = c.filter((x) => x[1]).length;
    const pictures = new Set(c.map((x) => x[0])).size;
    check("…a frame like the one before is not drawn again", still > 0 && pictures > 1, `${still} still, ${pictures} different of ${c.length}`);
    // File → Export → Video…: the window offers MP4 only where this browser
    // codes H.264 (WebCodecs), WebM always; 720p picked, the file is made
    // and saved. Playwright's Chromium has no H.264 encoder (no proprietary
    // codecs), so there this checks the WebM fallback; a Chrome with H.264
    // checks the MP4 (web/mp4mux.js readMp4).
    {
      await pv.evaluate(() => window.__app.setSource("---\nfx: none\nstep: 0.5\nhold: 1.0\n---\n\n## Video\n\nTeksti\n"));
      const h264 = await pv.evaluate(() => window.__canH264());
      const win = await pv.evaluate(async () => {
        const a = window.__app;
        await window.__askVideo();
        return { open: a.chart.isOpen && a.chart.mode === "confirm" && a.chart.cfKey === "video", picks: a.chart.cfPicks, pick: a.chart.cfPick };
      });
      check("Export → Video… asks the format, size and rate" + (h264 ? " (MP4 here)" : " (no H.264 here: WebM only)"),
        win.open && win.picks.includes("webm=") && win.picks.includes("mp4=") === h264 && win.picks.includes("720=1280 × 720") && win.picks.includes("60=60 fps") && win.pick === (h264 ? "mp4" : "webm") + ",1080,30", JSON.stringify(win));
      const got = pv.waitForEvent("download", { timeout: 300000 });
      await pv.evaluate(() => {
        const a = window.__app;
        a.chart.confirmAct("cf-pick-1-720");
        a.chart.confirmAct("cf-ok");
        a.afterChart();
        window.__handleRequests();
      });
      const dl = await got.catch((e) => null);
      const file = dl ? path.join(fs.mkdtempSync(path.join(os.tmpdir(), "video-")), dl.suggestedFilename()) : "";
      if (dl) await dl.saveAs(file);
      const bytes = file ? fs.readFileSync(file) : Buffer.alloc(0);
      const err = await pv.evaluate(() => document.getElementById("err").textContent);
      if (h264) {
        const { readMp4 } = await import(path.join(distDir, "mp4mux.js"));
        let r = null;
        try { r = readMp4(new Uint8Array(bytes)); } catch (e) { r = { error: String(e) }; }
        check("…an MP4 of 1280 × 720 as long as the deck", file.endsWith(".mp4") && r.width === 1280 && r.height === 720 && r.duration > 0 && r.durations.reduce((x, y) => x + y, 0) === r.duration, JSON.stringify({ file, err, ...r, avcC: undefined, sizes: undefined }));
      } else {
        check("…a WebM (VP8) instead, 1280 × 720", file.endsWith(".webm") && bytes.readUInt32BE(0) === 0x1a45dfa3, JSON.stringify({ file, size: bytes.length, err }));
      }
      // what a player reads from it, where FFmpeg is installed
      const probe = file ? spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height", "-of", "csv=p=0", file], { encoding: "utf8" }) : null;
      if (probe && !probe.error) check("…FFmpeg reads it: " + probe.stdout.trim(), probe.status === 0 && probe.stdout.trim() === (h264 ? "h264" : "vp8") + ",1280,720", probe.stderr);
      if (file) fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
    await pv.close();
  }
  check("typing a heading makes a slide", r.slidesAfterTyping === 7, String(r.slidesAfterTyping));
  check("the stage follows the caret to it", r.selectedAfterTyping === 6, String(r.selectedAfterTyping));
  check("present mode", r.presentMode === "present");
  check("title slide has no steps: two clicks reach slide 2's first step", r.afterTwoClicks === 1, String(r.afterTwoClicks));
  check("a click releases a build step", r.stepOnSecond === 2, String(r.stepOnSecond));
  check("the clock holds at the next step", r.heldAt < 1000, String(r.heldAt));
  check("and the slide's effect goes on while it holds", r.heldStill && Math.abs(r.fxOnBy - 1) < 1e-6, String(r.fxOnBy));
  check("escape ends the presentation", r.backToEdit === "edit");

  // Past the last slide a panel offers the first slide, the one before, or out.
  {
    const toEnd = () => page.evaluate(() => {
      const a = window.__app;
      for (let i = 0; i < 200 && !a.atEnd(); i += 1) a.next();
      return a.atEnd();
    });
    const state = () => page.evaluate(() => ({
      shown: !document.getElementById("endPanel").hidden,
      end: window.__app.atEnd(),
      slide: window.__app.slideShown(),
      count: window.__app.deck.slideCount(),
      mode: JSON.parse(window.__app.layoutJson()).mode,
    }));
    await page.evaluate(() => { window.__app.present(true); window.__app.takeRequest(); });
    await page.waitForTimeout(100);
    const before = await state();
    const reached = await toEnd();
    await page.waitForFunction(() => !document.getElementById("endPanel").hidden, null, { timeout: 8000 }).catch(() => {});
    const atEnd = await state();
    await page.click("#endPrev");
    const prev = await state();
    await toEnd();
    await page.waitForFunction(() => !document.getElementById("endPanel").hidden, null, { timeout: 8000 }).catch(() => {});
    await page.click("#endRestart");
    const restart = await state();
    await toEnd();
    await page.waitForFunction(() => !document.getElementById("endPanel").hidden, null, { timeout: 8000 }).catch(() => {});
    // a finger sideways on the slide: right for the slide before (from the
    // end panel too), left for the next
    const swipe = (dx) => page.evaluate((dx) => {
      const a = window.__app;
      const w = innerWidth / 2, h = innerHeight / 2;
      a.pointerDown(w, h, false, 1);
      a.pointerMove(w + dx / 2, h + 4);
      a.pointerMove(w + dx, h + 6);
      a.pointerUp();
      return { slide: a.slideShown(), end: a.atEnd() };
    }, dx);
    const swipedBack = await swipe(120);
    const swipedOn = await swipe(-120);
    await toEnd();
    await page.waitForFunction(() => !document.getElementById("endPanel").hidden, null, { timeout: 8000 }).catch(() => {});
    await page.click("#endExit");
    await page.waitForTimeout(100);
    const exit = await state();
    check("a swipe right goes back a slide, a swipe left on", !swipedBack.end && swipedBack.slide === prev.count - 2 && swipedOn.slide === prev.count - 1, JSON.stringify({ swipedBack, swipedOn }));
    check("the end panel waits until the last slide is passed", !before.shown && reached && atEnd.shown && atEnd.slide === atEnd.count - 1, JSON.stringify({ before, atEnd }));
    check("end panel: Previous slide, From the start, Exit", !prev.shown && prev.slide === prev.count - 2 && restart.slide === 0 && !restart.end && exit.mode === "edit" && !exit.shown, JSON.stringify({ prev, restart, exit }));
    await leavePresenting(page);
  }

  // Jumps while presenting (PresNav): PageDown / PageUp a whole slide with
  // no builds or transition on the way, Home / ⏮ the first slide, End the
  // last, a number + Enter that slide; the bar shows "n / N" and its counter
  // takes a number too.
  {
    await page.evaluate(() => { document.getElementById("keys").focus(); });
    await page.keyboard.press("F5");
    await page.waitForFunction(() => JSON.parse(window.__app.layoutJson()).mode === "present", null, { timeout: 8000 });
    await page.waitForTimeout(150);
    // the page draws a frame before the counter catches up (slow under
    // software WebGL): wait for it rather than a fixed time
    const settle = () => page.waitForFunction(() => document.getElementById("vCount").textContent === window.__app.slideLabel(), null, { timeout: 8000 }).catch(() => {});
    // the bar fades when the pointer rests: a move brings it back first
    const press = async (sel) => {
      const b = await page.evaluate((sel) => document.querySelector(sel).getBoundingClientRect().toJSON(), sel);
      await page.mouse.move(b.x + b.width / 2 - 3, b.y + b.height / 2);
      await page.waitForFunction(() => !document.body.classList.contains("idle"), null, { timeout: 4000 }).catch(() => {});
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    };
    const at = () => page.evaluate(() => {
      const a = window.__app;
      const s = a.deck.slideAt(a.slideShown());
      return {
        slide: a.slideShown(), step: a.pStep, steps: s.steps, count: a.deck.slideCount(), end: a.atEnd(),
        label: document.getElementById("vCount").textContent,
        bar: getComputedStyle(document.getElementById("viewBar")).display,
        more: getComputedStyle(document.getElementById("vMore")).display,
      };
    });
    await settle();
    const start = await at();
    await page.keyboard.press("PageDown");
    await page.keyboard.press("PageDown");
    await settle();
    const paged = await at();
    await page.keyboard.press("PageUp");
    await settle();
    const pagedBack = await at();
    await page.keyboard.press("End");
    await settle();
    const last = await at();
    await page.keyboard.press("Home");
    await settle();
    const home = await at();
    await page.keyboard.type("3");
    await settle();
    const typing = await at();
    await page.keyboard.press("Enter");
    await settle();
    const typed = await at();
    await press("#vCount");
    await page.keyboard.type("2");
    await page.keyboard.press("Enter");
    await settle();
    const counted = await at();
    await press("#vFirst");
    await settle();
    const first = await at();
    const keysBack = await page.evaluate(() => document.activeElement === document.getElementById("keys"));
    await page.keyboard.press("ArrowRight");
    await settle();
    const stepped = await at();
    check("presenting from the editor shows the bar with \"n / N\" and the … menu", start.bar === "flex" && start.more !== "none" && start.label === "1 / " + start.count, JSON.stringify(start));
    // its … menu: only Speaker view, the two screens and Auto-advance, and
    // Speaker view switches it
    await press("#vMore");
    const sp = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("#vMenu > *")].filter((e) => getComputedStyle(e).display !== "none").map((e) => e.dataset.act || e.tagName);
      document.querySelector('#vMenu [data-act="speaker"]').click();
      const on = window.__app.speakerOn();
      window.__app.setSpeaker(false);
      document.getElementById("keys").focus();
      return { rows, on };
    });
    check("…the editor's … menu has Speaker view, Presenter view on another screen and Auto-advance, and switches the speaker view", sp.on && sp.rows.join() === "speaker,two,auto", JSON.stringify(sp));
    check("PageDown goes a whole slide on, its builds shown", paged.slide === 2 && paged.step === paged.steps && !paged.end && paged.label === "3 / " + paged.count, JSON.stringify(paged));
    check("PageUp a whole slide back", pagedBack.slide === 1 && pagedBack.step === pagedBack.steps, JSON.stringify(pagedBack));
    check("End is the last slide, Home the first from its start", last.slide === last.count - 1 && !last.end && home.slide === 0 && home.step === 0, JSON.stringify({ last, home }));
    check("a typed number shows in the counter and Enter goes there", typing.label === "3 / " + typing.count && typed.slide === 2 && typed.label === "3 / " + typed.count, JSON.stringify({ typing, typed }));
    check("the counter takes a number", counted.slide === 1, JSON.stringify(counted));
    check("⏮ is the first slide, and the arrows still work after it", first.slide === 0 && keysBack && (stepped.slide === 1 || stepped.step === 1), JSON.stringify({ first, keysBack, stepped }));
    await page.keyboard.press("Escape");
    await leavePresenting(page);
  }

  // The presenter view on another screen (src/PresTwoScreen.rgr,
  // web/twoscreen.js): P while presenting opens the audience's window with
  // the slide alone, this one turns to the speaker view, and a next-slide
  // press in either window moves both. Closing the audience's window goes
  // back to one screen.
  {
    await page.evaluate(() => { document.getElementById("keys").focus(); });
    await page.keyboard.press("F5");
    await page.waitForFunction(() => JSON.parse(window.__app.layoutJson()).mode === "present", null, { timeout: 8000 });
    const opened = page.context().waitForEvent("page", { timeout: 15000 });
    await page.keyboard.press("p");
    const aud = await opened.catch(() => null);
    const where = (p) => p.evaluate(() => { const a = window.__app; return { mode: JSON.parse(a.layoutJson()).mode, slide: a.slideShown(), step: a.pStep, end: a.atEnd(), speaker: a.speakerOn(), role: a.twoRole() }; });
    let audStart = null;
    if (aud) {
      await aud.waitForFunction(() => window.__app && JSON.parse(window.__app.layoutJson()).mode === "present", null, { timeout: 90000 }).catch(() => {});
      audStart = await where(aud);
    }
    const lead = await where(page);
    // a step on here (PageDown: the next slide whole), then both
    await page.keyboard.press("PageDown");
    const same = (p, slide) => p.waitForFunction((s) => window.__app.slideShown() === s, slide, { timeout: 8000 }).then(() => true).catch(() => false);
    const followed = aud ? await same(aud, 1) : false;
    const afterLead = await where(page);
    const afterAud = aud ? await where(aud) : null;
    // a press in the audience's window moves the presenter's (and itself)
    if (aud) {
      await aud.bringToFront();
      await aud.keyboard.press("PageDown");
    }
    const ledBack = await same(page, 2);
    const audToo = aud ? await same(aud, 2) : false;
    const fromAud = { lead: await where(page), aud: aud ? await where(aud) : null };
    // → (a build step or the next slide) from the presenter's window again
    await page.bringToFront();
    await page.keyboard.press("ArrowRight");
    const leadNow = await where(page);
    const arrowed = aud ? await aud.waitForFunction((w) => window.__app.slideShown() === w.slide && window.__app.pStep === w.step, leadNow, { timeout: 8000 }).then(() => true).catch(() => false) : false;
    const ui = aud ? await aud.evaluate(() => ({ bar: getComputedStyle(document.getElementById("viewBar")).display, audience: document.body.classList.contains("audience") })) : null;
    check("P while presenting opens the audience's window with the slide alone, and the speaker view here", !!aud && audStart?.mode === "present" && !audStart.speaker && audStart.role === "follow" && lead.speaker && lead.role === "lead" && ui?.bar === "none" && ui.audience, JSON.stringify({ audStart, lead, ui }));
    check("…a next-slide press in the presenter's window moves both", followed && afterLead.slide === 1 && afterAud?.slide === 1 && afterAud.step === afterLead.step, JSON.stringify({ afterLead, afterAud }));
    check("…and one in the audience's window moves both", ledBack && audToo, JSON.stringify(fromAud));
    check("…→ steps both alike", arrowed && (leadNow.slide !== fromAud.lead.slide || leadNow.step !== fromAud.lead.step), JSON.stringify(leadNow));
    // the audience's window reloaded: it asks again and lands where the
    // presenter is, not where its own address says (#slide= follows what it
    // last drew, behind while it was not in front: as here, slide 2)
    let reloaded = null;
    if (aud) {
      await aud.evaluate(() => history.replaceState(history.state, "", location.pathname + location.search + "#slide=2"));
      await aud.reload();
      await aud.waitForFunction(() => window.__app && JSON.parse(window.__app.layoutJson()).mode === "present", null, { timeout: 90000 }).catch(() => {});
      await aud.waitForFunction((s) => window.__app.slideShown() === s, leadNow.slide, { timeout: 8000 }).catch(() => {});
      reloaded = { aud: await where(aud), lead: await where(page) };
    }
    check("…a reloaded audience's window comes back where the presenter is", reloaded?.aud.slide === leadNow.slide && reloaded.aud.step === leadNow.step && reloaded.aud.role === "follow" && reloaded.lead.role === "lead", JSON.stringify(reloaded));
    // closing the audience's window: one screen again, as before
    // (headless Chromium leaves the opener in the background when its
    // window closes, its timers held: brought to the front as a screen is)
    if (aud) await aud.close();
    await page.bringToFront();
    const back = await page.waitForFunction(() => window.__app.twoRole() === "", null, { timeout: 8000 }).then(() => true).catch(() => false);
    const after = await where(page);
    check("…closing it goes back to one screen and the view before", back && !after.speaker && after.mode === "present", JSON.stringify(after));
    // again, and Esc in the presenter's window ends the presentation: the
    // audience's window closes with it
    await page.bringToFront();
    await page.evaluate(() => { document.getElementById("keys").focus(); });
    const again = page.context().waitForEvent("page", { timeout: 15000 });
    await page.keyboard.press("p");
    const aud2 = await again.catch(() => null);
    if (aud2) await aud2.waitForFunction(() => window.__app && JSON.parse(window.__app.layoutJson()).mode === "present", null, { timeout: 90000 }).catch(() => {});
    const closed = aud2 ? aud2.waitForEvent("close", { timeout: 8000 }).then(() => true).catch(() => false) : false;
    await page.keyboard.press("Escape");
    const ended = await page.evaluate(() => JSON.parse(window.__app.layoutJson()).mode);
    check("…Esc in the presenter's window ends it and closes the audience's", !!aud2 && (await closed) && ended === "edit", JSON.stringify({ ended }));
    await page.bringToFront();
    await leavePresenting(page);
  }

  // The slide's text selected with the mouse while presenting
  // (web/slidetext.js): a drag over a line copies it and the slide stays; a
  // click on the text is still the next step.
  {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(() => { document.getElementById("keys").focus(); });
    await page.keyboard.press("F5");
    await page.waitForFunction(() => JSON.parse(window.__app.layoutJson()).mode === "present", null, { timeout: 8000 });
    await page.keyboard.press("Home");
    // the slide the editor was on fades out first: read the drawing once
    // the first slide has come to rest
    await page.waitForFunction(() => { const l = JSON.parse(window.__app.layoutJson()); return l.slide === 0 && l.settled; }, null, { timeout: 8000 });
    // and painted: a slow frame can still show the slide before
    await page.waitForFunction(() => {
      const st = window.__lastStage, md = window.__app.source();
      const found = (st?.list?.cmds || []).filter((c) => c.k === 3 && c.text && c.text.trim().length > 8).map((c) => md.indexOf(c.text.trim())).filter((o) => o >= 0);
      return found.length > 0 && found.every((o) => window.__app.deck.pageOfOffset(o) === 0);
    }, null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
    // the longest line of the slide, in the page's pixels
    const line = () => page.evaluate(() => {
      const st = window.__lastStage;
      const [sx, sy, sc] = JSON.parse(window.__app.layoutJson()).stage;
      const r = document.getElementById("c").getBoundingClientRect();
      const runs = st.list.cmds.filter((c) => c.k === 3 && c.text && !c.rot && c.text.length > 8);
      runs.sort((a, b) => b.text.length - a.text.length);
      const c = runs[0];
      if (!c) return null;
      return { text: c.text, x0: r.left + sx + (c.x + 1) * sc, x1: r.left + sx + (c.x + c.w) * sc, y: r.top + sy + (c.y + c.h / 2) * sc };
    });
    const where = () => page.evaluate(() => ({ slide: window.__app.slideShown(), step: window.__app.pStep }));
    const ln = await line();
    await page.evaluate(() => navigator.clipboard.writeText("before"));
    let copied = "", stayed = null, cursor = "", after = null, before = null, clickedOn = null;
    if (ln) {
      await page.mouse.move(ln.x0 + 4, ln.y);
      cursor = await page.evaluate(() => document.getElementById("c").style.cursor);
      before = await where();
      await page.mouse.move(ln.x0, ln.y);
      await page.mouse.down();
      await page.mouse.move((ln.x0 + ln.x1) / 2, ln.y, { steps: 4 });
      await page.mouse.move(ln.x1 + 40, ln.y, { steps: 4 });
      await page.mouse.up();
      await page.keyboard.press("Control+c");
      await page.waitForTimeout(200);
      copied = await page.evaluate(() => navigator.clipboard.readText()).catch((e) => "(" + e.message + ")");
      stayed = await where();
      // the click that lets go, then a click on the text: the next step
      await page.mouse.click(ln.x0 + 10, ln.y);
      after = await where();
      await page.mouse.click(ln.x0 + 10, ln.y);
      await page.waitForTimeout(200);
      clickedOn = await where();
      await page.keyboard.press("Escape");
      await leavePresenting(page);
    }
    check("presenting: a drag over the slide's text copies it, the slide stays", !!ln && copied.includes(ln.text.trim()) && stayed.slide === before.slide && stayed.step === before.step && cursor === "text", JSON.stringify({ ln, copied, before, stayed, cursor }));
    check("presenting: the click after a selection only lets go of it, the next is the slide's", !!ln && after.slide === before.slide && after.step === before.step && (clickedOn.slide !== before.slide || clickedOn.step !== before.step), JSON.stringify({ before, after, clickedOn }));
    // (`select-text: off` itself: PresCheck selectText)
    check("select-text is on by default", (await page.evaluate(() => window.__app.selectText())) === true);
  }

  // Record (PresRecord, web/recorder.js): presenting from the start with
  // the pen on; a press that moves draws, one that does not goes on,
  // Backspace wipes; ■ keeps recordings/take.json (silent here: no
  // microphone), and Play recording presents from it again, drawing what
  // was drawn.
  {
    const ink = () => page.evaluate(() => ({ ...JSON.parse(window.__app.inkState()), slide: window.__app.slideShown(), mode: JSON.parse(window.__app.layoutJson()).mode }));
    // a microphone the browser refuses: asked whether to record without
    // the voice, with where to allow it, not recorded silently
    const refused = await page.evaluate(async () => {
      const a = window.__app;
      const was = navigator.mediaDevices.getUserMedia;
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
      a.selectSlide(0);
      a.request("rec:start");
      a.chart.confirmAct("cf-ok");
      a.afterChart();
      let open = false;
      for (let n = 0; n < 50 && !open; n++) {
        await new Promise((r) => setTimeout(r, 100));
        open = a.chart.isOpen && a.chart.mode === "confirm" && a.chart.cfKey === "recnomic";
      }
      navigator.mediaDevices.getUserMedia = was;
      const recording = a.isRecording();
      a.key("escape", false, false);
      return { open, recording };
    });
    check("Record with voice and the microphone refused asks to record without it", refused.open && !refused.recording, JSON.stringify(refused));
    // Record asks first (with the voice or without), then counts 3, 2, 1
    const asked = await page.evaluate(() => {
      const a = window.__app;
      a.selectSlide(0);
      a.request("rec:start");
      const open = a.chart.isOpen && a.chart.mode === "confirm" && a.chart.cfKey === "recstart";
      // the count seen by the page itself, not by a poll a busy machine may
      // run only after the three seconds are over
      const el = document.getElementById("recCount");
      const seen = () => { if (!el.hidden && !document.body.classList.contains("recording")) window.__recCounted = true; };
      window.__recCounted = false;
      new MutationObserver(seen).observe(el, { attributes: true, attributeFilter: ["hidden"] });
      a.chart.confirmAct("cf-alt");
      a.afterChart();
      seen();
      return open;
    });
    // asked for in a frame, then 3, 2, 1: as long as this machine takes
    await page.waitForFunction(() => document.body.classList.contains("recording"), null, { timeout: 20000 });
    const counted = await page.evaluate(() => window.__recCounted);
    await page.waitForTimeout(300);
    const badge = await page.evaluate(() => ({ shown: !document.getElementById("recBadge").hidden, mute: !document.getElementById("recMute").hidden, hint: document.getElementById("recHint").textContent }));
    check("Record asks with or without the voice, counts down, then shows REC (no sound) and what to do", asked && counted && badge.shown && badge.mute && badge.hint.length > 0, JSON.stringify({ asked, counted, badge }));
    const slideBox = await page.evaluate(() => {
      const l = JSON.parse(window.__app.layoutJson());
      const c = document.getElementById("c").getBoundingClientRect();
      return { x: c.left + l.stage[0], y: c.top + l.stage[1], s: l.stage[2], w: window.__app.deck.pageW, h: window.__app.deck.pageH };
    });
    const sx = (fx) => slideBox.x + slideBox.w * slideBox.s * fx;
    const sy = (fy) => slideBox.y + slideBox.h * slideBox.s * fy;
    await page.mouse.move(sx(0.3), sy(0.5));
    await page.mouse.down();
    for (let i = 1; i <= 8; i += 1) await page.mouse.move(sx(0.3 + i * 0.04), sy(0.5 + i * 0.02));
    await page.mouse.up();
    const drawn = await ink();
    // with Aa typing writes on the slide; Space and letters do not change it
    await page.evaluate(() => { window.__app.setInkTool("text"); document.getElementById("keys").focus(); });
    await page.keyboard.type("This is good!");
    const typing = await ink();
    const face = await page.waitForFunction(() => [...document.fonts].some((f) => f.family === "Gloria Hallelujah" && f.status === "loaded") && window.__app.deck.md.fontManager.hasFont("Gloria Hallelujah"), null, { timeout: 8000 }).then(() => true, () => false);
    check("…written in the hand-written face", face);
    await page.waitForTimeout(200);
    await shot("rec-typing.png");
    await page.keyboard.press("Enter");
    const typed = await ink();
    // back to the pen, left off as it was (recording draws with it anyway)
    await page.evaluate(() => { window.__app.setInkTool("pen"); window.__app.setInk(false); });
    check("Typing while recording writes on the slide, Space does not go on, Enter ends it", typing.typing && typing.slide === 0 && typed.strokes === 2 && !typed.typing && typed.slide === 0, JSON.stringify({ typing, typed }));
    await page.mouse.click(sx(0.5), sy(0.5));
    await page.waitForTimeout(200);
    const clicked = await ink();
    await page.mouse.move(sx(0.4), sy(0.4));
    await page.mouse.down();
    for (let i = 1; i <= 6; i += 1) await page.mouse.move(sx(0.4 + i * 0.03), sy(0.4));
    await page.mouse.up();
    await page.evaluate(() => document.getElementById("keys").focus());
    await page.keyboard.press("Backspace");
    const wiped = await ink();
    await page.evaluate(() => document.getElementById("vRec").click());
    await page.waitForFunction(() => window.__app.hasRecording() && !document.body.classList.contains("recording"), null, { timeout: 8000 });
    await page.waitForFunction(() => window.__docFiles().then((f) => f.includes("recordings/take.json")), null, { timeout: 8000 });
    const take = await page.evaluate(() => JSON.parse(window.__app.recordingJson()));
    const kinds = take.ops.map((o) => o[1]);
    check("…the words are in the take", take.ops.some((o) => o[1] === "text") && take.ops.some((o) => o[1] === "type" && o[2] === "This is good!"), JSON.stringify(kinds.slice(0, 40)));
    check("Record: a press that moves draws, one that does not goes on, Backspace wipes", drawn.strokes === 1 && drawn.slide === 0 && clicked.slide !== 0 && clicked.strokes === 0 && wiped.strokes === 0, JSON.stringify({ drawn, clicked, wiped }));
    check("…■ keeps the take: the slides, the pointer and what was drawn", ["nav", "ptr", "down", "move", "up", "clear"].every((k) => kinds.includes(k)) && take.ops.filter((o) => o[1] === "nav").some((o) => o[2] === 1), JSON.stringify(kinds.slice(0, 40)));
    await page.evaluate(() => { window.__app.selectSlide(0); window.__app.request("rec:play"); });
    await page.waitForFunction(() => document.body.classList.contains("replaying"), null, { timeout: 8000 });
    await page.waitForFunction(() => JSON.parse(window.__app.inkState()).strokes > 0, null, { timeout: 20000 }).catch(() => {});
    const played = await ink();
    // the replay goes on when the take did, which is later the slower this
    // machine recorded it: wait for that, up to the take's whole length
    await page.waitForFunction(() => window.__app.slideShown() !== 0 || !window.__app.isReplaying(), null, { timeout: Math.max(20000, (played.duration - played.t) * 1000 + 5000) }).catch(() => {});
    const on = await ink();
    check("Play recording draws what was drawn and goes on where it went", played.replaying && played.strokes === 1 && played.slide === 0 && on.slide !== 0, JSON.stringify({ played, on }));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !window.__app.isReplaying(), null, { timeout: 8000 }).catch(() => {});
    await leavePresenting(page);
    check("…Esc ends the replay", !(await page.evaluate(() => window.__app.isReplaying())));
    // Edit recording: a part marked and cut is kept in the take's file
    const cut = await page.evaluate(async () => {
      const a = window.__app;
      a.request("rec:edit");
      const editing = a.isRecEditing();
      const d = a.recordingDuration();
      a.recSelA = d * 0.25;
      a.recSelB = d * 0.5;
      a.recButton("cut");
      a.recHead = d * 0.1;
      const short = a.recordingPlayLength() < d - d * 0.2;
      for (let n = 0; n < 40; n++) {
        const blob = await window.__docFile?.("recordings/take.json");
        const text = blob ? await blob.text() : "";
        if (text.includes("\"cuts\":[[")) return { editing, short, kept: true };
        await new Promise((r) => setTimeout(r, 100));
      }
      return { editing, short, kept: false };
    });
    await page.waitForTimeout(300);
    await shot("rec-timeline.png");
    // the playhead's handle dragged goes through the recording, the slide
    // with it; the wheel over the timeline moves it too
    const scrub = await (async () => {
      const g = await page.evaluate(() => {
        const a = window.__app;
        a.recShowAt(0);
        const c = document.getElementById("c").getBoundingClientRect();
        return { x: c.left + a.recX(0), y: c.top + a.trackRect.y + 23, lx: c.left + a.laneX, lw: a.laneW, d: a.recordingDuration() };
      });
      await page.mouse.move(g.x, g.y);
      await page.mouse.down();
      await page.mouse.move(g.lx + g.lw * 0.9, g.y, { steps: 12 });
      const mid = await page.evaluate(() => ({ head: window.__app.recHead, slide: window.__app.selectedSlide() }));
      await page.mouse.up();
      const after = await page.evaluate(() => ({ head: window.__app.recHead, marked: window.__app.recSelFrom() }));
      await page.mouse.move(g.lx + g.lw * 0.5, g.y + 30);
      await page.mouse.wheel(0, -300);
      await page.waitForTimeout(200);
      const wheeled = await page.evaluate(() => window.__app.recHead);
      return { d: g.d, mid, after, wheeled };
    })();
    check("…the playhead is dragged through the whole recording, the slide follows, the wheel moves it", scrub.mid.head > scrub.d * 0.8 && scrub.mid.slide > 0 && scrub.after.marked < 0 && Math.abs(scrub.wheeled - (scrub.after.head - 3)) < 0.5, JSON.stringify(scrub));
    await page.evaluate(() => window.__app.recEditOpen(false));
    check("Edit recording cuts a marked part away and keeps it", cut.editing && cut.short && cut.kept, JSON.stringify(cut));
  }

  await page.evaluate(() => { window.__app.present(true); window.__app.takeRequest(); window.__app.speaker = true; window.__app.next(); });
  await page.waitForTimeout(300);
  await shot("2-speaker.png");
  await page.evaluate(() => window.__app.endPresent());

  // The "+" after the last thumbnail: pressed, it offers an empty slide or a
  // copy of the selected one, each put after the selected slide and selected.
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const at = async (part) => page.evaluate((part) => {
      const a = window.__app;
      a.selectSlide(1);
      a.scrollStrip(1e6);
      a.layoutJson();
      const c = document.getElementById("c").getBoundingClientRect();
      const x = a.thumbX(a.deck.slideCount()) + a.thumbW / 2;
      const y = a.thumbY() + (part === "dup" ? a.thumbH * 0.75 : a.thumbH * 0.25);
      return [c.left + x, c.top + y];
    }, part);
    const state = () => page.evaluate(() => {
      const a = window.__app;
      return { n: a.deck.slideCount(), sel: a.selected, open: a.addOpen, sel1: a.deck.slideAt(1).title, title: a.deck.slideAt(a.selected).title, words: a.copySelection() };
    });
    const s0 = await state();
    await page.evaluate(() => { window.__app.selectSlide(1); window.__app.scrollStrip(1e6); });
    await page.waitForTimeout(300);
    await shot("slide-add.png");
    let p = await at("open");
    await page.mouse.click(p[0], p[1]);
    const s1 = await state();
    check("the + after the thumbnails offers its two choices", s1.open && s1.n === s0.n, JSON.stringify(s1));
    await shot("slide-add-open.png");
    p = await at("empty");
    await page.mouse.click(p[0], p[1]);
    const s2 = await state();
    check("…Empty slide puts a new slide after the selected one and selects its heading", !s2.open && s2.n === s0.n + 1 && s2.sel === 2 && s2.title === "New slide" && s2.words === "New slide", JSON.stringify(s2));
    p = await at("open");
    await page.mouse.click(p[0], p[1]);
    p = await at("dup");
    await page.mouse.click(p[0], p[1]);
    const s3 = await state();
    check("…Duplicate slide copies the selected slide after it", s3.n === s0.n + 2 && s3.sel === 2 && s3.title === s3.sel1, JSON.stringify(s3));
    p = await at("open");
    await page.mouse.click(p[0], p[1]);
    await page.mouse.click(700, 200);
    check("…a press elsewhere closes the choices", !(await state()).open);
    await page.evaluate((t) => window.__app.setSource(t), src0);
    await page.waitForTimeout(200);
  }

  // The filmstrip takes the keyboard: a click on a thumbnail puts the keys on
  // that slide (not in the editor), Delete deletes the slide and Ctrl+Z brings
  // it back, Ctrl+arrows and a drag move it, a right click (or Shift+F10)
  // opens its menu.
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const md = "# A\n\naa\n\n# B\n\nbb\n\n# C\n\ncc\n\n# D\n\ndd\n";
    await page.evaluate((t) => { window.__app.setSource(t); window.__app.scrollStrip(-1e6); }, md);
    await page.waitForTimeout(200);
    const thumbAt = (i, fy = 0.5) => page.evaluate(([i, fy]) => {
      const a = window.__app;
      a.layoutJson();
      const c = document.getElementById("c").getBoundingClientRect();
      return [c.left + a.thumbX(i) + a.thumbW / 2, c.top + a.thumbY() + a.thumbH * fy];
    }, [i, fy]);
    const st = () => page.evaluate(() => {
      const a = window.__app;
      const el = document.activeElement;
      const titles = [];
      for (let k = 0; k < a.deck.slideCount(); k += 1) titles.push(a.deck.slideAt(k).title);
      return { order: titles.join(""), sel: a.selected, focus: a.focusTarget(), on: el && el.dataset ? el.dataset.a11yId || el.id : "", role: el ? el.getAttribute("role") : "", aria: el ? el.getAttribute("aria-selected") : "", menu: a.toolbar.openMenu(), src: a.source() };
    });
    await page.mouse.click(300, 300);
    let p = await thumbAt(1);
    await page.mouse.click(p[0], p[1]);
    let s1 = await st();
    check("a click on a thumbnail moves the keyboard to that slide of the strip", s1.focus === "strip" && s1.sel === 1 && s1.on === "thumb-1" && s1.role === "option" && s1.aria === "true", JSON.stringify({ ...s1, src: "" }));
    await shot("strip-focus.png");
    await page.keyboard.press("q");
    check("…a letter typed there does not reach the editor", (await st()).src === md);
    await page.keyboard.press("Delete");
    const s2 = await st();
    check("…Delete deletes the slide, not text in the editor", s2.order === "ACD" && s2.src === "# A\n\naa\n\n# C\n\ncc\n\n# D\n\ndd\n" && s2.focus === "strip" && s2.on === "thumb-1", JSON.stringify(s2));
    await page.keyboard.press("Control+z");
    const s3 = await st();
    check("…and Ctrl+Z brings it back", s3.src === md && s3.order === "ABCD", JSON.stringify(s3));
    await page.keyboard.press("ArrowRight");
    const s4 = await st();
    check("…the arrows move between slides, the keyboard with them", s4.sel === 2 && s4.on === "thumb-2", JSON.stringify({ ...s4, src: "" }));
    await page.keyboard.press("Control+ArrowLeft");
    const s5 = await st();
    check("…Ctrl+arrow moves the slide, as one edit", s5.order === "ACBD" && s5.sel === 1 && s5.src === "# A\n\naa\n\n# C\n\ncc\n\n# B\n\nbb\n\n# D\n\ndd\n" && s5.on === "thumb-1", JSON.stringify(s5));
    await page.keyboard.press("Control+ArrowRight");
    await page.keyboard.press("Control+ArrowRight");
    const s5b = await st();
    check("…to the end too", s5b.order === "ABDC" && s5b.sel === 3 && s5b.src === "# A\n\naa\n\n# B\n\nbb\n\n# D\n\ndd\n\n# C\n\ncc\n", JSON.stringify(s5b));
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Control+z");
    check("…each move undoes as one", (await st()).src === md);

    // the context menu, from a right click
    p = await thumbAt(3);
    await page.mouse.click(p[0], p[1], { button: "right" });
    await page.waitForTimeout(100);
    const s6 = await st();
    const rows = await page.evaluate(() => {
      const a = window.__app;
      a.toolbarJson();
      const pg = a.toolbar.host.lastPage;
      const find = (el, id) => { if (el.id === id) return el; for (const c of el.children) { const f = find(c, id); if (f) return f; } return null; };
      const out = {};
      for (const v of ["slideNew", "slideDuplicate", "slideLeft", "slideRight", "slideDelete"]) {
        const e = find(pg, "tb-m-ctx-item-" + v);
        out[v] = e ? [e.calculatedX + e.calculatedWidth / 2, e.calculatedY + e.calculatedHeight / 2, e.className.includes("disabled")] : null;
      }
      const card = find(pg, "tb-m-ctx-content");
      out.card = card ? card.calculatedWidth : -1;
      return out;
    });
    check("a right click on a thumbnail opens its menu, the keyboard in it", s6.menu === "tb-m-ctx" && s6.sel === 3 && /^tb-m-ctx-item-/.test(s6.on) && rows.slideNew && rows.slideRight && rows.slideRight[2] && !rows.slideLeft[2], JSON.stringify({ ...s6, src: "", rows }));
    // the card is as wide as its rows (210px and its chrome), not the window
    check("…its card is as wide as its rows, not the window", rows.card >= 210 && rows.card < 400, String(rows.card));
    await shot("strip-menu.png");
    const cr = await page.evaluate(() => { const c = document.getElementById("c").getBoundingClientRect(); return [c.left, c.top]; });
    await page.mouse.click(cr[0] + rows.slideLeft[0], cr[1] + rows.slideLeft[1]);
    const s7 = await st();
    check("…Move left moves it, and the keyboard is back on the slide", s7.order === "ABDC" && s7.sel === 2 && s7.menu === "" && s7.focus === "strip" && s7.on === "thumb-2", JSON.stringify({ ...s7, src: "" }));
    await page.keyboard.press("Shift+F10");
    const s8 = await st();
    await page.keyboard.press("Escape");
    const s9 = await st();
    check("…Shift+F10 opens it from the keyboard, Esc closes it back to the slide", s8.menu === "tb-m-ctx" && /^tb-m-ctx-item-/.test(s8.on) && s9.menu === "" && s9.on === "thumb-2", JSON.stringify([s8.on, s9.on, s9.menu]));
    await page.evaluate((t) => window.__app.setSource(t), md);

    // a drag puts the slide in another place; the hand over a thumbnail says so
    p = await thumbAt(0);
    const q = await thumbAt(2);
    const hand = await page.evaluate(([x, y]) => { const c = document.getElementById("c").getBoundingClientRect(); return window.__app.cursorAt(x - c.left, y - c.top); }, p);
    check("…the pointer over a thumbnail is a hand that grabs", hand === "grab", hand);
    await page.mouse.move(p[0], p[1]);
    await page.mouse.down();
    for (let k = 1; k <= 10; k += 1) await page.mouse.move(p[0] + (q[0] - p[0]) * k / 10, p[1]);
    const mid = await page.evaluate(() => [window.__app.stripReorder, window.__app.stripDrop]);
    // a box the size of the slide under the pointer, drawn over the others,
    // and slides 1 and 2 moved one place left out of its way
    await page.waitForTimeout(400);
    const carry = await page.evaluate(() => {
      const a = window.__app;
      const l = JSON.parse(a.layoutJson());
      const at = (i) => (l.thumbs.find((t) => t[0] === i) || [])[1];
      return { last: l.thumbs[l.thumbs.length - 1][0], x0: at(0), x1: at(1), x2: at(2), base0: a.thumbX(0), base1: a.thumbX(1), base2: a.thumbX(2) };
    });
    const near = (u, v) => Math.abs(u - v) < 3;
    check("…the carried slide follows the pointer over the others, which move out of its way",
      carry.last === 0 && near(carry.x0, carry.base2) && near(carry.x1, carry.base0) && near(carry.x2, carry.base1),
      JSON.stringify(carry));
    await shot("strip-drag.png");
    await page.mouse.up();
    const s10 = await st();
    check("a thumbnail dragged to another gap moves its slide there", mid[0] && mid[1] === 3 && s10.order === "BCAD" && s10.sel === 2 && s10.src === "# B\n\nbb\n\n# C\n\ncc\n\n# A\n\naa\n\n# D\n\ndd\n", JSON.stringify({ mid, ...s10 }));
    await page.keyboard.press("Escape");
    check("Esc on the strip gives the keyboard back to the editor", (await st()).focus === "editor");
    await page.evaluate((t) => window.__app.setSource(t), src0);
    await page.waitForTimeout(200);
  }

  // A diagram that asks: present the Kulku slide, wait for the question,
  // move the highlight with an arrow, take it with Enter, then go back two
  // steps with two quick Backspaces and see the question again.
  await page.evaluate(() => window.__app.selectSlide(3));
  await page.keyboard.press("Shift+F5");
  // no tour of its own: the whole diagram, and nothing to answer
  await page.waitForTimeout(1500);
  const still = await page.evaluate(() => { const a = window.__app; const d = a.deck.slideAt(3).diagrams[0].diagram; return { asking: a.deck.askingAt(3, a.stageTime()), tour: d.tour, can: d.canTour }; });
  check("a diagram does not tour on its own: the whole of it, no question", still.asking < 0 && !still.tour && still.can, JSON.stringify(still));
  const playAt = () => page.evaluate(() => { const a = window.__app; const u = a.deck.slideAt(3).diagrams[0]; return a.deck.diagramHit(3, a.stageTime(), u.bx + u.bw - 188, u.by + u.bh - 24); });
  // the buttons are File → Settings → Diagram zoom's (off by default)
  await page.evaluate(() => window.__app.setDiagramZoom(true));
  // the buttons are hidden until the pointer moves over the diagram
  const hiddenHit = await playAt();
  const playXY = await page.evaluate(() => {
    const a = window.__app;
    const u = a.deck.slideAt(3).diagrams[0];
    const [sx, sy, sc] = JSON.parse(a.layoutJson()).stage;
    const c = document.getElementById("c").getBoundingClientRect();
    return [c.left + sx + (u.bx + u.bw - 188) * sc, c.top + sy + (u.by + u.bh - 24) * sc];
  });
  await page.mouse.move(playXY[0] - 30, playXY[1] - 30);
  await page.mouse.move(playXY[0], playXY[1], { steps: 4 });
  await page.waitForTimeout(300);
  const playHit = await playAt();
  check("the diagram's buttons are hidden until the pointer comes, then the ▶ beside the zoom buttons is the tour", hiddenHit !== "0:tour" && playHit === "0:tour", JSON.stringify([hiddenHit, playHit]));
  // Diagram zoom off again: under the same pointer there is nothing to press
  await page.evaluate(() => window.__app.setDiagramZoom(false));
  await page.mouse.move(playXY[0] + 2, playXY[1], { steps: 2 });
  const offHit = await playAt();
  check("Diagram zoom off: no buttons on the diagram, even under the pointer", offHit === "", JSON.stringify(offHit));
  // T starts the tour
  await page.keyboard.press("t");
  await page.waitForFunction(() => window.__app.deck.askingAt(3, window.__app.stageTime()) >= 0, null, { timeout: 15000 }).catch(() => {});
  const q = () => page.evaluate(() => {
    const a = window.__app;
    const d = a.deck.slideAt(3).diagrams[0].diagram;
    return { asking: a.deck.askingAt(3, a.stageTime()), sel: d.optSel, choices: d.choices.length, slide: a.slideShown() };
  });
  const q0 = await q();
  check("the walk stops at the branch and asks", q0.asking === 0 && q0.slide === 3, JSON.stringify(q0));
  await shot("4-question.png");
  await page.keyboard.press("ArrowRight");
  const q1 = await q();
  check("an arrow moves the highlight, not the slide", q1.sel === 1 && q1.slide === 3, JSON.stringify(q1));
  await page.keyboard.press("Enter");
  const q2 = await q();
  check("Enter takes the highlighted way", q2.choices === 1 && q2.asking < 0, JSON.stringify(q2));
  await page.waitForTimeout(1600);
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  const q3 = await q();
  check("two quick backs undo the choice", q3.choices === 0, JSON.stringify(q3));
  await page.waitForFunction(() => window.__app.deck.askingAt(3, window.__app.stageTime()) >= 0, null, { timeout: 8000 }).catch(() => {});
  check("and the question is asked again", (await q()).asking === 0);
  await page.evaluate(() => { window.__app.endPresent(); window.__app.takeRequest(); document.body.classList.remove("presenting"); });

  // The CSS tab: the theme is edited in place and the slides follow; the
  // Markdown tab brings the document back, untouched
  const tabbed = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    a.selectSlide(1);
    a.localT = -1;
    const size = () => (JSON.parse(a.stageJson()).list.cmds.find((c) => c.k === 3 && c.text && c.text.startsWith("Miten botti")) || {}).size;
    const before = size();
    a.showTab("css");
    a.setFocus("editor");
    a.key("pageDown", false, true);
    for (let i = 0; i < 200; i += 1) a.key("down", false, false);
    a.key("end", false, false);
    a.text("\nh2 { font-size: 18pt }\n");
    const after = size();
    const css = a.themeCss();
    a.showTab("md");
    return { before, after, css: css.includes("18pt"), same: a.source() === src0, tab: a.editorTab() };
  });
  check("the CSS tab edits the theme and the slide follows", tabbed.css && tabbed.after < tabbed.before, JSON.stringify(tabbed));
  check("the Markdown tab brings the document back", tabbed.same && tabbed.tab === "md");
  await page.evaluate(() => { const sel = document.getElementById("theme"); sel.value = "aurora"; sel.dispatchEvent(new Event("change")); });

  // Themes: a dark one with its own effect, and a light one whose diagram
  // draws dark lines.
  const th = await page.evaluate(() => {
    const sel = document.getElementById("theme");
    const a = window.__app;
    sel.value = "nebula";
    sel.dispatchEvent(new Event("change"));
    a.selectSlide(0);
    a.localT = -1;
    const fx = (JSON.parse(a.stageJson()).list.effects || []).map((e) => e.kind).join(",");
    sel.value = "corporate";
    sel.dispatchEvent(new Event("change"));
    const d = a.deck.slideAt(3).diagrams[0].diagram;
    const light = d.light;
    sel.value = "aurora";
    sel.dispatchEvent(new Event("change"));
    return { fx, light };
  });
  check("the nebula theme brings its starfield", th.fx.includes("starfield"), th.fx);
  check("a diagram on a light theme uses the light palette", th.light === true);

  // Share: the markdown goes into the link, and the link opens it again.
  await page.evaluate(() => window.__app.setSource(window.__app.source() + "\n\n## Jaettu dia\n\nÄäkkösiä ja 👀\n"));
  await page.evaluate(() => document.getElementById("share").click());
  await page.waitForFunction(() => !!window.__lastShare, null, { timeout: 5000 }).catch(() => {});
  const shared = await page.evaluate(() => ({ url: window.__lastShare || "", src: window.__app.source() }));
  check("share puts the document in the URL", /#md=/.test(shared.url), `${shared.url.length} chars`);
  const page2 = await browser.newPage({ viewport: { width: 1200, height: 760 } });
  await page2.goto(shared.url.replace(/^https?:\/\/[^/]+/, url.replace(/\/$/, "")));
  await page2.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
  const reopened = await page2.evaluate(() => window.__app.source());
  check("the shared link opens the same markdown", reopened === shared.src);
  // a picture added to the opened link is kept: once saved, the address
  // loses the link, so a reload opens the saved deck and not the link again
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "evgp-link-"));
    fs.writeFileSync(path.join(dir, "link-pic.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    await page2.setInputFiles("#fileadd", [path.join(dir, "link-pic.png")]);
    await page2.waitForTimeout(1800);
    const before = await page2.evaluate(() => location.href);
    await page2.reload();
    await page2.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await page2.waitForTimeout(500);
    await page2.evaluate(() => window.__app.showTab("files"));
    await page2.waitForFunction(() => window.__app.panels.filesJson.includes("media/link-pic.png"), null, { timeout: 8000 }).catch(() => {});
    const after = await page2.evaluate(() => window.__app.panels.filesJson);
    check("a picture added to a shared link's deck survives a reload", !/#md=/.test(before) && after.includes("media/link-pic.png"), before.slice(0, 80));
  }
  await page2.close();
  // …and the presentation link: straight into the show, no toolbar, and Esc
  // does not lead back to an editor
  const showUrl = await page.evaluate(() => window.__lastShareShow || "");
  const dlg = await page.evaluate(() => {
    const a = window.__app;
    const open = a.shareIsOpen();
    const drawn = JSON.parse(a.panelsJson() || "{\"list\":{\"cmds\":[]}}").list.cmds.length;
    const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
    const b = walk(a.panels.host.lastPage, "pn-copy-show");
    a.pointerDown(b.calculatedX + 8, b.calculatedY + 8, false, 1);
    a.pointerUp();
    const req = a.takeRequest();
    a.pointerDown(4, 4, false, 1);
    a.pointerUp();
    return { open, drawn, req, closed: !a.shareIsOpen(), html: !!document.getElementById("shareDlg") };
  });
  check("share offers a presentation link", /mode=show/.test(showUrl));
  check("the share dialog is drawn on the canvas; a copy button asks the page to copy", dlg.open && dlg.drawn > 20 && dlg.req === "copy:show" && dlg.closed && !dlg.html, JSON.stringify(dlg));

  // Slides picked on the strip (Ctrl/⌘ + click, Shift + click): exported
  // alone, and shared as a link to only them (src/PresPick.rgr)
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const picked = await page.evaluate(() => {
      const a = window.__app;
      a.setSource("---\nslide-split-level: 2\n---\n\n## Yksi\n\na\n\n## Kaksi\n\nb\n\n## Kolme\n\nc\n\n## Neljä\n\nd\n");
      a.place();
      const tap = (i, ctrl, shift) => {
        a.setCtrl(ctrl);
        a.pointerDown(a.thumbX(i) + 20, a.thumbY() + 20, shift, 1);
        a.pointerUp();
        a.setCtrl(false);
      };
      tap(1, false, false);
      tap(3, true, false);
      const two = a.pickList();
      // from the last one clicked
      tap(0, false, true);
      const run = a.pickList();
      tap(2, true, false);
      const out = { two, run, list: a.pickList(), bar: a.toolbar.picked, keys: a.pickKeys() };
      const u = new Uint8Array(a.pdfPicked());
      let pdf = "";
      for (let i = 0; i < u.length; i += 1) pdf += String.fromCharCode(u[i]);
      out.pdfPages = (pdf.match(/\/Type\s*\/Page[^s]/g) || []).length;
      const v = new Uint8Array(a.pptxPicked());
      let b = "";
      for (let i = 0; i < v.length; i += 1) b += String.fromCharCode(v[i]);
      out.pptx = btoa(b);
      out.view = a.pickViewText();
      return out;
    });
    const pptxNames = [...unzip(Buffer.from(picked.pptx, "base64")).keys()].filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k));
    check("Ctrl+click picks the selected slide and the clicked one; Shift+click picks a run", picked.two === "2,4" && picked.run === "1,2,3,4", JSON.stringify(picked).slice(0, 200));
    check("…Ctrl+click again lets one go; the bar's Export offers the picked", picked.list === "1,2,4" && picked.bar === 3 && picked.keys === "yksi,kaksi,neljä", JSON.stringify({ list: picked.list, bar: picked.bar, keys: picked.keys }));
    check("…the PDF and the PPTX of the picked slides have only them", picked.pdfPages === 3 && pptxNames.length === 3, JSON.stringify({ pdf: picked.pdfPages, pptx: pptxNames }));
    check("…their view keeps only their sections", picked.view.includes("## Yksi") && picked.view.includes("## Kaksi") && picked.view.includes("## Neljä") && !picked.view.includes("## Kolme"), picked.view);
    // the right button on a picked slide opens its menu and keeps the pick
    {
      const at = await page.evaluate(() => { const a = window.__app; a.place(); const c = document.getElementById("c").getBoundingClientRect(); return [c.left + a.thumbX(3) + 30, c.top + a.thumbY() + 30]; });
      await page.mouse.click(at[0], at[1], { button: "right" });
      await page.waitForTimeout(150);
      const kept = await page.evaluate(() => ({ list: window.__app.pickList(), menu: window.__app.toolbar.ctxOpen }));
      await page.keyboard.press("Escape");
      await page.evaluate(() => { window.__app.toolbar.closeMenus(); });
      check("…a right click on a picked slide opens its menu and keeps the pick", kept.list === "1,2,4" && kept.menu, JSON.stringify(kept));
    }
    await page.evaluate(() => { window.__lastShareView = ""; document.getElementById("share").click(); });
    await page.waitForFunction(() => !!window.__lastShareView, null, { timeout: 5000 }).catch(() => {});
    const viewUrl = await page.evaluate(() => window.__lastShareView || "");
    // drawn on the next frame
    await page.waitForFunction(() => !!window.__app.panels.host.lastPage, null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(200);
    const viewDlg = await page.evaluate(() => {
      const a = window.__app;
      const walk = (e, id) => { if (!e) return null; if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const b = walk(a.panels.host.lastPage, "pn-copy-view");
      if (!b) return { button: false };
      a.pointerDown(b.calculatedX + 8, b.calculatedY + 8, false, 1);
      a.pointerUp();
      const req = a.takeRequest();
      a.closeShare();
      return { button: true, req };
    });
    check("…Share offers a link to only the picked slides", /#md=/.test(viewUrl) && /mode=show/.test(viewUrl) && viewDlg.button && viewDlg.req === "copy:view", JSON.stringify({ viewDlg, len: viewUrl.length }));
    const pv = await browser.newPage({ viewport: { width: 1200, height: 760 } });
    await pv.goto(viewUrl.replace(/^https?:\/\/[^/]+/, url.replace(/\/$/, "")));
    await pv.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const seen = await pv.evaluate(() => ({ md: window.__app.source(), n: window.__app.deck.slideCount() }));
    check("…and that link shows only them", seen.n === 3 && seen.md.includes("## Neljä") && !seen.md.includes("## Kolme"), JSON.stringify(seen));
    await pv.close();
    // a plain click lets the pick go
    const cleared = await page.evaluate(() => {
      const a = window.__app;
      a.setCtrl(false);
      a.pointerDown(a.thumbX(0) + 20, a.thumbY() + 20, false, 1);
      a.pointerUp();
      return { n: a.pickCount(), bar: a.toolbar.picked };
    });
    check("…a plain click lets the picked slides go", cleared.n === 0 && cleared.bar === 0, JSON.stringify(cleared));
    await page.evaluate((src) => window.__app.setSource(src), src0);
  }
  const page3 = await browser.newPage({ viewport: { width: 1200, height: 760 } });
  await page3.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const el = document.getElementById("brandIntro");
      // shown by the page's own HTML, before the app has loaded
      window.__introEarly = !el.hidden && window.__pageStarted !== true;
      const seen = new MutationObserver(() => {
        if (!el.classList.contains("on") || window.__introKey !== undefined) return;
        seen.disconnect();
        window.__introKey = true;
        window.__introName = el.querySelector(".name").getBoundingClientRect().height;
        document.getElementById("keys").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
        window.__introSkipped = el.classList.contains("out");
      });
      seen.observe(el, { attributes: true });
    });
  });
  await page3.goto(showUrl.replace(/^https?:\/\/[^/]+/, url.replace(/\/$/, "")));
  await page3.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
  // a shared link opens with Sliqtly's intro (web/brand.js); a key
  // skips it and is not taken as "next"
  const intro = await page3.evaluate(() => ({
    early: window.__introEarly === true,
    shown: window.__introKey === true,
    name: window.__introName || 0,
  }));
  check("a shared link opens with the Sliqtly intro at once, the name large", intro.early && intro.shown && intro.name >= 48, JSON.stringify(intro));
  // the key comes the moment the intro can be skipped (init script above: a slow
  // page may take longer than the intro to answer a look from here)
  await page3.waitForFunction(() => document.getElementById("brandIntro").hidden, null, { timeout: 20000 }).catch(() => {});
  const skipped = await page3.evaluate(() => ({
    skipped: window.__introSkipped === true,
    hidden: document.getElementById("brandIntro").hidden,
    mode: JSON.parse(window.__app.layoutJson()).mode,
    slide: window.__app.selectedSlide ? window.__app.selectedSlide() : 0,
  }));
  check("a key skips the intro and the show starts from its first slide", skipped.skipped && skipped.hidden && skipped.mode === "present" && skipped.slide === 0, JSON.stringify(skipped));
  const shown = await page3.evaluate(() => ({
    mode: JSON.parse(window.__app.layoutJson()).mode,
    bar: getComputedStyle(document.getElementById("bar")).display,
    viewer: document.body.classList.contains("viewer"),
  }));
  check("the presentation link opens presenting, without the toolbar", shown.mode === "present" && shown.bar === "none" && shown.viewer, JSON.stringify(shown));
  await page3.keyboard.press("Escape");
  await page3.waitForTimeout(200);
  check("Esc does not leave the shared presentation", (await page3.evaluate(() => JSON.parse(window.__app.layoutJson()).mode)) === "present");
  {
    // on a page of its own, so the viewer's … menu checks below start fresh
    const pageE = await browser.newPage({ viewport: { width: 1200, height: 760 } });
    await pageE.goto(showUrl.replace(/^https?:\/\/[^/]+/, url.replace(/\/$/, "")));
    await pageE.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    // Sliqtly's intro skipped with a tap, so the show begins
    await pageE.evaluate(() => { if (!document.getElementById("brandIntro").hidden) window.dispatchEvent(new PointerEvent("pointerdown")); });
    await pageE.waitForFunction(() => JSON.parse(window.__app.layoutJson()).mode === "present", null, { timeout: 20000 });
    await pageE.evaluate(() => { const a = window.__app; for (let i = 0; i < 200 && !a.atEnd(); i += 1) a.next(); });
    await pageE.waitForFunction(() => !document.getElementById("endPanel").hidden, null, { timeout: 8000 }).catch(() => {});
    const end = await pageE.evaluate(() => ({ shown: !document.getElementById("endPanel").hidden, exit: document.getElementById("endExit").textContent }));
    await pageE.click("#endExit");
    const after = await pageE.evaluate(() => ({ shown: !document.getElementById("endPanel").hidden, mode: JSON.parse(window.__app.layoutJson()).mode, last: window.__app.slideShown() === window.__app.deck.slideCount() - 1 }));
    check("a shared deck's end panel closes to its last slide", end.shown && /Close/.test(end.exit) && !after.shown && after.mode === "present" && after.last, JSON.stringify({ end, after }));
    await pageE.close();
  }
  // The bar fades when the pointer rests for 2.5 s away from it, and on
  // CI's software GL a presenting frame can take that long (a click waits
  // for two frames): each press first rests the mouse on what it presses,
  // which keeps the bar, gives the click time for slow frames, and tries
  // again if the bar faded before the click landed.
  async function tapViewer(pg, sel) {
    for (let i = 0; ; i += 1) {
      const box = await pg.locator(sel).boundingBox();
      if (box) await pg.mouse.move(box.x + box.width / 2 + (i % 2), box.y + box.height / 2);
      else await pg.mouse.move(300 + i, 300);
      try {
        await pg.click(sel, { timeout: 15000 });
        return;
      } catch (e) {
        if (i >= 2) throw e;
      }
    }
  }
  // the … menu: exports through the keyboard, Edit only for a signed-in owner.
  await tapViewer(page3, "#vMore");
  await page3.keyboard.press("Enter");
  await page3.waitForTimeout(100);
  const menu = await page3.evaluate(() => ({
    open: !document.getElementById("vMenu").hidden,
    sub: !document.getElementById("vExportSub").hidden,
    edit: !document.getElementById("vEdit").hidden,
    focus: document.activeElement?.dataset.act || "",
  }));
  check("the viewer's … menu opens Export from the keyboard; no Edit for a reader", menu.open && menu.sub && !menu.edit && menu.focus === "pdf", JSON.stringify(menu));
  // Markdown is the last of the export items; walk down to it.
  for (let i = 0; i < 8; i += 1) {
    if (await page3.evaluate(() => document.activeElement?.dataset.act === "md")) break;
    await page3.keyboard.press("ArrowDown");
  }
  await page3.evaluate(() => { window.__lastDownload = ""; });
  await page3.keyboard.press("Enter");
  await page3.waitForTimeout(200);
  const md = await page3.evaluate(() => ({ dl: window.__lastDownload, closed: document.getElementById("vMenu").hidden }));
  check("the viewer exports Markdown from the … menu", md.dl === "downloaded" && md.closed, JSON.stringify(md));
  await tapViewer(page3, "#vMore");
  await tapViewer(page3, "#vExport");
  await page3.evaluate(() => { window.__lastDownload = ""; });
  await tapViewer(page3, '#vMenu [data-act="pdf"]');
  const pdfAt = Date.now();
  await page3.waitForFunction(() => window.__lastDownload !== "", null, { timeout: 180000 }).catch(() => {});
  const pdfGot = await page3.evaluate(() => [window.__lastDownload, document.getElementById("err").textContent]);
  check("the viewer exports a PDF from the … menu", pdfGot[0] === "downloaded", JSON.stringify(pdfGot) + " " + (Date.now() - pdfAt) + " ms");
  // ?export=… (what the assistant's preview opens): the site downloads it on load, once
  const page4 = await browser.newPage({ viewport: { width: 1000, height: 640 } });
  await page4.goto(showUrl.replace(/^https?:\/\/[^/]+/, url.replace(/\/$/, "")) + "&export=md");
  await page4.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
  await page4.waitForFunction(() => window.__lastDownload !== "", null, { timeout: 30000 }).catch(() => {});
  const auto = await page4.evaluate(() => ({ dl: window.__lastDownload, hash: /export=/.test(location.hash), viewer: document.body.classList.contains("viewer") }));
  check("an ?export=md link downloads the shown deck once", auto.dl === "downloaded" && !auto.hash && auto.viewer, JSON.stringify(auto));
  await page4.close();
  const shownMd = await page3.evaluate(() => window.__app.source());
  await tapViewer(page3, "#vMore");
  await Promise.all([page3.waitForEvent("load", { timeout: 90000 }), tapViewer(page3, '#vMenu [data-act="new"]')]);
  await page3.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
  const made = await page3.evaluate(() => ({ viewer: document.body.classList.contains("viewer"), mode: JSON.parse(window.__app.layoutJson()).mode, md: window.__app.source() }));
  check("Create New… opens the shown deck in the editor", !made.viewer && made.mode !== "present" && made.md === shownMd, JSON.stringify({ ...made, md: made.md.slice(0, 40) }));
  await page3.close();

  // A picture from the clipboard's point of view: bytes into the store,
  // markdown at the caret, a picture command on the slide.
  const pic = await page.evaluate(async () => {
    // setSource put the caret at the top; a picture there would push the
    // front matter down into a slide
    const app = window.__app;
    app.setFocus("editor");
    for (let i = 0; i < 400; i += 1) app.key("down", false, false);
    app.key("end", false, false);
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 40;
    const g = c.getContext("2d");
    g.fillStyle = "#e0457b";
    g.fillRect(0, 0, 64, 40);
    const blob = await new Promise((res) => c.toBlob(res, "image/png"));
    const file = new File([blob], "image.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    const keys = document.getElementById("keys");
    keys.focus();
    keys.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    await new Promise((res) => setTimeout(res, 600));
    const a = window.__app;
    // the image window first: the picture in the crop, nothing in the deck yet
    const dialog = a.chartIsOpen();
    const win = JSON.parse(a.chartJson());
    const shown = win.list.cmds.find((c) => c.k === 2 && String(c.src || "").startsWith("/__paste/"));
    const before = a.source().includes("](media/liitetty-");
    // the frame's bottom-right handle dragged to the middle: the left-top
    // quarter of the picture is kept
    if (shown) {
      a.pointerDown(shown.x + shown.w - 1, shown.y + shown.h - 1, false, 1);
      a.pointerMove(shown.x + shown.w * 0.5, shown.y + shown.h * 0.5);
      a.pointerUp();
    }
    const plan = JSON.parse(a.pastePlan());
    // the page measured the picture flat: the window will add it vectorized
    const flat = a.chart.pasteVector;
    // Enter adds it
    a.key("enter", false, false);
    window.__handleRequests();
    // cut and kept asynchronously (a canvas, IndexedDB)
    for (let i = 0; i < 80 && !a.source().includes("](media/liitetty-"); i += 1) await new Promise((res) => setTimeout(res, 100));
    // a flat picture (one colour): Enter vectorizes it, so the vectorizer
    // opens after it is placed; cancelled here, the picture stays
    for (let i = 0; i < 40 && !(a.chartIsOpen() && a.chart.mode === "trace"); i += 1) await new Promise((res) => setTimeout(res, 100));
    const traced = a.chartIsOpen() && a.chart.mode === "trace";
    if (a.chartIsOpen()) a.key("escape", false, false);
    window.__handleRequests();
    const stage = JSON.parse(a.stageJson());
    const src = a.source();
    const rel = (src.match(/\]\((media\/liitetty-[^)]+)\)/) || [])[1] || "";
    const bmp = rel ? await window.__pictureSize("/" + rel) : [0, 0];
    return {
      dialog, shown: !!shown, before, plan, rel, flat, traced,
      md: !!rel,
      image: stage.list.cmds.some((c) => c.k === 2 && String(c.src || "").includes("media/liitetty-")),
      size: bmp,
    };
  });
  check("a pasted picture opens the image window with the picture in it", pic.dialog && pic.shown && !pic.before, JSON.stringify(pic));
  check("…the crop frame follows a handle", pic.plan.crop === "0,0,32,20", JSON.stringify(pic.plan));
  check("…and Add writes it into the markdown", pic.md);
  check("…drawn on the slide", pic.image);
  check("…cut to the part kept", pic.size.join("x") === "32x20", JSON.stringify(pic.size));
  check("…a flat picture: Enter adds it vectorized (the vectorizer opens)", pic.flat === true && pic.traced, JSON.stringify(pic));

  // A picture that comes after the slide naming it was laid out (someone
  // else in the deck's room pasted it: their Markdown edit arrives first, the
  // file after it): the slide is laid out again and shows it, not "[late]".
  const late = await page.evaluate(async () => {
    const a = window.__app;
    const before = a.source();
    a.setSource("---\ntitle: L\n---\n\n## Late\n\n![late](media/late-pic.png)\n");
    const shown = () => JSON.parse(a.stageJson()).list.cmds.some((c) => c.k === 2 && String(c.src || "").includes("late-pic"));
    const first = shown();
    const c = document.createElement("canvas");
    c.width = 64;
    c.height = 40;
    c.getContext("2d").fillRect(0, 0, 64, 40);
    const buf = await (await new Promise((res) => c.toBlob(res, "image/png"))).arrayBuffer();
    buf._view = new DataView(buf);
    a.addImage("/media/late-pic.png", buf, "image/png", 64, 40);
    for (let i = 0; i < 30 && !shown(); i += 1) await new Promise((res) => setTimeout(res, 50));
    const after = shown();
    a.setSource(before);
    return { first, after };
  });
  check("a picture that comes after its slide was laid out is shown", !late.first && late.after, JSON.stringify(late));

  // A picture picked on the slide: a side dragged writes its width, the
  // picture dragged sideways its place, Delete takes it out (PresImageDrag).
  const hand = await page.evaluate(() => {
    const a = window.__app;
    const before = a.source();
    a.setSource("---\ntitle: K\n---\n\n## Kuva\n\n![k](" + (before.match(/\]\((media\/liitetty-[^)]+)\)/) || [])[1] + ")\n\nTeksti.\n");
    const st = JSON.parse(a.layoutJson()).stage;
    const im = JSON.parse(a.stageJson()).list.cmds.find((c) => c.k === 2 && String(c.src || "").includes("liitetty"));
    if (!im) return { none: true };
    { const [px, py] = [st[0] + (im.x + im.w / 2) * st[2], st[1] + (im.y + im.h / 2) * st[2]]; a.pointerDown(px, py, false, 1); a.pointerUp(); a.pointerDown(px, py, false, 2); }
    a.pointerUp();
    // the double click picked it and opened its settings, as before
    const opened = a.chartIsOpen();
    a.closeChart();
    a.pickJson();
    const p = a.pick;
    const out = { picked: p.on && p.sel === "img", opened };
    const ex = p.ox + p.ow - 3, ey = p.oy + p.oh / 2;
    out.cursor = a.cursorAt(ex, ey);
    a.pointerDown(ex, ey, false, 1);
    a.pointerMove(ex - 30, ey);
    a.pointerMove(ex - 60, ey);
    out.ghost = p.ghostOn;
    a.pointerUp();
    out.sized = (a.source().match(/\{width=\d+%\}/) || [""])[0];
    a.pickJson();
    const cx = p.ox + p.ow / 2, cy = p.oy + p.oh / 2;
    a.pointerDown(cx, cy, false, 1);
    for (let k = 1; k <= 12; k += 1) a.pointerMove(cx + k * 40, cy);
    a.pointerUp();
    out.moved = (a.source().match(/\{width=\d+% align=\w+\}/) || [""])[0];
    a.setFocus("stage");
    a.key("delete", false, false);
    out.deleted = a.source();
    a.setSource(before);
    return out;
  });
  check("a double-clicked picture is picked, its settings open, and its edge shows a resize pointer", hand.picked && hand.opened && hand.cursor === "ew-resize", JSON.stringify(hand));
  check("…its side dragged writes a width", /^\{width=\d+%\}$/.test(hand.sized) && hand.ghost, JSON.stringify(hand));
  check("…dragged to the right, align=right", /align=right/.test(hand.moved), JSON.stringify(hand));
  check("…and Delete takes it out", !/liitetty/.test(hand.deleted) && /Teksti\./.test(hand.deleted), JSON.stringify(hand.deleted));

  // An SVG with only a viewBox, as the MCP server's decks have them: the
  // browser decodes no bitmap from it and gives it no size of its own, and the
  // PDF writer reads PNG and JPEG. It is drawn once at full-slide size
  // (web/picture.js) and the slides and the exports get that.
  const svgPic = await page.evaluate(async () => {
    const a = window.__app;
    const images = () => (new TextDecoder("latin1").decode(new Uint8Array(a.pdf())).match(/\/Subtype\s*\/Image/g) || []).length;
    const pdfBefore = images();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 900"><rect width="1600" height="900" fill="#2a7f3e"/><path d="M0 0L1600 900" stroke="#fff"/></svg>';
    const file = new File([svg], "kuva.svg", { type: "image/svg+xml" });
    const dt = new DataTransfer();
    dt.items.add(file);
    const keys = document.getElementById("keys");
    keys.focus();
    keys.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    for (let i = 0; i < 80 && !/\]\(media\/liitetty-[^)]+\.svg\)/.test(a.source()); i += 1) await new Promise((res) => setTimeout(res, 100));
    const rel = (a.source().match(/\]\((media\/liitetty-[^)]+\.svg)\)/) || [])[1] || "";
    const stage = JSON.parse(a.stageJson());
    const cmd = stage.list.cmds.find((c) => c.k === 2 && String(c.src || "").includes(rel || "?"));
    return {
      rel, window: a.chartIsOpen(),
      drawn: !!cmd, shape: cmd ? Math.round((cmd.w / cmd.h) * 100) / 100 : 0,
      size: rel ? window.__pictureSize("/" + rel) : [0, 0],
      pixel: rel ? window.__picturePixel("/" + rel, 40, 600) : [],
      pdf: [pdfBefore, images()],
    };
  });
  check("a pasted SVG goes on the slide as an SVG file", !!svgPic.rel && !svgPic.window && svgPic.drawn, JSON.stringify(svgPic));
  check("…in its viewBox's shape, drawn at full-slide size", svgPic.shape === 1.78 && svgPic.size.join("x") === "2560x1440", JSON.stringify(svgPic));
  check("…with its own colours", svgPic.pixel[0] === 0x2a && svgPic.pixel[1] === 0x7f && svgPic.pixel[2] === 0x3e, JSON.stringify(svgPic.pixel));
  check("…and in the PDF as its paths, not as pixels", svgPic.pdf[1] === svgPic.pdf[0], JSON.stringify(svgPic.pdf));

  // the same picture as the background of the slide at the caret
  const bg = await page.evaluate(() => {
    const a = window.__app;
    const line = a.caretLine();
    a.placePicture("media/tausta.png", "", "bg-slide");
    const lines = a.source().split("\n");
    let k = Math.min(line, lines.length - 1);
    while (k >= 0 && !lines[k].startsWith("#")) k -= 1;
    return k >= 0 ? lines[k] : "";
  });
  check("a picture placed as the slide's background goes on its heading", /\bbg=media\/tausta\.png\b/.test(bg), bg);
  await shot("3-picture.png");

  // The files tab: the picture's row shows it on hover, and a click opens
  // the image editor, whose Save writes the adjusted picture over the file.
  const ed = await page.evaluate(async (rel) => {
    const a = window.__app;
    a.showTab("files");
    window.__handleRequests();
    const name = rel.split("/").pop();
    let row = null;
    for (let i = 0; i < 40 && !row; i += 1) {
      await new Promise((res) => setTimeout(res, 100));
      const pj = a.panelsJson();
      row = pj ? JSON.parse(pj).list.cmds.find((c) => c.k === 3 && c.text === name) : null;
    }
    if (!row) return { row: false };
    a.pointerMove(row.x + 4, row.y + 4);
    const cmds = JSON.parse(a.panelsJson()).list.cmds;
    const hover = cmds.some((c) => c.k === 2 && c.src === "/" + rel);
    const before = window.__picturePixel("/" + rel, 2, 2);
    a.pointerDown(row.x + 4, row.y + 4, false, 1);
    a.pointerUp();
    window.__handleRequests();
    for (let i = 0; i < 40 && !a.chartIsOpen(); i += 1) {
      await new Promise((res) => setTimeout(res, 100));
      window.__handleRequests();
    }
    const open = a.chartIsOpen();
    const win = open ? JSON.parse(a.chartJson()) : null;
    const shown = !!(win && win.list.cmds.find((c) => c.k === 2 && String(c.src || "").startsWith("/__adjust/")));
    // darker and greyer, as the sliders would set it
    a.chart.adjBright = -50;
    a.chart.adjSat = -100;
    a.chart.adjDirty = true;
    a.chart.changed = true;
    // the slide shows the change before Save, and the window says how its
    // text reads over it
    a.writeChart();
    window.__handleRequests();
    let live = before;
    for (let i = 0; i < 30; i += 1) {
      await new Promise((res) => requestAnimationFrame(() => setTimeout(res, 30)));
      live = window.__picturePixel("/" + rel, 2, 2);
      if (live.join() !== before.join()) break;
    }
    let note = "";
    for (let i = 0; i < 30 && !note; i += 1) {
      await new Promise((res) => requestAnimationFrame(() => setTimeout(res, 30)));
      note = a.chart.adjContrastNote;
    }
    const plan = JSON.parse(a.adjustPlan());
    a.key("enter", false, false);
    window.__handleRequests();
    let after = before;
    for (let i = 0; i < 60; i += 1) {
      await new Promise((res) => setTimeout(res, 100));
      // the saved file (an <img>), not the preview (a canvas)
      if (window.__pictureTag("/" + rel) !== "IMG") continue;
      after = window.__picturePixel("/" + rel, 2, 2);
      if (after.join() !== before.join()) break;
    }
    a.showTab("md");
    return { row: true, hover, open, shown, plan, before, live, note, after, closed: !a.chartIsOpen() };
  }, pic.rel);
  check("a picture in the files tab shows a preview on hover", ed.row && ed.hover, JSON.stringify(ed));
  check("…a click opens the image editor with the picture in it", ed.open && ed.shown, JSON.stringify(ed));
  const grey = ed.after && Math.abs(ed.after[0] - ed.after[1]) < 4 && Math.abs(ed.after[1] - ed.after[2]) < 4;
  check("…the slide shows the change while the sliders move", ed.live && ed.live.join() !== ed.before.join(), JSON.stringify({ before: ed.before, live: ed.live }));
  check("…and the window says how the slide's text reads over it", /^Slide \d+: /.test(ed.note || ""), JSON.stringify(ed.note));
  check("…and Save writes the adjusted picture over the file", ed.closed && grey && ed.after[0] < ed.before[0], JSON.stringify({ before: ed.before, after: ed.after, plan: ed.plan }));

  // Edit image → Vectorize…: the picture traced in the worker (pres_trace.js),
  // the slides showing the trace, a preset tracing it again, and Save keeping
  // an SVG beside it that the Markdown then uses.
  const vec = await page.evaluate(async (rel) => {
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const a = window.__app;
    a.openAdjust("/" + rel, rel, 64, 40);
    a.chart.act("ae-trace");
    a.closeChart();
    window.__handleRequests();
    for (let i = 0; i < 50 && a.chart.mode !== "trace"; i += 1) { await sleep(100); window.__handleRequests(); }
    let first = "";
    for (let i = 0; i < 150 && !first; i += 1) { await sleep(100); window.__handleRequests(); first = a.chart.trPreview || a.chart.trErr; }
    const win = JSON.parse(a.chartJson());
    const shown = win.list.cmds.some((c) => c.k === 2 && c.src === a.chart.trPreview);
    const onSlide = window.__pictureTag("/" + rel);
    a.chart.act("tr-pre-photo");
    a.writeChart();
    window.__handleRequests();
    let again = first;
    for (let i = 0; i < 150 && again === first; i += 1) { await sleep(100); window.__handleRequests(); again = a.chart.trPreview || a.chart.trErr; }
    const info = a.chart.trInfo;
    const err = a.chart.trErr;
    a.chart.act("tr-save");
    a.closeChart();
    window.__handleRequests();
    const svg = rel.replace(/\.png$/, ".svg");
    let files = [];
    for (let i = 0; i < 150; i += 1) {
      await sleep(100);
      window.__handleRequests();
      files = await window.__docFiles();
      if (files.includes(svg) && a.source().includes("](" + svg + ")")) break;
    }
    return { mode: a.chart.mode, first, again, shown, onSlide, info, err, kept: files.includes(svg), md: a.source().includes("](" + svg + ")"), closed: !a.chartIsOpen() };
  }, pic.rel);
  check("Vectorize… traces the picture in the worker and shows it", vec.shown && /^\/__trace\//.test(vec.first) && !vec.err, JSON.stringify(vec));
  check("…the slides show the trace while the window is open", vec.onSlide === "CANVAS", vec.onSlide);
  check("…a preset traces it again", vec.again !== vec.first && /colors/.test(vec.info || ""), JSON.stringify({ first: vec.first, again: vec.again, info: vec.info }));
  check("…and Save keeps the SVG and the Markdown uses it", vec.closed && vec.kept && vec.md, JSON.stringify(vec));

  // a picture under the caret in the theme (url(…)): its card offers the
  // image editor and the vectorizer
  const picHint = await page.evaluate(() => {
    const a = window.__app;
    a.cssSet("page", "background-image", "url(media/bg.png)");
    a.showTab("css");
    const lines = a.themeCss().split("\n");
    const ln = lines.findIndex((l) => l.includes("url(media/bg.png)"));
    a.cssEditor.moveCaret(ln, lines[ln].indexOf("url(") + 6, false);
    const h = JSON.parse(a.hintAtCaret() || "null");
    a.openHint(JSON.stringify(h));
    a.hintJson();
    const walk = (e, f, out = []) => { if (f(e)) out.push(e); for (const k of e.children || []) walk(k, f, out); return out; };
    const ids = walk(a.hint.host.lastPage, (e) => /^hp-pic-/.test(e.id || "")).map((e) => e.id);
    a.closeHint();
    a.undo();
    a.showTab("md");
    return { picture: h && h.picture, ids };
  });
  check("a picture's url() in the theme offers Edit image and Vectorize", picHint.picture === "media/bg.png" && picHint.ids.includes("hp-pic-edit") && picHint.ids.includes("hp-pic-trace"), JSON.stringify(picHint));

  // TeX math: $…$ in a line and a $$ display are drawn as filled outlines
  const math = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    a.setSource("# M\n\n## Kaava\n\nPinta-ala $A = \\pi r^2$ ja\n\n$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$\n");
    a.selectSlide(1);
    a.localT = -1;
    const cmds = JSON.parse(a.stageJson()).list.cmds;
    const paths = cmds.filter((c) => c.k === 6).length;
    const raw = cmds.some((c) => c.k === 3 && c.text && c.text.includes("\\frac"));
    a.setSource(src0);
    return { paths, raw };
  });
  check("a formula is drawn as outlines, not as its TeX", math.paths >= 2 && !math.raw, JSON.stringify(math));

  // A backdrop effect (raindrop, liquid glass) renders the slide offscreen;
  // the editor drawn before it has to survive the frame, and the drops have
  // to show over the slide rather than under its paper.
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const gutter = { x: 4, y: 90, width: 40, height: 160 };
    const cb = await page.locator("#c").boundingBox();
    const clip = { x: cb.x + gutter.x, y: cb.y + gutter.y, width: gutter.width, height: gutter.height };
    const put = async (fx) => {
      await page.evaluate((fx) => { const a = window.__app; a.showTab("md"); a.setSource("# D\n\n## Otsikko {fx=" + fx + "}\n\nTeksti\n"); a.selectSlide(1); }, fx);
      await page.waitForTimeout(700);
    };
    await put("starfield");
    const before = await page.screenshot({ clip });
    await put("raindrop");
    const after = await page.screenshot({ clip });
    const stage = await page.evaluate(() => {
      const cmds = window.__lastStage.list.cmds;
      const fxAt = cmds.findIndex((c) => c.efx);
      const textAt = cmds.map((c) => !!c.text).lastIndexOf(true);
      return { fxAt, textAt };
    });
    await page.evaluate((s) => window.__app.setSource(s), src0);
    check("a raindrop slide leaves the editor drawn", before.equals(after));
    check("…and the drops go over the slide's content", stage.fxAt > stage.textAt && stage.textAt >= 0, JSON.stringify(stage));
  }

  // A pasted document starts from its first slide; a paste into text does not move
  const paste = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    a.showTab("md");
    a.setSource("");
    a.setFocus("editor");
    a.pasteText("# Uusi\n\n## Eka\n\nteksti\n\n## Toka\n\nlisää\n\n## Kolmas\n\nloppu\n");
    const whole = [a.caretLine(), a.caretCol(), a.slideShown()];
    a.setSource("abc\n");
    a.setFocus("editor");
    a.key("End", false, false);
    a.pasteText("\nlisä\nrivi");
    const inside = [a.caretLine(), a.caretCol()];
    a.setSource(src0);
    return { whole, inside };
  });
  check("a pasted document opens at its first slide", paste.whole.join(",") === "0,0,0", JSON.stringify(paste));
  check("…and a paste into text leaves the caret after it", paste.inside.join(",") === "2,4", JSON.stringify(paste));

  // A selector in the theme lists what it can have, set and not yet set
  const selHint = await page.evaluate(() => {
    const a = window.__app;
    a.showTab("css");
    const lines = a.themeCss().split("\n");
    const ln = lines.findIndex((l) => /^page\s*\{/.test(l));
    const h = JSON.parse(a.hintFor(ln, 1) || "null");
    a.showTab("md");
    return h && { kind: h.kind, props: h.rule.props.map((p) => p.name + (p.value ? "=" : "+")) };
  });
  check("a selector's popover lists its properties", !!selHint && selHint.kind === "selector" && selHint.props.includes("padding=") && selHint.props.includes("background-image+"), JSON.stringify(selHint));

  // The card's corner × sits in the middle of its button. `.theme-hp .hp-x`
  // came before the general button rule of the same weight, so the 22px
  // button kept 10px sides, its label got no width and the × was drawn from
  // the centre rightwards.
  const closeX = await page.evaluate(() => {
    const a = window.__app;
    a.showTab("css");
    const lines = a.themeCss().split("\n");
    const ln = lines.findIndex((l) => /^\s*padding:/.test(l));
    const h = JSON.parse(a.hintFor(ln, 4) || "null");
    a.openHint(JSON.stringify(h));
    a.hintJson();
    const walk = (e) => { if (e.id === "hp-close") return e; for (const c of e.children || []) { const f = walk(c); if (f) return f; } return null; };
    const b = walk(a.hint.host.lastPage);
    const t = b && b.children && b.children[0];
    a.closeHint();
    a.showTab("md");
    if (!t) return null;
    return { w: b.calculatedWidth, h: b.calculatedHeight, tw: t.calculatedWidth, dx: (t.calculatedX + t.calculatedWidth / 2) - (b.calculatedX + b.calculatedWidth / 2), dy: (t.calculatedY + t.calculatedHeight / 2) - (b.calculatedY + b.calculatedHeight / 2) };
  });
  check("the popover's × is in the middle of its 22px button", !!closeX && closeX.w === 22 && closeX.h === 22 && closeX.tw > 0 && Math.abs(closeX.dx) < 0.5 && Math.abs(closeX.dy) < 0.5, JSON.stringify(closeX));

  // …and its doc line under the pointer never moves the rows: the card keeps the
  // tallest line's height, also when it sits above the value near the bottom
  const selHover = await page.evaluate(() => {
    const a = window.__app;
    a.showTab("css");
    const lines = a.themeCss().split("\n");
    const ln = lines.findIndex((l) => /^page\s*\{/.test(l));
    const h = JSON.parse(a.hintFor(ln, 1) || "null");
    const walk = (e, f, out = []) => { if (f(e)) out.push(e); for (const k of e.children || []) walk(k, f, out); return out; };
    const res = [];
    for (const y of [h.y, a.hint.h - 40]) {
      a.openHint(JSON.stringify({ ...h, y }));
      a.hintJson();
      const ys = () => walk(a.hint.host.lastPage, (e) => /^hp-prop-/.test(e.id || "")).map((e) => Math.round(e.calculatedY));
      const y0 = ys().join(",");
      let moved = 0;
      for (const r of walk(a.hint.host.lastPage, (e) => /^hp-prop-/.test(e.id || ""))) {
        a.pointerMove(r.calculatedX + 10, r.calculatedY + 6);
        a.hintJson();
        if (ys().join(",") !== y0) moved++;
      }
      res.push({ rows: y0.split(",").length, moved, tip: a.hint.tip.length > 0 });
      a.closeHint();
    }
    a.showTab("md");
    return res;
  });
  check("…and hovering its properties never moves the rows (also flipped above)", selHover.every((r) => r.rows > 3 && r.moved === 0 && r.tip), JSON.stringify(selHover));

  // A click on the slide picks the block under it: an outline, its theme
  // spacing as bands, "Edit text" and "Style" next to it
  const pk = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    const css0 = a.themeCss();
    a.showTab("md");
    a.setSource("# D\n\n## Otsikko\n\n- yksi\n- kaksi\n\nKappale tekstiä.\n{.lead}\n");
    a.selectSlide(1);
    a.place();
    const l = a.deck.layout();
    const r = a.slideRect, sc = a.slideScale();
    const boxes = l.boxes.filter((b) => b.page === a.selected && b.kind === 0);
    const at = (t) => { const b = boxes.find((b) => b.text.startsWith(t)); return [r.x + (b.x + 4) * sc, r.y + (b.y + b.h / 2) * sc]; };
    // a double click picks (a single one lets the pick go, or follows a link)
    const click = ([x, y]) => { a.pointerDown(x, y, false, 1); a.pointerUp(); a.pointerDown(x, y, false, 2); a.pointerUp(); };
    const single = ([x, y]) => { a.pointerDown(x, y, false, 1); a.pointerUp(); };
    const out = {};
    single(at("Otsikko"));
    out.single = a.pick.on;
    click(at("Otsikko"));
    out.head = [a.pick.sel, a.pick.bands.map((b) => b.sel + ":" + b.prop + (b.isSet ? "=" : "+")).join(" ")];
    out.drawn = /sel-box|"text":"Style"/.test(a.pickJson()) || a.pickJson().length > 100;
    a.pickStyle();
    out.style = [a.hintIsOpen(), a.hint.kind, a.hintPinned()];
    out.styleProps = [];
    for (let i = 0; i < 40; i++) {
      const p = a.hint.rule.get("props").at(i);
      if (!p || !p.isObject || !p.isObject()) break;
      out.styleProps.push(p.stringOr("sel", "") + ">" + p.stringOr("name", "") + (p.stringOr("value", "") ? "=" : "+"));
      // the colour's row says what the slide uses and which rule gives it
      if (p.stringOr("name", "") === "color") out.headInk = [p.stringOr("sel", ""), p.stringOr("eff", ""), p.stringOr("from", "-")];
    }
    const hc = a.pick.cascade(a.themeCss()).facet("color");
    out.headModel = [hc.own, hc.value, hc.from];
    a.closeHint();
    // a band: its property opens next to it, written into the theme
    a.pickJson();
    const bi = a.pick.bands.findIndex((b) => b.prop === "margin-bottom");
    const b = a.pick.bands[bi];
    a.pointerDown(b.sx + b.sw / 2, b.sy + b.sh / 2, false, 1);
    a.pointerUp();
    out.band = [a.edTab, a.hint.kind, a.hint.name, a.hintPinned(), a.hint.ax > r.x - 1];
    // …and the card stays off the element: under, over or beside it
    a.hintJson();
    const card = a.hint.cardEl();
    const ox = a.pick.ox, oy = a.pick.oy, ow = a.pick.ow, oh = a.pick.oh;
    out.offElement = card.calculatedY >= oy + oh || card.calculatedY + card.calculatedHeight <= oy || card.calculatedX >= ox + ow || card.calculatedX + card.calculatedWidth <= ox;
    a.closeHint();
    // a list item: its line in the Markdown
    a.showTab("md");
    click(at("kaksi"));
    const le = a.pick.cascade(a.themeCss());
    out.li = [a.pick.sel, le.facet("color").own === le.facet("color").from || le.facet("color").from === "" ? "text" : "?", le.facet("marker-color").own];
    a.pickContent();
    out.liContent = [a.edTab, a.anchorLine(), a.anchorCol(), a.caretLine(), a.caretCol()];
    click(at("Kappale"));
    out.p = [a.pick.sel, a.pick.cascade(a.themeCss()).facet("color").own];
    a.setFocus("stage");
    a.key("escape", false, false);
    out.cleared = !a.pick.on;
    // a press off the slide, and playing, let it go too
    click(at("Kappale"));
    const sa = a.stageArea;
    a.pointerDown(sa.x + 4, sa.y + sa.h - 4, false, 1);
    a.pointerUp();
    out.offSlide = !a.pick.on;
    // …and a single click on another block of the slide
    click(at("Kappale"));
    single(at("kaksi"));
    out.singleDrops = !a.pick.on;
    click(at("Kappale"));
    a.play();
    out.onPlay = !a.pick.on && a.pickJson() === "";
    a.stop();
    a.setSource(src0);
    a.setStyleSheet(css0);
    return out;
  });
  check("a single click on a heading does not bring up its tabs; another block's lets the pick go", pk.single === false && pk.singleDrops === true, JSON.stringify([pk.single, pk.singleDrops]));
  check("a double click on a heading picks it with the headings' margins as bands", pk.head[0] === "h2" && pk.head[1] === "heading:margin-top= heading:margin-bottom=" && pk.drawn, JSON.stringify(pk.head));

  // A link on the slide: a single click follows it (after the double-click
  // time, web/stagelink.js), a double click picks its paragraph
  const lk = await page.evaluate(async () => {
    const a = window.__app;
    const src0 = a.source();
    a.showTab("md");
    a.setSource("# D\n\n## Eka\n\nKatso [kolmas](#kolmas) tästä.\n\n## Toka\n\nx\n\n## Kolmas\n\ny\n");
    a.selectSlide(1);
    a.place();
    const l = a.deck.layout();
    const r = a.slideRect, sc = a.slideScale();
    const b = l.boxes.find((b) => b.page === a.selected && b.kind === 0 && b.link === "#kolmas");
    if (!b) return { none: true };
    const x = r.x + (b.x + b.w / 2) * sc, y = r.y + (b.y + b.h / 2) * sc;
    const out = { cursor: a.cursorAt(x, y) };
    while (a.takeRequest()) { /* earlier ones */ }
    a.pointerDown(x, y, false, 1); a.pointerUp();
    out.req = a.takeRequest();
    out.picked = a.pick.on;
    a.pointerDown(x, y, false, 2); a.pointerUp();
    out.dbl = [a.pick.on, a.pick.sel, a.takeRequest() || ""];
    a.pick.clear();
    out.follow = [a.followLink("#kolmas"), a.selected, a.followLink("https://example.com/")];
    // through the page: after the wait, on the slide the link names
    a.selectSlide(1);
    a.pointerDown(x, y, false, 1); a.pointerUp();
    window.__handleRequests();
    await new Promise((ok) => setTimeout(ok, 600));
    out.landed = a.selected;
    a.setSource(src0);
    return out;
  });
  check("a single click on a link on the slide follows it, a double click picks its paragraph", lk.cursor === "pointer" && lk.req === "link:#kolmas" && lk.picked === false && lk.dbl.join(",") === "true,p," && lk.follow.join(",") === "true,3,false" && lk.landed === 3, JSON.stringify(lk));
  // …and on the page: the Document tab over the stage and the editor's View
  // tab while reading follow a link's words the same way
  const dl = await page.evaluate(async () => {
    const a = window.__app;
    const src0 = a.source();
    const text = "# D\n\n## Eka\n\nKatso [kolmas](#kolmas) tästä.\n\n## Toka\n\nx\n\n## Kolmas\n\ny\n";
    a.setSource(text);
    const off = text.indexOf("kolmas]") + 2;
    const at = (pane) => {
      const dw = a.docView.width();
      const c = a.docView.caret.caret(off);
      return [pane.left(dw) + (c[0] + 0.5) * pane.scale(dw), pane.top(dw) + (c[1] + c[2] / 2) * pane.scale(dw)];
    };
    const out = {};
    while (a.takeRequest()) { /* earlier ones */ }
    // the Document tab
    a.selectSlide(0);
    a.setStageView("doc");
    a.place();
    a.docEnsure();
    let [x, y] = at(a.docPane);
    out.docCursor = a.cursorAt(x, y);
    a.pointerDown(x, y, false, 1); a.pointerUp();
    out.docReq = a.takeRequest() || "";
    a.setStageView("slides");
    // the View tab, reading
    a.setEditing(false, false);
    a.showTab("view");
    a.place();
    a.edDocEnsure();
    while (a.takeRequest()) { /* edit-mode:save and the like */ }
    [x, y] = at(a.edDocPane);
    out.viewCursor = a.cursorAt(x, y);
    a.pointerDown(x, y, false, 1); a.pointerUp();
    out.viewReq = a.takeRequest() || "";
    a.selectSlide(1);
    a.pointerDown(x, y, false, 1); a.pointerUp();
    window.__handleRequests();
    await new Promise((ok) => setTimeout(ok, 600));
    out.landed = a.selected;
    a.setEditing(true, false);
    a.showTab("md");
    a.setSource(src0);
    return out;
  });
  check("a click on a link on the Document tab and on the View tab follows it", dl.docCursor === "pointer" && dl.docReq === "link:#kolmas" && dl.viewCursor === "pointer" && dl.viewReq === "link:#kolmas" && dl.landed === 3, JSON.stringify(dl));
  check("…its Style lists h2's and all headings' properties, set and not", pk.style.join(",") === "true,selector,true" && pk.styleProps.includes("h2>font-size=") && pk.styleProps.includes("heading>margin-top=") && pk.styleProps.some((p) => p.endsWith("+")), JSON.stringify(pk.styleProps));
  check("…a band opens its value in the theme, next to the slide", pk.band.join(",") === "css,number,heading › margin-bottom,true,true", JSON.stringify(pk.band));
  check("…and its card does not cover the element", pk.offElement === true);
  check("…a press off the slide or Play lets the pick go", pk.offSlide === true && pk.onPlay === true, JSON.stringify([pk.offSlide, pk.onPlay]));
  check("…its colour row shows the value the slide uses and its rule, as the cascade has it", pk.headInk && pk.headInk[0] === "h2" && pk.headInk[1] === pk.headModel[1] && pk.headInk[2] === pk.headModel[2] && pk.headInk[1] !== "", JSON.stringify([pk.headInk, pk.headModel]));
  check("a list item is picked as li (text from the document, bullets from list)", pk.li.join("|") === "li|text|list" && pk.liContent.join(",") === "md,5,0,5,7", JSON.stringify([pk.li, pk.liContent]));
  check("…a paragraph with {.lead} gets the class's rule too, and Esc lets go", pk.p.join("|") === "p|.lead" && pk.cleared, JSON.stringify([pk.p, pk.cleared]));

  // A paragraph on a {container=bubble} plate: laid out rounded,
  // with its tail, under the text; picked, its Style lists the theme's
  // container rule as well
  {
    const pl = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      a.showTab("md");
      a.setSource("# D\n\n## Kupla\n\nLyhyt kupla.\n{container=bubble}\n");
      a.selectSlide(1);
      a.place();
      const bx = a.deck.layout().boxes;
      const pi = bx.findIndex((b) => b.page === a.selected && b.kind === 1 && b.radius > 0);
      const ti = bx.findIndex((b) => b.page === a.selected && b.kind === 0 && b.text.startsWith("Lyhyt"));
      const plate = bx[pi], text = bx[ti];
      const r = a.slideRect, sc = a.slideScale();
      { const [px, py] = [r.x + (text.x + 4) * sc, r.y + (text.y + text.h / 2) * sc]; a.pointerDown(px, py, false, 1); a.pointerUp(); a.pointerDown(px, py, false, 2); }
      a.pointerUp();
      const props = a.pick.cascade(a.themeCss()).facets.map((f) => f.own + ">" + f.prop);
      const pick = a.pick.plate;
      a.setSource(src0);
      return { plate: !!plate && plate.tail > 0 && pi < ti, inside: !!plate && text.x > plate.x && text.y > plate.y, at: [pi, ti], pick, props };
    });
    check("a {container=bubble} paragraph sits on a rounded plate with a tail, drawn under its text", pl.plate && pl.inside, JSON.stringify(pl));
    check("…picked, its Style lists the theme's container rule", pl.pick === "bubble" && pl.props.includes("container>background-color") && pl.props.includes("container>border-radius"), JSON.stringify([pl.pick, pl.props]));
  }

  // A diagram: the pointer over it outlines it before anything is picked; a
  // click picks it, and its "Settings" opens the diagram window, whose
  // look, boxes and links are written into the fence. A table's opens the
  // table window.
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const md = "# D\n\n## Kulku\n\n```mermaid\nflowchart LR\n  A[Alku] --> B[Toinen]\n  B --> C[Loppu]\n```\n\n## Taulu\n\n| Alue | Myynti |\n| :--- | ---: |\n| Etelä | 120 |\n\n## Data\n\n```table\ndata/check-sales.csv\nrows: 8\n```\n";
    const at = await page.evaluate((t) => {
      const a = window.__app;
      a.showTab("md");
      a.setSource(t);
      a.selectSlide(1);
      a.place();
      a.pick.clear();
      const u = a.deck.slideAt(1).diagrams[0], r = a.slideRect, sc = a.slideScale();
      return [r.x + (u.bx + u.bw * 0.2) * sc, r.y + (u.by + u.bh * 0.8) * sc];
    }, md);
    await page.mouse.move(at[0] - 30, at[1]);
    await page.mouse.move(at[0], at[1]);
    const hov = await page.evaluate(() => { const a = window.__app; return [a.pick.on, a.pick.hoverOn, /sel-hover/.test(a.pickJson()) || a.pickJson().length > 0, a.pick.hoverOn]; });
    await page.mouse.dblclick(at[0], at[1]);
    const btn = await page.evaluate(() => {
      const a = window.__app;
      a.pickJson();
      return [a.pick.sel, a.pick.cx + 6, a.pick.cy + 6, a.pick.partAt(a.pick.cx + 6, a.pick.cy + 6)];
    });
    await page.mouse.move(btn[1], btn[2]);
    await page.mouse.click(btn[1], btn[2]);
    // a control of the window by its id, pressed where it is drawn
    const press = async (tid) => {
      const p = await page.evaluate((tid) => {
        const c = window.__app.chart;
        c.page();
        const k = c.host.ctls.find((k) => k.tid === tid);
        return k && k.rootEl ? [k.rootEl.calculatedX + k.rootEl.calculatedWidth / 2, k.rootEl.calculatedY + k.rootEl.calculatedHeight / 2] : null;
      }, tid);
      if (p) { await page.mouse.click(p[0], p[1]); await page.waitForTimeout(60); }
      return !!p;
    };
    const win = await page.evaluate(() => { const c = window.__app.chart; return [c.isOpen, c.mode, c.flow.editable, c.flow.liveNodes().length]; });
    const pressed = [await press("de-look-sketch"), await press("de-dir-TD")];
    const fence = () => page.evaluate(() => window.__app.source().split("\n").slice(4, 10).join("\n"));
    const looks = await fence();
    // a box's words and a new box, from the Boxes tab
    await page.evaluate(() => { const c = window.__app.chart; c.deTab = "boxes"; c.rebuild(); });
    pressed.push(await press("de-n-B"));
    await page.keyboard.press("End");
    await page.keyboard.type("2");
    pressed.push(await press("de-shape-3"));
    await page.evaluate(() => { const c = window.__app.chart; c.deTab = "links"; c.rebuild(); });
    pressed.push(await press("de-from"));
    await page.keyboard.type("Loppu");
    pressed.push(await press("de-to"));
    await page.keyboard.type("Alku");
    pressed.push(await press("de-addedge"));
    const boxes = await fence();
    pressed.push(await press("ce-done"));
    const closed = await page.evaluate(() => !window.__app.chart.isOpen);
    // the table: its window, a cell and an alignment
    await page.evaluate(() => { const a = window.__app; a.selectSlide(2); a.place(); });
    const tl = await page.evaluate(() => { const a = window.__app; const t = a.source().split("\n"); const line = t.findIndex((l) => l.startsWith("| Alue")); return [a.openTableEditor(line), a.chart.mode, a.chart.grid.cols(), a.chart.grid.rowCount()]; });
    pressed.push(await press("ge-c-0-1"));
    await page.keyboard.press("End");
    await page.keyboard.type("5");
    pressed.push(await press("ge-align-center"));
    pressed.push(await press("ge-addrow"));
    await page.keyboard.type("Länsi");
    const table = await page.evaluate(() => { const t = window.__app.source().split("\n"); const at = t.findIndex((l) => l.startsWith("| Alue")); return t.slice(at, at + 4).join("\n"); });
    await page.keyboard.press("Escape");
    const dataTable = await page.evaluate(() => { const a = window.__app; const t = a.source().split("\n"); const line = t.findIndex((l) => l.startsWith("```table")); const ok = a.openTableEditor(line); const c = a.chart; return [ok, c.grid.kind, c.grid.file, c.grid.option("rows")]; });
    await page.evaluate(() => window.__app.closeChart());
    await page.evaluate((t) => { const a = window.__app; a.pick.clear(); a.setSource(t); }, src0);
    check("the pointer over a diagram outlines it before anything is picked", hov.join(",") === "false,true,true,true", JSON.stringify(hov));
    check("…a click picks it, and Settings opens the diagram window", btn[0] === "diagram" && btn[3] === "content" && win.join(",") === "true,diagram,true,3", JSON.stringify([btn, win]));
    check("…its look and direction are written under and into the fence", /flowchart TD\n/.test(looks) && /\{style=sketch layout=keep\}/.test(looks), looks);
    check("…a box's words and shape, and a link to a box by its words", /B\{Toinen2\}/.test(boxes) && /C --> A\n/.test(boxes) && pressed.every(Boolean) && closed, JSON.stringify([boxes, pressed]));
    check("a table's Settings opens the table window: a cell, an alignment and a row written", tl.join(",") === "true,grid,2,1" && table === "| Alue | Myynti |\n| :--- | :---: |\n| Etelä | 1205 |\n| Länsi |  |", JSON.stringify([tl, table]));
    check("…a data file's table opens with its options", dataTable.join(",") === "true,file,data/check-sales.csv,8", JSON.stringify(dataTable));
  }

  // Style with the Files tab open: the popover is a window, so it is drawn
  // over the docked files panel and a press on it is its own (UiLayers)
  const zo = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    a.setSource("# D\n\n## Otsikko\n\nKappale tekstiä.\n");
    a.showTab("files");
    a.selectSlide(1);
    a.place();
    const l = a.deck.layout();
    const r = a.slideRect, sc = a.slideScale();
    const b = l.boxes.find((b) => b.page === a.selected && b.kind === 0 && b.text.startsWith("Otsikko"));
    { const [px, py] = [r.x + (b.x + 4) * sc, r.y + (b.y + b.h / 2) * sc]; a.pointerDown(px, py, false, 1); a.pointerUp(); a.pointerDown(px, py, false, 2); }
    a.pointerUp();
    a.pickStyle();
    a.hintJson();
    const out = { order: a.layerOrder(), tab: a.edTab };
    const card = a.hint.cardEl();
    const cx = card.calculatedX + card.calculatedWidth / 2, cy = card.calculatedY + 12;
    // the card where it covers the files panel, else its middle
    const e = a.edRect;
    const ox = Math.min(card.calculatedX + 8, e.x + e.w - 8);
    out.over = ox >= card.calculatedX && ox >= e.x && ox <= e.x + e.w;
    out.at = a.layerAt(out.over ? ox : cx, cy);
    out.files = a.layerAt(e.x + 10, e.y + e.h - 10);
    out.cursor = a.cursorAt(out.over ? ox : cx, cy);
    // the panels' layers are drawn apart: the docked one has the files, not a dialog
    out.docked = a.panelsPartJson("docked").length > 200 && a.panelsPartJson("dialog").length < a.panelsPartJson("docked").length;
    a.closeHint();
    out.closed = a.layerOrder();
    a.showTab("md");
    a.setSource(src0);
    return out;
  });
  check("Style opened with the Files tab: drawn over the files panel, and a press on it is the popover's", zo.tab === "files" && /panels.*hint/.test(zo.order) && zo.at === "hint" && zo.files === "panels" && zo.docked && !/hint/.test(zo.closed), JSON.stringify(zo));

  // A property opened from an element's Style list closes from its corner
  // and its ‹ goes back to the list; a page's padding slider stays on the slide
  const back = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    const css0 = a.themeCss();
    a.showTab("md");
    a.setSource("# D\n\n## Otsikko\n\nTeksti\n");
    a.selectSlide(1);
    a.place();
    const l = a.deck.layout();
    const r = a.slideRect, sc = a.slideScale();
    const bx = l.boxes.find((b) => b.page === a.selected && b.kind === 0 && b.text.startsWith("Otsikko"));
    { const [px, py] = [r.x + (bx.x + 4) * sc, r.y + (bx.y + bx.h / 2) * sc]; a.pointerDown(px, py, false, 1); a.pointerUp(); a.pointerDown(px, py, false, 2); }
    a.pointerUp();
    a.pickStyle();
    const walk = (e, f) => { if (f(e)) return e; for (const k of e.children || []) { const x = walk(k, f); if (x) return x; } return null; };
    const press = (el) => { a.pointerDown(el.calculatedX + 6, el.calculatedY + 6, false, 1); a.pointerUp(); };
    const find = (f) => { a.hintJson(); return walk(a.hint.host.lastPage, f); };
    let i = 0;
    for (; i < 40; i++) { const p = a.hint.rule.get("props").at(i); if (!p || !p.isObject || !p.isObject()) { i = -1; break; } if (p.stringOr("name", "") === "color") break; }
    const out = {};
    press(find((e) => e.id === "hp-prop-" + i));
    out.color = [a.hint.kind, a.hint.canBack];
    const ids = [];
    find((e) => { if (e.tid) ids.push(e.tid); return false; });
    const bk = a.hint.host.lastPage && walk(a.hint.host.lastPage, (e) => (e.className || "").includes("hp-x") && e.calculatedX < a.hint.cardEl().calculatedX + 40);
    if (bk) press(bk);
    out.back = [a.hintIsOpen(), a.hint.kind];
    press(find((e) => e.id === "hp-prop-" + i));
    const cards = [];
    find((e) => { if ((e.className || "").includes("hp-x")) cards.push(e); return false; });
    if (cards.length) press(cards[cards.length - 1]);
    out.closed = !a.hintIsOpen();
    a.showTab("css");
    a.setStyleSheet("page {\n  padding: 2.25in;\n}\n");
    const h = JSON.parse(a.hintFor(1, 13) || "null");
    out.pad = h ? [h.min, h.max, h.step] : null;
    out.slideIn = Math.min(a.deck.pageW, a.deck.pageH) / 72;
    a.setSource(src0);
    a.setStyleSheet(css0);
    a.showTab("md");
    return out;
  });
  check("a property from an element's Style list has ‹ back to the list", back.color.join(",") === "color,true" && back.back.join(",") === "true,selector", JSON.stringify(back));
  check("…and × closes it", back.closed === true, JSON.stringify(back));
  check("a page padding slider ends where half of the slide is left", !!back.pad && back.pad[1] <= back.slideIn / 4 && back.pad[1] > back.slideIn / 5 && back.pad[2] <= 0.05, JSON.stringify(back));

  // A card opened from the slide is not the hover's: a hover timer started
  // on the way to the band must not close it while the pointer travels on
  const travel = await (async () => {
    const pts = await page.evaluate(() => {
      const a = window.__app;
      window.__src0 = a.source();
      a.closeHint();
      a.showTab("md");
      a.setSource("# D\n\n## Otsikko\n\nTeksti\n");
      a.selectSlide(1);
      a.place();
      const l = a.deck.layout();
      const r = a.slideRect, sc = a.slideScale();
      const bx = l.boxes.find((b) => b.page === a.selected && b.kind === 0 && b.text.startsWith("Otsikko"));
      { const [px, py] = [r.x + (bx.x + 4) * sc, r.y + (bx.y + bx.h / 2) * sc]; a.pointerDown(px, py, false, 1); a.pointerUp(); a.pointerDown(px, py, false, 2); }
      a.pointerUp();
      a.pickJson();
      const b = a.pick.bands.find((b) => b.prop === "margin-top");
      return { band: [b.sx + b.sw / 2, b.sy + b.sh / 2], away: [r.x + r.w - 20, r.y + r.h - 20] };
    });
    await page.mouse.move(pts.away[0], pts.away[1], { steps: 4 });
    await page.mouse.move(pts.band[0], pts.band[1], { steps: 6 });
    await page.mouse.down();
    await page.mouse.up();
    await page.mouse.move(pts.away[0], pts.away[1], { steps: 12 });
    await page.waitForTimeout(1000);
    return page.evaluate(() => {
      const a = window.__app;
      const out = [a.hintIsOpen(), a.hint.kind];
      a.closeHint();
      a.pick.clear();
      a.setSource(window.__src0);
      return out;
    });
  })();
  check("a band's card stays open while the pointer moves on", travel.join(",") === "true,number", JSON.stringify(travel));

  // chart-effects takes any of its words together: a chip turns one on or off
  const fx = await page.evaluate(() => {
    const a = window.__app;
    const css0 = a.themeCss();
    a.showTab("css");
    a.setStyleSheet("chart {\n  chart-effects: glow gradient;\n}\n");
    const h = JSON.parse(a.hintFor(1, 20) || "null");
    a.openHint(a.hintFor(1, 20));
    const walk = (e, id) => { if (e.id === id || e.tid === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
    a.hintJson();
    const chip = walk(a.hint.host.lastPage, "hp-flag-1");
    if (chip) { a.pointerDown(chip.calculatedX + 6, chip.calculatedY + 6, false, 1); a.pointerUp(); }
    const after = a.themeCss().split("\n")[1].trim();
    a.closeHint();
    a.setStyleSheet(css0);
    a.showTab("md");
    return { kind: h && h.kind, options: h && h.options, chip: !!chip, after };
  });
  check("chart-effects opens as toggles and a chip adds its word", fx.kind === "flags" && fx.after === "chart-effects: glow shadow gradient;", JSON.stringify(fx));

  // The chart editor: a ```vega-lite fence as a kind and a table, written back
  const ce = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    a.setSource("# D\n\n## O\n\n```vega-lite\n{\"data\": {\"values\": [{\"f\": \"A\", \"u\": 90}, {\"f\": \"B\", \"u\": 75}]}, \"mark\": \"bar\", \"encoding\": {\"x\": {\"field\": \"f\", \"type\": \"nominal\"}, \"y\": {\"field\": \"u\", \"type\": \"quantitative\"}}}\n```\n");
    const opened = a.openChartEditor(5);
    const drawn = JSON.parse(a.chartJson()).list.cmds.length;
    const c = a.chart;
    const at = (id) => {
      const walk = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k); if (r) return r; } return null; };
      const e = walk(c.host.lastPage);
      return [e.calculatedX + 8, e.calculatedY + 8];
    };
    let p = at("ce-tabs-tab-kaavio");
    a.pointerDown(p[0], p[1], false, 1);
    a.pointerUp();
    a.chartJson();
    p = at("ce-kind-6");
    a.pointerDown(p[0], p[1], false, 1);
    a.pointerUp();
    const line = a.source().includes('"mark": "line"');
    a.chartJson();
    p = at("ce-tabs-tab-tiedot");
    a.pointerDown(p[0], p[1], false, 1);
    a.pointerUp();
    a.chartJson();
    p = at("ce-c-0-1");
    a.pointerDown(p[0], p[1], false, 1);
    a.pointerUp();
    a.key("backspace", false, false);
    a.key("backspace", false, false);
    a.text("60");
    const typed = /"value":60/.test(a.source());
    // the window moves by its title bar, and a click outside it closes it
    a.chartJson();
    p = at("ce-win-titlebar");
    const x0 = c.x;
    a.pointerDown(p[0] + 40, p[1], false, 1);
    a.pointerMove(p[0] + 140, p[1] + 30);
    a.pointerUp();
    const moved = c.x - x0;
    a.chartJson();
    p = at("ce-win-titlebar");
    a.pointerDown(p[0] + 40, p[1], false, 1);
    const stillOpen = a.chartIsOpen();
    a.pointerUp();
    a.pointerDown(a.chart.win.frameEl.calculatedX + a.chart.win.frameEl.calculatedWidth + 30, 5, false, 1);
    a.pointerUp();
    const closed = !a.chartIsOpen();
    // a fence that is not a table opens for its look and says why
    a.setSource("# D\n\n## O\n\n```vega-lite\n{\"layer\": []}\n```\n");
    a.openChartEditor(5);
    const refused = a.chartIsOpen() && a.chart.model.lookOnly && a.chart.model.why.length > 0;
    a.key("escape", false, false);
    // the look: a palette, the effects, the text colour from the picker
    a.setSource("# D\n\n## O\n\n```vega-lite\n{\"data\": {\"values\": [{\"f\": \"A\", \"u\": 90}, {\"f\": \"B\", \"u\": 75}]}, \"mark\": \"bar\", \"encoding\": {\"x\": {\"field\": \"f\", \"type\": \"nominal\"}, \"y\": {\"field\": \"u\", \"type\": \"quantitative\"}}}\n```\n");
    a.openChartEditor(5);
    const press = (id, dx = 6, dy = 6) => { a.chartJson(); const q = at(id); a.pointerDown(q[0] - 8 + dx, q[1] - 8 + dy, false, 1); a.pointerUp(); };
    press("ce-tabs-tab-ulkoasu");
    // the palette and the style are dropdowns: open, then pick a row
    press("ce-scheme-trigger");
    press("ce-scheme-item-tableau10");
    press("ce-effect-trigger");
    press("ce-effect-item-cartoon");
    press("ce-glow");
    press("ce-pick-text");
    a.chartJson();
    const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
    // EVGUI's picker: a preset, then a drag across the area
    const sw = walk(a.chart.host.lastPage, "ce-cp-preset-2");
    a.pointerDown(sw.calculatedX + 5, sw.calculatedY + 5, false, 1);
    a.pointerUp();
    const preset = /"labelColor":"#eab308"/.test(a.source());
    a.chartJson();
    const area = walk(a.chart.host.lastPage, "ce-cp-sv");
    a.pointerDown(area.calculatedX + 10, area.calculatedY + 10, false, 1);
    a.pointerMove(area.calculatedX + area.calculatedWidth - 2, area.calculatedY + 2);
    a.pointerUp();
    const dragged = a.chart.model.textColor;
    const styled = a.source();
    const looks = preset && /"scheme":"tableau10"/.test(styled) && /"presStyle":"cartoon"/.test(styled) && /"presGlow":true/.test(styled) && styled.includes('"labelColor":"' + dragged + '"') && dragged !== "#eab308";
    // the size, by its slider
    press("ce-tabs-tab-kaavio");
    a.chartJson();
    const sl = walk(a.chart.host.lastPage, "ce-width");
    a.pointerDown(sl.calculatedX + sl.calculatedWidth * 0.5, sl.calculatedY + 8, false, 1);
    a.pointerMove(sl.calculatedX + sl.calculatedWidth * 0.75, sl.calculatedY + 8);
    a.pointerUp();
    const sized = /"width": 7\d0,/.test(a.source());
    // the height by its own slider: the width stays as it was
    a.chartJson();
    const hs = walk(a.chart.host.lastPage, "ce-height");
    a.pointerDown(hs.calculatedX + hs.calculatedWidth * 0.5, hs.calculatedY + 8, false, 1);
    a.pointerMove(hs.calculatedX + hs.calculatedWidth * 0.1, hs.calculatedY + 8);
    a.pointerUp();
    const heightOnly = /"width": 7\d0,/.test(a.source()) && /"height": 1\d0,/.test(a.source());
    a.key("escape", false, false);
    a.setSource(src0);
    return { opened, drawn, line, typed, moved, stillOpen, closed, refused, looks, sized, heightOnly, dragged };
  });
  check("the chart editor opens on a vega-lite fence and draws", ce.opened && ce.drawn > 50, JSON.stringify(ce));
  check("…a kind picked rewrites the fence", ce.line, JSON.stringify(ce));
  check("…a number typed into the table goes into the chart", ce.typed, JSON.stringify(ce));
  check("…its window moves by the title bar", ce.moved === 100 && ce.stillOpen, JSON.stringify(ce));
  check("…a click outside closes it; a chart it cannot tabulate opens for its look and says why", ce.closed && ce.refused, JSON.stringify(ce));
  check("…its look: a palette and a style from their dropdowns, a glow and a picked text colour go into the fence", ce.looks, JSON.stringify(ce));
  check("…its width, from its slider", ce.sized, JSON.stringify(ce));
  check("…its height, from its own slider, the width kept", ce.heightOnly, JSON.stringify(ce));

  // A dropdown at the window's foot opens its list past the frame: a press on
  // a row out there chooses it, and the window stays (it used to close)
  const past = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    a.setSource("# D\n\n## O\n\n```vega-lite\n{\"data\": {\"values\": [{\"f\": \"A\", \"u\": 90}, {\"f\": \"B\", \"u\": 75}]}, \"mark\": \"bar\", \"encoding\": {\"x\": {\"field\": \"f\", \"type\": \"nominal\"}, \"y\": {\"field\": \"u\", \"type\": \"quantitative\"}}}\n```\n");
    a.openChartEditor(5);
    const c = a.chart;
    const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
    const press = (id) => { a.chartJson(); const e = walk(c.host.lastPage, id); a.pointerDown(e.calculatedX + 6, e.calculatedY + 6, false, 1); a.pointerUp(); };
    press("ce-tabs-tab-ulkoasu");
    c.y = 40;
    c.rebuild();
    press("ce-effect-trigger");
    a.chartJson();
    const f = c.win.frameEl;
    const foot = f.calculatedY + f.calculatedHeight;
    const rows = [];
    (function w(e) { if (e.id && e.id.startsWith("ce-effect-item-")) rows.push(e); (e.children || []).forEach(w); })(c.host.lastPage);
    const out = rows.find((e) => e.calculatedY > foot + 2);
    let res = { foot, rows: rows.map((e) => Math.round(e.calculatedY)) };
    if (out) {
      a.pointerDown(out.calculatedX + 6, out.calculatedY + 6, false, 1);
      a.pointerUp();
      res = { ...res, row: out.id, open: a.chartIsOpen(), effect: c.model.effect };
    }
    a.key("escape", false, false);
    a.setSource(src0);
    return res;
  });
  check("…a Style row hanging below the window is chosen, the window stays", !!past.row && past.open && "ce-effect-item-" + past.effect === past.row, JSON.stringify(past));

  // A click on the fence's `vega-lite` opens the chart editor, not the language list
  {
    const src0 = await page.evaluate(() => window.__app.source());
    await page.evaluate(() => { const a = window.__app; a.showTab("md"); a.setSource("# D\n\n## O\n\n```vega-lite\n{\"data\": {\"values\": [{\"f\": \"A\", \"u\": 1}, {\"f\": \"B\", \"u\": 2}]}, \"mark\": \"bar\", \"encoding\": {\"x\": {\"field\": \"f\", \"type\": \"nominal\"}, \"y\": {\"field\": \"u\", \"type\": \"quantitative\"}}}\n```\n"); });
    await page.waitForTimeout(300);
    const h = await page.evaluate(() => JSON.parse(window.__app.hintFor(4, 5)));
    const cb = await page.locator("#c").boundingBox();
    await page.mouse.click(cb.x + h.x + 10, cb.y + h.y + 8);
    await page.waitForTimeout(300);
    const res = await page.evaluate(() => ({ open: window.__app.chartIsOpen(), popover: window.__app.hintIsOpen() }));
    await page.evaluate((s) => { const a = window.__app; a.key("escape", false, false); a.setSource(s); }, src0);
    check("a click on the fence's vega-lite opens the chart editor", res.open && !res.popover, JSON.stringify(res));
  }

  // The top bar is on the canvas: a theme picked from its list, a button pressed
  {
    const bar = await page.evaluate(async () => {
      const a = window.__app;
      const t = a.toolbar;
      a.toolbarJson();
      const find = (id) => { const walk = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k); if (r) return r; } return null; }; return walk(t.host.lastPage); };
      const press = (id) => { a.toolbarJson(); const e = find(id); a.pointerDown(e.calculatedX + 10, e.calculatedY + 8, false, 1); a.pointerUp(); };
      const theme0 = document.getElementById("theme").value;
      press("tb-m-slide-trigger");
      // the sub-trigger's chevron at the row's far edge, its name at the start
      a.toolbarJson();
      const row = find("tb-m-slide-item-orientation");
      const [label, chev] = row.children || [];
      const edges = label && chev ? { rowL: row.calculatedX, rowR: row.calculatedX + row.calculatedWidth, labelL: label.calculatedX, label: label.textContent, chevR: chev.calculatedX + chev.calculatedWidth, chev: chev.textContent } : null;
      press("tb-m-slide-item-orientation");
      const opened = t.openMenu() === "tb-m-slide";
      // the other way round from the deck's: the app turns the deck itself
      const ori0 = a.orientation();
      const other = ori0 === "portrait" ? "landscape" : "portrait";
      press("tb-m-slide-item-orientation-item-o-" + other);
      const turned = a.orientation() === other;
      a.request("slide:" + ori0);
      const reqs = [];
      for (;;) { const r = a.takeRequest(); if (!r) break; reqs.push(r); }
      // Slide → Theme… asks the page for the theme picker
      press("tb-m-slide-trigger");
      press("tb-m-slide-item-themes");
      for (;;) { const r = a.takeRequest(); if (!r) break; reqs.push(r); }
      press("tb-m-help-trigger");
      press("tb-m-help-item-helpBtn");
      const help = [];
      for (;;) { const r = a.takeRequest(); if (!r) break; help.push(r); }
      // a menu open, then another button of the bar: the menu closes and the button acts
      press("tb-m-export-trigger");
      press("tb-share");
      const through = [];
      for (;;) { const r = a.takeRequest(); if (!r) break; through.push(r); }
      help.push(...through.map((r) => "after-menu:" + r));
      const closedAfter = t.openMenu() === "";
      return { edges, opened, turned, reqs, help, closedAfter, drawn: JSON.parse(a.toolbarJson()).list.cmds.length, theme0, htmlBarHidden: getComputedStyle(document.getElementById("bar")).display === "none" };
    });
    check("the top bar is drawn on the canvas, the HTML one hidden", bar.drawn > 20 && bar.htmlBarHidden, JSON.stringify(bar));
    check("…Slide → Orientation opens and a row chosen turns the deck", bar.opened && bar.turned, JSON.stringify(bar));
    check("…Slide → Theme… asks for the theme picker", bar.reqs.includes("themes"), JSON.stringify(bar));
    const e = bar.edges;
    check("…a submenu's arrow sits at its row's right edge, the name at the left", !!e && e.label === "Orientation" && e.chev === "▸" && e.rowR - e.chevR <= 12 && e.labelL - e.rowL <= 12 && e.chevR - e.labelL > 150, JSON.stringify(e));
    check("…a menu's row is the page's button pressed", bar.help.includes("click:helpBtn"), JSON.stringify(bar));
    check("…with a menu open, another button of the bar acts on the first press (and the menu closes)", bar.help.includes("after-menu:click:share") && bar.closedAfter, JSON.stringify(bar));
    await page.evaluate((th) => { const s = document.getElementById("theme"); s.value = th; s.dispatchEvent(new Event("change")); }, bar.theme0);
    await page.waitForTimeout(300);

    // The theme picker: a tile per theme with a picture of a sample slide
    // drawn in it; a tile pressed is the page's theme select changed
    {
      const r = await page.evaluate(async () => {
        const a = window.__app;
        const walk = (e, id) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c, id); if (f) return f; } return null; };
        const tile = (id) => { a.chartJson(); return walk(a.chart.host.lastPage, id); };
        const theme0 = document.getElementById("theme").value;
        a.requests.push("themes");
        a.chromeRev += 1;
        // the page answers the request on its next frame and draws the pictures
        // one a frame (a frame drawn in software can take a third of a second)
        for (let n = 0; n < 300 && !(a.chartIsOpen() && window.__themePictures && window.__themePictures() >= 20); n++) await new Promise((res) => setTimeout(res, 100));
        const open = a.chartIsOpen() && a.chart.mode === "themes";
        const pics = window.__themePictures ? window.__themePictures() : -1;
        // the window opens on the tab of the theme in use; Effects shows its tiles
        const tab0 = a.chart.tabs.value;
        const own = !!tile("th-pick-" + theme0);
        const ed = !tile("th-pick-editorial");
        const fx = tile("th-tabs-tab-Effects");
        if (fx) { a.pointerDown(fx.calculatedX + 10, fx.calculatedY + 8, false, 1); a.pointerUp(); }
        await new Promise((res) => setTimeout(res, 100));
        const tab1 = a.chart.tabs.value;
        const pearl = tile("th-pick-pearl");
        const pic = pearl && pearl.children[0];
        const hasPic = !!pic && pic.src === "/__theme/pearl";
        if (pearl) { a.pointerDown(pearl.calculatedX + 20, pearl.calculatedY + 20, false, 1); a.pointerUp(); }
        for (let n = 0; n < 50 && document.getElementById("theme").value !== "pearl"; n++) await new Promise((res) => setTimeout(res, 100));
        const now = document.getElementById("theme").value;
        const marked = (tile("th-pick-pearl")?.className || "").includes("ce-tile-on");
        a.key("escape", false, false);
        const s = document.getElementById("theme");
        s.value = theme0;
        s.dispatchEvent(new Event("change"));
        return { open, pics, tab0, own, ed, tab1, hasPic, now, marked };
      });
      check("Slide → Theme… opens the picker on the theme's own tab, a picture drawn per theme", r.open && r.tab0 === "Dark" && r.own && r.ed && r.pics >= 20, JSON.stringify(r));
      check("…the Effects tab shows its tiles, each with its picture", r.tab1 === "Effects" && r.hasPic, JSON.stringify(r));
      check("…a tile pressed changes the theme and is marked", r.now === "pearl" && r.marked, JSON.stringify(r));
    }

    // the pointer resting on Slide → Orientation opens its submenu without a press
    const find = (id) => `(() => { const a = window.__app; a.toolbarJson(); const w = (e) => { if (e.id === ${JSON.stringify(id)}) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); })()`;
    const rest = await page.evaluate(async (f) => {
      const a = window.__app;
      const at = (id) => eval(f[id]);
      const tr = at("trig");
      a.pointerDown(tr.calculatedX + 10, tr.calculatedY + 8, false, 1); a.pointerUp();
      const row = at("row");
      a.pointerMove(row.calculatedX + 20, row.calculatedY + 10);
      const before = !!at("sub");
      // the page's frames drive the clock, and a software-drawn frame is slow
      let after = false;
      for (let n = 0; n < 40 && !after; n++) { await new Promise((r) => setTimeout(r, 100)); after = !!at("sub"); }
      a.key("escape", false, false);
      return { before, after, closed: a.toolbar.openMenu() === "" };
    }, { trig: find("tb-m-slide-trigger"), row: find("tb-m-slide-item-orientation"), sub: find("tb-m-slide-item-orientation-content") });
    check("…resting the pointer on Orientation opens its submenu, after a short delay", !rest.before && rest.after, JSON.stringify(rest));

    // over the Files tab: the File menu is drawn on top and a row under it is pressed
    await page.evaluate(() => window.__app.showTab("files"));
    // the page opens the Files panel on a frame of its own
    await page.waitForFunction(() => window.__app.panels.filesOpen, null, { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(200);
    const onFiles = await page.evaluate(() => {
      const a = window.__app;
      const find = (id) => { a.toolbarJson(); const w = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); };
      const press = (e) => { a.pointerDown(e.calculatedX + 10, e.calculatedY + 8, false, 1); a.pointerUp(); };
      press(find("tb-m-file-trigger"));
      const onTop = a.toolbarOnTop();
      const row = find("tb-m-file-item-save");
      const underPanel = a.panels.has(row.calculatedX + 10, row.calculatedY + 8);
      const why = underPanel ? null : { mode: a.mode, tab: a.edTab, file: a.filePath, open: a.panels.filesOpen, quiet: a.panels.quiet, box: [a.panels.filesX, a.panels.filesY, a.panels.filesW, a.panels.filesH], row: [row.calculatedX, row.calculatedY] };
      for (;;) { if (!a.takeRequest()) break; }
      press(row);
      const reqs = [];
      for (;;) { const r = a.takeRequest(); if (!r) break; reqs.push(r); }
      const closed = !a.toolbarOnTop();
      a.showTab("md");
      return { onTop, underPanel, reqs, closed, why };
    });
    check("…over the Files tab the File menu is on top, and its row takes the press", onFiles.onTop && onFiles.underPanel && onFiles.reqs.includes("click:save") && onFiles.closed, JSON.stringify(onFiles));

    // The left rail (EVGUI RailCtl): the places beside the bar. Its dark
    // switch presses the bar's own; Rooms opens beside the rail and moves the
    // editor over; the deck's name at the start of the bar is a field when
    // pressed, and Enter renames the deck as one edit that undoes.
    const findJs = `(id) => { a.toolbarJson(); const w = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); }`;
    const railTop = await page.evaluate((findJs) => {
      const a = window.__app;
      const find = eval(findJs);
      const press = (e) => { a.pointerDown(e.calculatedX + e.calculatedWidth / 2, e.calculatedY + e.calculatedHeight / 2, false, 1); a.pointerUp(); };
      const take = () => { const out = []; for (;;) { const r = a.takeRequest(); if (!r) break; out.push(r); } return out; };
      take();
      const edX0 = a.edRect.x;
      const places = ["rooms", "review", "history", "dark", "settings"].map((p) => !!find("tb-rail-" + p));
      const gone = ["edit", "files", "decks", "help"].some((p) => !!find("tb-rail-" + p));
      press(find("tb-rail-dark"));
      const dark = take();
      press(find("tb-rail-rooms"));
      a.place();
      return { edX0, places, gone, dark, roomsX: a.edRect.x };
    }, findJs);
    // the rooms are the page's (this browser's here): General, Playground, Onboarding
    await page.waitForFunction(() => { const a = window.__app; a.toolbarJson(); return JSON.stringify(a.toolbar.host.lastPage).includes("tb-room-onboarding"); }, null, { timeout: 5000 }).catch(() => {});
    const railed = await page.evaluate((findJs) => {
      const a = window.__app;
      const find = eval(findJs);
      const press = (e) => { a.pointerDown(e.calculatedX + e.calculatedWidth / 2, e.calculatedY + e.calculatedHeight / 2, false, 1); a.pointerUp(); };
      const roomsShown = ["general", "playground", "onboarding"].every((r) => !!find("tb-room-" + r)) && !find("tb-room-q4");
      press(find("tb-rail-rooms"));
      a.place();
      const backX = a.edRect.x;
      press(find("tb-rail-rooms"));
      press(find("tb-room-close"));
      a.place();
      const chevronX = a.edRect.x;
      const fileX0 = find("tb-m-file-trigger").calculatedX;
      press(find("tb-title"));
      const editing = a.toolbar.titleEditing;
      a.key("a", false, true);
      a.text("Renamed deck");
      a.key("enter", false, false);
      return { roomsShown, backX, chevronX, editing, after: a.toolbar.titleEditing, fileX0 };
    }, findJs);
    await page.waitForFunction(() => window.__app.docTitle() === "Renamed deck", null, { timeout: 5000 }).catch(() => {});
    const renamed = await page.evaluate(() => {
      const a = window.__app;
      const title = a.docTitle();
      const find = (id) => { a.toolbarJson(); const w = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); };
      const fileX1 = find("tb-m-file-trigger").calculatedX;
      a.undo();
      return { title, undone: a.docTitle(), tab: a.deckTabsState(), fileX1 };
    });
    check("the rail sits left of the editor: Rooms, Review, Versions, the dark switch and Settings; its switch presses the bar's", railTop.edX0 === 80 && railTop.places.every(Boolean) && !railTop.gone && railTop.dark.includes("click:modeBtn"), JSON.stringify(railTop));
    check("…Rooms opens beside the rail with General, Playground and Onboarding, the editor moved over, then back", railed.roomsShown && railTop.roomsX === 80 + 248 && railed.backX === 80, JSON.stringify({ railTop, railed }));
    check("…the ‹ before the Rooms heading closes the panel", railed.chevronX === 80, JSON.stringify(railed));
    check("…the name's button keeps its width, so the menus after it stay put when the name changes", railed.fileX0 === renamed.fileX1, JSON.stringify({ before: railed.fileX0, after: renamed.fileX1 }));
    check("…the name at the start of the bar becomes a field; Enter renames the deck, as one edit that undoes", railed.editing && !railed.after && renamed.title === "Renamed deck" && renamed.undone !== "Renamed deck", JSON.stringify(renamed));

    // The deck's name in the bar, a field when pressed: a page of its own.
    // It shows its selection and caret (the bar lays its tree out itself and
    // places the fields' text): all of the name picked at first, a caret
    // where pressed, a drag's band, Ctrl+A all again, its width kept.
    {
      const tctx = await browser.newContext({ viewport: { width: 1400, height: 820 } });
      const tp = await tctx.newPage();
      await tp.goto(url + "?sample=esittely");
      await tp.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
      const tf = await tp.evaluate((findJs) => {
        const a = window.__app;
        const find = eval(findJs);
        const press = (e) => { a.pointerDown(e.calculatedX + e.calculatedWidth / 2, e.calculatedY + e.calculatedHeight / 2, false, 1); a.pointerUp(); };
        press(find("tb-title"));
        const sel = () => { const e = find("tb-title-in-sel"); return e ? { w: Math.round(e.calculatedWidth), h: Math.round(e.calculatedHeight) } : null; };
        const caretH = () => { const e = find("tb-title-in-caret"); return e ? Math.round(e.calculatedHeight) : -1; };
        const text = find("tb-title-in-text");
        const out = { editing: a.toolbar.titleEditing, all: sel(), w: Math.round(find("tb-title-in").calculatedWidth) };
        const ty = text.calculatedY + text.calculatedHeight / 2;
        a.pointerDown(text.calculatedX + text.calculatedWidth / 2, ty, false, 1);
        a.pointerUp();
        out.caret = caretH();
        out.none = sel()?.w;
        a.pointerDown(text.calculatedX + 4, ty, false, 1);
        a.pointerMove(text.calculatedX + text.calculatedWidth / 2, ty);
        a.pointerUp();
        out.dragged = sel()?.w;
        a.chord("a");
        out.again = sel()?.w;
        out.wAfter = Math.round(find("tb-title-in").calculatedWidth);
        a.key("escape", false, false);
        return out;
      }, findJs);
      check("…the name's field shows its selection and caret: all picked at first, a caret where pressed, a drag's band, Ctrl+A all again, its width kept", tf.editing && tf.all?.w > 20 && tf.all?.h > 10 && tf.caret > 10 && tf.none === 0 && tf.dragged > 10 && tf.dragged < tf.all.w && tf.again === tf.all.w && tf.wAfter === tf.w, JSON.stringify(tf));
      await tctx.close();
    }

    // Rooms' "+": the room's window (name, description), Enter makes the
    // room (this browser's, web/rooms.js), first after the built-in ones.
    // A page of its own, with a deck kept in this browser.
    const rctx = await browser.newContext({ viewport: { width: 1400, height: 820 } });
    const rp = await rctx.newPage();
    await rp.goto(url + "?sample=esittely");
    await rp.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await rp.evaluate(() => { const a = window.__app; a.setSource(a.source() + "\n\n## Huone\n\nteksti\n"); });
    const pageHas = (needle) => rp.waitForFunction((n) => { const a = window.__app; a.toolbarJson(); return JSON.stringify(a.toolbar.host.lastPage).includes(n); }, needle, { timeout: 10000 }).then(() => true, () => false);
    const until = (fn, arg, ms = 10000) => rp.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
    // in the page: t(id) presses a bar control, c(id) a button of the window
    const rjs = `const a = window.__app;
      const walk = (e, id) => { if (!e) return null; if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const tb = (id) => { a.toolbarJson(); return walk(a.toolbar.host.lastPage, id); };
      const at = (e) => [e.calculatedX + e.calculatedWidth / 2, e.calculatedY + e.calculatedHeight / 2];
      const t = (id) => { const e = tb(id); if (!e) return false; a.pointerDown(...at(e), false, 1); a.pointerUp(); return true; };
      const c = (id) => { a.chartJson(); const e = walk(a.chart.host.lastPage, id); if (!e) return false; a.pointerDown(...at(e), false, 1); a.pointerUp(); return true; };
      const order = () => a.toolbar.roomRows.split("\\n").map((l) => l.split("\\t")[1]);
      const idOf = (title) => (a.toolbar.roomRows.split("\\n").map((l) => l.split("\\t")).find((x) => x[1] === title) || [])[0];
      // the rooms as web/rooms.js keeps them: a fact per key under "sliqtly.rooms/"
      window.__keptRooms = () => { const s = { rooms: [], placed: {}, order: [] };
        for (const k of Object.keys(localStorage)) {
          const v = localStorage.getItem(k);
          if (k.startsWith("sliqtly.rooms/room/")) s.rooms.push(JSON.parse(v));
          else if (k.startsWith("sliqtly.rooms/deck/")) s.placed[k.slice(19)] = v;
          else if (k === "sliqtly.rooms/order") s.order = JSON.parse(v);
        }
        return s; };
      const kept = () => window.__keptRooms();`;
    const R = (body, arg) => rp.evaluate(new Function("arg", rjs + body), arg);
    await R(`t("tb-rail-rooms");`);
    await pageHas("tb-room-general");
    const makeRoom = async (name) => {
      await R(`t("tb-room-new");`);
      const open = await until(() => window.__app.chart.isOpen && window.__app.chart.ndAsk === "room");
      await R(`a.text(arg); a.key("enter", false, false);`, name);
      return open && await until((n) => window.__app.toolbar.roomRows.includes(n), name);
    };
    const made1 = await makeRoom("Team room");
    const made2 = await makeRoom("Second room");
    const newest = await R(`const o = order(); return o.indexOf("Second room") === 0 && o.indexOf("Team room") === 1;`);
    check("…Rooms' + opens the room's window; Enter makes the room, the newest first, the built-in ones after the made ones", made1 && made2 && newest, JSON.stringify({ made1, made2, newest }));
    // a room dragged before another keeps its place; let go where pressed it opens
    await R(`const from = tb("tb-room-" + idOf("Team room"));
      a.pointerDown(...at(from), false, 1); a.pointerMove(at(from)[0], at(from)[1] - 10);
      a.pointerMove(...at(tb("tb-room-" + idOf("Second room")))); a.pointerUp();`);
    const reordered = await until(() => { const o = window.__app.toolbar.roomRows.split("\n").map((l) => l.split("\t")[1]); return o.indexOf("Team room") === 0 && o.indexOf("Second room") === 1; });
    const keptOrder = await R(`const s = kept(); return !!s && s.order[0] === idOf("Team room");`);
    check("…a room dragged before another moves there, and the order is kept", reordered && keptOrder, JSON.stringify({ reordered, keptOrder }));
    // the deck's tab dragged onto a room asks Move, Copy or Cancel; Copy
    // makes a copy in that room and opens it
    await until(() => !window.__app.deckTabFront().startsWith("sample:"), null, 15000);
    const before = await R(`return a.deckTabFront();`);
    const asked = await R(`a.chromeJson();
      const tab = (() => { const w = (el) => { if (!el) return null; if ((el.id || "").startsWith("decktabs-tab-") && !el.id.includes("close")) return el; for (let i = 0; i < el.getChildCount(); i++) { const f = w(el.getChild(i)); if (f) return f; } return null; }; return w(a.chromeRoot); })();
      if (!tab) return { tab: false };
      const room = tb("tb-room-" + idOf("Team room"));
      a.pointerDown(...at(tab), false, 1); a.pointerMove(at(tab)[0] - 30, at(tab)[1] + 10); a.pointerMove(...at(room));
      const lit = a.toolbar.dropRoom === idOf("Team room");
      a.pointerUp();
      return { tab: true, lit };`);
    const choice = await until(() => window.__app.chart.isOpen && window.__app.chart.cfKey.startsWith("roomdrop:"));
    await R(`c("cf-alt");`);
    const copied = await until((orig) => { const a = window.__app; try { const s = window.__keptRooms(); const team = s.rooms.find((r) => r.title === "Team room").id; const ids = Object.keys(s.placed).filter((k) => s.placed[k] === team); return ids.length === 1 && ids[0] !== orig && a.deckTabFront() === ids[0]; } catch (_) { return false; } }, before, 45000);
    check("…a deck's tab dragged onto a room asks Move, Copy or Cancel; Copy puts a copy there and opens it", asked.lit && choice && copied, JSON.stringify({ before, asked, choice, copied }));
    // a presentation dragged from its room's list onto General: Move
    await R(`t("tb-room-" + idOf("Team room"));`);
    await pageHas("tb-roomdeck-d-");
    // the open room's name pressed again shuts its list, like a tree's
    // node, and (+) stands before it; pressed again the list is back, (−)
    const iconOf = `const ic = tb("tb-room-" + idOf("Team room") + "-icon"); return ic ? ic.svgPath : "";`;
    const shownIcon = await R(iconOf);
    await R(`t("tb-room-" + idOf("Team room"));`);
    const shut = await until(() => { const a = window.__app; a.toolbarJson(); return a.toolbar.roomFolded && !JSON.stringify(a.toolbar.host.lastPage).includes("tb-roomdeck-d-"); });
    const shutIcon = await R(iconOf);
    await R(`t("tb-room-" + idOf("Team room"));`);
    const shownAgain = await pageHas("tb-roomdeck-d-");
    const stillOpen = await R(`return a.toolbar.roomOpen === idOf("Team room") && !a.toolbar.roomFolded;`);
    check("…the open room's name pressed again shuts its list, (−) turns (+); pressed again the list is back", shut && shownAgain && stillOpen && shownIcon !== shutIcon && shutIcon.includes("M12 8v8") && !shownIcon.includes("M12 8v8"), JSON.stringify({ shut, shownAgain, stillOpen, shownIcon, shutIcon }));
    const dragged = await R(`a.toolbarJson();
      const deckRow = JSON.stringify(a.toolbar.host.lastPage).match(/"(tb-roomdeck-d-[^"]+)"/);
      const from = deckRow && tb(deckRow[1]);
      if (!from) return { from: false };
      const room = a.toolbar.roomOpen;
      a.pointerDown(from.calculatedX + 20, from.calculatedY + 8, false, 1);
      a.pointerMove(from.calculatedX + 30, from.calculatedY + 30);
      const to = tb("tb-room-general");
      a.pointerMove(...at(to));
      const lit = a.toolbar.dropRoom;
      a.pointerUp();
      return { from: true, lit, room };`);
    const moveAsked = await until(() => window.__app.chart.isOpen && window.__app.chart.cfKey.startsWith("roomdrop:general:"));
    await R(`c("cf-ok");`);
    const backInGeneral = await until(() => { try { return Object.keys(window.__keptRooms().placed).length === 0; } catch (_) { return false; } });
    check("…a presentation dragged onto another room asks, and Move moves it there", dragged.room !== "general" && dragged.lit === "general" && moveAsked && backInGeneral, JSON.stringify({ dragged, moveAsked, backInGeneral }));
    // a room's gear: its settings; Archive takes it out of the list, search
    // still finds it; Delete asks first, and its decks are in General
    await R(`t("tb-roomgear-" + idOf("Second room"));`);
    const settings = await until(() => { const ch = window.__app.chart; return ch.isOpen && ch.ndAsk === "room" && ch.ndName === "Second room" && ch.rmState === "made"; });
    await R(`c("rm-archive");`);
    const archived = await until(() => !window.__app.toolbar.roomRows.includes("Second room"));
    await R(`t("tb-roomsearch"); a.text("second");`);
    const foundArchived = await until(() => window.__app.toolbar.roomRows.includes("Second room ("));
    await R(`a.key("escape", false, false);`);
    await until(() => window.__app.toolbar.roomRows.includes("Team room"));
    await R(`t("tb-roomgear-" + idOf("Team room"));`);
    await until(() => window.__app.chart.isOpen && window.__app.chart.ndName === "Team room");
    await R(`c("rm-delete");`);
    const delAsked = await until(() => window.__app.chart.isOpen && window.__app.chart.cfKey.startsWith("roomdelete:"));
    await R(`c("cf-ok");`);
    const deleted = await until(() => { try { const s = window.__keptRooms(); return !s.rooms.some((r) => r.title === "Team room") && Object.keys(s.placed).length === 0; } catch (_) { return false; } });
    check("…a room's gear opens its settings: Archive hides it (search finds it), Delete asks and moves its decks to General", settings && archived && foundArchived && delAsked && deleted, JSON.stringify({ settings, archived, foundArchived, delAsked, deleted }));
    // the search finds presentations by their words, not their syntax (the
    // deck kept here says "teksti"; "fx-hue" is only in its
    // headings' {attributes}); pressed, one opens
    await R(`t("tb-roomsearch"); a.text("teksti");`);
    const foundDeck = await until(() => window.__app.toolbar.roomFound.includes("teksti"));
    const foundRow = await rp.evaluate(() => window.__app.toolbar.roomFound);
    await R(`a.key("escape", false, false); t("tb-roomsearch"); a.text("fx-hue");`);
    // the list of the search before goes once this one has run (after a
    // pause in typing, a frame drawn in software later)
    const syntaxNotFound = await until(() => window.__app.toolbar.roomFound === "", null, 5000);
    await R(`a.key("escape", false, false); t("tb-roomsearch"); a.text("teksti");`);
    await until(() => window.__app.toolbar.roomFound.length > 0);
    await R(`t("tb-found-" + a.toolbar.roomFound.split("\\t")[0]);`);
    // open: the search closed, its room open with the deck as its open row
    const foundOpened = await until(() => { const tb = window.__app.toolbar; return tb.roomFound === "" && tb.roomOpen === "general" && tb.roomDecks.split("\n").some((l) => l.split("\t")[2] === "1"); });
    await rp.waitForTimeout(500);
    check("…the rooms' search finds presentations by their words (not {attributes}), with the text around them, and opens one", foundDeck && syntaxNotFound && foundOpened, JSON.stringify({ foundRow, syntaxNotFound, foundOpened }));
    // a room's "+": the "Add new…" menu, its Presentation row File → New's
    // window, and the deck it makes is in that room; no add rows in the list
    await R(`t("tb-room-playground");`);
    await until(() => window.__app.toolbar.roomOpen === "playground");
    const chatUp = await until(() => window.__app.roomChatOpen());
    const noAddRows = await R(`return !tb("tb-roomdeck-new") && !tb("tb-roomdeck-newfolder");`);
    await R(`t("tb-roomadd-playground");`);
    const addMenu = (await pageHas("tb-m-ctx-item-addDeck")) && (await pageHas("tb-m-ctx-item-addFolder"));
    await R(`t("tb-m-ctx-item-addDeck");`);
    const newWin = await until(() => window.__app.chart.isOpen && window.__app.chart.mode === "newdeck" && window.__app.chart.ndAsk === "");
    await R(`a.text("Fresh deck"); a.key("enter", false, false);`);
    const inPlay = await until(() => { try { return Object.values(window.__keptRooms().placed).includes("playground"); } catch (_) { return false; } }, null, 20000);
    // the room's chat was over the work area: the new deck shows instead
    const chatGone = await until(() => !window.__app.roomChatOpen());
    check("…a room's + opens Add new…; Presentation makes the new deck in that room and shows it, not the room's chat", noAddRows && addMenu && newWin && inPlay && chatUp && chatGone, JSON.stringify({ noAddRows, addMenu, newWin, inPlay, chatUp, chatGone }));
    // a right click on a presentation in Rooms: the File menu's rows for it;
    // one that is not open opens first, then the row acts on it
    await R(`t("tb-room-general");`);
    await until(() => window.__app.toolbar.roomOpen === "general");
    await until(() => window.__app.toolbar.roomDecks.split("\n").some((l) => { const p = l.split("\t"); return p[0] && !p[3] && p[2] !== "1"; }));
    const other = await R(`const row = a.toolbar.roomDecks.split("\\n").map((l) => l.split("\\t")).find((p) => p[0] && !p[3] && p[2] !== "1");
      const e = row && tb("tb-roomdeck-d-" + row[0]);
      return e ? { id: row[0], at: at(e) } : null;`);
    const cr2 = await rp.evaluate(() => { const c = document.getElementById("c").getBoundingClientRect(); return [c.left, c.top]; });
    if (other) await rp.mouse.click(cr2[0] + other.at[0], cr2[1] + other.at[1], { button: "right" });
    const deckRows = await R(`return ["deckOpen", "duplicate", "save", "export", "aiClaude", "docset", "deleteDeck"].map((v) => !!tb("tb-m-ctx-item-" + v));`);
    const dupRow = await R(`const e = tb("tb-m-ctx-item-duplicate"); return e ? at(e) : null;`);
    if (dupRow) await rp.mouse.click(cr2[0] + dupRow[0], cr2[1] + dupRow[1]);
    const dupOpen = await until((id) => { const a = window.__app; return a.deckTabFront() === id && a.chart.isOpen && a.chart.mode === "newdeck"; }, other && other.id, 20000);
    await R(`a.key("escape", false, false);`);
    // the open one has no Open row
    const curRow = await R(`const row = a.toolbar.roomDecks.split("\\n").map((l) => l.split("\\t")).find((p) => p[2] === "1");
      const e = row && tb("tb-roomdeck-d-" + row[0]);
      return e ? at(e) : null;`);
    if (curRow) await rp.mouse.click(cr2[0] + curRow[0], cr2[1] + curRow[1], { button: "right" });
    const curRows = await R(`return [!!tb("tb-m-ctx-item-deckOpen"), !!tb("tb-m-ctx-item-docset")];`);
    await R(`a.key("escape", false, false);`);
    check("…a right click on a presentation in Rooms opens the File menu's rows for it; Duplicate opens that deck and asks the copy's name", !!other && deckRows.every(Boolean) && dupOpen && !!curRow && !curRows[0] && curRows[1], JSON.stringify({ other, deckRows, dupOpen, curRow, curRows }));
    // the open deck's tab has the same menu; Rename makes the name at the
    // start of the bar a field, and the new name shows in the room's list
    const tabAt = await R(`a.chromeJson();
      const id = "decktabs-tab-" + a.deckTabFront();
      const w = (el) => { if (!el) return null; if (el.id === id) return el; for (let i = 0; i < el.getChildCount(); i++) { const f = w(el.getChild(i)); if (f) return f; } return null; };
      const e = w(a.chromeRoot);
      return e ? at(e) : null;`);
    if (tabAt) await rp.mouse.click(cr2[0] + tabAt[0], cr2[1] + tabAt[1], { button: "right" });
    const tabRows = await R(`return [!!tb("tb-m-ctx-item-deckOpen"), !!tb("tb-m-ctx-item-rename"), !!tb("tb-m-ctx-item-deleteDeck")];`);
    const renRow = await R(`const e = tb("tb-m-ctx-item-rename"); return e ? at(e) : null;`);
    if (renRow) await rp.mouse.click(cr2[0] + renRow[0], cr2[1] + renRow[1]);
    const renField = await until(() => window.__app.toolbar.titleEditing);
    await R(`a.text("Menu renamed"); a.key("enter", false, false);`);
    const listed = await until(() => window.__app.toolbar.roomDecks.split("\n").some((l) => { const p = l.split("\t"); return p[2] === "1" && p[1] === "Menu renamed"; }));
    check("…a deck's tab has the same menu; Rename edits the name, and the room's list shows the new name", !!tabAt && !tabRows[0] && tabRows[1] && tabRows[2] && renField && listed, JSON.stringify({ tabAt, tabRows, renField, listed }));
    // the search row: a field whose text lists the rooms found
    await rp.evaluate((findJs) => {
      const a = window.__app;
      const find = eval(findJs);
      const press = (e) => { a.pointerDown(e.calculatedX + e.calculatedWidth / 2, e.calculatedY + e.calculatedHeight / 2, false, 1); a.pointerUp(); };
      press(find("tb-roomsearch"));
      a.text("play");
    }, findJs);
    const found = await rp.waitForFunction(() => { const r = window.__app.toolbar.roomRows; return r.includes("Playground") && !r.includes("General"); }, null, { timeout: 5000 }).then(() => true, () => false);
    await rp.evaluate(() => window.__app.key("escape", false, false));
    const back = await rp.waitForFunction(() => window.__app.toolbar.roomRows.includes("General"), null, { timeout: 5000 }).then(() => true, () => false);
    check("…Search rooms lists the rooms found, Escape the active ones again", found && back, JSON.stringify({ found, back }));
    await rp.evaluate((findJs) => {
      const a = window.__app;
      const find = eval(findJs);
      const press = (e) => { a.pointerDown(e.calculatedX + e.calculatedWidth / 2, e.calculatedY + e.calculatedHeight / 2, false, 1); a.pointerUp(); };
      press(find("tb-room-close"));
      for (const k of Object.keys(localStorage)) if (k.startsWith("sliqtly.rooms")) localStorage.removeItem(k);
      // as another tab clearing them: the page reads the rooms again
      window.dispatchEvent(new StorageEvent("storage", { key: null }));
    }, findJs);
    // General's gear: no name to change, Clear asks first and takes this
    // browser's copies out of it, the open presentation kept
    await R(`t("tb-rail-rooms");`);
    await pageHas("tb-room-general");
    const countOf = (id) => window.__app.toolbar.roomRows.split("\n").map((l) => l.split("\t")).find((x) => x[0] === id)?.[2] || "";
    const genBefore = await rp.evaluate(countOf, "general");
    await R(`t("tb-roomgear-general");`);
    const builtin = await until(() => { const ch = window.__app.chart; return ch.isOpen && ch.ndAsk === "room" && ch.rmState === "builtin"; });
    await R(`c("rm-clear");`);
    const clearAsked = await until(() => window.__app.chart.isOpen && window.__app.chart.cfKey === "roomclear:general");
    await R(`c("cf-ok");`);
    const cleared = await until((f) => new Function("return " + f)()("general") === "1", countOf.toString());
    check("…General's gear: Clear asks, then takes the room's presentations out of this browser, the open one kept", builtin && clearAsked && cleared && Number(genBefore) > 1,
      JSON.stringify({ genBefore, builtin, clearAsked, now: await rp.evaluate(countOf, "general") }));
    await rctx.close();

    // the File menu's groups: new | open | save | the assistants | settings, lines between them
    // that take no press
    const seps = await page.evaluate(() => {
      const a = window.__app;
      const all = () => { a.toolbarJson(); const out = []; const w = (e) => { if ((e.className || "").includes("ui-dropdownmenu-separator")) out.push(e); for (const k of e.children || []) w(k); }; w(a.toolbar.host.lastPage); return out; };
      const find = (id) => { a.toolbarJson(); const w = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); };
      const press = (e) => { a.pointerDown(e.calculatedX + 10, e.calculatedY, false, 1); a.pointerUp(); };
      press(find("tb-m-file-trigger"));
      const lines = all();
      const ys = ["new", "openbox", "save", "aiClaude", "docset", "deleteDeck"].map((id) => find("tb-m-file-item-" + id).calculatedY);
      const between = lines.length === 5 && lines.every((l, i) => l.calculatedY > ys[i] && l.calculatedY < ys[i + 1] && l.calculatedHeight === 1);
      for (;;) { if (!a.takeRequest()) break; }
      press(lines[0]);
      const reqs = [];
      for (;;) { const r = a.takeRequest(); if (!r) break; reqs.push(r); }
      const stillOpen = a.toolbar.openMenu() !== "";
      a.key("escape", false, false);
      return { n: lines.length, between, reqs, stillOpen };
    });
    check("…the File menu is grouped by five lines, and a line takes no press", seps.between && seps.reqs.length === 0 && seps.stillOpen, JSON.stringify(seps));

    // File → Export: Markdown, PowerPoint, PDF and a zip of every file; File →
    // Delete presentation… is red, last, and asks in the app's window first
    const fx = await page.evaluate(async () => {
      const a = window.__app;
      const find = (id) => { a.toolbarJson(); const w = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); };
      const press = (e) => { a.pointerDown(e.calculatedX + 10, e.calculatedY + 8, false, 1); a.pointerUp(); };
      const shut = () => { for (let n = 0; n < 3 && a.toolbar.openMenu() !== ""; n++) a.key("escape", false, false); };
      const take = () => { const out = []; for (;;) { const r = a.takeRequest(); if (!r) break; out.push(r); } return out; };
      shut();
      take();
      const newReqs = [];
      let newKids = [];
      for (const id of ["newPres", "newSheet", "newForm"]) {
        press(find("tb-m-file-trigger"));
        press(find("tb-m-file-item-new"));
        let r = null;
        for (let n = 0; n < 40 && !r; n++) { r = find("tb-m-file-item-new-item-" + id); if (!r) await new Promise((ok) => setTimeout(ok, 100)); }
        const nc = find("tb-m-file-item-new-content");
        newKids = nc ? (nc.children || []).map((k) => k.id.split("-item-").pop()) : [];
        if (r) press(r);
        newReqs.push(...take());
        shut();
      }
      press(find("tb-m-file-trigger"));
      press(find("tb-m-file-item-export"));
      let row = null;
      for (let n = 0; n < 40 && !row; n++) { row = find("tb-m-file-item-export-item-x-zip"); if (!row) await new Promise((r) => setTimeout(r, 100)); }
      const c = find("tb-m-file-item-export-content");
      const kids = c ? (c.children || []).map((k) => k.id.split("-item-").pop()) : [];
      if (row) press(row);
      const zip = take();
      shut();
      press(find("tb-m-file-trigger"));
      const del = find("tb-m-file-item-deleteDeck");
      const red = !!del && (del.className || "").includes("ui-dropdownmenu-item-destructive");
      const rows = (find("tb-m-file-content")?.children || []).map((k) => k.id);
      const last = !!del && rows[rows.length - 1] === del.id;
      press(del);
      const asked = take();
      await window.__fileRequest("deletedeck");
      const confirm = a.chart.isOpen && a.chart.mode === "confirm";
      const ok = (() => { const w = (e) => { if (e.id === "cf-ok") return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return a.chart.isOpen ? w(a.chart.host.root) : null; })();
      a.key("escape", false, false);
      const after = take();
      return { newKids, newReqs, kids, zip, red, last, asked, confirm, okDanger: !!ok && (ok.className || "").includes("ui-button-danger"), closed: !a.chart.isOpen, after };
    });
    check("…File → New offers Presentation… (the window), Datasheet… (the spreadsheet editor) and Questionnaire… (a story of its own)", fx.newKids.join() === "newPres,newSheet,newForm" && fx.newReqs.join() === "files:new,files:newsheet,files:newform", JSON.stringify(fx));

    // File → Vault: every presentation, then the vaults (web/vaults.js), the
    // one on ticked; a row turns that vault on
    const vlt = await page.evaluate(async () => {
      const a = window.__app;
      const find = (id) => { a.toolbarJson(); const w = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); };
      const press = (e) => { a.pointerDown(e.calculatedX + 10, e.calculatedY + 8, false, 1); a.pointerUp(); };
      const shut = () => { for (let n = 0; n < 3 && a.toolbar.openMenu() !== ""; n++) a.key("escape", false, false); };
      const take = () => { const out = []; for (;;) { const r = a.takeRequest(); if (!r) break; out.push(r); } return out; };
      shut();
      take();
      press(find("tb-m-file-trigger"));
      press(find("tb-m-file-item-vault"));
      let r = null;
      for (let n = 0; n < 40 && !r; n++) { r = find("tb-m-file-item-vault-item-vlt-demo"); if (!r) await new Promise((ok) => setTimeout(ok, 100)); }
      const all = find("tb-m-file-item-vault-item-vlt-");
      const label = (e) => { const w = (x) => [x.textContent || "", ...(x.children || []).map(w)].join(""); return e ? w(e) : ""; };
      const names = [label(all), label(r)];
      if (r) press(r);
      const reqs = take();
      shut();
      return { names, reqs };
    });
    check("…File → Vault lists every presentation (ticked, none on) and the Demo Vault; its row turns it on",
      /✓/.test(vlt.names[0]) && /Demo Vault/.test(vlt.names[1]) && !/✓/.test(vlt.names[1]) && vlt.reqs.join() === "vault:use:demo", JSON.stringify(vlt));
    // the link rows (x-recweb, x-vidweb) only where the page hands out links
    check("…File → Export lists .md, Slack canvas .md, .pptx, .docx, .html, the player, .pdf, the images, the video and .zip, a line and Export to Clipboard ▸, and the zip row is the page's ZIP button", fx.kids.filter((k) => !k.startsWith("sep") && k !== "x-recweb" && k !== "x-vidweb").join() === "x-save,x-slack,x-pptx,x-docx,x-html,x-player,x-pdf,x-png,x-pngAll,x-video,x-zip,x-clip" && fx.zip.includes("click:zip"), JSON.stringify(fx));
    check("…File → Delete presentation… is red and last, and asks first; Esc deletes nothing", fx.red && fx.last && fx.asked.includes("files:deletedeck") && fx.confirm && fx.okDanger && fx.closed && !fx.after.some((r) => r.startsWith("confirm:")), JSON.stringify(fx));

    // File → Recent: Browse all… first (the Files tab), a line, then the decks
    const recent = await page.evaluate(async () => {
      const a = window.__app;
      a.setToolbarOptions("recent", "deck-a\tOld deck\ndeck-b\tOlder deck", "");
      const find = (id) => { a.toolbarJson(); const w = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); };
      const press = (e) => { a.pointerDown(e.calculatedX + 10, e.calculatedY + 8, false, 1); a.pointerUp(); };
      const shut = () => { for (let n = 0; n < 3 && a.toolbar.openMenu() !== ""; n++) a.key("escape", false, false); };
      const pick = async (id) => {
        shut();
        press(find("tb-m-file-trigger"));
        press(find("tb-m-file-item-recent"));
        let row = null;
        for (let n = 0; n < 40 && !row; n++) { row = find("tb-m-file-item-recent-item-" + id); if (!row) await new Promise((r) => setTimeout(r, 100)); }
        if (!row) return null;
        for (;;) { if (!a.takeRequest()) break; }
        press(row);
        const reqs = [];
        for (;;) { const r = a.takeRequest(); if (!r) break; reqs.push(r); }
        shut();
        return reqs;
      };
      const content = () => { const c = find("tb-m-file-item-recent-content"); return c ? (c.children || []).map((k) => k.id) : []; };
      press(find("tb-m-file-trigger"));
      press(find("tb-m-file-item-recent"));
      let order = [];
      for (let n = 0; n < 40 && order.length === 0; n++) { order = content(); if (!order.length) await new Promise((r) => setTimeout(r, 100)); }
      shut();
      const browse = await pick("browse");
      const deck = await pick("r-deck-a");
      return { order, browse, deck };
    });
    check("…File → Recent lists All presentations… first (the presentations window), then the decks, and each opens", recent.order.length === 4 && /browse$/.test(recent.order[0]) && /sep-1$/.test(recent.order[1]) && /r-deck-a$/.test(recent.order[2]) && (recent.browse || []).includes("decks") && (recent.deck || []).includes("files:doc:deck-a"), JSON.stringify(recent));

    // File → Presentations…: the window lists the decks with their added and
    // modified times; a column head sorts, a row opens its deck and closes
    // the window, the ✕ beside it asks once before it deletes, a deck only in
    // the cloud has no ✕; a long list turns pages
    const decks = await page.evaluate(() => {
      const a = window.__app;
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const texts = (e, out = []) => { if (e.textContent) out.push(e.textContent); for (const k of e.children || []) texts(k, out); return out; };
      const lp = () => { a.panelsJson(); return a.panels.host.lastPage; };
      const drain = () => { const out = []; for (;;) { const r = a.takeRequest(); if (!r) break; out.push(r); } return out; };
      const press = (id) => { const b = walk(lp(), id); if (!b) return false; a.pointerDown(b.calculatedX + 6, b.calculatedY + 6, false, 1); a.pointerUp(); return true; };
      const json = JSON.stringify({ sort: "updated", note: "", rows: [
        { id: "deck-a", name: "Old deck", added: "1.1.2026 10:00", modified: "2.1.2026 11:00", where: "This browser", cloudOnly: false, current: false },
        { id: "cloud:M1", name: "Made by Claude", added: "3.1.2026 09:00", modified: "3.1.2026 09:30", where: "In the cloud", cloudOnly: true, current: false },
      ] });
      drain();
      a.openDecks(json);
      const open = a.decksShowing();
      const shown = texts(lp());
      const delOnCloud = !!walk(lp(), "pd-x-1");
      const openButtons = shown.includes("Open");
      // the ✕ column lines up: both rows' open areas end at the same x
      const r0 = walk(lp(), "pd-r-0"), r1 = walk(lp(), "pd-r-1");
      const aligned = !!r0 && !!r1 && Math.abs((r0.calculatedX + r0.calculatedWidth) - (r1.calculatedX + r1.calculatedWidth)) < 1;
      press("pd-sort-name");
      const sort = drain();
      press("pd-x-0");
      const armed = drain();
      const asks = texts(lp()).includes("Delete?");
      press("pd-x-0");
      const del = drain();
      press("pd-r-1");
      const cloudOpen = drain();
      const closedByOpen = !a.decksShowing();
      a.openDecks(json);
      press("pd-close");
      const closed = !a.decksShowing();
      const many = [];
      for (let i = 1; i <= 23; i++) many.push({ id: "d" + i, name: "Deck " + i, added: "", modified: "", where: "This browser", cloudOnly: false, current: false });
      a.openDecks(JSON.stringify({ sort: "updated", note: "", rows: many }));
      const page1 = texts(lp()).includes("Deck 1") && !texts(lp()).includes("Deck 23");
      press("pd-pg-next");
      const page2 = !texts(lp()).includes("Deck 1") && texts(lp()).some((t) => /^Deck 1[1-9]$/.test(t));
      press("pd-pg-3");
      const page3 = texts(lp()).includes("Deck 23");
      // the arrow shows the way the list was turned: oldest first ↑
      a.openDecks(JSON.stringify({ sort: "created", dir: "asc", note: "", rows: many }));
      const arrowUp = texts(lp()).includes("Added ↑");
      a.openDecks(JSON.stringify({ sort: "created", dir: "desc", note: "", rows: many }));
      const arrowDown = texts(lp()).includes("Added ↓");
      press("pd-close");
      return { arrowUp, arrowDown, open, times: ["2.1.2026 11:00", "1.1.2026 10:00", "3.1.2026 09:30"].every((x) => shown.includes(x)), names: shown.includes("Made by Claude"), delOnCloud, openButtons, aligned, sort, armed, asks, del, cloudOpen, closedByOpen, closed, page1, page2, page3 };
    });
    check("…File → Presentations… lists the decks with added and modified times; a row opens, ✕ deletes after asking, a long list has pages",
      decks.open && decks.times && decks.names && !decks.delOnCloud && !decks.openButtons && decks.aligned && decks.sort.join() === "decks:sort:name" && decks.armed.length === 0 && decks.asks &&
      decks.del.join() === "decks:del:deck-a" && decks.cloudOpen.join() === "files:doc:cloud:M1" && decks.closedByOpen && decks.closed && decks.page1 && decks.page2 && decks.page3 && decks.arrowUp && decks.arrowDown, JSON.stringify(decks));

    // File → Published in the cloud…: the same window with its own title,
    // heads and rows (web/published.js); while the cloud is read it says it
    // is loading; a row asks the page to open its address and the window
    // stays; every row has a ✕ that asks once; no New presentation. File
    // has the row only where the page publishes to sliqtly.com.
    const pub = await page.evaluate(() => {
      const a = window.__app;
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const texts = (e, out = []) => { if (e.textContent) out.push(e.textContent); for (const k of e.children || []) texts(k, out); return out; };
      const lp = () => { a.panelsJson(); return a.panels.host.lastPage; };
      const drain = () => { const out = []; for (;;) { const r = a.takeRequest(); if (!r) break; out.push(r); } return out; };
      const press = (id) => { const b = walk(lp(), id); if (!b) return false; a.pointerDown(b.calculatedX + 6, b.calculatedY + 6, false, 1); a.pointerUp(); return true; };
      drain();
      a.openDecks(JSON.stringify({ list: "pub", title: "Published in the cloud" }));
      const loading = texts(lp()).includes("Loading…") && texts(lp()).includes("Published in the cloud");
      a.setDecks(JSON.stringify({ list: "pub", title: "Published in the cloud", head1: "created", head1Label: "Published", head2: "size", head2Label: "Size", empty: "Nothing published.", sort: "created", dir: "desc", note: "", rows: [
        { id: "file:S1:recordings/web-0123456789abcdef01234567.webm", name: "Sales", where: "Cloud video (.webm) · example.test/r/L1/012345…", added: "4.10.2026 10:00", modified: "12.0 MB", canDelete: true, current: false },
        { id: "link:L1", name: "Sales", where: "Viewing link · example.test/s/L1", added: "3.10.2026 09:00", modified: "", canDelete: true, current: false, acts: [{ id: "copy", label: "Copy link" }, { id: "deck", label: "Presentation" }] },
      ] }));
      const shown = texts(lp());
      const heads = shown.includes("Published ↓") && shown.includes("Size") && !shown.includes("Modified");
      const noNew = !walk(lp(), "pd-new");
      const dels = !!walk(lp(), "pd-x-0") && !!walk(lp(), "pd-x-1");
      press("pd-sort-size");
      const sort = drain();
      press("pd-r-1");
      const opened = drain();
      const stays = a.decksShowing();
      // a row's own buttons: copy its link, open its presentation
      const acts = !!walk(lp(), "pd-a-1-deck") && !walk(lp(), "pd-a-0-copy");
      press("pd-a-1-copy");
      const copied = drain();
      press("pd-x-1");
      const armed = drain();
      press("pd-x-1");
      const del = drain();
      a.setDecks(JSON.stringify({ list: "pub", title: "Published in the cloud", empty: "Nothing published.", rows: [] }));
      const empty = texts(lp()).includes("Nothing published.");
      press("pd-close");
      const closed = !a.decksShowing();
      // File's row, and none where the page does not publish
      const fileRows = () => { a.toolbarJson(); const ids = []; const w = (e) => { if (e.id) ids.push(e.id); for (const k of e.children || []) w(k); }; w(a.toolbar.host.lastPage); return ids; };
      const findT = (id) => { a.toolbarJson(); return walk(a.toolbar.host.lastPage, id); };
      const pressT = (e) => { a.pointerDown(e.calculatedX + 10, e.calculatedY + 8, false, 1); a.pointerUp(); };
      const shut = () => { for (let n = 0; n < 3 && a.toolbar.openMenu() !== ""; n++) a.key("escape", false, false); };
      a.setCloud(true);
      pressT(findT("tb-m-file-trigger"));
      const row = findT("tb-m-file-item-published");
      const inFile = !!row;
      drain();
      if (row) pressT(row);
      const asked = drain();
      shut();
      a.setCloud(false);
      pressT(findT("tb-m-file-trigger"));
      const hidden = !fileRows().includes("tb-m-file-item-published");
      shut();
      // a server of one's own that hands out its own links lists them
      a.setOwnLinks(true);
      pressT(findT("tb-m-file-trigger"));
      const ownRow = findT("tb-m-file-item-published");
      const own = !!ownRow && texts(ownRow).includes("Shared links…");
      shut();
      a.setOwnLinks(false);
      a.setCloud(true);
      return { loading, heads, noNew, dels, sort, opened, stays, acts, copied, armed, del, empty, closed, inFile, asked, hidden, own };
    });
    check("…File → Published in the cloud… lists what is out with its kind and address; a row opens it, ✕ removes after asking; a server of one's own has Shared links… instead",
      pub.loading && pub.heads && pub.noNew && pub.dels && pub.sort.join() === "pub:sort:size" && pub.opened.join() === "pub:open:link:L1" && pub.stays && pub.acts && pub.copied.join() === "pub:copy:link:L1" &&
      pub.armed.length === 0 && pub.del.join() === "pub:del:link:L1" && pub.empty && pub.closed && pub.inFile && pub.asked.includes("published") && pub.hidden && pub.own, JSON.stringify(pub));

    // A long deck name widens the menu up to a limit and is cut with "…"
    // there; every row stays inside the card and they are all one width
    const long = await page.evaluate(async () => {
      const a = window.__app;
      const name = "Kesäinen Tampere – matkailijan parhaat palat ja muut kesän kohokohdat";
      a.setToolbarOptions("recent", "deck-a\t" + name + "\ndeck-b\tVuokra ja menot", "");
      const find = (id) => { a.toolbarJson(); const w = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); };
      const press = (e) => { a.pointerDown(e.calculatedX + 10, e.calculatedY + 8, false, 1); a.pointerUp(); };
      press(find("tb-m-file-trigger"));
      press(find("tb-m-file-item-recent"));
      let c = null;
      for (let n = 0; n < 40 && !c; n++) { c = find("tb-m-file-item-recent-content"); if (!c) await new Promise((r) => setTimeout(r, 100)); }
      if (!c) return null;
      const right = c.calculatedX + c.calculatedWidth;
      const rows = (c.children || []).filter((k) => /-item-/.test(k.id));
      const text = (e) => e.textContent || (e.children || []).map(text).join("");
      const out = rows.map((r) => ({ id: r.id, x: r.calculatedX, w: r.calculatedWidth, text: text(r) }));
      return { right, cw: c.calculatedWidth, rows: out };
    });
    await shot("menu-long-name.png");
    await page.evaluate(() => { const a = window.__app; for (let n = 0; n < 3 && a.toolbar.openMenu() !== ""; n++) a.key("escape", false, false); });
    const lr = long && long.rows.find((r) => /r-deck-a$/.test(r.id));
    check("…a long Recent name grows the menu, is cut with …, and stays inside the card",
      !!lr && lr.text.endsWith("…") && long.cw > 220 && long.cw < 480 && long.rows.every((r) => r.x + r.w <= long.right + 0.5 && Math.abs(r.w - lr.w) < 0.5),
      JSON.stringify(long));
  }

  // Connect to AI: a File menu row (ChatGPT's was taken out) opens a window
  // with the MCP server's setup for Claude, Claude Code and Cursor; signed
  // out, its prompt carries the deck's Markdown and Open in Claude opens the
  // assistant with it in a new tab
  {
    const rows = await page.evaluate(() => {
      const a = window.__app;
      const find = (id) => { a.toolbarJson(); const w = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); };
      const press = (e) => { a.pointerDown(e.calculatedX + 10, e.calculatedY + 8, false, 1); a.pointerUp(); };
      for (;;) { if (!a.takeRequest()) break; }
      const reqs = [];
      press(find("tb-m-file-trigger"));
      const noChatgpt = !find("tb-m-file-item-aiChatgpt");
      const row = find("tb-m-file-item-aiClaude");
      const label = a.toolbarJson().includes("Connect to AI");
      if (row) press(row);
      for (;;) { const r = a.takeRequest(); if (!r) break; reqs.push(r); }
      return { reqs, noChatgpt, label };
    });
    await page.evaluate(() => document.getElementById("aiClaude").click());
    await page.waitForFunction(() => window.__app.panels.aiPrompt !== "", null, { timeout: 5000 }).catch(() => {});
    const dlg = await page.evaluate(() => {
      const a = window.__app;
      const pn = a.panels;
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const pg = pn.page();
      const b = walk(pg, "pn-ai-claude");
      return { kind: pn.dialogKind, open: a.shareIsOpen(), mcp: pn.aiMcp, code: pn.aiCode, cursor: pn.aiCursor, prompt: pn.aiPrompt,
        copies: ["mcp", "code", "cursor", "prompt"].every((w) => !!walk(pg, "pn-copy-" + w)),
        btn: b ? [b.calculatedX + b.calculatedWidth / 2, b.calculatedY + b.calculatedHeight / 2] : null };
    });
    check("File → Connect to AI opens a window with the MCP server's address, Claude Code's command and Cursor's mcp.json, each to copy",
      rows.reqs.includes("click:aiClaude") && rows.label && dlg.kind === "ai" && dlg.open && /\/mcp$/.test(dlg.mcp)
      && dlg.code === "claude mcp add --transport http sliqtly " + dlg.mcp && JSON.parse(dlg.cursor).mcpServers.sliqtly.url === dlg.mcp && dlg.copies,
      JSON.stringify({ rows, dlg }));
    await page.context().route(/^https:\/\/claude\.ai\//, (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>ai</title>" }));
    const cv = await page.evaluate(() => document.getElementById("c").getBoundingClientRect().toJSON());
    const popup = page.waitForEvent("popup", { timeout: 5000 }).catch(() => null);
    if (dlg.btn) await page.mouse.click(cv.x + dlg.btn[0], cv.y + dlg.btn[1]);
    const p = await popup;
    let url = "";
    if (p) {
      await p.waitForURL(/^https:/, { timeout: 5000 }).catch(() => {});
      url = p.url();
      await p.close();
    }
    const src = await page.evaluate(() => window.__app.source());
    const q = (u) => { try { return new URL(u).searchParams.get("q") || ""; } catch (_) { return ""; } };
    check("…its Open in Claude opens the assistant with the deck's Markdown and the connector's tools in the prompt",
      url.startsWith("https://claude.ai/new?q=") && q(url).includes("create_presentation") && q(url).includes(src.split("\n").find((l) => l.trim()) || ""),
      JSON.stringify({ url: url.slice(0, 80), btn: dlg.btn }));
    check("…and the File menu has no Edit in ChatGPT", rows.noChatgpt && !(await page.evaluate(() => !!document.getElementById("aiChatgpt"))));
    await page.evaluate(() => { window.__app.closeShare(); });
  }


  // The value popover is on the canvas: a chip, the colour picker and a slider write the text
  {
    const hp = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      const css0 = a.themeCss();
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const find = (id) => { a.hintJson(); return walk(a.hint.host.lastPage, id); };
      const click = (e, dx = 6, dy = 6) => { a.pointerDown(e.calculatedX + dx, e.calculatedY + dy, false, 1); a.pointerUp(); };
      a.showTab("md");
      a.setSource("# D\n\n## O {fx=starfield}\n\nTeksti\n");
      const line = a.source().split("\n").findIndex((l) => l.includes("fx=starfield"));
      a.editor.moveCaret(line, a.source().split("\n")[line].indexOf("starfield") + 2, false);
      const opened = a.openHintAtCaret();
      const drawn = JSON.parse(a.hintJson()).list.cmds.length;
      const pick = a.hint.options.find((o) => o !== "starfield");
      click(find("hp-opt-" + a.hint.options.indexOf(pick)));
      const chip = a.source().includes("{fx=" + pick + "}") && a.hintIsOpen();
      a.key("escape", false, false);
      const closed = !a.hintIsOpen();
      // a colour: EVGUI's picker, a preset
      a.showTab("css");
      const cl = a.themeCss().split("\n").findIndex((l) => /^\s*accent-color:/.test(l));
      a.editor.moveCaret(cl, a.themeCss().split("\n")[cl].indexOf(":") + 3, false);
      a.openHintAtCaret();
      const kind = a.hint.kind;
      click(find("hp-cp-preset-2"), 5, 5);
      const colour = /accent-color: #eab308/i.test(a.themeCss());
      a.closeHint();
      // a number: its slider
      const nl = a.themeCss().split("\n").findIndex((l) => /^\s*font-size:/.test(l));
      a.editor.moveCaret(nl, a.themeCss().split("\n")[nl].indexOf(":") + 3, false);
      a.openHintAtCaret();
      const before = a.themeCss().split("\n")[nl];
      const sl = find("hp-slider");
      a.pointerDown(sl.calculatedX + sl.calculatedWidth * 0.5, sl.calculatedY + 8, false, 1);
      a.pointerMove(sl.calculatedX + sl.calculatedWidth * 0.7, sl.calculatedY + 8);
      const mid = a.themeCss().split("\n")[nl];
      a.hintJson();
      const num = find("hp-num");
      const unitY = (() => { const w = (e) => { if (e.className === "hp-unit") return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.hint.host.lastPage); })();
      const oneLine = !!unitY && Math.abs((unitY.calculatedY + unitY.calculatedHeight / 2) - (num.calculatedY + num.calculatedHeight / 2)) < 6;
      const midValue = a.hint.value;
      a.pointerMove(sl.calculatedX + sl.calculatedWidth * 0.9, sl.calculatedY + 8);
      a.pointerUp();
      const endValue = a.hint.value;
      // a number of the theme is on trial: the slides show it, the sheet
      // does not have it until Save; Cancel puts the slides back
      const stageTrial = a.stageJson();
      const sheetKept = a.themeCss().split("\n")[nl] === before && mid === before;
      click(find("hp-cancel"));
      const cancelled = !a.hintIsOpen() && a.themeCss().split("\n")[nl] === before && a.stageJson() !== stageTrial;
      a.editor.moveCaret(nl, a.themeCss().split("\n")[nl].indexOf(":") + 3, false);
      a.openHintAtCaret();
      const sl2 = find("hp-slider");
      a.pointerDown(sl2.calculatedX + sl2.calculatedWidth * 0.8, sl2.calculatedY + 8, false, 1);
      a.pointerUp();
      const saveValue = a.hint.value;
      click(find("hp-save"));
      const after = a.themeCss().split("\n")[nl];
      const saved = !a.hintIsOpen() && after.includes(saveValue) && after !== before;
      const twoMoves = midValue !== "" && endValue !== midValue;
      a.closeHint();
      a.setStyleSheet(css0);
      a.showTab("md");
      a.setSource(src0);
      return { opened, drawn, chip, closed, kind, colour, slid: saved, sheetKept, cancelled, twoMoves, oneLine, before, midValue, endValue, after, htmlGone: !document.getElementById("valHint") };
    });
    check("the value popover is drawn on the canvas", hp.opened && hp.drawn > 10 && hp.htmlGone, JSON.stringify(hp));
    check("…a chip writes the value, Escape closes it", hp.chip && hp.closed, JSON.stringify(hp));
    check("…a colour from EVGUI's picker, a number from its slider", hp.kind === "color" && hp.colour && hp.slid, JSON.stringify(hp));
    check("…the slider follows every move of one drag, its unit stays on the line", hp.twoMoves && hp.oneLine, JSON.stringify(hp));
    check("…a theme number is a trial: the sheet waits for Save, Cancel puts the slides back", hp.sheetKept && hp.cancelled, JSON.stringify(hp));
  }

  // The help panel is on the canvas: docked on the right, a property opens in the theme
  {
    const hp = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      const css0 = a.themeCss();
      a.setSource("# M\n\n## Muotoilu\n\n- <mark>tärkeä</mark> ja <kbd>Ctrl</kbd>\n");
      a.selectSlide(1);
      document.getElementById("helpBtn").click();
      const open = a.helpIsOpen();
      const j = JSON.parse(a.panelsJson());
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const row = walk(a.panels.host.lastPage, "pn-prop-0");
      const key = a.panels.helpKeys[0];
      a.pointerDown(row.calculatedX + 10, row.calculatedY + 6, false, 1);
      a.pointerUp();
      const tab = a.editorTab();
      const hint = a.hintIsOpen();
      const x = walk(a.panels.host.lastPage, "pn-help-close");
      a.pointerDown(x.calculatedX + 6, x.calculatedY + 6, false, 1);
      a.pointerUp();
      const closed = !a.helpIsOpen();
      a.closeHint();
      a.setStyleSheet(css0);
      a.showTab("md");
      a.setSource(src0);
      return { open, drawn: j.list.cmds.length, key, tab, hint, closed };
    });
    check("the help panel is drawn on the canvas", hp.open && hp.drawn > 30, JSON.stringify(hp));
    check("…a property opens in the theme with its popover; ✕ closes the panel", hp.tab === "css" && hp.hint && hp.closed, JSON.stringify(hp));
  }

  // A heading's colour: h2 { color } and heading { color }
  {
    const hc = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      const css0 = a.themeCss();
      a.setSource("# Esitys\n\n## Dia\n\nTeksti\n");
      a.setStyleSheet(css0 + "\nh2 {\n  color: #ddacac;\n}\nheading {\n  color: #22c55e;\n}\n");
      a.selectSlide(1);
      const st = JSON.stringify(JSON.parse(a.stageJson()).list);
      a.selectSlide(0);
      const st0 = JSON.stringify(JSON.parse(a.stageJson()).list);
      a.setStyleSheet(css0);
      a.setSource(src0);
      return { h2: st.includes("[221,172,172"), h1: st0.includes("[34,197,94") };
    });
    check("h2 { color } colours the slide titles, heading { color } the rest", hc.h2 && hc.h1, JSON.stringify(hc));
  }

  // Narrow and back: the slides only under 700px, the editor again when wider,
  // and the bar's @media rules follow the width
  {
    const vp = page.viewportSize();
    const narrowBar = async () => page.evaluate(() => {
      const a = window.__app;
      a.toolbarJson();
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const file = walk(a.toolbar.host.lastPage, "tb-m-file-trigger");
      const menu = walk(a.toolbar.host.lastPage, "tb-menu");
      return { compact: a.isCompact(), fileShown: !!file && file.calculatedWidth > 0, menuShown: !!menu && menu.calculatedWidth > 0 };
    });
    await page.setViewportSize({ width: 560, height: 760 });
    await page.waitForFunction(() => window.__app.isCompact(), null, { timeout: 5000 }).catch(() => {});
    const narrow = await narrowBar();
    await page.setViewportSize(vp);
    await page.waitForFunction(() => !window.__app.isCompact(), null, { timeout: 5000 }).catch(() => {});
    const wide = await narrowBar();
    check("a narrow window shows the slides only and the menu button for a drawer; widening brings the editor and the menus back", narrow.compact && !narrow.fileShown && narrow.menuShown && !wide.compact && wide.fileShown && !wide.menuShown, JSON.stringify({ narrow, wide }));
  }

  // Controls keep their size while they change: the popover's number field
  // during a slide, a chart table cell while typed into; a front-matter value
  // stops at its comment
  {
    const ks = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      a.showTab("md");
      a.setSource("---\nstep: 1.8   # seconds between steps\n---\n\n## O\n\n```vega-lite\n{\"data\": {\"values\": [{\"f\": \"A\", \"u\": 1}, {\"f\": \"B\", \"u\": 2}]}, \"mark\": \"bar\", \"encoding\": {\"x\": {\"field\": \"f\", \"type\": \"nominal\"}, \"y\": {\"field\": \"u\", \"type\": \"quantitative\"}}}\n```\n");
      a.editor.moveCaret(1, 7, false);
      a.openHintAtCaret();
      const value = a.hint.value;
      a.hintJson();
      const w0 = walk(a.hint.host.lastPage, "hp-num").calculatedWidth;
      const sl = walk(a.hint.host.lastPage, "hp-slider");
      a.pointerDown(sl.calculatedX + sl.calculatedWidth * 0.3, sl.calculatedY + 8, false, 1);
      a.pointerMove(sl.calculatedX + sl.calculatedWidth * 0.6, sl.calculatedY + 8);
      a.hintJson();
      const w1 = walk(a.hint.host.lastPage, "hp-num").calculatedWidth;
      const line1 = a.source().split("\n")[1];
      a.pointerUp();
      a.closeHint();
      a.openChartEditor(6);
      a.chartJson();
      const t = walk(a.chart.host.lastPage, "ce-tabs-tab-tiedot");
      a.pointerDown(t.calculatedX + 6, t.calculatedY + 6, false, 1); a.pointerUp();
      a.chartJson();
      const cellId = Object.keys((() => { const m = {}; const w = (e) => { if (/^ce-c-[0-9]+-[0-9]+$/.test(e.id || "")) m[e.id] = 1; for (const k of e.children || []) w(k); }; w(a.chart.host.lastPage); return m; })())[1];
      const c0 = walk(a.chart.host.lastPage, cellId);
      const cw0 = c0.calculatedWidth;
      a.pointerDown(c0.calculatedX + 10, c0.calculatedY + 8, false, 1); a.pointerUp();
      a.text("7");
      a.chartJson();
      const cw1 = walk(a.chart.host.lastPage, cellId).calculatedWidth;
      a.key("escape", false, false);
      if (a.chartIsOpen()) a.closeChart();
      a.setSource(src0);
      return { value, w0, w1, line1, cellId, cw0, cw1 };
    });
    check("a front-matter value stops at its comment, which the slider keeps", ks.value === "1.8" && /# seconds between steps$/.test(ks.line1), JSON.stringify(ks));
    check("the popover's number field keeps its width while the slider moves", Math.abs(ks.w0 - ks.w1) < 0.5, JSON.stringify(ks));
    check("a chart table cell keeps its width while typed into", !!ks.cellId && Math.abs(ks.cw0 - ks.cw1) < 0.5, JSON.stringify(ks));
  }

  // The keyboard and a screen reader: the canvas mirrored as DOM, F6 between
  // regions, Ctrl+Space into the value popover, Esc back to the editor
  {
    const src0 = await page.evaluate(() => window.__app.source());
    await page.evaluate(() => { const a = window.__app; a.showTab("md"); a.setSource("# D\n\n## O {fx=starfield}\n\nTeksti\n"); });
    await page.evaluate(() => document.getElementById("keys").focus());
    await page.waitForTimeout(300);
    const act = () => page.evaluate(() => { const e = document.activeElement; return (e.dataset && e.dataset.a11yId) || e.id; });
    const seen = [];
    for (let i = 0; i < 8; i += 1) { await page.keyboard.press("F6"); seen.push(await act() + "/" + await page.evaluate(() => ["bar", "rail", "rooms"].map((r) => window.__kb.focusables(r).length).join(""))); }
    const f6Bar = await toolbarA11y(page);
    await page.evaluate(() => { const a = window.__app; a.showTab("md"); a.editor.moveCaret(2, 10, false); document.getElementById("keys").focus(); });
    await page.keyboard.press("Control+Space");
    await page.waitForTimeout(200);
    const inHint = await act();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    const line = await page.evaluate(() => window.__app.source().split("\n")[2]);
    await page.keyboard.press("Escape");
    const back = await act();
    const dom = await page.evaluate(() => ({
      nodes: document.querySelectorAll(".evg-a11y [data-a11y-id]").length,
      bar: [...document.querySelectorAll(".evg-a11y button")].some((b) => /Present/.test(b.textContent + (b.getAttribute("aria-label") || ""))),
      slides: document.querySelectorAll('.evg-a11y [data-a11y-id^="thumb-"]').length,
      status: [...document.querySelectorAll(".evg-a11y [role=status]")].map((e) => e.textContent).join("|"),
      canvasHidden: document.getElementById("c").getAttribute("aria-hidden") === "true",
    }));
    // the chart editor from the keyboard: Ctrl+Space on the fence, Tab to a slider, arrows move it
    await page.evaluate(() => { const a = window.__app; a.setSource("# D\n\n## O\n\n```vega-lite\n{\"data\": {\"values\": [{\"f\": \"A\", \"u\": 1}, {\"f\": \"B\", \"u\": 2}]}, \"mark\": \"bar\", \"width\": 640, \"encoding\": {\"x\": {\"field\": \"f\", \"type\": \"nominal\"}, \"y\": {\"field\": \"u\", \"type\": \"quantitative\"}}}\n```\n"); if (a.chartIsOpen()) a.closeChart(); a.showTab("md"); a.chart.tab = "kaavio"; a.editor.moveCaret(4, 5, false); document.getElementById("keys").focus(); });
    await page.keyboard.press("Control+Space");
    await page.waitForTimeout(200);
    const tabPath = [await act(), await page.evaluate(() => { const a = window.__app; return "open=" + a.chartIsOpen() + " src4=" + a.source().split("\n")[4] + " caret=" + a.editor.sel.caret.line + ":" + a.editor.sel.caret.col + " tab=" + a.editorTab() + " n=" + document.querySelectorAll('.evg-a11y [data-a11y-id^="ce-"]').length + " foc=" + window.__kb.focusables("chart").map((x) => x.id).slice(0, 3).join("/") + " a11y=" + window.__app.a11yFocus + " active=" + (document.activeElement && document.activeElement.id); })];
    for (let i = 0; i < 12 && (await act()) !== "ce-width-thumb"; i += 1) { await page.keyboard.press("Tab"); tabPath.push(await act()); }
    const w0 = await page.evaluate(() => +/"width": ?(\d+)/.exec(window.__app.source())[1]);
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(100);
    const w1 = await page.evaluate(() => +/"width": ?(\d+)/.exec(window.__app.source())[1]);
    await page.keyboard.press("Escape");
    const chartBack = await act();
    await page.evaluate((s) => window.__app.setSource(s), src0);
    check("the chart editor from the keyboard: Tab to a slider, an arrow moves it, Esc closes", w1 > w0 && chartBack === "keys", JSON.stringify({ w0, w1, chartBack, tabPath: tabPath.slice(0, 3) }));
    const f6Ok = seen.some((x) => /^thumb-/.test(x)) && seen.some((x) => /^tb-/.test(x)) && seen.some((x) => /^edtabs/.test(x)) && seen.some((x) => /^keys\//.test(x));
    check("F6 goes from area to area (slides, bar, tabs, editor)", f6Ok, seen.join(",") + (f6Ok ? "" : " " + JSON.stringify(f6Bar)));
    check("Ctrl+Space opens the value popover with the keyboard in it; Enter picks, Esc returns", /^hp-opt-/.test(inHint) && !/fx=starfield/.test(line) && /fx=/.test(line) && back === "keys", JSON.stringify({ inHint, line, back }));
    check("the canvas is mirrored for a screen reader: the bar, the slides, where we are", dom.nodes > 10 && dom.bar && dom.slides >= 2 && /Slide \d+ \/ \d+/.test(dom.status) && dom.canvasHidden, JSON.stringify(dom));
  }

  // The keyboard through the whole editor: Tab runs on from one area into the
  // next, Esc and Tab leave the editor, the bar's menus answer their keys
  // (→ into a submenu, Esc back to the trigger), a dialog takes the keyboard
  // and gives it back when it closes
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const act = () => page.evaluate(() => { const e = document.activeElement; return (e.dataset && e.dataset.a11yId) || e.id; });
    await page.evaluate(() => window.__kb.focusRegion("bar"));
    const walk = [await act()];
    for (let i = 0; i < 40 && !/^tb-rail-/.test(walk[walk.length - 1]); i += 1) { await page.keyboard.press("Tab"); walk.push(await act()); }
    await page.evaluate(() => window.__kb.focusRegion("editor"));
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    const leftEditor = await act();
    const srcSame = (await page.evaluate(() => window.__app.source())) === src0;
    await page.evaluate(() => window.__kb.focusRegion("bar"));
    for (let i = 0; i < 12 && !/^tb-m-file-trigger$/.test(await act()); i += 1) await page.keyboard.press("Tab");
    const menu = [];
    for (const k of ["Enter", "ArrowRight", "ArrowLeft", "End", "Escape"]) { await page.keyboard.press(k); await page.waitForTimeout(150); menu.push(await act()); }
    // where the keyboard went from here, and what sent it (a focus moved by
    // a script has the script's stack; a Tab has none): listed when the
    // check fails
    await page.evaluate(() => {
      const t0 = performance.now();
      window.__focusLog = [];
      if (window.__focusLogOn) return;
      window.__focusLogOn = true;
      document.addEventListener("focusin", (ev) => {
        const e = ev.target;
        const at = (new Error().stack || "").split("\n").slice(2, 6).map((l) => l.trim().replace(/^at /, "").replace(/\(?https?:\/\/[^)]*\/([^/)?]+)(\?[^:)]*)?(:\d+):\d+\)?/, "$1$3")).join(" < ");
        window.__focusLog?.push(Math.round(performance.now() - t0) + "ms " + ((e.dataset && e.dataset.a11yId) || e.id || e.tagName) + (at ? " <- " + at : ""));
      }, true);
    });
    await page.evaluate(() => window.__kb.focusRegion("rail"));
    const railWalk = [await act()];
    for (let i = 0; i < 12 && (await act()) !== "tb-rail-settings"; i += 1) { await page.keyboard.press("Tab"); railWalk.push(await act()); }
    const beforeEnter = await act();
    await page.keyboard.press("Enter");
    // the dialog is drawn and focused a frame or more after the key
    await page.waitForFunction(() => /^pn-set-/.test(document.activeElement?.dataset?.a11yId || "") && !!document.querySelector('.evg-a11y [data-a11y-id="pn-dlg"]'), null, { timeout: 5000 }).catch(() => {});
    const inSettings = await act();
    const dialog = await page.evaluate(() => { const d = document.querySelector('.evg-a11y [data-a11y-id="pn-dlg"]'); return d ? d.getAttribute("role") + ":" + d.getAttribute("aria-modal") + ":" + d.getAttribute("aria-label") : ""; });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.dataset?.a11yId === "tb-rail-settings", null, { timeout: 5000 }).catch(() => {});
    const afterSettings = await act();
    check("Tab runs on from the bar into the next area instead of round the bar", walk.some((x) => /^tb-rail-/.test(x)), walk.join(","));
    check("Esc and then Tab leaves the editor, the text untouched", leftEditor !== "keys" && srcSame, leftEditor);
    check("a menu of the bar from the keyboard: Enter opens on its first row, → opens a submenu, ← back, End, Esc to the trigger", menu[0] === "tb-m-file-item-new" && /^tb-m-file-item-new-item-/.test(menu[1]) && menu[2] === "tb-m-file-item-new" && menu[3] !== menu[2] && menu[4] === "tb-m-file-trigger", menu.join(","));
    const settingsOk = /^pn-set-/.test(inSettings) && dialog === "dialog:true:Settings" && afterSettings === "tb-rail-settings";
    const focusLog = settingsOk ? null : await page.evaluate(() => window.__focusLog);
    const settingsBar = settingsOk ? null : await toolbarA11y(page);
    check("Settings takes the keyboard as a named modal dialog and gives it back on Esc", settingsOk, JSON.stringify(settingsOk ? { inSettings, dialog, afterSettings } : { inSettings, dialog, afterSettings, railWalk, beforeEnter, focusLog, bar: settingsBar }));
    // the bar rebuilt between two frames (a list the page sends again after
    // a save: rooms, recent decks) keeps its controls in the mirror, and the
    // keyboard on the one it was on (they all left the mirror until the next
    // frame drew the bar, and the keyboard with them)
    await page.evaluate(() => window.__kb.focusRegion("rail"));
    for (let i = 0; i < 12 && (await act()) !== "tb-rail-settings"; i += 1) await page.keyboard.press("Tab");
    const rebuilt = await page.evaluate(() => {
      const a = window.__app;
      const on = (document.activeElement?.dataset?.a11yId) || "";
      // the same value again: a rebuild that changes nothing else
      a.setToolbarOptions("dark", "", a.toolbar.darkOn ? "1" : "");
      window.__kb.focusRegion("no-such-region");
      return { on, bar: window.__kb.focusables("bar").length, rail: window.__kb.focusables("rail").length, after: (document.activeElement?.dataset?.a11yId) || document.activeElement?.id || "" };
    });
    check("a bar rebuilt between frames keeps its controls in the mirror and the keyboard where it was", rebuilt.on === "tb-rail-settings" && rebuilt.bar > 0 && rebuilt.rail > 0 && rebuilt.after === "tb-rail-settings", JSON.stringify(rebuilt));
    await page.evaluate((s) => window.__app.setSource(s), src0);
  }

  // A slide for a screen reader: its headings, list, table and chart as what
  // they are, in the deck's language; and a comment added from the keyboard
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const act = () => page.evaluate(() => { const e = document.activeElement; return (e.dataset && e.dataset.a11yId) || e.id; });
    // the mirror follows the app on the page's next frame, and a frame
    // drawn in software can take longer than a fixed wait
    const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.evaluate(() => {
      const a = window.__app;
      a.showTab("md");
      a.setSource("---\nlang: fi\n---\n\n# Myynti\n\nKasvu jatkui.\n\n- yksi\n- kaksi\n\n| Nimi | Määrä |\n| --- | ---: |\n| omena | 3 |\n\n# Kaavio\n\n```vega-lite\n{\"title\": \"Kvartaalit\", \"data\": {\"values\": [{\"q\": \"Q1\", \"v\": 4}, {\"q\": \"Q2\", \"v\": 7}]}, \"mark\": \"bar\", \"encoding\": {\"x\": {\"field\": \"q\", \"type\": \"nominal\"}, \"y\": {\"field\": \"v\", \"type\": \"quantitative\"}}}\n```\n");
      a.selectSlide(0);
    });
    await page.waitForTimeout(400);
    await frames();
    const slide = await page.evaluate(() => {
      const st = document.querySelector('.evg-a11y [data-a11y-id="stage"]');
      const q = (sel) => [...st.querySelectorAll(sel)].map((e) => e.textContent.trim());
      return { lang: st.getAttribute("lang"), h: q("[role=heading]"), items: q("[role=listitem]"), heads: q("[role=columnheader]"), cells: q("[role=cell]"), h1: [...document.querySelectorAll('.evg-a11y [aria-level="1"]')].map((e) => e.textContent) };
    });
    await page.evaluate(() => window.__app.selectSlide(1));
    await page.waitForTimeout(400);
    await frames();
    const chart = await page.evaluate(() => {
      const t = document.querySelector('.evg-a11y [data-a11y-id="stage"] [role=table]');
      return t ? [t.getAttribute("aria-label"), [...t.querySelectorAll("[role=rowheader],[role=cell]")].map((e) => e.textContent).join(" ")] : null;
    });
    check("a slide for a screen reader: heading, list items, table cells, in the deck's language", slide.lang === "fi" && slide.h[0] === "Myynti" && slide.items.join("|") === "yksi|kaksi" && slide.heads.join("|") === "Nimi|Määrä" && slide.cells.join("|") === "omena|3" && slide.h1.length === 1, JSON.stringify(slide));
    check("a chart for a screen reader: its kind and title, its numbers as a table", !!chart && /Kvartaalit/.test(chart[0]) && chart[1] === "Q1 4 Q2 7", JSON.stringify(chart));
    // a comment from the keyboard: on the slide's first element, the keys in it
    await page.evaluate(() => { window.__app.selectSlide(0); window.__app.setReviewMode(true); });
    await page.waitForTimeout(400);
    await frames();
    const before = await page.evaluate(() => window.__app.reviewCount());
    await page.evaluate(() => document.querySelector('.evg-a11y [data-a11y-id="rv-add"]').focus());
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    await frames();
    const typing = [await act(), await page.evaluate(() => document.getElementById("keys").getAttribute("aria-label"))];
    await page.keyboard.type("Näppäimistöltä");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(400);
    await frames();
    const after = await page.evaluate(() => window.__app.reviewCount());
    const pins = await page.evaluate(() => [...document.querySelectorAll('.evg-a11y [data-a11y-id^="rv-pin-"]')].map((e) => e.getAttribute("aria-label") || e.textContent).join("|"));
    await page.evaluate(() => window.__app.setReviewMode(false));
    check("a comment from the keyboard: Add comment puts it on the slide and the keys in it", typing[0] === "keys" && typing[1] === "Comment" && after === before + 1 && /Näppäimistöltä/.test(pins), JSON.stringify({ typing, before, after, pins }));
    await page.evaluate((s) => window.__app.setSource(s), src0);
  }

  // A chart slider shows on the slide while it moves, and one undo takes the whole drag back
  {
    const lv = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      a.showTab("md");
      a.setSource("# D\n\n## O\n\n```vega-lite\n{\"data\": {\"values\": [{\"f\": \"A\", \"u\": 1}, {\"f\": \"B\", \"u\": 2}]}, \"mark\": \"bar\", \"width\": 640, \"encoding\": {\"x\": {\"field\": \"f\", \"type\": \"nominal\"}, \"y\": {\"field\": \"u\", \"type\": \"quantitative\"}}}\n```\n");
      const before = a.source();
      a.chart.tab = "kaavio";
      a.openChartEditor(4);
      a.chartJson();
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const w = () => { const m = /"width": ?(\d+)/.exec(a.source()); return m ? +m[1] : 0; };
      const sl = walk(a.chart.host.lastPage, "ce-width");
      // after the page's own clock (frame() sets it from performance.now()),
      // which an earlier drag left the chart's last live write at: a slow run
      // passes 500 s before it gets here
      let t = performance.now() / 1000 + 1;
      a.setUiTime(t);
      a.pointerDown(sl.calculatedX + sl.calculatedWidth * 0.5, sl.calculatedY + 8, false, 1);
      const seen = [];
      for (const f of [0.6, 0.7, 0.8]) { t += 0.1; a.setUiTime(t); a.pointerMove(sl.calculatedX + sl.calculatedWidth * f, sl.calculatedY + 8); seen.push(w()); }
      a.pointerUp();
      a.key("escape", false, false);
      a.undo();
      const undone = a.source() === before;
      a.setSource(src0);
      return { seen, undone };
    });
    check("a chart slider writes the fence while it moves; one undo takes the drag back", lv.seen[0] !== 640 && lv.seen[1] > lv.seen[0] && lv.seen[2] > lv.seen[1] && lv.undone, JSON.stringify(lv));
  }

  // A slide picked from the strip puts its heading about 15% from the editor's top
  {
    const hv = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      a.showTab("md");
      let md = "# Alku\n\n";
      for (let k = 1; k <= 8; k += 1) { md += "## Dia " + k + "\n\n"; for (let j = 0; j < 12; j += 1) md += "Rivi " + j + "\n\n"; }
      a.setSource(md);
      a.editor.layout.scrollLine = 0;
      const n = a.deck.slideCount();
      a.selectSlide(Math.floor(n / 2));
      const lay = a.editor.layout;
      const line = a.editor.sel.caret.line;
      const vis = lay.visibleLineCount();
      const at = (line - lay.scrollLine) / vis;
      const heading = a.editor.buf.lineAt(line);
      a.selectSlide(0);
      const top = lay.scrollLine;
      a.setSource(src0);
      return { at: Math.round(at * 100) / 100, heading, vis, top };
    });
    check("a slide picked from the strip has its heading near the editor's top, not its bottom", hv.at >= 0.1 && hv.at <= 0.2 && hv.top === 0, JSON.stringify(hv));
  }

  // Charts: roomier defaults, the theme's chart { } sizes, and one slide's own
  // (#anchor chart { }), named by its heading's anchor
  {
    const cc = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      const css0 = a.themeCss();
      const chart = "```vega-lite\n{\"title\": \"Otsikko\", \"data\": {\"values\": [{\"a\": \"x\", \"b\": 1}, {\"a\": \"y\", \"b\": 2}]}, \"mark\": \"bar\", \"encoding\": {\"x\": {\"field\": \"a\", \"type\": \"nominal\"}, \"y\": {\"field\": \"b\", \"type\": \"quantitative\"}}}\n```\n";
      a.setSource("# D\n\n## Mihin raha menee?\n\n" + chart + "\n## Toinen dia\n\n" + chart.replace("Otsikko", "Toinen"));
      // both drawn, also the one out of view (PresApp.settle draws only those in view)
      a.settleAll();
      // the drawn chart's height and its largest type (its title). A chart
      // that states no height is drawn the room's height whatever its title
      // takes, so a larger title shows in the type, not in a taller box.
      const biggest = (n) => { let m = (n.fontSize && typeof n.fontSize.pixels === "number") ? n.fontSize.pixels : 0; for (const c of n.children || []) m = Math.max(m, biggest(c)); return m; };
      const box = (i) => { const es = a.deck.md.edit.layout.embeds.entries; const want = i === 1 ? "Otsikko" : "Toinen"; const e = es.find((x) => x.source.includes(want)); return e ? { h: Math.round(e.height * 10) / 10, type: Math.round(biggest(e.root) * 10) / 10 } : { h: -1, type: -1 }; };
      const h1 = box(1), h2 = box(2);
      a.selectSlide(1);
      const help = JSON.parse(a.slideHelp()).find((f) => f.key === "chart");
      const sels = help ? help.rules.map((r) => r.sel) : [];
      a.setStyleSheet(css0 + "\n#mihin-raha-menee chart {\n  title-font-size: 44px;\n  title-gap: 40px;\n}\n");
      a.settleAll();
      const s1 = box(1), s2 = box(2);
      a.setStyleSheet(css0);
      a.setSource(src0);
      return { h1, h2, s1, s2, sels };
    });
    check("the help names the slide's own chart rule by its heading's anchor", cc.sels.includes("#mihin-raha-menee chart"), JSON.stringify(cc));
    check("#anchor chart { } sizes only that slide's chart", cc.s1.type >= 43.5 && cc.h1.type < 30 && cc.s2.type === cc.h2.type && cc.s2.h === cc.h2.h && cc.s1.h <= cc.h1.h + 1, JSON.stringify(cc));
  }

  // A smooth line is drawn curved, and its points can be dots
  {
    const sm = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      a.setSource("# D\n\n## O\n\n```vega-lite\n{\"data\": {\"values\": [{\"f\": \"A\", \"u\": 38}, {\"f\": \"B\", \"u\": 17}, {\"f\": \"C\", \"u\": 21}, {\"f\": \"D\", \"u\": 24}]}, \"mark\": \"line\", \"width\": 500, \"encoding\": {\"x\": {\"field\": \"f\", \"type\": \"nominal\"}, \"y\": {\"field\": \"u\", \"type\": \"quantitative\"}}}\n```\n");
      a.openChartEditor(4);
      a.chart.model.kind = 9;
      a.chart.model.points = true;
      a.chart.changed = true;
      a.writeChart();
      a.closeChart();
      const spec = a.source();
      a.selectSlide(1);
      const st = JSON.parse(a.stageJson());
      const most = Math.max(...st.list.cmds.filter((c) => c.k === 7).map((c) => (c.pts || []).length));
      const dots = st.list.cmds.filter((c) => c.k === 1 && c.r > 0 && c.w < 40).length;
      a.setSource(src0);
      return { monotone: /"interpolate": ?"monotone"/.test(spec), point: /"point": ?\{/.test(spec), most, dots };
    });
    check("a smooth line is drawn as a curve, with dots on its points when asked", sm.monotone && sm.point && sm.most > 20 && sm.dots >= 4, JSON.stringify(sm));
  }

  // A chart that reads a file: the page fetches it and the chart draws from it
  {
    const src0 = await page.evaluate(() => window.__app.source());
    await page.evaluate(() => window.__app.setSource("# D\n\n## Tiedosto\n\n```vega-lite\n{\"data\": {\"url\": \"data/check-sales.csv\"}, \"mark\": \"bar\", \"width\": 400, \"encoding\": {\"x\": {\"field\": \"month\", \"type\": \"nominal\", \"sort\": null}, \"y\": {\"field\": \"sales\", \"type\": \"quantitative\"}}}\n```\n"));
    await page.waitForFunction(() => window.__app.chartDataWanted() === "" , null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(400);
    const fd = await page.evaluate(() => {
      const a = window.__app;
      a.selectSlide(1);
      const st = JSON.parse(a.stageJson());
      const bars = st.list.cmds.filter((c) => c.k === 0 && c.w > 20 && c.h > 20 && c.w < 200).length;
      return { wanted: a.chartDataWanted(), bars, duration: a.deck.slideAt(1).duration };
    });
    await page.evaluate((s) => window.__app.setSource(s), src0);
    check("a chart's url data is fetched and drawn, the slide timed", fd.wanted === "" && fd.bars >= 3 && fd.duration > 0, JSON.stringify(fd));
  }

  // Live data: a Google Sheet (its CSV, as gviz serves it) is fetched when the
  // deck opens, and again on R while presenting.
  {
    const src0 = await page.evaluate(() => window.__app.source());
    let rows = [["Jan", 120], ["Feb", 95.5], ["Mar", 140]];
    const asked = [];
    const route = (r) => {
      asked.push(r.request().url());
      r.fulfill({ status: 200, contentType: "text/csv", headers: { "access-control-allow-origin": "*" }, body: "\"month\",\"km\"\n" + rows.map(([m, k]) => `"${m}","${k}"`).join("\n") + "\n" });
    };
    await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    const barsNow = () => page.evaluate(() => {
      const a = window.__app;
      a.selectSlide(1);
      const st = JSON.parse(a.stageJson());
      return st.list.cmds.filter((c) => c.k === 0 && c.w > 20 && c.h > 20 && c.w < 200).length;
    });
    await page.evaluate(() => window.__app.setSource("# D\n\n## Km\n\n```vega-lite\n{\"data\": {\"source\": \"google-sheets\", \"id\": \"SHEET1\", \"range\": \"Monthly!A:B\"}, \"mark\": \"bar\", \"width\": 400, \"encoding\": {\"x\": {\"field\": \"month\", \"type\": \"nominal\", \"sort\": null}, \"y\": {\"field\": \"km\", \"type\": \"quantitative\"}}}\n```\n"));
    await page.waitForFunction(() => window.__app.chartDataWanted() === "", null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(400);
    const first = await barsNow();
    // while presenting the columns are still rising: count the rows the deck holds
    const rowsHeld = () => page.evaluate(() => {
      const d = window.__app.deck;
      const i = d.dataUrls.findIndex((u) => /SHEET1/.test(u));
      return i < 0 ? -1 : d.dataTexts[i].trim().split("\n").length - 1;
    });
    rows = [...rows, ["Apr", 80], ["May", 160]];
    await page.evaluate(() => window.__app.selectSlide(1));
    await page.keyboard.press("Shift+F5");
    await page.waitForTimeout(500);
    const onPresent = await rowsHeld();
    rows = [...rows, ["Jun", 60]];
    await page.keyboard.press("r");
    await page.waitForTimeout(500);
    const onR = await rowsHeld();
    await page.evaluate(() => window.__app.endPresent());
    await page.waitForTimeout(200);
    const after = await barsNow();
    await page.context().unroute(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    await page.evaluate((s) => window.__app.setSource(s), src0);
    const url = asked[0] || "";
    check("a Google Sheet is read as its CSV (tab and range from the fence)", url === "https://docs.google.com/spreadsheets/d/SHEET1/gviz/tq?tqx=out:csv&headers=1&sheet=Monthly&range=A%3AB", url);
    check("live data: drawn on open, fetched again on presenting and on R", first === 3 && onPresent === 5 && onR === 6 && after === 6, JSON.stringify({ first, onPresent, onR, after, asked: asked.length }));
  }
  // A private sheet: the address answers with Google's sign-in page, the
  // signed-in owner's Sheets API read (stubbed here) gives the rows, and a
  // copy is kept with the deck for readers who cannot read the sheet
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const route = (r) => r.fulfill({ status: 200, contentType: "text/html", headers: { "access-control-allow-origin": "*" }, body: "<!doctype html><title>Sign in</title>" });
    await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    const res = await page.evaluate(async () => {
      const s = window.sliqtly;
      const was = { user: s.user, readSheet: s.readSheet };
      const asked = [];
      s.user = () => ({ uid: "u1", email: "u@example.com" });
      s.readSheet = async (url, ask) => { asked.push([url, ask]); return "Kk,Km\nTammi,10\nHelmi,20\nMaalis,30\nHuhti,40\n"; };
      const a = window.__app;
      a.setSource("# D\n\n## Km\n\n```vega-lite\n{\"data\": {\"url\": \"https://docs.google.com/spreadsheets/d/PRIV1/edit#gid=0\"}, \"mark\": \"bar\", \"width\": 400, \"encoding\": {\"x\": {\"field\": \"Kk\", \"type\": \"nominal\", \"sort\": null}, \"y\": {\"field\": \"Km\", \"type\": \"quantitative\"}}}\n```\n");
      for (let i = 0; i < 40 && a.chartDataWanted() !== ""; i += 1) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 400));
      a.selectSlide(1);
      const st = JSON.parse(a.stageJson());
      const bars = st.list.cmds.filter((c) => c.k === 0 && c.w > 20 && c.h > 20 && c.w < 300).length;
      const copy = await window.__liveCopy("https://docs.google.com/spreadsheets/d/PRIV1/gviz/tq?tqx=out:csv&headers=1&gid=0");
      s.user = was.user;
      s.readSheet = was.readSheet;
      return { bars, asked, copy: (copy || "").split("\n").length };
    });
    await page.context().unroute(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    await page.evaluate((s) => window.__app.setSource(s), src0);
    check("a private sheet is read as its signed-in owner, without a popup on open", res.bars === 4 && res.asked.length === 1 && res.asked[0][1] === false && /PRIV1\/gviz/.test(res.asked[0][0]), JSON.stringify(res));
    check("…and a copy is kept with the deck for its readers", res.copy === 6, JSON.stringify(res));
  }

  // Files: the copy kept of a linked sheet is named after the sheet and its
  // tab, shown as linked data, and Unlink makes the chart read it as a file
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const route = (r) => r.fulfill({ status: 200, contentType: "text/html", headers: { "access-control-allow-origin": "*" }, body: "<!doctype html><title>Sign in</title>" });
    await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    await page.evaluate(async () => {
      const s = window.sliqtly;
      window.__was = { user: s.user, readSheet: s.readSheet, sheetName: s.sheetName };
      s.user = () => ({ uid: "u1", email: "u@example.com" });
      s.readSheet = async () => "Kk,Km\nTammi,10\nHelmi,20\n";
      s.sheetName = () => ({ title: "Budjetti", tab: "Syyskuu" });
      const a = window.__app;
      a.setSource("# D\n\n## Km\n\n```vega-lite\n{\"data\": {\"url\": \"https://docs.google.com/spreadsheets/d/PRIV3/edit#gid=0\"}, \"mark\": \"bar\", \"width\": 400, \"encoding\": {\"x\": {\"field\": \"Kk\", \"type\": \"nominal\"}, \"y\": {\"field\": \"Km\", \"type\": \"quantitative\"}}}\n```\n");
      for (let i = 0; i < 40 && a.chartDataWanted() !== ""; i += 1) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 400));
      a.showTab("files");
    });
    await page.waitForFunction(() => window.__app.panels.filesJson.includes("Budjetti"), null, { timeout: 8000 }).catch(() => {});
    const row = await page.evaluate(() => {
      try { return JSON.parse(window.__app.panels.filesJson).files.find((f) => f.path.startsWith("data/live/")) || null; } catch (_) { return null; }
    });
    const res = await page.evaluate(async (path) => {
      if (path) await window.__fileRequest("unlink:" + path);
      const a = window.__app;
      // the file is read on a frame, which a slow run takes seconds for
      const barsNow = () => {
        a.selectSlide(1);
        const st = JSON.parse(a.stageJson());
        return st.list.cmds.filter((c) => c.k === 0 && c.w > 20 && c.h > 20 && c.w < 300).length;
      };
      let bars = 0;
      for (let i = 0; i < 40 && bars !== 2; i += 1) {
        await new Promise((r) => setTimeout(r, 400));
        bars = barsNow();
      }
      const files = await window.__docFiles();
      const md = a.source();
      Object.assign(window.sliqtly, window.__was);
      a.showTab("md");
      return { file: files.includes("data/Budjetti-Syyskuu.csv"), copy: files.includes(path), md: /"url": ?"data\/Budjetti-Syyskuu\.csv"/.test(md), bars };
    }, row && row.path);
    await page.context().unroute(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    await page.evaluate((s) => window.__app.setSource(s), src0);
    check("Files: a linked sheet's copy is named after the sheet and tab, with its source", !!row && row.kind === "live" && row.title === "Budjetti · Syyskuu" && row.tag === "SHEET" && /PRIV3/.test(row.source) && /Google Sheets · /.test(row.note), JSON.stringify(row));
    check("…and Unlink makes the chart read it as an ordinary data file", res.file && !res.copy && res.md && res.bars === 2, JSON.stringify(res));
  }

  // A private sheet pasted where the browser blocks Google's window (the
  // press spent on the fetch): a card asks for one more press, which opens it
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const route = (r) => r.fulfill({ status: 200, contentType: "text/html", headers: { "access-control-allow-origin": "*" }, body: "<!doctype html><title>Sign in</title>" });
    await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    await page.evaluate(() => {
      const s = window.sliqtly;
      window.__was = { user: s.user, readSheet: s.readSheet, askSheets: s.askSheets };
      let tok = null;
      s.user = () => ({ uid: "u1", email: "u@example.com" });
      let asks = 0;
      // the first window (from the confirm card's press) blocked, the second opens
      s.askSheets = async () => {
        asks += 1;
        if (asks === 1) throw Object.assign(new Error("blocked"), { code: "auth/popup-blocked" });
        tok = "tok";
        return tok;
      };
      s.readSheet = async () => {
        if (!tok) throw Object.assign(new Error("blocked"), { code: "auth/popup-blocked" });
        return "Kk,Km\nTammi,10\nHelmi,20\n";
      };
      const a = window.__app;
      a.setSource("# D\n\n## Km\n\n");
      a.showTab("md");
      a.editor.moveCaret(4, 0, false);
      const keys = document.getElementById("keys");
      keys.focus();
      const dt = new DataTransfer();
      dt.setData("text/plain", "https://docs.google.com/spreadsheets/d/PRIV2/edit#gid=0");
      keys.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    const asked = await page.waitForSelector("#gLink button.primary", { timeout: 5000 }).then(() => true).catch(() => false);
    if (asked) await page.click("#gLink button.primary");
    const card = await page.waitForSelector("#gTap button.primary", { timeout: 5000 }).then(() => true).catch(() => false);
    if (card) await page.click("#gTap button.primary");
    await page.waitForFunction(() => window.__app.shareIsOpen(), null, { timeout: 5000 }).catch(() => {});
    const after = await page.evaluate(() => {
      const a = window.__app;
      const r = { open: a.shareIsOpen(), live: !!(a.panels.imp && a.panels.imp.live), rows: a.panels.imp ? a.panels.imp.rows : -1, card: !!document.getElementById("gTap") };
      if (a.shareIsOpen()) a.closeShare();
      Object.assign(window.sliqtly, window.__was);
      return r;
    });
    await page.context().unroute(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    await page.evaluate((s) => window.__app.setSource(s), src0);
    check("a blocked Google window: a card asks for a press, then the sheet is linked", asked && card && after.open && after.live && after.rows === 2 && !after.card, JSON.stringify({ asked, card, ...after }));
  }

  // A sheet link pasted into the editor: "Link live data", then a chart and a
  // table that read the sheet live
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const route = (r) => r.fulfill({ status: 200, contentType: "text/csv", headers: { "access-control-allow-origin": "*" }, body: '"Kuukausi","Km"\n"Tammi","120"\n"Helmi","95"\n"Tammi","30"\n"Maalis","140"\n' });
    await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    const link = "https://docs.google.com/spreadsheets/d/SHEET2/edit?gid=0#gid=0";
    const res = await page.evaluate(async (link) => {
      const a = window.__app;
      a.setSource("# D\n\n## Km\n\n");
      a.showTab("md");
      a.editor.moveCaret(4, 0, false);
      const keys = document.getElementById("keys");
      keys.focus();
      const dt = new DataTransfer();
      dt.setData("text/plain", link);
      keys.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      // first asked whether the sheet is linked to the document
      let card = null;
      for (let i = 0; i < 50 && !(card = document.querySelector("#gLink button.primary")); i += 1) await new Promise((r) => setTimeout(r, 100));
      const asked = !!card && !a.shareIsOpen() && !a.source().includes("docs.google.com");
      if (card) card.click();
      for (let i = 0; i < 50 && !a.shareIsOpen(); i += 1) await new Promise((r) => setTimeout(r, 100));
      const imp = a.panels.imp;
      const dialog = { asked, open: a.shareIsOpen(), live: imp && imp.live, rows: imp && imp.rows, pasted: a.source().includes("docs.google.com") };
      a.panels.requests.push("data:chart");
      a.takePanels();
      window.__handleRequests && window.__handleRequests();
      if (a.chartIsOpen()) a.closeChart();
      await new Promise((r) => setTimeout(r, 600));
      const src = a.source();
      a.selectSlide(1);
      const st = JSON.parse(a.stageJson());
      const bars = st.list.cmds.filter((c) => c.k === 0 && c.w > 20 && c.h > 20 && c.w < 300).length;
      return { dialog, fence: /"url": ?"https:\/\/docs\.google\.com\/spreadsheets\/d\/SHEET2\/edit/.test(src) && /"fold"/.test(src) && !/"values"/.test(src), bars, kept: src.length };
    }, link);
    await page.context().unroute(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    await page.evaluate((s) => window.__app.setSource(s), src0);
    check("a pasted sheet link asks first, then opens Link live data before anything is pasted", res.dialog.asked && res.dialog.open && res.dialog.live && res.dialog.rows === 4 && !res.dialog.pasted, JSON.stringify(res.dialog));
    check("…and makes a chart that reads the sheet (no copied values), drawn", res.fence && res.bars === 3, JSON.stringify(res));
  }
  // …or a table that reads the sheet live, paged on its slide
  {
    const src0 = await page.evaluate(() => window.__app.source());
    let body = '"Kuukausi","Km"\n' + Array.from({ length: 12 }, (_, i) => `"K${i}","${100 + i}"`).join("\n") + "\n";
    const route = (r) => r.fulfill({ status: 200, contentType: "text/csv", headers: { "access-control-allow-origin": "*" }, body });
    await page.context().route(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    const link = "https://docs.google.com/spreadsheets/d/SHEET3/edit?gid=0#gid=0";
    const texts = () => page.evaluate(() => { const a = window.__app; const u = a.deck.tables[0]; if (!u) return null; a.selectSlide(u.slide); return { pages: u.pages(), t: JSON.parse(a.stageJson()).list.cmds.filter((c) => c.k === 3).map((c) => c.text) }; });
    const made = await page.evaluate(async (link) => {
      const a = window.__app;
      a.setSource("# D\n\n## Km\n\n");
      a.showTab("md");
      a.editor.moveCaret(4, 0, false);
      const keys = document.getElementById("keys");
      keys.focus();
      const dt = new DataTransfer();
      dt.setData("text/plain", link);
      keys.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      let card = null;
      for (let i = 0; i < 50 && !(card = document.querySelector("#gLink button.primary")); i += 1) await new Promise((r) => setTimeout(r, 100));
      if (card) card.click();
      for (let i = 0; i < 50 && !(a.shareIsOpen() && a.panels.imp && a.panels.imp.rows === 12); i += 1) await new Promise((r) => setTimeout(r, 100));
      a.panels.requests.push("data:table");
      a.takePanels();
      window.__handleRequests && window.__handleRequests();
      await new Promise((r) => setTimeout(r, 800));
      return a.source();
    }, link);
    const first = await texts();
    // the sheet changes: R reads it again and the table follows
    body = '"Kuukausi","Km"\n"Uusi","7"\n';
    await page.evaluate(() => document.getElementById("vData").click());
    let second = null;
    for (let i = 0; i < 30; i++) { await page.waitForTimeout(100); second = await texts(); if (second && second.t.includes("Uusi")) break; }
    await page.context().unroute(/^https:\/\/docs\.google\.com\/spreadsheets\//, route);
    await page.evaluate((s) => window.__app.setSource(s), src0);
    const res = { fence: /```table\nhttps:\/\/docs\.google\.com\/spreadsheets\/d\/SHEET3/.test(made), copied: /data\/[^\n]*\.csv/.test(made.split("```table")[1] || ""), first: first && { pages: first.pages, k0: first.t.includes("K0"), k11: first.t.includes("K11") }, refreshed: !!second && second.t.includes("Uusi") };
    check("…or makes a table that reads the sheet live, paged on its slide", res.fence && !res.copied && res.first && res.first.pages === 2 && res.first.k0 && !res.first.k11, JSON.stringify(res));
    check("…and a re-read sheet redraws the table", res.refreshed, JSON.stringify(res));
  }
  // …and "Paste as text" on that question only pastes the link
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const res = await page.evaluate(async () => {
      const a = window.__app;
      a.setSource("# D\n\n## Km\n\n");
      a.showTab("md");
      a.editor.moveCaret(4, 0, false);
      const keys = document.getElementById("keys");
      keys.focus();
      const dt = new DataTransfer();
      if (a.shareIsOpen()) a.closeShare?.();
      const before = a.shareIsOpen();
      dt.setData("text/plain", "https://docs.google.com/spreadsheets/d/SHEET3/edit");
      keys.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      let no = null;
      for (let i = 0; i < 50 && !(no = document.querySelector("#gLink button:not(.primary)")); i += 1) await new Promise((r) => setTimeout(r, 100));
      if (no) no.click();
      await new Promise((r) => setTimeout(r, 300));
      return { card: !!no, pasted: a.source().includes("spreadsheets/d/SHEET3/edit"), dialog: a.shareIsOpen() && !before, gone: !document.getElementById("gLink") };
    });
    await page.evaluate((s) => window.__app.setSource(s), src0);
    check("…and Paste as text on that question pastes the link only", res.card && res.pasted && !res.dialog && res.gone, JSON.stringify(res));
  }


  // The document's own files (web/vfs.js): a changed deck is kept in the
  // browser, files added in the files tab go with it, a chart can live in a
  // file, an edited data file redraws the charts, and a reload opens the deck
  // worked on last.
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const idbDocs = () => page.evaluate(() => new Promise((res) => {
      const r = indexedDB.open("evg-presentation");
      r.onsuccess = () => { const q = r.result.transaction("docs").objectStore("docs").getAll(); q.onsuccess = () => res(q.result); };
      r.onerror = () => res([]);
    }));
    await page.waitForTimeout(1800);
    const kept = (await idbDocs()).length;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "evgp-"));
    fs.writeFileSync(path.join(dir, "vfs-sales.csv"), "kk,euroa\ntammi,120\nhelmi,180\nmaalis,90\n");
    fs.writeFileSync(path.join(dir, "vfs-chart.json"), JSON.stringify({ $schema: "https://vega.github.io/schema/vega-lite/v6.json", width: 300, data: { url: "data/vfs-sales.csv" }, mark: "bar", encoding: { x: { field: "kk", type: "nominal", sort: null }, y: { field: "euroa", type: "quantitative" } } }));
    await page.evaluate(() => window.__app.showTab("files"));
    await page.setInputFiles("#fileadd", [path.join(dir, "vfs-sales.csv"), path.join(dir, "vfs-chart.json")]);
    await page.waitForFunction(() => window.__app.panels.filesJson.includes("charts/vfs-chart.json"), null, { timeout: 8000 }).catch(() => {});
    const listed = await page.evaluate(() => window.__app.panels.filesJson);
    await shot("vfs-files.png");
    await page.evaluate(() => { window.__app.showTab("md"); window.__app.setSource("# V\n\n## Tiedostosta\n\n```vega-lite\ncharts/vfs-chart.json\n```\n"); });
    await page.waitForTimeout(800);
    const barsOf = () => page.evaluate(() => {
      const a = window.__app;
      a.selectSlide(1);
      const st = JSON.parse(a.stageJson());
      return st.list.cmds.filter((c) => c.k === 0 && c.w > 10 && c.h > 10 && c.w < 200).map((c) => Math.round(c.h));
    });
    const bars1 = await barsOf();
    // the data file edited in the files tab: the chart follows
    // Open on a CSV: the spreadsheet editor (EVGSheets), its rows in the cells
    await page.evaluate(() => {
      const ls = window.__liveSheets;
      const was = ls.openDialog;
      ls.openDialog = (o) => { window.__sheetAsked = { name: o.name, csv: o.csv }; ls.openDialog = was; return was(o); };
      const a = window.__app;
      a.panels.requests.push("files:open:data/vfs-sales.csv");
      a.takePanels();
    });
    await page.waitForFunction(() => !!document.querySelector(".sheet-dialog canvas") || window.__app.openFilePath() === "data/vfs-sales.csv", null, { timeout: 30000 }).catch(() => {});
    const csvOpen = await page.evaluate(() => ({ asked: window.__sheetAsked || null, dialog: !!document.querySelector(".sheet-dialog canvas"), name: document.querySelector(".sheet-dialog-bar strong")?.textContent || "", asText: window.__app.openFilePath() === "data/vfs-sales.csv" }));
    await page.evaluate(() => [...document.querySelectorAll(".sheet-dialog-bar button")].find((b) => !b.classList.contains("primary"))?.click());
    await page.waitForTimeout(300);
    // without EVGSheets (no copy beside the page, its site out of reach) the
    // text editor is the fallback. Which one this page has is asked of the
    // page itself: with no copy beside it, it loads EVGSheets from its site
    // (build.mjs, "evgsheets.base"), which one machine's network reaches
    // (GitHub's runners) and another's does not.
    const sheetsLocal = fs.existsSync(path.join(distDir, "sheets", "evgsheets.mjs"));
    const sheetsBase = sheetsLocal ? "./sheets/" : (JSON.parse(fs.readFileSync(path.join(root, "presentation.config.json"), "utf8")).evgsheets?.base || "https://terotests.github.io/EVGSheets/");
    const sheetsHere = await page.evaluate((u) => import(new URL(u, location.href).href).then(() => true, () => false), sheetsBase + "evgsheets.mjs");
    const asked = csvOpen.asked && csvOpen.asked.name === "vfs-sales.csv" && /^kk,euroa/i.test(csvOpen.asked.csv || "");
    check("Open on a CSV file: the spreadsheet editor, not the text" + (sheetsHere ? "" : " (EVGSheets unreachable: asked, then the text)"),
      asked && (sheetsHere ? csvOpen.dialog && csvOpen.name === "vfs-sales.csv" && !csvOpen.asText : csvOpen.asText), JSON.stringify(csvOpen).slice(0, 200));
    // the text editor still edits a data file (JSON, or a CSV without EVGSheets)
    await page.evaluate(() => { const a = window.__app; a.showTab("files"); a.openFile("data/vfs-sales.csv", "kk,euroa\n"); });
    await page.waitForFunction(() => window.__app.openFilePath() === "data/vfs-sales.csv", null, { timeout: 5000 }).catch(() => {});
    await page.evaluate(() => { const a = window.__app; a.fileEditor.init("kk,euroa\ntammi,120\nhelmi,180\nmaalis,90\nhuhti,300\n"); a.syncEditor(); });
    // the file is kept and read back over a few frames, which a slow run takes seconds for
    let bars2 = [];
    for (let i = 0; i < 30 && bars2.length !== 4; i += 1) {
      await page.waitForTimeout(500);
      bars2 = await barsOf();
    }
    // the chart editor on a fence that names a file: it opens on the file's
    // spec, and its changes go into the file, not into the fence
    const viaFile = await page.evaluate(() => {
      const a = window.__app;
      a.showTab("md");
      const lines = a.source().split("\n");
      const at = lines.findIndex((l) => l.startsWith("```vega-lite"));
      const opened = a.openChartEditor(at);
      const look = a.chart.model.lookOnly;
      a.chart.model.title = "Myynti tiedostosta";
      a.chart.changed = true;
      a.closeChart();
      return { opened, look, fence: a.source().includes("charts/vfs-chart.json"), file: a.chartFileBody() };
    });
    await page.waitForTimeout(1800);
    // a reload with no sample asked for opens this deck again, files and all
    await page.goto(url);
    await page.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await page.waitForTimeout(1500);
    const back = await page.evaluate(() => window.__app.source());
    const fileBack = await page.evaluate(() => window.__app.deck.dataTexts.join("\n"));
    const bars3 = await barsOf();
    check("a changed deck is kept in the browser", kept >= 1, String(kept));
    check("files added in the files tab are listed in their folders", listed.includes("data/vfs-sales.csv") && listed.includes("charts/vfs-chart.json"), listed.slice(0, 200));
    check("a chart kept in a file draws from the document's data", bars1.length === 3, JSON.stringify(bars1));
    check("an edited data file redraws the chart", bars2.length === 4, JSON.stringify(bars2));
    check("the chart editor edits a chart kept in a file, in the file", viaFile.opened && viaFile.fence && viaFile.file.includes("Myynti tiedostosta") && fileBack.includes("Myynti tiedostosta"), JSON.stringify(viaFile).slice(0, 160));
    check("a reload opens the deck worked on last, with its files", back.includes("charts/vfs-chart.json") && bars3.length === 4, JSON.stringify(bars3));
    await page.goto(url + "?sample=esittely");
    await page.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await page.waitForTimeout(500);
    await page.evaluate((s) => window.__app.setSource(s), src0);
  }

  // Pictures: a size and a place from the attribute line, fitted into the
  // slide; the picture window rewrites that line and can make the picture a
  // slide's background; a header and a footer on every slide.
  {
    const src0 = await page.evaluate(() => window.__app.source());
    const png = (w, h) => {
      const crc = (buf) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
      const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
      const raw = Buffer.alloc((w * 3 + 1) * h); for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = 250; raw[o + 1] = 120 + y; raw[o + 2] = 60; }
      return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "evgp-img-"));
    fs.writeFileSync(path.join(dir, "check-pic.png"), png(300, 200));
    await page.setInputFiles("#fileadd", [path.join(dir, "check-pic.png")]);
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      const a = window.__app;
      a.showTab("md");
      a.setSource("---\nheader: ACME Oy\nfooter: {page} / {pages}\n---\n\n# K\n\n## Kuva\n\n![kuva](media/check-pic.png)\n{width=30% align=right}\n\n## Toinen\n\nTekstiä.\n");
    });
    await page.waitForTimeout(600);
    const pic = await page.evaluate(() => {
      const a = window.__app;
      a.selectSlide(1);
      const st = JSON.parse(a.stageJson());
      const img = st.list.cmds.find((c) => c.k === 2 && /check-pic/.test(c.src || ""));
      const texts = st.list.cmds.filter((c) => c.k === 3).map((c) => c.text || "");
      return { img: img ? [Math.round(img.x), Math.round(img.w), Math.round(img.h)] : null, header: texts.includes("ACME Oy"), footer: texts.includes("2 / 3"), w: a.deck.pageW };
    });
    // the picture window: the place, then the slide's background
    const ed = await page.evaluate(() => {
      const a = window.__app;
      const lines = a.source().split("\n");
      const at = lines.findIndex((l) => l.startsWith("![kuva]"));
      const opened = a.openImageEditor(at);
      a.chart.img.align = "center";
      a.chart.img.width = "50%";
      a.chart.changed = true;
      a.closeChart();
      const after = a.source().split("\n")[at + 1];
      a.openImageEditor(at);
      a.chart.wantsBg = "slide";
      a.chart.wantsClose = true;
      a.afterChart();
      const src = a.source();
      a.selectSlide(1);
      const st = JSON.parse(a.stageJson());
      const bg = st.list.cmds.find((c) => c.k === 2 && /check-pic/.test(c.src || "") && c.w >= a.deck.pageW - 1);
      return { opened, after, heading: src.includes("## Kuva {bg=media/check-pic.png}"), gone: !src.includes("![kuva]"), bg: !!bg };
    });
    await page.evaluate((s) => window.__app.setSource(s), src0);
    check("a picture's width and place come from its attribute line", pic.img && Math.abs(pic.img[1] - (pic.w - 2 * 54) * 0.3) < 40 && pic.img[0] > pic.w * 0.5, JSON.stringify(pic));
    check("a header and a footer are on every slide, the page numbers filled in", pic.header && pic.footer, JSON.stringify(pic));
    check("the picture window rewrites the attribute line", ed.opened && ed.after === "{width=50% align=center}", JSON.stringify(ed));
    check("…and makes the picture the slide's background, covering it", ed.heading && ed.gone && ed.bg, JSON.stringify(ed));
  }

  // The help panel: only what the slide has, and a property opened in the theme
  const help = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    const css0 = a.themeCss();
    a.setSource("# M\n\n## Muotoilu\n\n- <mark>tärkeä</mark> ja <kbd>Ctrl</kbd>\n\n## Kaava\n\nPinta-ala $A = \\pi r^2$\n");
    a.selectSlide(1);
    const first = JSON.parse(a.slideHelp()).map((f) => f.key);
    a.selectSlide(2);
    const second = JSON.parse(a.slideHelp()).map((f) => f.key);
    a.helpEdit("mark", "background-color", "#ffe766");
    const tab = a.editorTab();
    const hint = JSON.parse(a.hintAtCaret() || "null");
    const added = /mark \{\s*background-color: #ffe766;\s*\}/.test(a.themeCss());
    a.setStyleSheet(css0);
    a.setSource(src0);
    return { first, second, tab, hint: hint && hint.name, added };
  });
  check("help lists the slide's highlight and key, not formulas", help.first.includes("mark") && help.first.includes("kbd") && help.first.includes("list") && !help.first.includes("math"), help.first.join(","));
  check("…and formulas only where there is one", help.second.includes("math") && !help.second.includes("mark"), help.second.join(","));
  check("a property from the help opens in the theme with its popover", help.added && help.tab === "css" && help.hint === "background-color", JSON.stringify(help));

  // Hints: what a value is and what it can be, and a choice written back
  const hints = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    a.showTab("md");
    a.setSource("---\ntransition: fade\n---\n\n# Otsikko {fx=starfield fx-density=1.2}\n\nTeksti\n{.lead}\n");
    const at = (line, word, off) => {
      const text = a.source().split("\n")[line];
      a.editor.moveCaret(line, text.indexOf(word) + (off || 1), false);
      const j = a.hintAtCaret();
      return j ? JSON.parse(j) : null;
    };
    const out = {};
    const fx = at(4, "starfield");
    out.fx = fx && fx.kind === "enum" && fx.options.includes("smoke") && fx.adds.some((x) => x.startsWith("fx-hue="));
    a.replaceRange(4, fx.start, fx.end, "smoke");
    out.picked = a.source().split("\n")[4].includes("{fx=smoke fx-density=1.2}");
    const dens = at(4, "1.2");
    out.density = dens && dens.kind === "number" && dens.max > 1.2;
    a.replaceRange(4, dens.wholeStart, dens.wholeEnd, "");
    out.removed = a.source().split("\n")[4].endsWith("{fx=smoke}");
    const front = at(1, "fade");
    out.front = front && front.kind === "enum" && front.options.includes("zoom");
    const cls = at(7, "lead");
    out.cls = cls && cls.kind === "class";
    out.plain = at(6, "Teksti") === null;
    a.setSource(src0);
    a.showTab("css");
    const lines = a.themeCss().split("\n");
    const find = (re) => lines.findIndex((l) => re.test(l));
    const hint = (re, off) => {
      const li = find(re);
      a.editor.moveCaret(li, lines[li].indexOf(":") + (off || 3), false);
      const j = a.hintAtCaret();
      return j ? JSON.parse(j) : null;
    };
    out.color = (hint(/^\s*accent-color:/) || {}).kind === "color";
    out.number = (hint(/^\s*font-size:/) || {}).unit === "pt";
    out.font = ((hint(/^\s*font-family:/) || {}).options || []).includes("Noto Sans");
    out.pretty = lines.some((l) => /^\s+chart-style: \w+;$/.test(l));
    a.showTab("md");
    return out;
  });
  check("an effect's hint lists the others and its parameters", hints.fx, JSON.stringify(hints));
  check("a choice is written into the text", hints.picked && hints.removed, JSON.stringify(hints));
  check("a parameter is a number with a range", hints.density, JSON.stringify(hints));
  check("front matter and classes have hints; plain text none", hints.front && hints.cls && hints.plain, JSON.stringify(hints));
  check("the theme's colours, sizes and faces have hints", hints.color && hints.number && hints.font, JSON.stringify(hints));
  check("the theme CSS is one declaration per line", hints.pretty, JSON.stringify(hints));

  // An emoji is measured as wide as the browser draws it, so the caret after
  // one is at the end of the text and the space after one on a slide is
  // there. ♨️ and 🍽️ carry U+FE0F, 👨‍👩‍👧 is joined, 🇫🇮 a pair, 1️⃣ a keycap:
  // each is ONE picture the text faces know nothing about.
  const emoji = await page.evaluate(() => {
    const a = window.__app;
    const c = document.createElement("canvas").getContext("2d");
    c.font = "13px 'Open Sans'";
    const lines = ["## ✨ Key Features 📈 {fx=a}", "- ♨️ **Saunaan** – 🍽️ x", "👨‍👩‍👧 🇫🇮 1️⃣ 👍🏽 ok"];
    return lines.map((s) => ({ s, ours: a.tr.measureWidth(s, 13), slide: a.measurer.measureTextWidth(s, "Open Sans", 13), browser: c.measureText(s).width }));
  });
  check("a line with emoji is measured as the browser draws it", emoji.every((e) => Math.abs(e.ours - e.browser) < 1.5), JSON.stringify(emoji));
  check("…and so is the same line on a slide", emoji.every((e) => Math.abs(e.slide - e.browser) < 1.5), JSON.stringify(emoji));

  // The caret steps over a whole emoji, never between ♨ and its U+FE0F
  const caret = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    a.setSource("a♨️b👨‍👩‍👧c");
    a.setFocus("editor");
    a.editor.moveCaret(0, 1, false);
    a.key("right", false, false);
    const afterHot = a.editor.sel.caret.col;
    a.key("right", false, false);
    a.key("right", false, false);
    const afterFam = a.editor.sel.caret.col;
    a.editor.moveCaret(0, 2, false);
    const snapped = a.editor.sel.caret.col;
    a.setSource(src0);
    return { afterHot, afterFam, snapped };
  });
  check("the caret steps over an emoji as one character", caret.afterHot === 3 && caret.afterFam === 12 && caret.snapped === 1, JSON.stringify(caret));

  // The editor never sits scrolled sideways past every line on screen, and a
  // sideways swipe scrolls it sideways
  const hs = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    const lines = ["# Pitkä rivi", "x".repeat(400)];
    for (let i = 0; i < 80; i += 1) lines.push("lyhyt " + i);
    a.setSource(lines.join("\n"));
    a.showTab("md");
    a.setFocus("editor");
    a.key("pageUp", false, true);
    a.key("down", false, false);
    a.key("end", false, false);
    const lay = () => a.editor.layout.scrollX;
    const out = { atEnd: lay() };
    a.key("down", false, false);
    out.shortLine = lay();
    a.key("up", false, false);
    a.key("end", false, false);
    const r = a.edRect;
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    a.wheelXY(cx, cy, 0, 400);
    out.scrolledDown = lay();
    a.wheelXY(cx, cy, 0, -2000);
    a.wheelXY(cx, cy, 300, 0);
    out.swipe = lay();
    a.wheelXY(cx, cy, -5000, 0);
    out.swipeBack = lay();
    a.setSource(src0);
    return out;
  });
  check("the view follows the caret to the end of a long line", hs.atEnd > 0, JSON.stringify(hs));
  check("…and comes back when the caret moves to a short line", hs.shortLine === 0, JSON.stringify(hs));
  check("scrolled down among short lines the view is not left empty", hs.scrolledDown === 0, JSON.stringify(hs));
  check("a sideways swipe scrolls the editor sideways, both ways", hs.swipe > 0 && hs.swipeBack === 0, JSON.stringify(hs));

  const exp = await page.evaluate(() => {
    const a = window.__app;
    a.setSource(a.source());
    const toB64 = (buf) => {
      const u = new Uint8Array(buf);
      let s = "";
      for (let i = 0; i < u.length; i += 1) s += String.fromCharCode(u[i]);
      return btoa(s);
    };
    return { pdf: toB64(a.pdf()), pptx: toB64(a.pptx()) };
  });
  const pdf = Buffer.from(exp.pdf, "base64");
  check("PDF export", pdf.subarray(0, 5).toString() === "%PDF-", `${pdf.length} bytes`);
  // Word: a document of the slides; a diagram goes in as the picture the
  // stage draws of it, the table as a Word table, the notes under their slide
  const wordExp = await page.evaluate(async () => {
    const a = window.__app;
    const src0 = a.source();
    a.setSource("---\ntitle: Raportti\nslide-split-level: 2\n---\n\n## Eka\n\nTeksti [linkki](https://sliqtly.com).\n\n::: notes\nPuhe.\n:::\n\n"
      + "## Taulu\n\n| A | B |\n| --- | --: |\n| 1 | 2 |\n\n## Kaavio\n\n```mermaid\nflowchart LR\n  A --> B\n```\n");
    const shots = JSON.parse(a.docxBegin(false));
    await window.__renderDocxShots(shots);
    const u = new Uint8Array(a.docxEnd());
    a.setSource(src0);
    let s = "";
    for (let i = 0; i < u.length; i += 1) s += String.fromCharCode(u[i]);
    return { shots: shots.length, docx: btoa(s) };
  });
  {
    const parts = unzip(Buffer.from(wordExp.docx, "base64"));
    const body = parts.get("word/document.xml") || "";
    const png = [...parts.keys()].filter((k) => /^word\/media\/image\d+\.png$/.test(k));
    if (shots) fs.writeFileSync(path.join(shots, "export.docx"), Buffer.from(wordExp.docx, "base64"));
    check("Word export: headings, a table, the notes, a link and the diagram as a picture",
      wordExp.shots === 1 && png.length === 1 && body.includes("<w:tbl>") && body.includes("w:val=\"Heading2\"")
        && body.includes("w:val=\"Notes\"") && body.includes("<w:hyperlink") && body.includes("Raportti"),
      JSON.stringify({ shots: wordExp.shots, png, bytes: body.length }));
  }
  // A web page: the same reading in one .html file, the diagram written in
  const htmlExp = await page.evaluate(async () => {
    const a = window.__app;
    const src0 = a.source();
    a.setSource("---\ntitle: Raportti\nslide-split-level: 2\n---\n\n## Eka\n\nTeksti [linkki](https://sliqtly.com).\n\n::: notes\nPuhe.\n:::\n\n"
      + "## Kaavio\n\n```mermaid\nflowchart LR\n  A --> B\n```\n");
    await window.__renderDocxShots(JSON.parse(a.docxBegin(false)));
    const h = a.htmlEnd();
    a.setSource(src0);
    return h;
  });
  if (shots) fs.writeFileSync(path.join(shots, "export.html"), htmlExp);
  check("Web page export: sections, the notes, a link and the diagram as a picture in the file",
    htmlExp.startsWith("<!DOCTYPE html>") && htmlExp.includes("<section class=\"slide\" id=\"slide-2\">")
      && htmlExp.includes("<aside class=\"notes\">") && htmlExp.includes("href=\"https://sliqtly.com\"")
      && /<img src="data:image\/png;base64,[A-Za-z0-9+/]{200,}/.test(htmlExp),
    `${htmlExp.length} chars`);
  // The player: one .html file that plays the deck from disk, offline
  {
    const src0 = await page.evaluate(() => window.__app.source());
    await page.evaluate(() => window.__app.setSource("# Soitin\n\n## Toinen\n\nteksti\n"));
    const got = page.waitForEvent("download");
    await page.evaluate(() => window.__exportPlayer());
    // saved under its own .html name: a download's temporary path has no
    // extension, and Chromium shows such a file:// page as plain text
    const dl = await got;
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "player-")), dl.suggestedFilename());
    await dl.saveAs(file);
    const off = await browser.newContext({ viewport: { width: 900, height: 560 }, offline: true });
    const pl = await off.newPage();
    const errs = [];
    pl.on("pageerror", (e) => errs.push(e.message));
    await pl.goto("file://" + file);
    const ran = await pl.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 }).then(() => true, () => false);
    const seen = ran ? await pl.evaluate(() => ({ cls: document.body.className, src: window.__app.source() })) : {};
    check("Player export: one file that opens offline from disk and shows the deck",
      ran && seen.cls.includes("playerFile") && seen.src.includes("## Toinen") && !errs.length,
      JSON.stringify({ ran, cls: seen.cls, bytes: fs.statSync(file).size, errs: errs.slice(0, 3) }));
    await off.close();
    await page.evaluate((src) => window.__app.setSource(src), src0);
  }
  // Export ▸ Image: this slide as one PNG, every slide as PNGs in a zip
  {
    const src0 = await page.evaluate(() => window.__app.source());
    await page.evaluate(() => window.__app.setSource("# Kuva\n\n## Toinen\n\nteksti\n"));
    await page.waitForTimeout(300);
    const one = page.waitForEvent("download");
    await page.evaluate(() => window.__exportImages("slide"));
    const d1 = await one;
    const png = fs.readFileSync(await d1.path());
    check("Image export: this slide as a PNG named by its number",
      /- 1\.png$/.test(d1.suggestedFilename()) && png.subarray(1, 4).toString() === "PNG" && png.length > 2000,
      JSON.stringify({ name: d1.suggestedFilename(), bytes: png.length }));
    const all = page.waitForEvent("download");
    await page.evaluate(() => window.__exportImages("all"));
    const d2 = await all;
    const zip = fs.readFileSync(await d2.path());
    const names = zip.toString("latin1").match(/[^\/\x00-\x1f]* - [12]\.png/g) || [];
    check("Image export: every slide as PNGs in a zip",
      d2.suggestedFilename().endsWith("(PNG).zip") && zip.readUInt32LE(0) === 0x04034b50 && names.some((n) => n.endsWith(" - 2.png")),
      JSON.stringify({ name: d2.suggestedFilename(), names: names.slice(0, 4) }));
    await page.evaluate((src) => window.__app.setSource(src), src0);
  }
  // A slide's effect goes into both exports as a picture under the content
  const fxExp = await page.evaluate(async () => {
    const a = window.__app;
    const src0 = a.source();
    a.setSource("# E\n\n## Tähdet {fx=starfield}\n\nteksti\n\n## Sade {fx=raindrop}\n\nteksti\n\n## Ilman\n\nteksti\n");
    const toB64 = (buf) => {
      const u = new Uint8Array(buf);
      let s = "";
      for (let i = 0; i < u.length; i += 1) s += String.fromCharCode(u[i]);
      return btoa(s);
    };
    await window.__renderFxStills();
    const pdf = toB64(a.pdf());
    await window.__renderFxStills();
    const pptx = toB64(a.pptx());
    a.setSource(src0);
    return { pdf, pptx };
  });
  const fxPdf = Buffer.from(fxExp.pdf, "base64").toString("latin1");
  const fxImages = (fxPdf.match(/\/Subtype \/Image/g) || []).length;
  check("PDF: each slide's effect is a picture", fxImages === 2, `${fxImages} images`);
  // A JPEG as a slide's background and as the header's logo, and a picture
  // the deck has no file for: the PDF has no file system to open them from
  // (it once failed with "require is not defined").
  {
    const jpg = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 64;
      c.height = 48;
      const g = c.getContext("2d");
      g.fillStyle = "#c33";
      g.fillRect(0, 0, 64, 48);
      return c.toDataURL("image/jpeg").split(",")[1];
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "evgp-jpg-"));
    fs.writeFileSync(path.join(dir, "check-bg.jpg"), Buffer.from(jpg, "base64"));
    await page.setInputFiles("#fileadd", [path.join(dir, "check-bg.jpg")]);
    await page.waitForTimeout(800);
    const jp = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      a.setSource("---\nheader-right: ![](media/check-bg.jpg)\n---\n\n# J\n\n## Tausta {bg=media/check-bg.jpg}\n\nteksti\n\n## Puuttuu\n\n![x](media/ei-ole.jpg)\n");
      let out;
      try {
        const u = new Uint8Array(a.pdf());
        let s = "";
        for (let i = 0; i < u.length; i += 1) s += String.fromCharCode(u[i]);
        out = { head: s.slice(0, 5), images: (s.match(/\/Subtype \/Image/g) || []).length };
      } catch (e) {
        out = { error: String(e) };
      }
      a.setSource(src0);
      return out;
    });
    check("PDF: a JPEG background and header logo export; a missing picture is left out", jp.head === "%PDF-" && jp.images >= 1, JSON.stringify(jp));
  }
  // A SmartArt file added like a picture and referenced like one: drawn on
  // the stage by the layout engine, in the PDF, and in the PPTX as SmartArt
  // PowerPoint can edit (data, layout, style, colours and the drawing) —
  // never as a picture of its XML.
  {
    const steps = '<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><dgm:ptLst><dgm:pt modelId="0" type="doc"><dgm:prSet loTypeId="urn:microsoft.com/office/officeart/2005/8/layout/process1"/></dgm:pt><dgm:pt modelId="1"><dgm:t><a:p><a:r><a:t>Suunnittelu</a:t></a:r></a:p></dgm:t></dgm:pt><dgm:pt modelId="2"><dgm:t><a:p><a:r><a:t>Hämeenlinna</a:t></a:r></a:p></dgm:t></dgm:pt></dgm:ptLst><dgm:cxnLst><dgm:cxn srcId="0" destId="1"/><dgm:cxn srcId="0" destId="2"/></dgm:cxnLst></dgm:dataModel>';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "evgp-sa-"));
    fs.writeFileSync(path.join(dir, "check-steps.xml"), steps);
    await page.setInputFiles("#fileadd", [path.join(dir, "check-steps.xml")]);
    await page.waitForTimeout(800);
    const sa = await page.evaluate(() => {
      const a = window.__app;
      const src0 = a.source();
      a.setSource("# S\n\n## Vaiheet\n\n![Vaiheet](media/check-steps.xml)\n{colors=colorful1}\n");
      const toB64 = (buf) => {
        const u = new Uint8Array(buf);
        let s = "";
        for (let i = 0; i < u.length; i += 1) s += String.fromCharCode(u[i]);
        return btoa(s);
      };
      const out = {};
      try {
        const st = JSON.stringify(JSON.parse(a.slideJson(1)));
        out.stage = st.includes("Suunnittelu") && st.includes("Hämeenlinna");
        out.pdf = toB64(a.pdf());
        out.pptx = toB64(a.pptx());
      } catch (e) {
        out.error = String(e);
      }
      a.setSource(src0);
      return out;
    });
    check("SmartArt: exports without an error", !sa.error, sa.error || "");
    if (!sa.error) {
      check("SmartArt: drawn on the stage, the Finnish intact", sa.stage === true);
      const saPdf = Buffer.from(sa.pdf, "base64");
      check("SmartArt: the PDF is written", saPdf.subarray(0, 5).toString() === "%PDF-");
      const saPptx = unzip(Buffer.from(sa.pptx, "base64"));
      const slide2 = saPptx.get("ppt/slides/slide2.xml") || "";
      const rels2 = saPptx.get("ppt/slides/_rels/slide2.xml.rels") || "";
      const ct = saPptx.get("[Content_Types].xml") || "";
      const data = saPptx.get("ppt/diagrams/data1.xml") || "";
      const drawing = saPptx.get("ppt/diagrams/drawing1.xml") || "";
      check("SmartArt: the PPTX slide holds it as SmartArt", /<dgm:relIds [^>]*r:dm="rIdDgm-data1"/.test(slide2), slide2.slice(0, 200));
      check("SmartArt: its five parts named by the slide", ["data1", "layout1", "quickStyle1", "colors1", "drawing1"].every((p) => rels2.includes(`Target="../diagrams/${p}.xml"`)), rels2);
      check("SmartArt: and typed", /diagrams\/data1\.xml" ContentType="application\/vnd\.openxmlformats-officedocument\.drawingml\.diagramData\+xml"/.test(ct) && /diagrams\/drawing1\.xml" ContentType="application\/vnd\.ms-office\.drawingml\.diagramDrawing\+xml"/.test(ct));
      check("SmartArt: its data holds the steps, the Finnish intact", data.includes("Suunnittelu") && data.includes("Hämeenlinna") && data.includes("layout/process1"), data.slice(0, 200));
      check("SmartArt: the colours the Markdown asked for", data.includes("colors/colorful1") && (saPptx.get("ppt/diagrams/colors1.xml") || "").includes("colors/colorful1"));
      check("SmartArt: its drawing as the stage drew it", /prst="roundRect"/.test(drawing) && /prst="rightArrow"/.test(drawing) && drawing.includes("Suunnittelu"));
      check("SmartArt: not as a picture of the XML", !/<p:pic>/.test(slide2) && ![...saPptx.keys()].some((k) => /media\/.*\.xml$/.test(k)));
    }
  }
  const fxPptx = unzip(Buffer.from(fxExp.pptx, "base64"));
  const bgs = [2, 3, 4].map((n) => /<p:bg><p:bgPr><a:blipFill>/.test(fxPptx.get(`ppt/slides/slide${n}.xml`) || ""));
  check("PPTX: the effect is the slide's background, only where there is one", bgs.join(",") === "true,true,false", bgs.join(","));
  // A slide's own picture (bg=, cut and dimmed as the stage shows it) is the
  // PPTX slide's background too, and the file is laid out like the stage:
  // a task list keeps its boxes, text the size the slide drew it.
  const own = await page.evaluate(async () => {
    const a = window.__app;
    const src0 = a.source();
    a.setSource("# E\n\n## Kuva {bg=media/check-pic.png bg-dim=0.4}\n\n- [x] tehty\n- [ ] auki\n\n## Ilman\n\nteksti\n");
    const toB64 = (buf) => {
      const u = new Uint8Array(buf);
      let s = "";
      for (let i = 0; i < u.length; i += 1) s += String.fromCharCode(u[i]);
      return btoa(s);
    };
    await window.__renderFxStills();
    await window.__judgeExportContrast();
    const pptx = toB64(a.pptx());
    a.setSource(src0);
    return pptx;
  });
  const ownPptx = unzip(Buffer.from(own, "base64"));
  const ownBgs = [2, 3].map((n) => /<p:bg><p:bgPr><a:blipFill>/.test(ownPptx.get(`ppt/slides/slide${n}.xml`) || ""));
  check("PPTX: a slide's own picture is its background", ownBgs.join(",") === "true,false", ownBgs.join(","));
  const ownSlide = ownPptx.get("ppt/slides/slide2.xml") || "";
  check("PPTX: a task list keeps its boxes", ownSlide.includes('char="☑"') && ownSlide.includes('char="☐"'));
  const ownSizes = [...ownSlide.matchAll(/<a:rPr[^>]* sz="(\d+)"/g)].map((m) => +m[1]);
  check("PPTX: text is the size the stage draws it, not the markdown default 20 pt", ownSizes.length > 0 && ownSizes.every((v) => v !== 2000), ownSizes.join(","));
  const names = await page.evaluate(() => {
    const a = window.__app;
    const src = a.source();
    const fromTitle = window.__exportName();
    a.setSource("# Eka otsikko: osa 1/2\n\nteksti\n");
    const fromHeading = window.__exportName();
    a.setSource(src);
    return [fromTitle, fromHeading];
  });
  check("an export is named after the front matter title", names[0] === "Gemini-botti palaverissa", names[0]);
  check("…or the first heading, without what a file name cannot hold", names[1] === "Eka otsikko osa 1 2", names[1]);
  const pptx = unzip(Buffer.from(exp.pptx, "base64"));
  const slide2 = pptx.get("ppt/slides/slide2.xml") || "";
  const notes = [...pptx.keys()].filter((k) => /notesSlides\/notesSlide\d+\.xml$/.test(k));
  check("PPTX has a notes page for the slides with notes", notes.length >= 2, notes.join(" "));
  // Each notes page links back to its own slide and to a notes master;
  // Keynote refuses the file otherwise.
  const misLinked = notes.filter((k) => {
    const n = k.match(/notesSlide(\d+)\.xml$/)[1];
    const rels = pptx.get(k.replace("notesSlides/", "notesSlides/_rels/") + ".rels") || "";
    return !rels.includes(`Target="../slides/slide${n}.xml"`) || !rels.includes("../notesMasters/notesMaster1.xml");
  });
  check("PPTX notes pages point at their own slide and a notes master", misLinked.length === 0 && pptx.has("ppt/notesMasters/notesMaster1.xml"), misLinked.join(" "));
  check("PPTX slide 2 has a push transition", /<p:transition[^>]*>[\s\S]*<p:push/.test(slide2));
  const paras = new Set((slide2.match(/<p:pRg st="(\d+)"/g) || []));
  check("PPTX slide 2 builds its four list items one paragraph at a time", paras.size === 4, [...paras].join(" "));
  // Keynote imports a build only with its build list and group ids
  check("PPTX slide 2 declares its paragraph build", /<p:bldLst><p:bldP spid="\d+" grpId="0" build="p"\/>/.test(slide2) && /grpId="0" nodeType="clickEffect"/.test(slide2));
  // The file names the faces the stage drew with, the ones the boxes were
  // measured for (PresExport.exportFont, #607): the theme's heading and
  // body, a run's own (a theme's `code` face), all of them Sliqtly's
  // (PresFonts.FAMILIES), or the theme's (+mn-lt …); never a generic family
  // ("sans-serif", the Calibri a chart asks for). A reader without a face
  // substitutes its own.
  const ownFaces = ["Open Sans", "Noto Sans", "Lato", "Droid Serif", "Fjalla One"];
  const theme = pptx.get("ppt/theme/theme1.xml") || "";
  const major = (theme.match(/<a:majorFont><a:latin typeface="([^"]*)"/) || [])[1] || "";
  const minor = (theme.match(/<a:minorFont><a:latin typeface="([^"]*)"/) || [])[1] || "";
  const faces = new Set();
  for (const [k, v] of pptx) if (k.endsWith(".xml")) for (const m of v.matchAll(/typeface="([^"]+)"/g)) if (m[1]) faces.add(m[1]);
  check("PPTX names the faces the stage drew with: the theme's heading and body, no generic family", ownFaces.includes(major) && ownFaces.includes(minor) && [...faces].every((f) => ownFaces.includes(f) || f.startsWith("+")), `theme ${major} / ${minor}; ${[...faces].join(", ")}`);
  // A formula in a line is an equation PowerPoint can edit (Office Math in
  // the a14 choice) and Unicode text in the fallback, never its TeX source.
  // Equations are set in Cambria Math, which every Office install has.
  const mathB64 = await page.evaluate(() => {
    const a = window.__app;
    const src0 = a.source();
    a.setSource("# M\n\n## Korko\n\nLaskettu: $FV = PMT \\cdot \\frac{(1+r)^n - 1}{r}$\n");
    const u = new Uint8Array(a.pptx());
    let s = "";
    for (let i = 0; i < u.length; i += 1) s += String.fromCharCode(u[i]);
    a.setSource(src0);
    return btoa(s);
  });
  const mathBuf = Buffer.from(mathB64, "base64");
  if (shots) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, "formula.pptx"), mathBuf); }
  const mathSlides = [...unzip(mathBuf)].filter(([k]) => /slides\/slide\d+\.xml$/.test(k)).map(([, v]) => v).join("");
  check("PPTX: a formula in a line is an equation", /<mc:Choice[^>]*Requires="a14"><p:sp>[\s\S]*<a14:m><m:oMath[\s\S]*<m:f><m:num>/.test(mathSlides));
  check("…with its Unicode text as the fallback, and no TeX", mathSlides.includes("FV = PMT ⋅ ((1 + r)ⁿ − 1)/r") && !mathSlides.includes("\\frac"));
  check("…set in Cambria Math", /<a:latin typeface="Cambria Math"/.test(mathSlides));
  const n2 = notes.map((k) => pptx.get(k)).join(" ");
  check("the notes are the speaker's words without the cue marks", n2.includes("linkin saanut") && !n2.includes("[[1]]"));

  // Open → Sample documents: English decks for an English interface, and the
  // prompt is the trigger's text, not a row in the list
  const samples = await page.evaluate(() => {
    const a = window.__app;
    a.openOpen([...document.getElementById("sample").options].map((o) => o.value + "\t" + o.textContent.trim()).join("\n"));
    const sel = a.panels.samplePick;
    const out = { trigger: sel.labelOf(sel.value), rows: sel.items.map((it) => it.value + "=" + it.name) };
    a.closeShare();
    return out;
  });
  check("Open: the samples list starts with a deck, the prompt only on the trigger", samples.trigger === "Open sample document…" && samples.rows[0] === "welcome=Welcome: what Sliqtly can do" && !samples.rows.some((r) => r.startsWith("=")), JSON.stringify(samples));

  check("no page errors", errors.length === 0, errors.join(" | "));
  } // part 1

  // part 2: checks that open pages of their own
  if (part !== 1) {
  // A data file dropped on the editor: the import dialog, a chart made from
  // its columns, and a paged table (a .xlsx through its own bundle).
  {
    const pd = await browser.newPage({ viewport: { width: 1400, height: 820 } });
    const perr = [];
    pd.on("pageerror", (e) => perr.push(e.message));
    await pd.goto(url + "?sample=esittely");
    await pd.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const drop = (name, b64, type) => pd.evaluate(([name, b64, type]) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], name, { type }));
      document.querySelector("canvas").dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, [name, b64, type]);
    const press = (id) => pd.evaluate((id) => {
      const a = window.__app;
      a.panelsJson();
      const walk = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k); if (r) return r; } return null; };
      const b = walk(a.panels.host.lastPage);
      if (!b) return false;
      a.pointerDown(b.calculatedX + 8, b.calculatedY + 8, false, 1);
      a.pointerUp();
      return true;
    }, id);
    const rows = ["Region,Product,Revenue"];
    for (let i = 0; i < 20; i++) rows.push(`${["North", "South", "East", "West"][i % 4]},P${i},${100 + i * 10}`);
    await drop("check-import.csv", Buffer.from(rows.join("\n") + "\n").toString("base64"), "text/csv");
    await pd.waitForFunction(() => window.__app.shareIsOpen() && window.__app.panels.dialogKind === "data", null, { timeout: 5000 }).catch(() => {});
    const dlgOpen = await pd.evaluate(() => window.__app.shareIsOpen() && window.__app.panels.dialogKind === "data");
    await press("pn-d-chart");
    const plan = await pd.evaluate(() => { const i = window.__app.panels.imp; return { cat: i.catCol, rev: i.valueOn[2] }; });
    await press("pn-d-make");
    await pd.waitForTimeout(500);
    const chart = await pd.evaluate(() => ({ open: window.__app.chartIsOpen(), fence: /```vega-lite[\s\S]*North[\s\S]*1000/.test(window.__app.source()) }));
    check("a dropped CSV asks what to make; Chart groups Revenue by Region and opens the chart editor", dlgOpen && plan.cat === 0 && plan.rev && chart.open && chart.fence, JSON.stringify({ dlgOpen, plan, chart }));
    await pd.evaluate(() => { const a = window.__app; a.closeChart(); a.setSource(a.source() + "\n\n## Data table\n\n"); a.mdEditor.moveCaret(a.mdEditor.buf.lineCount() - 1, 0, false); });
    await drop("check-import.csv", Buffer.from(rows.join("\n") + "\n").toString("base64"), "text/csv");
    await pd.waitForFunction(() => window.__app.shareIsOpen() && window.__app.panels.dialogKind === "data", null, { timeout: 5000 }).catch(() => {});
    await press("pn-d-table");
    // the table pages once its file is read, which a busy machine takes a while to do
    await pd.waitForFunction(() => { const u = window.__app.deck.tables[0]; return !!u && u.pages() > 1; }, null, { timeout: 10000 }).catch(() => {});
    const table = await pd.evaluate(() => {
      const a = window.__app;
      const u = a.deck.tables[0];
      if (!u) return { none: true };
      a.selectSlide(u.slide);
      const texts = () => JSON.parse(a.stageJson()).list.cmds.filter((c) => c.k === 3).map((c) => c.text);
      const p1 = texts();
      const turned = a.deck.tablePress(u.slide, u.nextX + 4, u.prevY + 4);
      const p2 = texts();
      return { fence: a.source().includes("```table\ndata/check-import.csv"), pages: u.pages(), p1: p1.includes("P0") && p1.includes("1 / 3"), turned, p2: p2.includes("P8") && !p2.includes("P0") && p2.includes("2 / 3") };
    });
    check("Table: a ```table fence, eight rows a page, ‹ › turns the page", table.fence && table.pages === 3 && table.p1 && table.turned && table.p2, JSON.stringify(table));
    const xlsx = path.join(ensureRanger(), "gallery/datagrid/fixtures/sales.xlsx");
    if (fs.existsSync(xlsx)) {
      await drop("check-book.xlsx", fs.readFileSync(xlsx).toString("base64"), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      await pd.waitForFunction(() => window.__app.shareIsOpen() && window.__app.panels.imp.name === "check-book.xlsx", null, { timeout: 15000 }).catch(() => {});
      const book = await pd.evaluate(() => { const i = window.__app.panels.imp; return { sheets: i.sheetNames.join(","), head: i.headers.join(","), path: i.sheetPaths[0] }; });
      check("a .xlsx: one CSV per sheet, title rows above the header dropped", book.sheets === "Sales,Summary" && book.head === "Product,Qty,Price,Total" && book.path === "data/check-book-Sales.csv", JSON.stringify(book));
      // Live spreadsheet: the workbook on the slide (EVGSheets, when the build
      // put a copy beside the page — EVGSHEETS_DIST or .deps/EVGSheets/dist).
      if (fs.existsSync(path.join(distDir, "sheets", "evgsheets.mjs"))) {
        await pd.evaluate(() => { const a = window.__app; a.setSource(a.source() + "\n\n## Live sheet\n\n"); a.mdEditor.moveCaret(a.mdEditor.buf.lineCount() - 1, 0, false); });
        await press("pn-d-workbook");
        await pd.waitForTimeout(1500);
        const fence = await pd.evaluate(() => {
          const a = window.__app;
          const u = a.deck.tables.find((x) => x.live);
          return u ? { src: /```sheet\ndata\/check-book\.xlsx\nsheet: Sales\ndata: data\/check-book-Sales\.csv/.test(a.source()), loaded: u.loaded, rows: u.rows } : null;
        });
        check("Live spreadsheet: a ```sheet fence naming the kept workbook, its still drawn from the sheet's CSV", fence && fence.src && fence.loaded && fence.rows > 0, JSON.stringify(fence));
        const kept = (await pd.evaluate(() => window.__docFiles())).filter((p) => p.startsWith("data/check-book"));
        check("a workbook is kept as itself: the .xlsx, and no CSV files of its sheets", kept.includes("data/check-book.xlsx") && !kept.some((p) => p.endsWith(".csv")), JSON.stringify(kept));
        const last = await pd.evaluate(() => window.__app.deck.slideCount() - 1);
        await pd.evaluate((i) => { const a = window.__app; a.selectSlide(i); a.present(false); }, last);
        await pd.waitForFunction(() => { const e = document.querySelector(".sheet-live"); return e && e.querySelector("canvas") && e.style.visibility === "visible"; }, null, { timeout: 30000 }).catch(() => {});
        const shown = await pd.evaluate(() => { const e = document.querySelector(".sheet-live"); return e ? { inert: e.hasAttribute("inert"), canvas: !!e.querySelector("canvas"), w: parseInt(e.style.width, 10) } : null; });
        check("presenting: the workbook is over the box, inert until Edit", shown && shown.inert && shown.canvas && shown.w > 200, JSON.stringify(shown));
        const slideBefore = await pd.evaluate(() => JSON.parse(window.__app.layoutJson()).slide);
        await pd.keyboard.press("e");
        await pd.waitForFunction(() => window.__liveSheets.editing(), null, { timeout: 15000 }).catch(() => {});
        await pd.waitForTimeout(400);
        // A1 is the book's title and A2 its header: A3 is the first product.
        await pd.keyboard.press("ArrowDown");
        await pd.keyboard.press("ArrowDown");
        await pd.keyboard.type("4242");
        await pd.keyboard.press("Enter");
        await pd.waitForTimeout(300);
        const during = await pd.evaluate(() => ({ editing: window.__liveSheets.editing(), slide: JSON.parse(window.__app.layoutJson()).slide }));
        check("E hands the keyboard to the sheet: arrows move cells, not slides", during.editing && during.slide === slideBefore, JSON.stringify(during));
        await pd.keyboard.press("Escape");
        await pd.waitForTimeout(1500);
        const after = await pd.evaluate(() => {
          const u = window.__app.deck.tables.find((x) => x.live);
          let cells = [];
          for (let r = 0; r < Math.min(u.rows, 4); r++) cells.push(u.cell(r, 0));
          return { editing: window.__liveSheets.editing(), cells };
        });
        check("Esc hands it back, and the edit is saved into the workbook and the slide's still", !after.editing && after.cells.includes("4242"), JSON.stringify(after));
        await pd.evaluate(() => window.__app.endPresent());
      } else {
        log("skip live spreadsheet checks: no web/dist/sheets (set EVGSHEETS_DIST to an EVGSheets build)");
      }
    }
    // File → Open takes data and pictures too: they go to the Files tab, a
    // single data file through the same import dialog as a drop.
    await pd.evaluate(() => window.__app.closeShare());
    await pd.evaluate(() => window.__app.showTab("md"));
    await pd.setInputFiles("#filepick", { name: "check-open.csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n") + "\n") });
    // the dialog opens first; the Files tab once the deck is saved
    await pd.waitForFunction(() => window.__app.shareIsOpen() && window.__app.panels.imp.name === "check-open.csv" && window.__app.editorTab() === "files", null, { timeout: 5000 }).catch(() => {});
    const opened = await pd.evaluate(() => ({ dlg: window.__app.shareIsOpen() && window.__app.panels.imp.name === "check-open.csv", tab: window.__app.editorTab() }));
    await pd.evaluate(() => window.__app.closeShare());
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    await pd.setInputFiles("#filepick", { name: "check-open.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
    await pd.waitForFunction(() => JSON.stringify(window.__app.panelsJson()).includes("check-open.png"), null, { timeout: 5000 }).catch(() => {});
    opened.picture = await pd.evaluate(() => JSON.stringify(window.__app.panelsJson()).includes("check-open.png"));
    opened.deck = await pd.evaluate(() => !window.__app.source().startsWith("Region,"));
    check("File → Open: a CSV opens the import dialog on the Files tab; a picture is listed in Files", opened.dlg && opened.tab === "files" && opened.picture && opened.deck, JSON.stringify(opened));
    check("no page errors in the data import", perr.length === 0, perr.join(" | "));
    await pd.close();
  }

  // A tab loaded before an update holds this browser's store at the older
  // version (and lets go of nothing): a new page waits for it, saying so,
  // instead of opening on a store in memory, and so does a second new page
  // queued behind the first. Once the old tab is closed both start on the
  // kept store. A newer page still lets go of this version's: the tab that
  // had it says to reload.
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
    const old = await ctx.newPage();
    await old.goto(url + "connect.html");
    const held = await old.evaluate(() => new Promise((ok) => {
      const r = indexedDB.open("evg-presentation", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("docs", { keyPath: "id" });
      r.onsuccess = () => { window.__held = r.result; ok(r.result.version); };
      r.onerror = () => ok(String(r.error));
    }));
    const memory = [];
    const open = async () => {
      const pg = await ctx.newPage();
      pg.on("console", (m) => { if (/kept in memory/.test(m.text())) memory.push(m.text()); });
      await pg.goto(url);
      return pg;
    };
    const a = await open();
    const b = await open();
    await a.waitForTimeout(3000);
    const before = await Promise.all([a, b].map((pg) => pg.evaluate(() => ({
      started: window.__pageStarted === true, line: document.getElementById("loadNote")?.textContent || "",
    }))));
    await old.close();
    const started = await Promise.all([a, b].map((pg) => pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 }).then(() => true, () => false)));
    check("a tab from before an update: new pages wait for it, say so, and start on the kept store once it closes",
      held === 1 && before.every((x) => !x.started && /Sliqtly/.test(x.line) && /(tabs|välilehti)/.test(x.line)) && started.every(Boolean) && memory.length === 0,
      JSON.stringify({ held, before, started, memory }));
    const c = await ctx.newPage();
    await c.goto(url + "connect.html");
    const newer = await c.evaluate(() => new Promise((ok) => {
      const r = indexedDB.open("evg-presentation", 99);
      r.onsuccess = () => { r.result.close(); ok("open"); };
      r.onblocked = () => ok("blocked");
      r.onerror = () => ok(String(r.error));
    }));
    const notice = await a.evaluate(() => document.getElementById("tabNotice")?.textContent || "");
    check("a newer page takes the store over; this one says to reload", newer === "open" && /Sliqtly/.test(notice), JSON.stringify({ newer, notice }));
    await ctx.close();
  }

  // PRO: a signed-in user's deck lives in the cloud (a share), against a
  // stand-in for Firebase kept here: saved on change under /s/{id}?edit,
  // opened from there on reload with its pictures, an assistant's change
  // picked up, a later edit written back, and a change made elsewhere not
  // written over.
  {
    const fakeDb = new Map();
    const fakeFiles = new Map();
    let puts = 0;
    let failPuts = 0;
    let putDelay = 0;
    const stamp = (o) => { for (const k of Object.keys(o)) if (o[k] && o[k].__ts) o[k] = Date.now(); return o; };
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 820 } });
    await ctx.exposeFunction("__fakeFirebase", async (op, a) => {
      if (op === "get") return fakeDb.get(a.k) ?? null;
      if (op === "query") {
        return [...fakeDb.entries()].filter(([k, d]) => k.startsWith(a.c + "/") && a.w.every(([f, op, v]) => (op === "array-contains" ? (d[f] || []).includes(v) : d[f] === v))).slice(0, a.n)
          .map(([k, d]) => ({ id: k.slice(a.c.length + 1), d }));
      }
      if (op === "set") fakeDb.set(a.k, stamp(a.merge ? { ...fakeDb.get(a.k), ...a.data } : a.data));
      else if (op === "update") {
        if (!fakeDb.has(a.k)) throw new Error("no document " + a.k);
        fakeDb.set(a.k, stamp({ ...fakeDb.get(a.k), ...a.data }));
      } else if (op === "put") {
        if (putDelay) await new Promise((ok) => setTimeout(ok, putDelay));
        if (failPuts > 0) { failPuts -= 1; throw new Error("storage/retry-limit-exceeded"); }
        puts += 1; fakeFiles.set(a.p, { type: a.type, buf: Buffer.from(a.b64, "base64") }); }
      else if (op === "del") fakeFiles.delete(a.p);
      return null;
    });
    const fake = `(() => {
      const user = { uid: "u1", displayName: "Testi", email: "t@example.com" };
      const call = (op, a) => window.__fakeFirebase(op, a);
      const ref = (c, id) => ({
        set: (data, o) => call("set", { k: c + "/" + id, data, merge: !!(o && o.merge) }),
        update: (data) => call("update", { k: c + "/" + id, data }),
        get: async () => { const d = await call("get", { k: c + "/" + id }); return { exists: d != null, data: () => d }; },
      });
      const ms = (v) => (typeof v === "number" ? { toMillis: () => v } : v);
      const query = (c, w, n) => ({
        where: (f, op, v) => query(c, [...w, [f, op, v]], n),
        limit: (m) => query(c, w, m),
        get: async () => {
          const docs = (await call("query", { c, w, n: n || 1000 })).map((x) => ({ id: x.id, ref: ref(c, x.id), data: () => ({ ...x.d, updated: ms(x.d.updated), created: ms(x.d.created) }) }));
          return { docs, empty: docs.length === 0 };
        },
      });
      // a transaction as Firestore runs one: its reads, then its writes
      // together once the function has returned
      const runTransaction = async (fn) => {
        const writes = [];
        const tx = {
          get: (r) => r.get(),
          update: (r, data) => { writes.push(() => r.update(data)); return tx; },
          set: (r, data, o) => { writes.push(() => r.set(data, o)); return tx; },
        };
        const out = await fn(tx);
        for (const w of writes) await w();
        return out;
      };
      const db = { collection: (c) => ({ doc: (id) => ref(c, id), where: (f, op, v) => query(c, [[f, op, v]], 0) }), runTransaction };
      const firestore = () => db;
      firestore.FieldValue = { serverTimestamp: () => ({ __ts: true }) };
      const storage = () => ({ ref: (p) => ({
        put: async (blob, meta) => { let s = ""; for (const x of new Uint8Array(await blob.arrayBuffer())) s += String.fromCharCode(x); return call("put", { p, type: (meta && meta.contentType) || blob.type, b64: btoa(s) }); },
        getDownloadURL: async () => location.origin + "/__fakefiles/" + encodeURIComponent(p),
        delete: () => call("del", { p }),
      }) });
      const auth = () => ({ onAuthStateChanged(cb) { setTimeout(() => cb(user), 0); return () => {}; }, signOut() {} });
      window.firebase = { auth, firestore, storage };
    })();`;
    await ctx.route(/^https:\/\/www\.gstatic\.com\/firebasejs\//, (r) => r.fulfill({ contentType: "text/javascript", body: /app-compat/.test(r.request().url()) ? fake : "" }));
    await ctx.route(/\/__\/firebase\/init\.js/, (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
    await ctx.route(/\/__fakefiles\//, (r) => {
      const f = fakeFiles.get(decodeURIComponent(new URL(r.request().url()).pathname.replace(/^\/__fakefiles\//, "")));
      return f ? r.fulfill({ status: 200, contentType: f.type, body: f.buf }) : r.fulfill({ status: 404, body: "" });
    });
    await ctx.route(/\/s\/[A-Za-z0-9]+(\?|$)/, (r) => r.fulfill({ contentType: "text/html", body: fs.readFileSync(path.join(distDir, "index.html")) }));
    const pc = await ctx.newPage();
    const perr = [];
    pc.on("pageerror", (e) => perr.push(e.message));
    const started = async () => {
      await pc.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
      await pc.waitForTimeout(400);
    };
    const shareId = () => [...fakeDb.keys()].filter((k) => k.startsWith("shares/") && !k.startsWith("shares/zz")).map((k) => k.slice(7));
    const filesListed = async (name) => {
      await pc.evaluate(() => window.__app.showTab("files"));
      await pc.waitForFunction((n) => window.__app.panels.filesJson.includes(n), name, { timeout: 8000 }).catch(() => {});
      return pc.evaluate((n) => window.__app.panels.filesJson.includes(n), name);
    };
    // the user's own deck that only the cloud keeps, and someone else's
    fakeDb.set("shares/zzCloudOnly1", { name: "Vain pilvessä", md: "# Vain pilvessä\n\n## Dia\n", theme: "aurora", css: null, owner: "u1", files: [], created: 1000 });
    fakeDb.set("shares/zzSomeoneElse", { name: "Toisen esitys", md: "# Toisen\n", owner: "u2", files: [], created: 1000 });
    await pc.goto(url);
    await started();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "evgp-cloud-"));
    fs.writeFileSync(path.join(dir, "cloud-pic.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
    await pc.evaluate(() => window.__app.setSource("# Pilvi\n\n## Kuva\n\n![kuva](media/cloud-pic.png)\n"));
    await pc.setInputFiles("#fileadd", [path.join(dir, "cloud-pic.png")]);
    await pc.waitForFunction(() => /^\/s\/[A-Za-z0-9]+$/.test(location.pathname), null, { timeout: 15000 }).catch(() => {});
    await pc.waitForTimeout(2500);
    const ids = shareId();
    const id = ids[0] || "";
    const first = { ids, address: await pc.evaluate(() => location.pathname + location.search), share: fakeDb.get("shares/" + id) };
    check("PRO: a changed deck is saved to the cloud, private, and the address names it",
      ids.length === 1 && first.address === "/s/" + id + "?edit" && first.share?.owner === "u1" && first.share.visibility === "private" && first.share.md.includes("## Kuva") && (first.share.files || []).some((f) => f.path === "media/cloud-pic.png"),
      JSON.stringify({ ids, address: first.address, files: first.share?.files }));

    await pc.reload();
    await started();
    const back = { md: await pc.evaluate(() => window.__app.source()), pic: await filesListed("media/cloud-pic.png") };
    check("PRO: a reload opens the deck from the cloud, its picture with it", back.md.includes("## Kuva") && back.pic, JSON.stringify(back).slice(0, 160));

    // an assistant changes it in the cloud; the editor opened at its plain
    // address gets the change
    fakeDb.set("shares/" + id, { ...fakeDb.get("shares/" + id), md: back.md + "\n## Avustajan dia\n\nTeksti.\n", updated: Date.now() });
    await pc.goto(url);
    await started();
    const viaAi = await pc.evaluate(() => ({ md: window.__app.source(), at: location.pathname }));
    check("PRO: the deck worked on last opens from the cloud, with an assistant's change", viaAi.md.includes("## Avustajan dia") && viaAi.at === "/s/" + id, JSON.stringify(viaAi).slice(0, 160));

    // an edit in the editor goes to the cloud; the unchanged picture is not sent again
    const putsBefore = puts;
    await pc.evaluate(() => window.__app.setSource(window.__app.source() + "\n## Editorin dia\n\nMuokattu.\n"));
    await pc.waitForTimeout(5000);
    const edited = fakeDb.get("shares/" + id);
    check("PRO: an edit in the editor is written to the cloud", edited.md.includes("## Editorin dia") && edited.md.includes("## Avustajan dia") && puts === putsBefore && shareId().length === 1,
      JSON.stringify({ puts: puts - putsBefore, shares: shareId().length }));

    // Share: a viewing link of its own, no editing link, no new copy, the
    // deck still private
    await pc.evaluate(() => { window.__lastShare = ""; window.__lastShareShow = ""; document.getElementById("share").click(); });
    // Share asks first how long the viewing link works (web/linkdays.js)
    await pc.waitForTimeout(300);
    await pc.evaluate(() => window.__answerLinkDays(7));
    await pc.waitForFunction(() => /\/s\/[A-Za-z0-9]+$/.test(window.__lastShareShow || ""), null, { timeout: 10000 }).catch(() => {});
    const link = await pc.evaluate(() => ({ show: window.__lastShareShow || "", edit: window.__lastShare || "" }));
    check("PRO: Share gives a viewing link of its own, never the deck's id, and the deck stays private",
      /\/s\/[A-Za-z0-9]+$/.test(link.show) && !link.show.includes(id) && link.edit === "" && shareId().length === 1 && fakeDb.get("shares/" + id).visibility === "private", JSON.stringify(link));
    await pc.evaluate(() => window.__app.closeShare());

    // changed elsewhere meanwhile: not written over, the two merged here
    // (web/versions.js) and then written
    const elsewhere = fakeDb.get("shares/" + id).md.replace("## Avustajan dia", "## Avustajan dia, muutettu muualla");
    fakeDb.set("shares/" + id, { ...fakeDb.get("shares/" + id), md: elsewhere, updated: Date.now() });
    await pc.evaluate(() => window.__app.setSource(window.__app.source() + "\n## Vielä yksi\n"));
    await pc.waitForFunction(() => window.__app.source().includes("muutettu muualla"), null, { timeout: 10000 }).catch(() => {});
    await pc.waitForTimeout(4000);
    const mergedMd = fakeDb.get("shares/" + id).md;
    check("PRO: a deck changed elsewhere is merged, not written over", mergedMd.includes("## Avustajan dia, muutettu muualla") && mergedMd.includes("## Vielä yksi") && (await pc.evaluate(() => window.__app.source())) === mergedMd, JSON.stringify(mergedMd.slice(-200)));

    // the window's Name field: a drag selects and typing replaces it,
    // Ctrl+A selects all, and the × at its end empties it
    {
      await pc.evaluate(() => window.__fileRequest("new"));
      await pc.waitForTimeout(300);
      const nameOf = () => pc.evaluate(() => JSON.parse(window.__app.newDeckPlan()).name);
      // empty, with the hint drawn as a placeholder and not as a value
      check("New presentation: Name starts empty", (await nameOf()) === "");
      await pc.keyboard.type("Myynti 2026");
      // the window opens under the top bar and the presentations' row
      const ny = 235 + (await pc.evaluate(() => window.__app.deckRect.h));
      await pc.mouse.move(584, ny);
      await pc.mouse.down();
      await pc.mouse.move(610, ny);
      await pc.mouse.move(628, ny);
      await pc.mouse.up();
      await pc.keyboard.type("Tulos");
      const replaced = await nameOf();
      await pc.keyboard.press("Meta+a");
      await pc.keyboard.type("Vanha");
      const allMeta = await nameOf();
      await pc.keyboard.press("Control+a");
      await pc.keyboard.type("Uusi");
      const all = await nameOf();
      await pc.mouse.click(832, ny);
      await pc.waitForTimeout(200);
      const cleared = await nameOf();
      await pc.keyboard.type("Z");
      const after = await nameOf();
      check("New presentation: a drag in Name selects, Ctrl+A selects all, × clears", replaced.startsWith("Tulos") && replaced.endsWith("2026") && allMeta === "Vanha" && all === "Uusi" && cleared === "" && after === "Z",
        JSON.stringify({ replaced, allMeta, all, cleared, after }));
      await pc.keyboard.press("Escape");
      await pc.waitForTimeout(300);
    }
    // File → New presentation asks first: Esc leaves the deck as it is
    const before = { md: await pc.evaluate(() => window.__app.source()), at: await pc.evaluate(() => location.pathname + location.search) };
    await pc.evaluate(() => window.__fileRequest("new"));
    await pc.waitForTimeout(300);
    const asked = await pc.evaluate(() => window.__app.chartIsOpen());
    await pc.keyboard.press("Escape");
    await pc.waitForTimeout(500);
    const kept = { md: await pc.evaluate(() => window.__app.source()), at: await pc.evaluate(() => location.pathname + location.search) };
    check("PRO: New presentation asks first, and Esc keeps the deck", asked && kept.md === before.md && kept.at === before.at, JSON.stringify(kept.at));
    // made: a share and an address of its own; the deck before stays as it was
    await pc.evaluate(() => window.__fileRequest("new"));
    await pc.waitForTimeout(300);
    await pc.keyboard.type("Uusi pakka");
    await pc.keyboard.press("Enter");
    await pc.waitForTimeout(3000);
    const made = { md: await pc.evaluate(() => window.__app.source()), at: await pc.evaluate(() => location.pathname + location.search), ids: shareId() };
    const newId = made.ids.find((k) => k !== id) || "";
    check("PRO: a new presentation gets its own share and address", made.ids.length === 2 && made.at === "/s/" + newId + "?edit" && made.md.startsWith("# Uusi pakka") && fakeDb.get("shares/" + newId)?.md === made.md && fakeDb.get("shares/" + id).md === mergedMd,
      JSON.stringify({ at: made.at, ids: made.ids }));
    // the last change of a deck reaches its share although another is made at once
    await pc.evaluate(() => window.__app.setSource(window.__app.source() + "\n## Viimeinen muutos\n"));
    await pc.waitForTimeout(1700);
    await pc.evaluate(() => window.__fileRequest("new"));
    await pc.waitForTimeout(300);
    await pc.keyboard.press("Enter");
    await pc.waitForTimeout(3000);
    check("PRO: a deck's last change is saved to its share before a new one is made", fakeDb.get("shares/" + newId).md.includes("## Viimeinen muutos") && shareId().length === 3);
    // File → Duplicate: the deck saved first, then a copy with its own share
    // and address, its Markdown retitled and its files with it
    await pc.evaluate(() => window.__app.setSource("# Alkuperäinen\n\n## Kuva\n\n![kuva](media/cloud-pic.png)\n"));
    await pc.setInputFiles("#fileadd", [path.join(dir, "cloud-pic.png")]);
    await pc.waitForTimeout(800);
    const origAt = await pc.evaluate(() => location.pathname);
    const origId = origAt.replace(/^\/s\//, "");
    await pc.evaluate(() => window.__fileRequest("duplicate"));
    await pc.waitForTimeout(300);
    // the copy's name is asked first: the suggestion, all selected; Esc
    // makes nothing
    const dupAsk = await pc.evaluate(() => JSON.parse(window.__app.newDeckPlan()));
    await pc.keyboard.press("Escape");
    await pc.waitForTimeout(800);
    check("PRO: Duplicate asks the copy's name, suggested; Esc keeps the deck",
      dupAsk.dup === true && /^Alkuperäinen \((copy|kopio)\)$/.test(dupAsk.name) && shareId().length === 3 && (await pc.evaluate(() => location.pathname)) === origAt,
      JSON.stringify({ dupAsk, ids: shareId() }));
    await pc.evaluate(() => window.__fileRequest("duplicate"));
    await pc.waitForTimeout(300);
    await pc.keyboard.press("Enter");
    await pc.waitForTimeout(3000);
    const dup = { md: await pc.evaluate(() => window.__app.source()), at: await pc.evaluate(() => location.pathname + location.search), ids: shareId() };
    const dupId = dup.ids.find((k) => k !== id && k !== newId && k !== origId) || "";
    const orig = fakeDb.get("shares/" + origId);
    check("PRO: Duplicate makes a copy with its own share, address, files and name",
      dup.ids.length === 4 && dup.at === "/s/" + dupId + "?edit" && /^# Alkuperäinen \((copy|kopio)\)\n/.test(dup.md) && dup.md.includes("## Kuva")
        && fakeDb.get("shares/" + dupId)?.md === dup.md && (fakeDb.get("shares/" + dupId)?.files || []).some((f) => f.path === "media/cloud-pic.png")
        && orig?.md.startsWith("# Alkuperäinen\n") && (orig.files || []).some((f) => f.path === "media/cloud-pic.png"),
      JSON.stringify({ at: dup.at, ids: dup.ids, md: dup.md.slice(0, 40) }));
    // File → New presentation, then New → Datasheet saved: the workbook goes
    // to the new deck's own share, and no second share is made
    {
      const before = shareId();
      await pc.evaluate(() => window.__fileRequest("new"));
      await pc.waitForTimeout(300);
      await pc.keyboard.type("Vuokra ja menot");
      await pc.keyboard.press("Enter");
      await pc.waitForTimeout(3000);
      // Kuukausi | Vuokra, 2026-01 | 950, as the MCP server's write_workbook writes it
      const book = [...fs.readFileSync(new URL("./fixtures/sheet-1.xlsx", import.meta.url))];
      await pc.evaluate((b) => window.__saveWorkbook("data/sheet-1.xlsx", new Uint8Array(b).buffer), book);
      await pc.waitForTimeout(4000);
      const made = shareId().filter((k) => !before.includes(k));
      const sh = made.length ? fakeDb.get("shares/" + made[0]) : null;
      const at = await pc.evaluate(() => location.pathname + location.search);
      check("PRO: a new deck's datasheet is saved to its share",
        made.length === 1 && (sh?.files || []).some((f) => f.path === "data/sheet-1.xlsx") && at === "/s/" + made[0] + "?edit",
        JSON.stringify({ made, at, files: (sh?.files || []).map((f) => f.path), md: sh?.md }));
    }
    // a file that fails while the share is made (Duplicate of the deck
    // above, its workbook with it): the copy keeps that share, its address
    // names it, and the next save sends the file again
    {
      const before = shareId();
      failPuts = 1;
      await pc.evaluate(() => window.__fileRequest("duplicate"));
      await pc.waitForTimeout(300);
      // a name typed over the selected suggestion is the copy's
      await pc.keyboard.type("Toinen kopio");
      await pc.keyboard.press("Enter");
      await pc.waitForTimeout(3500);
      const ids1 = shareId().filter((k) => !before.includes(k));
      const at1 = await pc.evaluate(() => location.pathname);
      await pc.evaluate(() => window.__app.setSource(window.__app.source() + "\n## Uudelleen\n"));
      await pc.waitForTimeout(4000);
      const ids2 = shareId().filter((k) => !before.includes(k));
      const sh = ids2.length ? fakeDb.get("shares/" + ids2[0]) : null;
      check("PRO: a share whose file failed is kept, and the file goes on the next save",
        ids1.length === 1 && ids2.length === 1 && at1 === "/s/" + ids1[0] && (sh?.files || []).some((f) => f.path === "data/sheet-1.xlsx") && sh.md.includes("## Uudelleen") && sh.md.startsWith("# Toinen kopio\n"),
        JSON.stringify({ ids1, ids2, at1, files: (sh?.files || []).map((f) => f.path) }));
    }
    // the user's own shares this browser does not keep: listed in File →
    // Presentations…, and opened from the cloud; one an assistant made after
    // sign-in (the MCP server writes shares/{id} with owner = the user) is
    // there as the window opens. The Files tab lists the deck's files only.
    // (kept since the start of the PRO checks, so the list read at sign-in has them)
    fakeDb.set("shares/zzMadeByAi1", { name: "Tekoälyn tekemä", md: "# Tekoäly\n", theme: "aurora", css: null, owner: "u1", deck: "mcp", source: "mcp", files: [], created: Date.now() });
    await pc.evaluate(() => window.__openDecks());
    await pc.waitForFunction(() => window.__app.panels.decksJson.includes("zzMadeByAi1"), null, { timeout: 8000 }).catch(() => {});
    const deckList = await pc.evaluate(() => { try { return JSON.parse(window.__app.panels.decksJson); } catch (_) { return null; } });
    const listed = !!deckList && deckList.rows.some((r) => r.id === "cloud:zzCloudOnly1" && r.cloudOnly);
    const madeByAi = !!deckList && deckList.rows[0]?.id === "cloud:zzMadeByAi1";
    const other = await pc.evaluate(() => window.__app.panels.decksJson.includes("zzSomeoneElse"));
    await pc.evaluate(() => window.__app.panels.closeShare());
    await pc.evaluate(() => window.__app.showTab("files"));
    await pc.evaluate(() => window.__fileRequest("noop"));
    await pc.waitForFunction(() => window.__app.panels.filesJson.includes("\"files\""), null, { timeout: 8000 }).catch(() => {});
    const filesOnly = await pc.evaluate(() => { try { const j = JSON.parse(window.__app.panels.filesJson); return !("docs" in j) && !window.__app.panels.filesJson.includes("zzCloudOnly1"); } catch (_) { return false; } });
    check("PRO: File → Presentations… lists the user's cloud decks with this browser's, an assistant's new one first; the Files tab does not",
      listed && madeByAi && !other && filesOnly, JSON.stringify({ rows: deckList?.rows?.map((r) => r.id), filesOnly, files: await pc.evaluate(() => window.__app.panels.filesJson.slice(0, 300)) }));
    await pc.evaluate(() => window.__fileRequest("doc:cloud:zzCloudOnly1"));
    await pc.waitForTimeout(2000);
    const opened = { md: await pc.evaluate(() => window.__app.source()), at: await pc.evaluate(() => location.pathname + location.search) };
    check("PRO: a cloud deck opens from the cloud", opened.md.startsWith("# Vain pilvessä"), JSON.stringify(opened));
    // a copy left while its pictures still go to its new share, opened again
    // from the cloud's list (Duplicate, then the copy's row): it is that
    // share's deck already, not a second one, and its picture stays with it
    {
      fakeFiles.set("shares/zzWithPic/media/kansi.png", { type: "image/png", buf: fs.readFileSync(path.join(dir, "cloud-pic.png")) });
      fakeDb.set("shares/zzWithPic", { name: "Kuvallinen", md: "# Kuvallinen\n\n## Kansi\n\n![k](media/kansi.png)\n", theme: "aurora", css: null, owner: "u1", deck: "mcp", source: "mcp", created: 1000,
        files: [{ path: "media/kansi.png", type: "image/png", size: 68, url: url + "__fakefiles/" + encodeURIComponent("shares/zzWithPic/media/kansi.png") }] });
      await pc.evaluate(() => window.__fileRequest("doc:cloud:zzWithPic"));
      await pc.waitForTimeout(1500);
      const before = shareId();
      putDelay = 6000;
      await pc.evaluate(() => window.__fileRequest("duplicate"));
      await pc.waitForTimeout(300);
      await pc.keyboard.press("Enter");
      await pc.waitForFunction((b) => window.__app.source().startsWith("# Kuvallinen ("), null, { timeout: 8000 }).catch(() => {});
      await pc.waitForTimeout(1000);
      const copyId = shareId().find((k) => !before.includes(k)) || "";
      const midway = (fakeDb.get("shares/" + copyId)?.files || []).length;
      await pc.evaluate((k) => window.__fileRequest("doc:cloud:" + k), copyId);
      putDelay = 0;
      await pc.waitForTimeout(9000);
      const reopened = { md: (await pc.evaluate(() => window.__app.source())).slice(0, 24), files: await pc.evaluate(() => window.__docFiles()) };
      const sameDeck = await pc.evaluate((k) => window.__docState().cloud === k, copyId);
      const rows = await pc.evaluate(async (k) => (await window.__allDocs()).filter((d) => d.id === "cloud:" + k).length, copyId);
      check("PRO: a copy opened from the cloud while its pictures still go keeps them, as the same deck",
        !!copyId && midway === 0 && reopened.files.includes("media/kansi.png") && sameDeck && rows === 0 && (fakeDb.get("shares/" + copyId)?.files || []).some((f) => f.path === "media/kansi.png"),
        JSON.stringify({ copyId, midway, reopened, sameDeck, rows, share: (fakeDb.get("shares/" + copyId)?.files || []).map((f) => f.path) }));
    }
    // every shared deck opens with Sliqtly's intro (web/brand.js), a PRO
    // owner's too, and the show begins when it ends by itself
    // (looked at as the page's HTML is read: a slow load may outlast the intro)
    await pc.addInitScript(() => document.addEventListener("DOMContentLoaded", () => { window.__introEarly = !document.getElementById("brandIntro").hidden; }));
    await pc.goto(url.replace(/\/$/, "") + "/s/zzSomeoneElse");
    await pc.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const proShare = await pc.evaluate(() => ({ intro: window.__introEarly === true, viewer: document.body.classList.contains("viewer") }));
    check("a PRO owner's share opens with the intro too", proShare.viewer && proShare.intro, JSON.stringify(proShare));
    await pc.waitForFunction(() => document.getElementById("brandIntro").hidden, null, { timeout: 20000 }).catch(() => {});
    const after = await pc.evaluate(() => ({ intro: !document.getElementById("brandIntro").hidden, mode: JSON.parse(window.__app.layoutJson()).mode }));
    check("the intro ends by itself and the show begins", !after.intro && after.mode === "present", JSON.stringify(after));
    // an address that turns out to show nothing: the intro the page's HTML
    // put up goes again
    await pc.goto(url.replace(/\/$/, "") + "/s/zzNoSuchShare");
    await pc.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pc.waitForFunction(() => document.getElementById("brandIntro").hidden, null, { timeout: 20000 }).catch(() => {});
    const gone = await pc.evaluate(() => ({ intro: !document.getElementById("brandIntro").hidden, viewer: document.body.classList.contains("viewer") }));
    check("a share that is not found leaves no intro over the page", !gone.intro && !gone.viewer, JSON.stringify(gone));
    // a view of some slides (?slides=): only their sections, and still only
    // them after the deck changed in the cloud
    fakeDb.set("shares/zzSliced", { name: "Osa", owner: "u2", created: 1000, files: [],
      md: "---\nslide-split-level: 2\n---\n\n## Yksi\n\na\n\n## Kaksi\n\nb\n\n## Kolme\n\nc\n" });
    await pc.goto(url.replace(/\/$/, "") + "/s/zzSliced?slides=kaksi,kolme");
    await pc.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const sliced = await pc.evaluate(() => ({ md: window.__app.source(), n: window.__app.deck.slideCount(), view: document.body.classList.contains("slidesView") }));
    check("a share's view of some slides shows only them", sliced.n === 2 && sliced.view && sliced.md.includes("## Kaksi") && !sliced.md.includes("## Yksi"), JSON.stringify(sliced));
    fakeDb.set("shares/zzSliced", { ...fakeDb.get("shares/zzSliced"), md: "---\nslide-split-level: 2\n---\n\n## Uusi\n\nz\n\n## Yksi\n\na\n\n## Kaksi\n\nb2\n\n## Kolme\n\nc\n", updated: Date.now() });
    await pc.evaluate(() => window.__followShare("zzSliced"));
    const followed = await pc.evaluate(() => ({ md: window.__app.source(), n: window.__app.deck.slideCount() }));
    check("…and follows the deck's changes to them, not the slides added", followed.n === 2 && followed.md.includes("b2") && !followed.md.includes("## Uusi"), JSON.stringify(followed));
    // A shared deck read in the player: its workbook is among the deck's
    // files, so a ```sheet naming the one sheet of a one-sheet book (the
    // still reads data/<book>-<Sheet>.csv) is drawn from it, and the live
    // sheet would open it rather than EVGSheets' demo workbook.
    const bookPath = "shares/zzSheetBook/data/kulut.xlsx";
    const bookBytes = fs.readFileSync(new URL("./fixtures/kulut.xlsx", import.meta.url));
    fakeFiles.set(bookPath, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buf: bookBytes });
    fakeDb.set("shares/zzSheetBook", { name: "Kirja", owner: "u2", created: 1000,
      md: "# Kirja\n\n## Taulukko\n\n```sheet\ndata/kulut.xlsx\nsheet: Kulut\nrows: 8\n```\n",
      files: [{ path: "data/kulut.xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: bookBytes.length, url: url.replace(/\/$/, "") + "/__fakefiles/" + encodeURIComponent(bookPath) }] });
    await pc.goto(url.replace(/\/$/, "") + "/s/zzSheetBook");
    await pc.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pc.waitForFunction(() => { const u = window.__app.deck.tables[0]; return !!u && u.loaded; }, null, { timeout: 15000 }).catch(() => {});
    const readBook = await pc.evaluate(async () => {
      const u = window.__app.deck.tables[0];
      return { viewer: document.body.classList.contains("viewer"), loaded: !!u && u.loaded, rows: u ? u.rows : 0, path: u ? u.path : "", files: await window.__docFiles() };
    });
    check("a shared deck's one-sheet workbook: the ```sheet still reads data/<book>-<Sheet>.csv, the player has the .xlsx",
      readBook.viewer && readBook.loaded && readBook.rows === 6 && readBook.path === "data/kulut-Kulut.csv" && readBook.files.includes("data/kulut.xlsx"), JSON.stringify(readBook));
    check("no page errors with PRO", perr.length === 0, perr.join(" | "));
    await ctx.close();
  }

  // Someone else's deck opened at its editor's address (/s/{id}?edit, signed
  // out): a copy of their own, kept only once they change it, the share's
  // own CSS counting as it was opened. Untouched, nothing is kept, and the
  // site's plain address opens the welcome deck with no #doc.
  {
    const share = { md: "# Toisen pakka\n\n## Dia\n\nteksti\n", theme: "aurora", css: "h1 { color: #c00; }", owner: "someoneElse", deck: "dElse", name: "Toisen pakka", files: [] };
    const fake = `(() => {
      const ref = (c, id) => ({ get: async () => ({ exists: c === "shares", data: () => (${JSON.stringify(share)}) }) });
      const firestore = () => ({ collection: (c) => ({ doc: (id) => ref(c, id) }) });
      const auth = () => ({ onAuthStateChanged(cb) { setTimeout(() => cb(null), 0); return () => {}; }, signOut() {} });
      window.firebase = { auth, firestore, storage: () => ({}) };
    })();`;
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 820 } });
    await ctx.route(/^https:\/\/www\.gstatic\.com\/firebasejs\//, (r) => r.fulfill({ contentType: "text/javascript", body: /app-compat/.test(r.request().url()) ? fake : "" }));
    await ctx.route(/\/__\/firebase\/init\.js/, (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
    await ctx.route(/\/s\/[A-Za-z0-9]+(\?|$)/, (r) => r.fulfill({ contentType: "text/html", body: fs.readFileSync(path.join(distDir, "index.html")) }));
    const pc = await ctx.newPage();
    const cerr = [];
    pc.on("pageerror", (e) => cerr.push(e.message));
    await pc.goto(url.replace(/\/$/, "") + "/s/zzOthersDeck?edit");
    await pc.waitForFunction(() => window.__pageStarted === true && window.__app.source().startsWith("# Toisen pakka"), null, { timeout: 90000 });
    await pc.waitForTimeout(2500); // the 1.5 s save has had its turn
    const untouched = await pc.evaluate(() => ({ kept: localStorage.getItem("evgp.doc"), at: location.pathname + location.hash }));
    check("someone else's deck at /s/{id}?edit with its own CSS is not kept until changed", !untouched.kept && !untouched.at.includes("doc="), JSON.stringify(untouched));
    await pc.goto(url);
    await pc.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pc.waitForTimeout(500);
    const home = await pc.evaluate(() => ({ md: window.__app.source(), hash: location.hash }));
    check("after it, the site's plain address opens the welcome deck with no #doc", home.md.startsWith("---\ntitle: Sliqtly - Demo") && home.hash === "", JSON.stringify({ ...home, md: home.md.slice(0, 80) }));
    // reloaded again and again, the copy (a new one each time) has one tab
    for (let i = 0; i < 3; i++) {
      await pc.goto(url.replace(/\/$/, "") + "/s/zzOthersDeck?edit");
      await pc.waitForFunction(() => window.__pageStarted === true && window.__app.source().startsWith("# Toisen pakka"), null, { timeout: 90000 });
    }
    await pc.waitForTimeout(500);
    const row = await pc.evaluate(() => window.__app.deckTabsState().split("\n").slice(1).map((l) => l.split("\t")[1]));
    check("reloads of a copy not kept leave one tab for it", row.filter((l) => l === "Toisen pakka").length === 1, JSON.stringify(row));
    await pc.evaluate(() => window.__app.setSource(window.__app.source() + "\n## Oma lisäys\n"));
    await pc.waitForTimeout(2500);
    const changed = await pc.evaluate(() => ({ kept: localStorage.getItem("evgp.doc"), hash: location.hash }));
    // someone else's deck is shown, never copied: a change keeps nothing
    check("changed, someone else's deck is still not copied, with no #doc in the address", !changed.kept && !changed.hash.includes("doc="), JSON.stringify(changed));
    check("no page errors opening someone else's deck", cerr.length === 0, cerr.join(" | "));
    await ctx.close();
  }

  // a first visit (nothing kept in this browser) opens the welcome deck in
  // English, with a card that starts a deck of one's own
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 760 }, locale: "en-US" });
    const pw = await ctx.newPage();
    const werr = [];
    pw.on("pageerror", (e) => werr.push(e.message));
    // the deck's own pictures, beside it in samples/welcome/
    const pics = [];
    pw.on("response", (r) => { if (r.url().includes("/samples/welcome/")) pics.push(r.status() + " " + new URL(r.url()).pathname); });
    await pw.goto(url);
    await pw.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const first = await pw.evaluate(() => ({
      md: window.__app.source().slice(0, 200),
      card: !!document.getElementById("welcomeCard"),
      theme: document.getElementById("theme").value,
    }));
    check("first visit: the welcome deck opens, in English on Aurora, with the welcome card", first.md.includes("# Sliqtly {bg=media/bg.png") && first.md.includes("## Publishing process") && first.card && first.theme === "aurora", JSON.stringify(first));
    check("first visit: the welcome deck's pictures come from samples/welcome/", ["bg.png", "logo.svg", "radial.xml"].every((f) => pics.some((p) => p.startsWith("200 ") && p.includes("/media/" + f))), pics.join(", "));
    const files = await pw.evaluate(async () => (await window.__docFiles()).sort().join(","));
    check("first visit: the pictures are the deck's files", files === "media/bg.png,media/logo.svg,media/radial.xml", files);
    await pw.click("#welcomeCard button.primary");
    await pw.waitForTimeout(300);
    const started = await pw.evaluate(() => ({ open: window.__app.chartIsOpen(), mode: window.__app.chart.mode, card: !!document.getElementById("welcomeCard") }));
    check("first visit: Start your own deck opens the New presentation window", started.open && started.mode === "newdeck" && !started.card, JSON.stringify(started));
    check("no page errors on a first visit", werr.length === 0, werr.join(" | "));
    await ctx.close();
  }

  // the document settings window: opened from the front matter's popover
  // and from the page's pick, it rewrites the front matter as one undo step
  {
    const pd = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    const derr = [];
    pd.on("pageerror", (e) => derr.push(e.message));
    await pd.goto(url + "?sample=esittely");
    await pd.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const ds = await pd.evaluate(async () => {
      const a = window.__app;
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const tap = (root, id) => { const e = walk(root, id); if (!e) return false; a.pointerDown(e.calculatedX + 6, e.calculatedY + 6, false, 1); a.pointerUp(); return true; };
      const settle = async () => { window.__handleRequests(); await new Promise((r) => setTimeout(r, 400)); };
      const out = {};
      a.setSource("---\ntitle: Q3\nfooter-right: \"{page} / {pages}\"\n---\n\n# Cover\n\n## Two\n\ntext\n");
      a.showTab("md");
      a.openHint(a.hintFor(0, 1));
      a.hintJson();
      out.hintBtn = tap(a.hint.host.lastPage, "hp-docset");
      await settle();
      out.fromHint = a.chartIsOpen() && a.chart.mode;
      a.chartJson();
      out.firstTab = !!walk(a.chart.host.lastPage, "ds-title");
      tap(a.chart.host.lastPage, "ds-tabs-tab-header");
      a.chartJson();
      tap(a.chart.host.lastPage, "ds-t-0");
      a.text("Acme");
      a.chartJson();
      tap(a.chart.host.lastPage, "ds-first");
      out.written = a.source().split("\n").slice(0, 6).join("|");
      a.key("escape", false, false);
      a.undo();
      out.undone = a.source().split("\n").slice(0, 4).join("|");
      a.selectSlide(1);
      a.place();
      const r = a.slideRect;
      { const [px, py] = [r.x + r.w * 0.8, r.y + r.h * 0.75]; a.pointerDown(px, py, false, 1); a.pointerUp(); a.pointerDown(px, py, false, 2); }
      a.pointerUp();
      out.page = [a.pick.sel, a.pickJson().includes("Document settings")];
      a.pickContent();
      await settle();
      out.fromPage = a.chartIsOpen() && a.chart.mode;
      return out;
    });
    check("Document settings opens on the presentation's title", ds.firstTab, JSON.stringify(ds));
    check("Document settings opens from the front matter popover and the page's pick", ds.hintBtn && ds.fromHint === "docset" && ds.page[0] === "page" && ds.page[1] && ds.fromPage === "docset", JSON.stringify(ds));
    check("Document settings writes the front matter and undoes as one step", ds.written === "---|title: Q3|footer-right: \"{page} / {pages}\"|header-left: Acme|header-skip: first|---" && ds.undone === "---|title: Q3|footer-right: \"{page} / {pages}\"|---", JSON.stringify(ds));
    check("no page errors in the document settings", derr.length === 0, derr.join(" | "));
    // Ctrl+Z keeps the slide being worked on: an edit written by a window
    // (Document settings) or by the AI drawer undoes without taking the
    // caret to the front matter or the end, and with nothing to undo the
    // caret stays put
    await pd.evaluate(() => { const a = window.__app; if (a.chartIsOpen()) a.key("escape", false, false); });
    const uk = await pd.evaluate(async () => {
      const a = window.__app;
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const tap = (root, id) => { const e = walk(root, id); if (!e) return false; a.pointerDown(e.calculatedX + 6, e.calculatedY + 6, false, 1); a.pointerUp(); return true; };
      const settle = async () => { window.__handleRequests(); await new Promise((r) => setTimeout(r, 400)); };
      a.setSource("---\ntitle: Q3\n---\n\n# Cover\n\n## Two\n\ntext\n\n## Three\n\nmore\n");
      a.showTab("md");
      a.editor.moveCaret(8, 2, false);
      a.syncEditor();
      const out = { at: [a.selected, a.editor.sel.caret.line] };
      a.openDocSettings("");
      await settle();
      a.chartJson();
      tap(a.chart.host.lastPage, "ds-tabs-tab-header");
      a.chartJson();
      tap(a.chart.host.lastPage, "ds-t-0");
      a.text("Acme");
      a.chartJson();
      out.written = a.source().includes("header-left: Acme");
      a.key("escape", false, false);
      return out;
    });
    const caretNow = () => pd.evaluate(() => [window.__app.selected, window.__app.editor.sel.caret.line, window.__app.editor.sel.caret.col]);
    await pd.keyboard.press("Control+z");
    const ukDoc = await caretNow();
    const ukGone = !(await pd.evaluate(() => window.__app.source().includes("header-left")));
    await pd.keyboard.press("Control+y");
    const ukRedo = await caretNow();
    await pd.keyboard.press("Control+z");
    await pd.keyboard.press("Control+z");
    const ukEmpty = await caretNow();
    await pd.evaluate(() => { const a = window.__app; const lc = a.mdEditor.buf.lineCount(); a.replaceLines(0, lc - 1, a.source().replace("more", "more words")); a.syncEditor(); });
    await pd.keyboard.press("Control+z");
    const ukAi = await caretNow();
    check("Ctrl+Z on Document settings' edit keeps the slide and the caret", uk.written && ukGone && uk.at[0] === 1 && ukDoc[0] === 1 && ukDoc[1] === 8 && ukDoc[2] === 2, JSON.stringify([uk, ukDoc]));
    check("…Ctrl+Y writes it again and the caret moves with its line", ukRedo[0] === 1 && ukRedo[1] === 9 && ukRedo[2] === 2, JSON.stringify(ukRedo));
    check("…with nothing left to undo the caret stays put", ukEmpty[0] === 1 && ukEmpty[1] === 8 && ukEmpty[2] === 2, JSON.stringify(ukEmpty));
    check("…a whole-text rewrite (the AI drawer's) undoes on the same slide", ukAi[0] === 1 && ukAi[1] === 8, JSON.stringify(ukAi));
    // the presentation's own data (front matter keys Sliqtly does not
    // read): a row a key, + Data adds one, and the footer prints it
    const dd = await pd.evaluate(async () => {
      const a = window.__app;
      const walk = (e, id) => { if (e.id === id) return e; for (const k of e.children || []) { const r = walk(k, id); if (r) return r; } return null; };
      const tap = (root, id) => { const e = walk(root, id); if (!e) return false; a.pointerDown(e.calculatedX + 6, e.calculatedY + 6, false, 1); a.pointerUp(); return true; };
      // the window the page's pick opened above goes first, so this one
      // reads this source
      if (a.chartIsOpen()) a.key("escape", false, false);
      a.setSource("---\ntitle: Q3\njira: ACME-400\nfooter-right: \"{jira} · {page}\"\n---\n\n# Cover\n");
      a.showTab("md");
      a.openDocSettings("");
      a.chartJson();
      // the data rows are on the Metadata tab
      tap(a.chart.host.lastPage, "ds-tabs-tab-meta");
      a.chartJson();
      const out = { row: !!walk(a.chart.host.lastPage, "ds-dk-0") && !walk(a.chart.host.lastPage, "ds-dk-1") };
      tap(a.chart.host.lastPage, "ds-dadd");
      a.chartJson();
      tap(a.chart.host.lastPage, "ds-dk-1");
      a.text("Owner");
      a.chartJson();
      tap(a.chart.host.lastPage, "ds-dv-1");
      a.text("Tero");
      a.chartJson();
      tap(a.chart.host.lastPage, "ds-title");
      out.src = a.source().split("\n").slice(0, 6).join("|");
      a.key("escape", false, false);
      return out;
    });
    check("Document settings: the presentation's data as rows, + Data writes a new key", dd.row && dd.src === "---|title: Q3|jira: ACME-400|footer-right: \"{jira} · {page}\"|owner: Tero|---", JSON.stringify(dd));
    // a picture added with the caret in the front matter goes below it,
    // so the front matter stays whole
    const fp = await pd.evaluate(() => {
      const a = window.__app;
      a.setSource("---\ntitle: Q3\nseconds: 1\n---\n\n# Cover\n");
      a.showTab("md");
      a.editor.moveCaret(0, 0, false);
      a.insertPicture("pictures/p.png", "p");
      return a.source();
    });
    check("a picture added from inside the front matter lands after it", fp.startsWith("---\ntitle: Q3\nseconds: 1\n---\n") && fp.indexOf("pictures/p.png") > fp.indexOf("# Cover"), JSON.stringify(fp));
    await pd.close();
  }

  // the address follows the slide, the editor's tab and the presentation,
  // and a reload comes back to them
  {
    const ph = await browser.newPage({ viewport: { width: 1200, height: 760 } });
    await ph.goto(url + "?sample=esittely");
    await ph.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await ph.evaluate(() => { window.__app.selectSlide(2); window.__app.showTab("css"); });
    await ph.waitForFunction(() => /slide=3/.test(location.hash) && /tab=css/.test(location.hash), null, { timeout: 5000 }).catch(() => {});
    const hashed = await ph.evaluate(() => location.hash);
    await ph.reload();
    await ph.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const back = await ph.evaluate(() => ({ slide: JSON.parse(window.__app.layoutJson()).slide, tab: window.__app.editorTab() }));
    await ph.evaluate(() => document.getElementById("present").click());
    await ph.waitForFunction(() => /view=present/.test(location.hash), null, { timeout: 5000 }).catch(() => {});
    await ph.reload();
    await ph.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const shown = await ph.evaluate(() => { const l = JSON.parse(window.__app.layoutJson()); return { mode: l.mode, slide: l.slide, len: history.length }; });
    await ph.close();
    check("the address keeps the slide, the tab and the presentation over a reload", hashed === "#slide=3&tab=css" && back.slide === 2 && back.tab === "css" && shown.mode === "present" && shown.slide === 2, JSON.stringify({ hashed, back, shown }));
    // a new deck kept in this browser: the site's address stays as typed (no
    // #doc), and a reload opens this tab's deck even when another tab saved
    // a deck of its own since; an older link's #doc still opens its deck
    const pctx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
    const pn = await pctx.newPage();
    await pn.goto(url);
    await pn.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pn.evaluate(() => window.__fileRequest("new"));
    await pn.waitForTimeout(300);
    await pn.keyboard.type("Vuokra ja menot");
    await pn.keyboard.press("Enter");
    await pn.waitForFunction(() => !!localStorage.getItem("evgp.doc"), null, { timeout: 8000 }).catch(() => {});
    await pn.waitForTimeout(500);
    const addr = await pn.evaluate(() => location.hash);
    const kept = await pn.evaluate(() => localStorage.getItem("evgp.doc"));
    await pn.evaluate(() => localStorage.setItem("evgp.doc", "some-other-deck"));
    await pn.reload();
    await pn.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pn.waitForTimeout(500);
    const reopened = await pn.evaluate(() => ({ md: window.__app.source().slice(0, 20), at: location.hash }));
    // a page of its own in the same browser (the deck is in its IndexedDB)
    const pl = await pctx.newPage();
    await pn.close();
    await pl.goto(url + "#doc=" + kept);
    await pl.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pl.waitForTimeout(500);
    const linked = await pl.evaluate(() => ({ md: window.__app.source().slice(0, 20), at: location.hash }));
    await pctx.close();
    check("a new deck leaves the address without #doc and a reload opens that deck", addr === "" && !!kept && reopened.md.startsWith("# Vuokra ja menot") && reopened.at === "", JSON.stringify({ addr, kept, reopened }));
    check("an older link's #doc opens its deck and leaves the address", linked.md.startsWith("# Vuokra ja menot") && linked.at === "", JSON.stringify(linked));
  }

  // Versions (web/versions.js) and one deck open in two places. Two tabs of
  // one browser: a change in one shows in the other, edits to different
  // lines are merged, edits to the same line ask, and a version restored
  // reaches both. Then two "devices" over a share kept by this script in
  // place of Firestore and Storage: a change made on one is taken by the
  // other when it gets the focus, edits are merged through the share, and
  // an assistant's edit to the share is taken.
  {
    const verr = [];
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 760 } });
    const tab = async (u) => {
      const p = await ctx.newPage();
      p.on("pageerror", (e) => verr.push(e.message));
      await p.goto(u);
      await p.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
      return p;
    };
    const src = (p) => p.evaluate(() => window.__app.source());
    const edit = (p, from, to) => p.evaluate(([a, b]) => window.__app.setSource(window.__app.source().replace(a, b)), [from, to]);
    // the two tabs settle as fast as this machine lets them: ask until they
    // have (or the time is up, and the check below says how they stand)
    const settled = async (ok, ms = 20000) => {
      for (const end = Date.now() + ms; Date.now() < end; await a.waitForTimeout(250)) if (await ok()) return;
    };
    const agree = (...words) => async () => { const m = [await src(a), await src(b)]; return m[0] === m[1] && words.every((w) => m[0].includes(w)); };
    const base = "# Kaksi ikkunaa\n\n## Yksi\n\nrivi 1\nrivi 2\nrivi 3\n\n## Kaksi\n\nrivi 4\nrivi 5\nrivi 6\n";
    const a = await tab(url);
    await a.evaluate(() => window.__fileRequest("new"));
    await a.waitForTimeout(300);
    await a.keyboard.type("Kaksi ikkunaa");
    await a.keyboard.press("Enter");
    await a.waitForFunction(() => !!localStorage.getItem("evgp.doc"), null, { timeout: 8000 }).catch(() => {});
    await a.evaluate((md) => window.__app.setSource(md), base);
    await a.waitForTimeout(2500);
    const b = await tab(url + "#doc=" + (await a.evaluate(() => localStorage.getItem("evgp.doc"))));
    await edit(a, "rivi 1", "rivi 1 A");
    await b.waitForFunction(() => window.__app.source().includes("rivi 1 A"), null, { timeout: 15000 }).catch(() => {});
    check("versions: a change in one tab shows in the other", (await src(b)).includes("rivi 1 A"));
    await edit(a, "rivi 2", "rivi 2 A");
    await edit(b, "rivi 5", "rivi 5 B");
    await settled(agree("rivi 2 A", "rivi 5 B"));
    const m = [await src(a), await src(b)];
    check("versions: edits to different lines in two tabs are merged", m[0] === m[1] && m[0].includes("rivi 2 A") && m[0].includes("rivi 5 B"), JSON.stringify(m));
    await edit(a, "rivi 3", "rivi 3 A");
    await edit(b, "rivi 3", "rivi 3 B");
    const card = (p) => p.evaluate(() => !!document.getElementById("mergeCard"));
    await settled(async () => (await card(a)) || (await card(b)));
    const asked = (await a.evaluate(() => !!document.getElementById("mergeCard"))) ? a : (await b.evaluate(() => !!document.getElementById("mergeCard"))) ? b : null;
    check("versions: the same line edited in two tabs asks", !!asked);
    if (asked) {
      await asked.evaluate(() => document.querySelector('#mergeCard input[value="both"]').click());
      await asked.evaluate(() => document.querySelector("#mergeCard button.primary").click());
    }
    await settled(agree("rivi 3 A", "rivi 3 B"));
    const both = [await src(a), await src(b)];
    check("versions: both kept as asked, and the tabs agree", both[0] === both[1] && both[0].includes("rivi 3 A") && both[0].includes("rivi 3 B"), JSON.stringify(both));
    await a.evaluate(() => document.getElementById("history").click());
    await a.waitForSelector("#versions .vItem", { timeout: 8000 }).catch(() => {});
    await a.fill("#versions .vSave input", "Ennen palautusta");
    await a.click("#versions .vSave button");
    await a.waitForFunction(() => [...document.querySelectorAll("#versions .vMsg")].some((e) => e.textContent === "Ennen palautusta"), null, { timeout: 5000 }).catch(() => {});
    const msgs = await a.evaluate(() => [...document.querySelectorAll("#versions .vMsg")].map((e) => e.textContent));
    check("versions: the history lists versions, one saved by hand with its message", msgs.length >= 3 && msgs[0] === "Ennen palautusta", JSON.stringify(msgs));
    const tops = await a.$$("#versions .vItem .vTop");
    await tops[tops.length - 1].click();
    await a.waitForTimeout(400);
    await tops[tops.length - 2].click();
    await a.waitForTimeout(400);
    const links = await a.$$("#versions .vLink");
    if (links.length) await links[links.length - 1].click();
    await a.waitForTimeout(300);
    const diff = await a.evaluate(() => [...document.querySelectorAll("#versions .vDiff")].map((e) => e.textContent).join("\n"));
    check("versions: a version's changes as a unified diff", /^@@ /m.test(diff) && /^[-+]rivi/m.test(diff), diff.slice(0, 120));
    const before = await src(a);
    // View version: the version's slides in a frame, read only; the deck
    // in the editor stays as it is, Back closes the view
    await a.evaluate(() => [...document.querySelectorAll("#versions .vBody .vShow")].find((x) => x.offsetParent).click());
    const frame = await (await a.waitForSelector("#versionView iframe", { timeout: 8000 })).contentFrame();
    await frame.waitForFunction(() => window.__pageStarted === true && document.body.classList.contains("viewer") && window.__app.source().length > 0, null, { timeout: 90000 }).catch(() => {});
    const seen = await frame.evaluate(() => ({ md: window.__app.source(), mode: JSON.parse(window.__app.layoutJson()).mode })).catch((e) => ({ md: "", mode: String(e) }));
    check("versions: View version shows that version's slides in the viewer", seen.md.includes("Kaksi ikkunaa") && seen.md !== before && !seen.md.includes("rivi 3 A") && seen.mode === "present", JSON.stringify(seen).slice(0, 160));
    await a.waitForTimeout(2000);
    check("versions: viewing a version leaves the open deck as it is", (await src(a)) === before);
    await a.click("#versionView .vRow button:not(.primary)");
    check("versions: Back closes the view, the history stays", await a.evaluate(() => !document.getElementById("versionView") && !!document.getElementById("versions")));
    await a.evaluate(() => [...document.querySelectorAll("#versions .vBody .vRestore")].find((x) => x.offsetParent).click());
    await a.waitForTimeout(1500);
    const restored = await src(a);
    await b.waitForFunction((t) => window.__app.source() === t, restored, { timeout: 8000 }).catch(() => {});
    check("versions: the version restored is the one that was viewed", restored === seen.md);
    check("versions: a version restored, and the other tab follows", restored !== before && !restored.includes("rivi 3 A") && (await src(b)) === restored, JSON.stringify(restored));
    await ctx.close();

    // two devices and a share
    const shares = {};
    const objects = {};
    const ops = {
      share(deck) { const id = "check" + (Object.keys(shares).length + 1) + "share"; shares[id] = { ...deck, owner: "u1", head: null, log: [] }; return id; },
      saveShare(id, deck, since) {
        const cur = shares[id];
        if (since.md != null && cur.md !== since.md) return { error: "changed-elsewhere" };
        Object.assign(cur, deck);
        return cur.files;
      },
      load(id) { return shares[id] || null; },
      put(s, o, b64) { objects[s + "/" + o] = b64; return true; },
      get(s, o) { return objects[s + "/" + o] || null; },
      push(s, expect, head, entries) {
        const cur = shares[s];
        if (cur.head !== (expect || null) && cur.head !== head) return { ok: false, head: cur.head, log: cur.log };
        const seen = new Set(cur.log.map((e) => e.id));
        cur.log = cur.log.concat(entries.filter((e) => !seen.has(e.id)));
        cur.head = head;
        return { ok: true, head, log: cur.log };
      },
    };
    const device = async () => {
      const dc = await browser.newContext({ viewport: { width: 1200, height: 760 } });
      await dc.exposeFunction("__cloud", (op, args) => JSON.stringify(ops[op](...JSON.parse(args))));
      const p = await dc.newPage();
      p.on("pageerror", (e) => verr.push(e.message));
      await p.goto(url);
      await p.waitForFunction(() => window.__pageStarted === true && !!window.sliqtly, null, { timeout: 90000 });
      await p.evaluate(() => {
        const call = async (op, ...args) => {
          const r = JSON.parse(await window.__cloud(op, JSON.stringify(args)));
          if (r && r.error) throw Object.assign(new Error(r.error), { code: r.error });
          return r;
        };
        const b64 = (u8) => { let s = ""; for (const x of u8) s += String.fromCharCode(x); return btoa(s); };
        const asUrl = async (f) => {
          const blob = f.data instanceof Blob ? f.data : new Blob([f.data ?? ""], { type: f.type || "text/plain" });
          return { path: f.path, type: f.type || blob.type, size: blob.size, url: "data:application/octet-stream;base64," + b64(new Uint8Array(await blob.arrayBuffer())) };
        };
        const deckOf = async (d) => ({ name: d.name, md: d.md, theme: d.theme || "", css: d.css ?? null, files: await Promise.all((d.files || []).map(asUrl)) });
        Object.assign(window.sliqtly, {
          user: () => ({ uid: "u1" }),
          signedIn: async () => ({ uid: "u1" }),
          mayChange: (cur) => cur.owner === "u1",
          share: async (d) => call("share", await deckOf(d)),
          saveShare: async (id, d, since) => call("saveShare", id, await deckOf(d), { md: since.md }),
          loadShare: (id) => call("load", id),
          readHead: (id) => call("load", id),
          putObject: (s, o, bytes) => call("put", s, o, b64(bytes)),
          getObject: async (s, o) => {
            const x = await call("get", s, o);
            return x ? Uint8Array.from(atob(x), (c) => c.charCodeAt(0)) : null;
          },
          pushHead: (s, e, h, entries) => call("push", s, e, h, entries),
        });
        window.dispatchEvent(new Event("sliqtly:user"));
      });
      return { p, dc };
    };
    const A = await device();
    await A.p.evaluate(() => window.__fileRequest("new"));
    await A.p.waitForTimeout(300);
    await A.p.keyboard.type("Kaksi konetta");
    await A.p.keyboard.press("Enter");
    await A.p.waitForTimeout(500);
    await A.p.evaluate((md) => window.__app.setSource(md), base.replace("Kaksi ikkunaa", "Kaksi konetta"));
    for (let i = 0; i < 40 && !(Object.values(shares)[0]?.md || "").includes("rivi 6"); i++) await A.p.waitForTimeout(250);
    await A.p.evaluate(() => window.__checkElsewhere());
    await A.p.waitForTimeout(1500);
    const id = Object.keys(shares)[0];
    check("versions: a PRO deck's versions go up beside its share", !!id && !!shares[id].head && Object.keys(objects).length >= 3, String(Object.keys(objects).length));
    const B = await device();
    await B.p.evaluate((x) => window.__fileRequest("doc:cloud:" + x), id);
    await B.p.waitForTimeout(2500);
    await edit(B.p, "rivi 1", "rivi 1 B");
    for (let i = 0; i < 40 && !shares[id].md.includes("rivi 1 B"); i++) await B.p.waitForTimeout(250);
    await A.p.evaluate(() => window.dispatchEvent(new Event("focus")));
    await A.p.waitForFunction(() => window.__app.source().includes("rivi 1 B"), null, { timeout: 8000 }).catch(() => {});
    check("versions: the other device's change is taken when the window gets the focus", (await src(A.p)).includes("rivi 1 B"));
    await edit(A.p, "rivi 2", "rivi 2 A");
    await edit(B.p, "rivi 5", "rivi 5 B");
    await A.p.waitForTimeout(6000);
    for (let i = 0; i < 2; i++) {
      await A.p.evaluate(() => window.__checkElsewhere());
      await B.p.evaluate(() => window.__checkElsewhere());
      await A.p.waitForTimeout(3000);
    }
    const d = [await src(A.p), await src(B.p), shares[id].md];
    check("versions: edits on two devices are merged through the share", d[0] === d[1] && d[1] === d[2] && d[0].includes("rivi 2 A") && d[0].includes("rivi 5 B"), JSON.stringify(d));
    shares[id].md = shares[id].md.replace("rivi 6", "rivi 6 AI");
    await A.p.evaluate(() => window.__checkElsewhere());
    await A.p.waitForFunction(() => window.__app.source().includes("rivi 6 AI"), null, { timeout: 8000 }).catch(() => {});
    check("versions: an assistant's edit to the share is taken", (await src(A.p)).includes("rivi 6 AI"));
    await A.dc.close();
    await B.dc.close();
    check("no page errors with versions", verr.length === 0, verr.join(" | "));
  }

  // The Files tab as a data table (web/fileclip.js, UiPick): files ticked
  // in one deck are copied, a deck in another tab pastes them (a taken name
  // gets -2, a file already there is left be), and ticked files are deleted
  // together.
  {
    const ctx = await browser.newContext({ viewport: { width: 1300, height: 820 } });
    const fdir = fs.mkdtempSync(path.join(os.tmpdir(), "evgp-clip-"));
    fs.writeFileSync(path.join(fdir, "cars.json"), "[{\"a\":1}]");
    fs.writeFileSync(path.join(fdir, "ohlc.json"), "[{\"o\":2}]");
    fs.writeFileSync(path.join(fdir, "sales.csv"), "kk,euroa\ntammi,1\n");
    const deck = async (sample) => {
      const pg = await ctx.newPage();
      await pg.goto(url + "?sample=" + sample);
      await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
      await pg.evaluate(() => { window.__app.setSource(window.__app.source() + "\n"); window.__app.showTab("files"); });
      await pg.waitForTimeout(1500);
      return pg;
    };
    const ask = (pg, r) => pg.evaluate((r) => { const a = window.__app; a.panels.requests.push(r); a.takePanels(); window.__handleRequests(); }, r);
    const files = (pg) => pg.evaluate(() => window.__docFiles()).then((l) => l.sort());
    const A = await deck("esittely");
    await A.setInputFiles("#fileadd", ["cars.json", "ohlc.json", "sales.csv"].map((f) => path.join(fdir, f)));
    await A.waitForFunction(() => window.__app.panels.filesJson.includes("sales.csv"), null, { timeout: 8000 }).catch(() => {});
    const ticked = await A.evaluate(() => {
      const pk = window.__app.panels.filesPick;
      pk.toggle("data/cars.json");
      pk.extendTo("data/sales.csv");
      return pk.selected();
    });
    await ask(A, "files:copy:data/cars.json\ndata/sales.csv");
    await A.waitForTimeout(800);
    const B = await deck("uutta");
    // the same name with other contents in B: pasted beside it
    fs.mkdirSync(path.join(fdir, "b"));
    fs.writeFileSync(path.join(fdir, "b", "ohlc.json"), "[{\"o\":3}]");
    await B.setInputFiles("#fileadd", [path.join(fdir, "b", "ohlc.json")]);
    await B.waitForTimeout(800);
    await ask(A, "files:copy:data/cars.json\ndata/ohlc.json\ndata/sales.csv");
    await B.waitForFunction(() => (JSON.parse(window.__app.panels.filesJson || "{}").clip || {}).count === 3, null, { timeout: 8000 }).catch(() => {});
    const clipB = await B.evaluate(() => JSON.parse(window.__app.panels.filesJson).clip);
    await B.evaluate(() => window.__fileRequest("paste"));
    await B.waitForTimeout(800);
    const pasted = await files(B);
    await B.evaluate(() => window.__fileRequest("paste"));
    await B.waitForTimeout(800);
    const again = await files(B);
    await ask(B, "files:delmany:data/ohlc.json\ndata/ohlc-2.json");
    await B.waitForTimeout(800);
    await B.evaluate(() => window.__app.showTab("files"));
    await B.waitForTimeout(800);
    const deleted = await files(B);
    check("Files: shift-click ticks the rows between", ticked.join() === "data/cars.json,data/ohlc.json,data/sales.csv", ticked.join());
    check("Files: another tab offers Paste for what was copied", clipB && clipB.count === 3, JSON.stringify(clipB));
    check("Files: Paste adds the copies, a taken name gets -2", ["data/cars.json", "data/ohlc.json", "data/ohlc-2.json", "data/sales.csv"].every((p) => pasted.includes(p)) && pasted.length === 4, pasted.join());
    check("Files: pasting again adds nothing that is already there", again.length === pasted.length, again.join());
    check("Files: ticked files are deleted together", deleted.join() === "data/cars.json,data/sales.csv", deleted.join());
    await ctx.close();
  }

  // A tab pressed while the deck before was still loading its files: the
  // deck pressed is the one shown, and the files of the one left (still on
  // their way) never land in it (a Kikigo deck's pictures showed up in
  // another deck's Files this way).
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    const pg = await ctx.newPage();
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pg.route("**/samples/pelit/apps/**", async (r) => { await new Promise((ok) => setTimeout(ok, 2500)); await r.continue(); });
    const go = (k) => pg.evaluate((k) => { window.__app.request("deck:switch:" + k); window.__handleRequests(); }, k);
    await go("sample:pelit");
    await pg.waitForTimeout(400);
    await go("sample:welcome");
    await pg.waitForFunction(() => window.__app.deckTabFront() === "sample:welcome" && /Sliqtly - Demo/.test(window.__app.source()), null, { timeout: 60000 }).catch(() => {});
    // the slow files of the deck left have come by now
    await pg.waitForTimeout(4000);
    const got = await pg.evaluate(async () => ({ front: window.__app.deckTabFront(), md: window.__app.source().slice(0, 40), files: await window.__docFiles() }));
    check("Deck tabs: the deck pressed last is shown, not the one still loading", got.front === "sample:welcome" && /Sliqtly - Demo/.test(got.md), JSON.stringify(got.front));
    check("Deck tabs: the files of a deck left while loading do not land in the next", !got.files.some((f) => f.startsWith("apps/")), got.files.join());
    await ctx.close();
  }

  // View or Edit (src/PresEditMode.rgr): with Settings at View a deck opens
  // to be read on the View tab, a key typed changes nothing and says to press
  // Edit; ✎ Edit opens the Markdown and takes keys, ✓ Save keeps a "Saved"
  // version and goes back to View.
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    await ctx.addInitScript(() => { try { localStorage.setItem("sliqtly.openIn", "view"); } catch (_) {} });
    const pg = await ctx.newPage();
    const verr = [];
    pg.on("pageerror", (e) => verr.push(e.message));
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const st = () => pg.evaluate(() => ({ editing: window.__app.isEditing(), tab: window.__app.editorTab(), len: window.__app.source().length }));
    const opened = await st();
    check("View: a deck opens to be read, on the View tab", !opened.editing && opened.tab === "view", JSON.stringify(opened));
    const chrome = await pg.evaluate(() => JSON.stringify(JSON.parse(window.__app.chromeJson()).list).includes("Gemini-botti palaverissa"));
    check("…the View tab shows the deck as a page", chrome);
    await pg.evaluate(() => window.__app.showTab("md"));
    await pg.mouse.click(300, 300);
    await pg.keyboard.type("XYZ");
    await pg.keyboard.press("Backspace");
    await pg.waitForTimeout(300);
    const typed = await st();
    const said = await pg.evaluate(() => window.__app.panels.toastText.includes("Edit to change"));
    check("…the Markdown is read-only: keys change nothing, and Edit is asked for", typed.len === opened.len && said, JSON.stringify({ typed, said }));
    await pg.evaluate(() => { window.__app.request("click:editmode"); window.__handleRequests(); });
    await pg.waitForTimeout(300);
    await pg.mouse.click(300, 300);
    await pg.keyboard.type("XYZ");
    await pg.waitForTimeout(300);
    const edited = await st();
    check("✎ Edit: the Markdown takes keys", edited.editing && edited.tab === "md" && edited.len === opened.len + 3, JSON.stringify(edited));
    await pg.evaluate(() => { window.__app.setEditing(false, false); window.__handleRequests(); });
    await pg.waitForFunction(() => window.__app.panels.toastText.startsWith("Saved"), null, { timeout: 15000 }).catch(() => {});
    const saved = await st();
    const log = await pg.evaluate(async () => (await window.__versions()?.log())?.map((e) => e.message) || []);
    check("✓ Save: back to View, a \"Saved\" version kept", !saved.editing && saved.tab === "view" && log.includes("@saved"), JSON.stringify({ saved, log }));
    // the View page's words are selected with a drag, as on a web page
    await pg.mouse.move(136, 274);
    await pg.mouse.down();
    await pg.mouse.move(258, 290, { steps: 5 });
    await pg.mouse.move(358, 302, { steps: 5 });
    await pg.mouse.up();
    await pg.waitForTimeout(200);
    const sel = await pg.evaluate(() => ({ text: window.__docSelected(), editing: window.__app.isEditing() }));
    check("View: a drag over the page selects its words, still reading", sel.text.length > 3 && !sel.editing, JSON.stringify(sel));
    await pg.mouse.click(300, 155);
    await pg.waitForTimeout(500);
    // a double click on the View page starts editing there (Tero 2026-10-15)
    const before = await pg.evaluate(() => window.__app.caretLine());
    await pg.mouse.dblclick(200, 432);
    await pg.waitForTimeout(300);
    const dbl = await pg.evaluate(() => ({ editing: window.__app.isEditing(), tab: window.__app.editorTab(), line: window.__app.caretLine() }));
    check("View: a double click on the page starts editing there, on the View tab", dbl.editing && dbl.tab === "view" && dbl.line !== before, JSON.stringify({ dbl, before }));
    check("…without errors", verr.length === 0, verr.join(" | "));
    await ctx.close();
  }

  // The table of contents (PresToc, PresTocDrawer): "ToC" beside Slides |
  // Document opens a drawer at the left with the deck's headings; the one
  // being read is marked, a row pressed goes there (the Document page
  // scrolls to it), the wheel scrolls a long list and Esc closes it.
  // Presenting, the bar's ToC opens the same drawer and a row shows that
  // slide whole.
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    const pg = await ctx.newPage();
    const terr = [];
    pg.on("pageerror", (e) => terr.push(e.message));
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    let md = "---\nslide-split-level: 2\n---\n\n";
    for (let i = 1; i <= 40; i++) md += `## Luku ${i}\n\nTeksti ${i}.\n\n### Kohta ${i}.1\n\nLisää.\n\n`;
    await pg.evaluate((md) => { window.__app.setSource(md); window.__app.setStageView("doc"); }, md);
    await pg.waitForFunction(() => window.__app.deck.slideCount() === 40, null, { timeout: 30000 });
    await pg.waitForTimeout(500);
    const btn = await pg.evaluate(() => { const b = window.__app.tocBtn; return b ? [b.calculatedX, b.calculatedY, b.calculatedWidth, b.calculatedHeight] : null; });
    check("ToC: a ToC button beside Slides | Document", !!btn && btn[2] > 0, JSON.stringify(btn));
    await pg.mouse.click(btn[0] + btn[2] / 2, btn[1] + btn[3] / 2);
    await pg.waitForTimeout(500);
    const st = () => pg.evaluate(() => {
      const a = window.__app;
      const body = a.tocUi.drawer.body();
      return { open: a.tocShown(), count: a.toc.count(), rows: body.getChildCount(), cur: a.tocUi.current, slide: a.selectedSlide(), scroll: a.docPane.scroll, listTop: body.scrollTop };
    });
    let s = await st();
    check("ToC: pressed, the drawer lists every heading", s.open && s.count === 80 && s.rows === 80, JSON.stringify(s));
    check("ToC: the heading being read is marked", s.cur === 0, String(s.cur));
    await pg.mouse.move(120, 400);
    await pg.mouse.wheel(0, 600);
    await pg.waitForTimeout(300);
    const s1 = await st();
    check("ToC: the wheel scrolls the list, not the page", s1.listTop > 0 && s1.scroll === s.scroll, JSON.stringify({ s, s1 }));
    const row = await pg.evaluate(() => { const b = window.__app.tocUi.drawer.body(); for (let i = 0; i < b.getChildCount(); i++) { const r = b.getChild(i); if (r.calculatedY > 300) return [i, r.calculatedX, r.calculatedY, r.calculatedWidth, r.calculatedHeight]; } return null; });
    await pg.mouse.move(120, row[2] + row[4] / 2 + 60);
    await pg.waitForTimeout(300);
    await pg.mouse.click(row[1] + 30, row[2] + row[4] / 2);
    await pg.waitForTimeout(500);
    const s2 = await st();
    const want = await pg.evaluate((i) => { const e = window.__app.toc.entryAt(i); return { slide: e.slide, y: e.y }; }, row[0]);
    check("ToC: a row pressed goes to its heading on the Document page", s2.slide === want.slide && Math.abs(s2.scroll - (want.y - 12)) < 2 && s2.cur === row[0], JSON.stringify({ s2, want, row: row[0] }));
    check("…and the drawer stays open", s2.open);
    await pg.mouse.move(900, 400);
    await pg.mouse.wheel(0, 1200);
    await pg.waitForTimeout(400);
    const s3 = await st();
    check("ToC: scrolling the page moves the mark along", s3.cur > s2.cur, JSON.stringify({ was: s2.cur, now: s3.cur }));
    // the search: a press puts the caret in the field, what is typed keeps
    // the headings that have it, a row of those goes to its heading, Esc
    // empties the field and then closes the drawer
    const field = await pg.evaluate(() => { const r = window.__app.tocUi.search.rootEl; return [r.calculatedX, r.calculatedY, r.calculatedWidth, r.calculatedHeight]; });
    await pg.mouse.click(field[0] + 40, field[1] + field[3] / 2);
    await pg.waitForTimeout(200);
    await pg.keyboard.type("luku 3", { delay: 20 });
    await pg.waitForTimeout(300);
    const f1 = await pg.evaluate(() => { const a = window.__app; const u = a.tocUi; return { keys: a.tocHasKeys(), value: u.search.value, caret: u.search.caret, rows: u.drawer.body().getChildCount(), shown: u.shown.length, src: a.source().length }; });
    check("ToC search: typing goes into the field and keeps the headings that have it", f1.keys && f1.value === "luku 3" && f1.shown === 11 && f1.rows === 11, JSON.stringify(f1));
    check("ToC search: the caret follows the typing, the deck is untouched", f1.caret === 6 && f1.src === md.length, JSON.stringify(f1));
    await pg.keyboard.press("ArrowLeft");
    await pg.keyboard.press("ArrowLeft");
    await pg.keyboard.type("x");
    await pg.waitForTimeout(200);
    const f2 = await pg.evaluate(() => { const u = window.__app.tocUi; return { value: u.search.value, caret: u.search.caret, shown: u.shown.length }; });
    check("ToC search: ← moves the caret and typing goes in there", f2.value === "lukux 3" && f2.caret === 5 && f2.shown === 0, JSON.stringify(f2));
    await pg.keyboard.press("Backspace");
    await pg.waitForTimeout(200);
    const caretPos = await pg.evaluate(() => { const u = window.__app.tocUi; const c = u.search.caretEl; return { x: c.calculatedX, w: c.calculatedWidth, h: c.calculatedHeight, value: u.search.value }; });
    check("ToC search: the caret is drawn in the field", caretPos.value === "luku 3" && caretPos.h > 8 && caretPos.x > field[0] && caretPos.x < field[0] + field[2], JSON.stringify({ caretPos, field }));
    // the list is laid out again after the Backspace: its rows have a place
    // only once the next frame has drawn them
    await pg.waitForFunction(() => { const b = window.__app.tocUi.drawer.body(); return b.getChildCount() > 2 && b.getChild(2).calculatedHeight > 0; }, null, { timeout: 5000 }).catch(() => {});
    const frow = await pg.evaluate(() => { const r = window.__app.tocUi.drawer.body().getChild(2); return [r.calculatedX, r.calculatedY, r.calculatedWidth, r.calculatedHeight]; });
    await pg.mouse.click(frow[0] + 30, frow[1] + frow[3] / 2);
    await pg.waitForTimeout(500);
    const f3 = await pg.evaluate(() => { const a = window.__app; const i = a.tocUi.shown[2]; const e = a.toc.entryAt(i); return { text: e.text, want: e.slide, slide: a.selectedSlide(), scroll: a.docPane.scroll, y: e.y, keys: a.tocHasKeys() }; });
    check("ToC search: a found row goes to its heading", f3.text === "Luku 31" && f3.slide === f3.want && Math.abs(f3.scroll - (f3.y - 12)) < 2, JSON.stringify(f3));
    check("…and the keys go back to the page", !f3.keys, JSON.stringify(f3));
    await pg.evaluate(() => document.getElementById("keys").focus());
    await pg.keyboard.press("Escape");
    await pg.waitForTimeout(200);
    const f4 = await pg.evaluate(() => ({ open: window.__app.tocShown(), value: window.__app.tocUi.search.value, rows: window.__app.tocUi.drawer.body().getChildCount() }));
    check("ToC search: Esc empties the search first", f4.open && f4.value === "" && f4.rows === 80, JSON.stringify(f4));
    await pg.keyboard.press("Escape");
    await pg.waitForTimeout(200);
    check("ToC: Esc closes it", !(await pg.evaluate(() => window.__app.tocShown())));
    const md0 = await pg.evaluate(() => window.__app.source());
    check("ToC: nothing of it goes into the deck", md0 === md);
    // presenting: the bar's ToC
    await pg.keyboard.press("F5");
    await pg.waitForFunction(() => JSON.parse(window.__app.layoutJson()).mode === "present", null, { timeout: 8000 });
    await pg.waitForTimeout(300);
    const vb = await pg.evaluate(() => document.getElementById("vToc").getBoundingClientRect().toJSON());
    await pg.mouse.move(vb.x + vb.width / 2 - 3, vb.y + vb.height / 2);
    await pg.waitForFunction(() => !document.body.classList.contains("idle"), null, { timeout: 4000 }).catch(() => {});
    await pg.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2);
    await pg.waitForTimeout(500);
    check("ToC: presenting, the bar's ToC opens the drawer", await pg.evaluate(() => window.__app.tocShown()));
    // presenting, the search takes the letters (not the bar's keys) and
    // Enter goes to the first heading found
    // the drawer just opened: its field has a place once a frame has laid it
    // out (until then it keeps where the editor's drawer had it)
    await pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await pg.waitForFunction(() => window.__app.tocUi.search.rootEl.calculatedWidth > 0, null, { timeout: 5000 }).catch(() => {});
    const pfield = await pg.evaluate(() => { const r = window.__app.tocUi.search.rootEl; return [r.calculatedX, r.calculatedY, r.calculatedWidth, r.calculatedHeight]; });
    await pg.mouse.click(pfield[0] + 40, pfield[1] + pfield[3] / 2);
    await pg.keyboard.type("kohta 12", { delay: 20 });
    await pg.waitForFunction(() => window.__app.tocUi.shown.length === 1, null, { timeout: 5000 }).catch(() => {});
    const pf = await pg.evaluate(() => ({ value: window.__app.tocUi.search.value, shown: window.__app.tocUi.shown.length, slide: window.__app.slideShown() }));
    check("ToC search: presenting, typing filters and the slide stays", pf.value === "kohta 12" && pf.shown === 1 && pf.slide === 0, JSON.stringify(pf));
    await pg.keyboard.press("Enter");
    await pg.waitForTimeout(500);
    const pe = await pg.evaluate(() => ({ slide: window.__app.slideShown(), mode: JSON.parse(window.__app.layoutJson()).mode, keys: window.__app.tocHasKeys() }));
    check("ToC search: Enter shows the found heading's slide", pe.slide === 11 && pe.mode === "present" && !pe.keys, JSON.stringify(pe));
    await pg.evaluate(() => window.__app.tocEscape());
    await pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    // a row in view (the list shows the one being read, Kohta 12.1's)
    const prow = await pg.evaluate(() => { const b = window.__app.tocUi.drawer.body(); for (let i = 0; i < b.getChildCount(); i++) { const r = b.getChild(i); if (r.calculatedY > 300 && window.__app.toc.entryAt(i).slide !== 11) return [r.calculatedX, r.calculatedY, r.calculatedWidth, r.calculatedHeight, i]; } return null; });
    await pg.mouse.click(prow[0] + 30, prow[1] + prow[3] / 2);
    await pg.waitForFunction((i) => window.__app.slideShown() === window.__app.toc.entryAt(i).slide, prow[4], { timeout: 5000 }).catch(() => {});
    const p1 = await pg.evaluate((i) => ({ slide: window.__app.slideShown(), want: window.__app.toc.entryAt(i).slide, mode: JSON.parse(window.__app.layoutJson()).mode }), prow[4]);
    check("ToC: presenting, a row shows its slide", p1.slide === p1.want && p1.mode === "present", JSON.stringify(p1));
    check("ToC: without errors", terr.length === 0, terr.join(" | "));
    await ctx.close();
  }

  // A code block on the View page: a drag over it shows its band over the
  // block's panel (PresDocView.withBand), reading and editing, and a copy
  // keeps its lines and indentation (PresApp.edDocCopyText)
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    await ctx.addInitScript(() => { try { localStorage.setItem("sliqtly.openIn", "view"); } catch (_) {} });
    const pg = await ctx.newPage();
    const cerr = [];
    pg.on("pageerror", (e) => cerr.push(e.message));
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const md = "# D\n\n## Malli\n\nTeksti.\n\n```ts\nFamilyItem {\n  id, workspaceId\n  type, subtype\n}\n```\n\nLoppu.\n";
    await pg.evaluate((m) => { window.__app.setSource(m); window.__app.setEditing(false, false); window.__app.showTab("view"); }, md);
    await pg.waitForFunction((o) => window.__app.docScreenAt(o) !== "", md.indexOf("subtype"), { timeout: 30000 });
    const xy = (o) => pg.evaluate((o) => window.__app.docScreenAt(o), o).then((s) => s.split(",").map(Number));
    const drag = async () => {
      const [x1, y1] = await xy(md.indexOf("FamilyItem"));
      const [x2, y2] = await xy(md.indexOf("subtype"));
      await pg.mouse.move(x1 + 1, y1);
      await pg.mouse.down();
      await pg.mouse.move(x1 + 20, y1, { steps: 4 });
      await pg.mouse.move(x2 + 1, y2, { steps: 6 });
      await pg.mouse.up();
      await pg.waitForTimeout(300);
    };
    // the command painted just before the code's first line: the band
    const bandUnder = () => pg.evaluate(() => {
      const cmds = JSON.parse(window.__app.chromeJson()).list.cmds;
      const i = cmds.findIndex((c) => c.k === 3 && c.text === "FamilyItem {");
      const b = cmds[i - 1];
      return !!(b && b.k === 0 && b.c && b.c[3] < 0.5);
    });
    await drag();
    const read = await pg.evaluate(() => ({ text: window.__docSelected(), editing: window.__app.isEditing() }));
    check("View code: a drag over a code block selects it, its band over the block's panel", !read.editing && await bandUnder(), JSON.stringify(read));
    check("View code: …and the copy keeps its lines and indentation", read.text === "FamilyItem {\n  id, workspaceId\n  type, ", JSON.stringify(read.text));
    await pg.evaluate(() => { window.__app.setEditing(true, false); window.__app.showTab("view"); });
    await pg.waitForTimeout(300);
    await drag();
    const ed = await pg.evaluate(() => { const a = window.__app; return { editing: a.isEditing(), c: a.mdEditor.caretOffset(), a: a.mdEditor.anchorOffset() }; });
    check("View code: editing, a drag selects in the code and its band shows over the panel", ed.editing && ed.c !== ed.a && await bandUnder(), JSON.stringify(ed));
    check("View code: without errors", cerr.length === 0, cerr.join(" | "));
    await ctx.close();
  }

  // A right click on drawn text (web/textmenu.js): the menu is the
  // browser's text menu, opened for a hidden field holding the selected
  // text, not its menu for the canvas's picture; Copy copies that text, and
  // in the editor Cut cuts and Paste pastes as Ctrl+X and Ctrl+V do.
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    await ctx.addInitScript(() => { try { localStorage.setItem("sliqtly.openIn", "view"); } catch (_) {} });
    const pg = await ctx.newPage();
    const merr = [];
    pg.on("pageerror", (e) => merr.push(e.message));
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pg.evaluate(() => {
      window.addEventListener("contextmenu", (ev) => { window.__menuOn = ev.target.tagName; }, true);
      window.addEventListener("copy", (ev) => { window.__copied = ev.clipboardData.getData("text/plain"); });
      window.addEventListener("cut", (ev) => { window.__copied = ev.clipboardData.getData("text/plain"); });
    });
    const md = "# D\n\nEnsimmäinen kappale tekstiä.\n\nToinen kappale.\n";
    await pg.evaluate((m) => { window.__app.setSource(m); window.__app.setEditing(false, false); window.__app.showTab("view"); }, md);
    await pg.waitForFunction((o) => window.__app.docScreenAt(o) !== "", md.indexOf("tekstiä"), { timeout: 30000 });
    const xy = (o) => pg.evaluate((o) => window.__app.docScreenAt(o), o).then((s) => s.split(",").map(Number));
    const [x1, y1] = await xy(md.indexOf("Ensimmäinen"));
    const [x2, y2] = await xy(md.indexOf("tekstiä") + 7);
    await pg.mouse.move(x1 + 1, y1);
    await pg.mouse.down();
    await pg.mouse.move(x1 + 20, y1, { steps: 4 });
    await pg.mouse.move(x2, y2, { steps: 6 });
    await pg.mouse.up();
    await pg.waitForTimeout(200);
    const target = () => pg.evaluate(() => {
      const el = document.activeElement;
      return { tag: el.tagName, keys: el.id === "keys", value: el.value, all: el.selectionStart === 0 && el.selectionEnd === (el.value || "").length, readOnly: el.readOnly, menuOn: window.__menuOn };
    });
    await pg.mouse.click((x1 + x2) / 2, y1, { button: "right" });
    await pg.waitForTimeout(150);
    const r1 = await target();
    const sel1 = await pg.evaluate(() => window.__docSelected());
    check("Text menu: a right click on the View page's selection opens the text menu for it", r1.menuOn === "TEXTAREA" && !r1.keys && r1.value === sel1 && sel1.includes("Ensimmäinen") && r1.all && r1.readOnly, JSON.stringify({ r1, sel1 }));
    const pe = await pg.evaluate(() => getComputedStyle(document.activeElement).pointerEvents);
    check("Text menu: …the field is out of the way once the menu opened", pe === "none", pe);
    await pg.evaluate(() => document.execCommand("copy"));
    const c1 = await pg.evaluate(() => window.__copied);
    check("Text menu: …Copy copies the selected words", c1 === sel1, JSON.stringify(c1));
    // the Markdown being edited: Cut and Paste are the editor's
    const src = "# D\n\nhello world\n";
    await pg.evaluate((m) => { const a = window.__app; a.setSource(m); a.setEditing(true, false); a.showTab("md"); a.setFocus("editor"); }, src);
    await pg.waitForTimeout(300);
    await pg.evaluate(() => { const a = window.__app; a.editor.moveCaret(2, 0, false); a.editor.moveCaret(2, 5, true); a.syncEditor(); });
    await pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const cb = await pg.evaluate(() => { const r = document.getElementById("c").getBoundingClientRect(); return [r.left, r.top, ...window.__app.caretBox().split(",").map(Number)]; });
    await pg.mouse.click(cb[0] + cb[2] - 12, cb[1] + cb[3] + cb[4] / 2, { button: "right" });
    await pg.waitForTimeout(150);
    const r2 = await target();
    const kept = await pg.evaluate(() => window.__app.editorSelection());
    check("Text menu: a right click on the editor's selection keeps it, Cut offered", r2.menuOn === "TEXTAREA" && r2.value === "hello" && !r2.readOnly && kept === "hello", JSON.stringify({ r2, kept }));
    await pg.evaluate(() => document.execCommand("cut"));
    const r3 = await pg.evaluate(() => ({ src: window.__app.source(), copied: window.__copied, keys: document.activeElement.id === "keys" }));
    check("Text menu: …Cut cuts it from the Markdown, the keys back in the editor", r3.src === "# D\n\n world\n" && r3.copied === "hello" && r3.keys, JSON.stringify(r3));
    await pg.mouse.click(cb[0] + cb[2] - 12, cb[1] + cb[3] + cb[4] / 2, { button: "right" });
    await pg.waitForTimeout(150);
    const r4 = await target();
    await pg.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "hei");
      document.activeElement.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    const r5 = await pg.evaluate(() => window.__app.source());
    check("Text menu: nothing selected, Paste pastes where the press put the caret", r4.menuOn === "TEXTAREA" && r4.value === "" && !r4.readOnly && r5.includes("hei"), JSON.stringify({ r4, r5 }));
    check("Text menu: without errors", merr.length === 0, merr.join(" | "));
    await ctx.close();
  }

  // Editing on the View page (src/PresDocCaret.rgr, PresApp "editing on the
  // View page"): the page is a picture of the Markdown and the Markdown the
  // only document; a press puts the Markdown's caret on the character
  // pressed, keys write into the Markdown there, and Ctrl+Z is its undo.
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    await ctx.addInitScript(() => { try { localStorage.setItem("sliqtly.openIn", "view"); } catch (_) {} });
    const pg = await ctx.newPage();
    const verr = [];
    pg.on("pageerror", (e) => verr.push(e.message));
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    // the sample in, drawn as the View page
    await pg.waitForFunction(() => { const a = window.__app; const t = a.source(); return t.includes("Kuulee") && a.docScreenAt(t.indexOf("Kuulee")) !== ""; }, null, { timeout: 60000 });
    const src = () => pg.evaluate(() => window.__app.source());
    const st = () => pg.evaluate(() => ({ editing: window.__app.isEditing(), tab: window.__app.editorTab(), caret: window.__app.mdEditor.caretOffset(), anchor: window.__app.mdEditor.anchorOffset() }));
    const key = async (k, n = 1) => { for (let i = 0; i < n; i++) await pg.keyboard.press(k); await pg.waitForTimeout(120); };
    const at = async (word, k = 0) => {
      const o = (await src()).indexOf(word) + k;
      const [x, y] = (await pg.evaluate((o) => window.__app.docScreenAt(o), o)).split(",").map(Number);
      return { o, x, y };
    };
    const s0 = await src();
    let p = await at("Kuulee", 0);
    // a hand's double click: the mouse moves a pixel or two while pressed
    // (a drag that small selects nothing, and the double click still counts).
    // Sent in one go, as a hand does: the page's frames here are slow enough
    // that presses sent one by one come further apart than a double click.
    await pg.evaluate(({ x, y }) => {
      const c = document.getElementById("c");
      const ev = (type, x, buttons) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons, clientX: x, clientY: y }));
      ev("pointerdown", x - 1, 1); ev("pointermove", x, 1); ev("pointermove", x + 1, 1); ev("pointerup", x + 1, 0);
      ev("pointerdown", x + 1, 1); ev("pointerup", x + 1, 0);
    }, p);
    await pg.waitForTimeout(300);
    const a = await st();
    check("View editing: a double click while reading starts editing on the page, a wobble of the mouse or not", a.editing && a.tab === "view" && a.caret === p.o, JSON.stringify({ a, o: p.o }));
    await pg.keyboard.type("XY");
    await pg.waitForTimeout(300);
    const s1 = await src();
    check("View editing: typing writes into the Markdown at the caret", s1.length === s0.length + 2 && s1.includes("XYKuulee"), JSON.stringify(s1.slice(p.o - 10, p.o + 12)));
    await key("Home");
    await key("Backspace");
    let s2 = await src();
    // as a word processor: the first Backspace takes the number off, the
    // second joins the words to the item above
    check("View editing: Backspace at an item's start makes it a paragraph", !s2.includes("2. XYKuulee") && s2.includes("\n\nXYKuulee"), JSON.stringify(s2.slice(p.o - 20, p.o + 10)));
    await key("Backspace");
    s2 = await src();
    check("View editing: …a second Backspace joins it to the item above", s2.includes("saanutXYKuulee"), JSON.stringify(s2.slice(p.o - 20, p.o + 10)));
    await pg.keyboard.press("Control+z");
    await pg.waitForTimeout(200);
    await pg.keyboard.press("Control+z");
    await pg.waitForTimeout(200);
    check("View editing: Ctrl+Z gives it back, byte for byte", (await src()) === s1, "");
    await key("End");
    await key("Enter");
    let s3 = await src();
    check("View editing: Enter in a list item makes the next item", s3.includes("Geminille\n3. \n4. Vastaus"), JSON.stringify(s3.slice(560, 640)));
    await pg.keyboard.type("Uusi");
    await key("Enter");
    await key("Enter");
    await pg.keyboard.type("Kappale");
    s3 = await src();
    check("View editing: Enter on an empty item ends the list in a paragraph", s3.includes("3. Uusi\n\nKappale\n\n4. Vastaus"), JSON.stringify(s3.slice(590, 640)));
    p = await at("Vastaus", 2);
    await pg.mouse.dblclick(p.x, p.y);
    await pg.waitForTimeout(200);
    let c = await st();
    const t5 = await src();
    check("View editing: a double click selects the word", t5.slice(Math.min(c.caret, c.anchor), Math.max(c.caret, c.anchor)) === "Vastaus", JSON.stringify(c));
    await pg.keyboard.press("Control+b");
    await pg.waitForTimeout(300);
    check("View editing: Ctrl+B makes it bold in the Markdown", (await src()).includes("4. **Vastaus** soitetaan"), "");
    await pg.keyboard.press("Control+b");
    await pg.waitForTimeout(300);
    check("View editing: Ctrl+B again takes it off, byte for byte", (await src()) === t5, "");
    await pg.keyboard.press("Control+i");
    await pg.waitForTimeout(300);
    check("View editing: Ctrl+I", (await src()).includes("4. *Vastaus* soitetaan"), "");
    p = await at("*Vastaus*", 1);
    await pg.mouse.click(p.x, p.y);
    await pg.waitForTimeout(150);
    const s7 = await src();
    await key("ArrowLeft");
    c = await st();
    check("View editing: ← steps over the hidden marker", c.caret < p.o - 1, JSON.stringify({ c, o: p.o }));
    await key("Backspace");
    const s8 = await src();
    check("View editing: Backspace there deletes the letter before the caret, not the marker", s8.includes("4. *Vastaus*") && s8 === s7.slice(0, c.caret - 1) + s7.slice(c.caret), JSON.stringify(s8.slice(c.caret - 12, c.caret + 4)));
    await pg.keyboard.press("Control+z");
    await pg.waitForTimeout(200);
    p = await at("linkin saanut", 13);
    await pg.mouse.click(p.x + 1, p.y);
    await pg.waitForTimeout(150);
    await key("Delete");
    check("View editing: Delete at an item's end joins the next item", (await src()).includes("saanutXYKuulee"), "");
    await pg.keyboard.press("Control+z");
    await pg.waitForTimeout(200);
    p = await at("Kolme osaa", 0);
    await pg.mouse.click(p.x + 1, p.y);
    await pg.waitForTimeout(150);
    const before9 = await src();
    await key("Backspace");
    check("View editing: Backspace at a heading does not swallow the slide's notes", (await src()) === before9, "");
    // a press on another slide: the caret stays where it was pressed
    p = await at("teksti, puhe", 0);
    await pg.mouse.click(p.x, p.y);
    await pg.waitForTimeout(150);
    c = await st();
    check("View editing: a press on another slide puts the caret there", c.caret === p.o, JSON.stringify({ c, o: p.o }));
    await key("Enter");
    check("View editing: Enter splits a paragraph into two", (await src()).includes("esitys: \n\nteksti, puhe"), "");
    // the time a key takes: written, the deck and the page built again
    const ms = await pg.evaluate(() => { const A = window.__app; const t0 = performance.now(); for (let i = 0; i < 20; i++) { A.docType("a"); A.docReveal(); } return (performance.now() - t0) / 20; });
    check("View editing: a key under 50 ms, deck and page built again", ms < 50, ms.toFixed(1) + " ms");
    // a slide's notes are words on the page too: a press in them puts the
    // caret in the ::: notes block, keys write there, the [[cue]] marks the
    // page does not show stay as they are
    const noteAt = async (word) => {
      const t = await src();
      const o = t.indexOf(word);
      let xy = await pg.evaluate((o) => window.__app.docScreenAt(o), o);
      for (let i = 0; i < 40 && xy !== ""; i++) {
        const y = +xy.split(",")[1];
        if (y > 150 && y < 700) break;
        await pg.mouse.move(337, 400);
        await pg.mouse.wheel(0, y > 700 ? 120 : -120);
        await pg.waitForTimeout(80);
        xy = await pg.evaluate((o) => window.__app.docScreenAt(o), o);
      }
      const [x, y] = xy.split(",").map(Number);
      return { o, x, y, xy };
    };
    const n0 = await src();
    p = await noteAt("Se kuulee äänen");
    check("View editing: a slide's notes have a caret on the page", p.xy !== "" && n0.lastIndexOf("::: notes", p.o) > n0.lastIndexOf("\n:::\n", p.o), JSON.stringify(p));
    await pg.mouse.click(p.x + 1, p.y);
    await pg.waitForTimeout(200);
    c = await st();
    check("View editing: a press in the notes puts the caret on that character", c.caret === p.o, JSON.stringify({ c, o: p.o }));
    await pg.keyboard.type("Nyt ");
    await pg.waitForTimeout(300);
    const n1 = await src();
    check("View editing: typing in the notes writes into the notes block, its cues kept", n1.length === n0.length + 4 && n1.includes("saanut. [[1]]\nNyt Se kuulee äänen ja välittää sen Geminille. [[2]]"), JSON.stringify(n1.slice(p.o - 30, p.o + 50)));
    await key("Backspace", 4);
    check("View editing: Backspace in the notes takes it out again, byte for byte", (await src()) === n0, "");
    // a diagram drawn as its slide draws it: a double click opens its window
    const shotAt = () => pg.evaluate(() => {
      const A = window.__app;
      const it = A.docView.flow.items.find((i) => i.kind === 1);
      const dw = A.docView.width();
      const sc = A.edDocPane.scale(dw);
      return { x: A.edDocPane.left(dw) + (it.x + it.w / 2) * sc, y: A.edDocPane.top(dw) + (it.y + Math.min(it.h / 2, 60)) * sc };
    });
    let shot = await shotAt();
    for (let i = 0; i < 30 && (shot.y < 200 || shot.y > 600); i++) {
      await pg.mouse.move(337, 400);
      await pg.mouse.wheel(0, shot.y > 600 ? 120 : -120);
      await pg.waitForTimeout(80);
      shot = await shotAt();
    }
    await pg.mouse.dblclick(shot.x, shot.y);
    await pg.waitForTimeout(400);
    check("View editing: a double click on a diagram opens its window", (await pg.evaluate(() => window.__app.focusTarget())) === "chart", JSON.stringify(shot));
    check("View editing: …without errors", verr.length === 0, verr.join(" | "));
    await ctx.close();
  }

  // The formatting bar over the View page while it is edited (src/PresDocBar.rgr):
  // shown with the caret, its buttons edit the Markdown at the caret, the
  // toggles show what is on there, and the style list sets the block's style.
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    await ctx.addInitScript(() => { try { localStorage.setItem("sliqtly.openIn", "view"); } catch (_) {} });
    const pg = await ctx.newPage();
    const berr = [];
    pg.on("pageerror", (e) => berr.push(e.message));
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pg.waitForFunction(() => { const a = window.__app; const t = a.source(); return t.includes("Vastaus") && a.docScreenAt(t.indexOf("Vastaus")) !== ""; }, null, { timeout: 60000 });
    const src = () => pg.evaluate(() => window.__app.source());
    const frames = () => pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const reading = await pg.evaluate(() => { const a = window.__app; a.docBarJson(); return { tools: a.docBar.host.rectOf("db-tools"), pill: a.docBar.host.rectOf("db-zoom") }; });
    check("Formatting bar: not there while reading, the zoom pill is", reading.tools === "" && reading.pill !== "", JSON.stringify(reading));
    const o = (await src()).indexOf("Vastaus") + 2;
    const [x, y] = (await pg.evaluate((o) => window.__app.docScreenAt(o), o)).split(",").map(Number);
    await pg.evaluate(({ x, y }) => {
      const c = document.getElementById("c");
      const ev = (type, buttons) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons, clientX: x, clientY: y }));
      ev("pointerdown", 1); ev("pointerup", 0); ev("pointerdown", 1); ev("pointerup", 0);
    }, { x, y });
    await pg.waitForFunction(() => window.__app.isEditing() && window.__app.docBarJson() !== "", null, { timeout: 10000 }).catch(() => {});
    await frames();
    const shown = await pg.evaluate(() => ({ editing: window.__app.isEditing(), bar: window.__app.docBarJson().length, y: window.__app.docBar.y, bh: window.__app.docBar.bh }));
    check("Formatting bar: a double click on the page starts editing and shows the bar", shown.editing && shown.bar > 0, JSON.stringify(shown));
    if (shots) { fs.mkdirSync(shots, { recursive: true }); await pg.screenshot({ path: path.join(shots, "view-format-bar.png") }); }
    const press = async (tid) => {
      const r = await pg.evaluate((tid) => window.__app.docBar.host.rectOf(tid), tid);
      if (!r) return false;
      const [rx, ry, rw, rh] = r.split(",").map(Number);
      await pg.mouse.click(rx + rw / 2, ry + rh / 2);
      await pg.waitForTimeout(200);
      await frames();
      return true;
    };
    const t0 = await src();
    // the word at the caret, made bold by the bar's B
    const pressedB = await press("db-tools-bold");
    let t1 = await src();
    check("Formatting bar: B makes the word at the caret bold in the Markdown", pressedB && t1.includes("**Vastaus**"), JSON.stringify(t1.slice(o - 12, o + 20)));
    const onNow = await pg.evaluate(() => window.__app.docBar.isOn("bold"));
    check("Formatting bar: B shows on where the text is bold", onNow, "");
    await press("db-tools-bold");
    check("Formatting bar: B again takes it off, byte for byte", (await src()) === t0, "");
    await press("db-tools-italic");
    check("Formatting bar: I", (await src()).includes("*Vastaus*"), "");
    await press("db-tools-undo");
    check("Formatting bar: ↶ undoes it", (await src()) === t0, "");
    // the block's style from the list
    await press("db-level-trigger");
    const open = await pg.evaluate(() => window.__app.docBar.level.open);
    const pressedH = await press("db-level-item-h2");
    const t2 = await src();
    const line = t2.slice(t2.lastIndexOf("\n", o) + 1, t2.indexOf("\n", o));
    check("Formatting bar: the style list makes the line a heading (a list item keeps its number, as in a word processor)", open && pressedH && line.startsWith("3. ## Vastaus"), JSON.stringify({ open, pressedH, line }));
    await press("db-tools-undo");
    await press("db-tools-quote");
    const t3 = await src();
    const line3 = t3.slice(t3.lastIndexOf("\n", o) + 1, t3.indexOf("\n", o + 2));
    check("Formatting bar: ❝ makes the line a quote", line3.startsWith("> "), JSON.stringify(line3));
    // the zoom pill under the page, and Ctrl + / − / 0 there
    const zoom = () => pg.evaluate(() => ({ z: window.__app.edDocPane.zoom, label: window.__app.docBar.zoomLabel }));
    const z0 = await zoom();
    await press("db-z-in");
    const z1 = await zoom();
    check("Formatting bar: + on the zoom pill brings the page closer", z1.z > z0.z && z1.label !== z0.label, JSON.stringify({ z0, z1 }));
    await press("db-z-fit");
    const z2 = await zoom();
    check("Formatting bar: Fit fits the page again", z2.z === 1, JSON.stringify(z2));
    await pg.keyboard.press("Control+Equal");
    await frames();
    const z3 = await zoom();
    await pg.keyboard.press("Control+Minus");
    await frames();
    const z4 = await zoom();
    check("Formatting bar: Ctrl + and Ctrl − zoom the View page", z3.z > 1 && z4.z === 1, JSON.stringify({ z3, z4 }));
    await pg.keyboard.press("Control+Equal");
    await pg.keyboard.press("Control+Equal");
    await pg.keyboard.press("Control+Equal");
    await frames();
    await pg.keyboard.press("End");
    const typed0 = await src();
    await pg.keyboard.type("Q");
    await frames();
    const wide = await pg.evaluate(() => { const a = window.__app; const c = a.mdEditor.caretOffset(); const [x] = a.docScreenAt(c).split(",").map(Number); return { x, l: a.edDocPane.x, r: a.edDocPane.x + a.edDocPane.w, sx: a.edDocPane.scrollX }; });
    check("Formatting bar: zoomed in, typing still writes at the caret, which stays in view", (await src()).length === typed0.length + 1 && wide.x >= wide.l && wide.x <= wide.r, JSON.stringify(wide));
    if (shots) await pg.screenshot({ path: path.join(shots, "view-zoomed.png") });
    await pg.keyboard.press("Control+0");
    check("Formatting bar: …without errors", berr.length === 0, berr.join(" | "));
    await ctx.close();
  }

  // Keys in the View page's code blocks and lists (RangerMarkdown's caret
  // stops): a code line takes the caret and typing, an empty code line too,
  // and Enter in a list makes a new item that is seen and can be typed into.
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    await ctx.addInitScript(() => { try { localStorage.setItem("sliqtly.openIn", "view"); } catch (_) {} });
    const pg = await ctx.newPage();
    const kerr = [];
    pg.on("pageerror", (e) => kerr.push(e.message));
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const md = "# Avaimet\n\n```js\nlet a = 1;\n\nlet b = 2;\n```\n\n- aa\n- bb\n";
    await pg.evaluate((md) => { const A = window.__app; A.setEditing(true, false); A.setSource(md); A.showTab("view"); A.edDocEnsure(); }, md);
    await pg.waitForFunction(() => { const a = window.__app; const t = a.source(); return a.docScreenAt(t.indexOf("bb")) !== ""; }, null, { timeout: 30000 });
    const src = () => pg.evaluate(() => window.__app.source());
    const frames = () => pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const at = (o) => pg.evaluate((o) => window.__app.docScreenAt(o), o).then((s) => (s ? s.split(",").map(Number) : null));
    const caret = () => pg.evaluate(() => window.__app.mdEditor.caretOffset());
    // a click in a code line puts the caret there; typing writes there
    const oB = md.indexOf("b = 2");
    const pB = await at(oB);
    check("View keys: a code line has its place on the page", !!pB, JSON.stringify(pB));
    if (pB) {
      await pg.mouse.click(pB[0] + 1, pB[1] + 4);
      await frames();
      const c1 = await caret();
      await pg.keyboard.type("Z");
      await frames();
      const t1 = await src();
      check("View keys: a click in code puts the caret there and typing writes into the code", t1.includes("let Zb = 2;") || t1.includes("let bZ = 2;"), JSON.stringify({ c1, oB, code: t1.slice(t1.indexOf("```js"), t1.indexOf("```", 8) + 3) }));
      await pg.keyboard.press("Control+z");
      await frames();
    }
    // the empty code line takes the caret too
    const oE = md.indexOf("\n\nlet b") + 1;
    const pE = await at(oE);
    check("View keys: an empty code line has a place for the caret", !!pE, JSON.stringify(pE));
    if (pE) {
      await pg.mouse.click(pE[0] + 2, pE[1] + 4);
      await frames();
      await pg.keyboard.type("// x");
      await frames();
      check("View keys: …and typing there writes on that line", (await src()).includes("let a = 1;\n// x\nlet b = 2;"), JSON.stringify((await src()).slice(0, 60)));
    }
    // Enter at an item's start: a new item above, seen, the caret with the words
    const oI = (await src()).indexOf("- bb") + 2;
    await pg.waitForFunction((o) => window.__app.docScreenAt(o) !== "", oI, { timeout: 10000 }).catch(() => {});
    const before = await at(oI);
    await pg.evaluate((o) => window.__app.docSelect(o, o), oI);
    await pg.keyboard.press("Enter");
    await frames();
    const t2 = await src();
    const after = await at(await caret());
    check("View keys: Enter at a list item's start makes a new item and the words move down with the caret", t2.includes("- aa\n- \n- bb") && after && before && after[1] > before[1] + 5, JSON.stringify({ list: t2.slice(t2.indexOf("- aa")), before, after }));
    await pg.keyboard.press("ArrowUp");
    await frames();
    const up = await at(await caret());
    await pg.keyboard.type("uusi");
    await frames();
    const t3 = await src();
    check("View keys: ↑ goes to the empty item, and typing writes into it", t3.includes("- aa\n- uusi\n- bb"), JSON.stringify({ list: t3.slice(t3.indexOf("- aa")), up }));
    // Enter at an item's end starts the next item
    await pg.keyboard.press("Enter");
    await pg.keyboard.type("toinen");
    await frames();
    check("View keys: Enter at an item's end starts the next item", (await src()).includes("- uusi\n- toinen\n- bb"), JSON.stringify((await src()).slice((await src()).indexOf("- aa"))));
    // the keys whose edit depends on the block (src/PresDocKeys.rgr)
    const put = async (md2, at) => {
      await pg.evaluate((md2) => { const A = window.__app; A.setSource(md2); A.showTab("view"); A.edDocEnsure(); }, md2);
      await pg.waitForFunction((o) => window.__app.docScreenAt(o) !== "", md2.indexOf(at), { timeout: 10000 }).catch(() => {});
      await pg.evaluate((o) => window.__app.docSelect(o, o), md2.indexOf(at));
    };
    const keyTo = async (md2, at, key, want, what) => {
      await put(md2, at);
      await pg.keyboard.press(key);
      await frames();
      const got = await src();
      check("View keys: " + what, got.endsWith(want), JSON.stringify(got.slice(-Math.max(want.length + 10, 40))));
    };
    const body = "# Avaimet\n\n";
    await keyTo(body + "- aa\n- bb\n- cc\n", "bb", "Tab", "- aa\n  - bb\n- cc\n", "Tab nests a list item under the one above");
    await keyTo(body + "- aa\n  - bb\n- cc\n", "bb", "Shift+Tab", "- aa\n- bb\n- cc\n", "Shift+Tab takes it a level out");
    await keyTo(body + "- aa\n  - bb\n- cc\n", "bb", "Backspace", "- aa\n- bb\n- cc\n", "Backspace where a nested item's words start takes it a level out");
    await keyTo(body + "> yksi\n", "yksi", "End", "> yksi\n", "(End in a quote)");
    await pg.keyboard.press("Enter");
    await pg.keyboard.type("kaksi");
    await frames();
    check("View keys: Enter in a quote starts a new paragraph of it", (await src()).endsWith("> yksi\n>\n> kaksi\n"), JSON.stringify((await src()).slice(-30)));
    const tbl = body + "| a | b |\n| --- | --- |\n| c | d |\n\nLoppu\n";
    await keyTo(tbl, "c |", "Shift+Enter", "| <br>c | d |\n\nLoppu\n", "Shift+Enter in a table cell writes <br>, the table stays");
    await put(tbl, "d |");
    await pg.keyboard.press("Tab");
    await pg.keyboard.type("e");
    await frames();
    check("View keys: Tab in the last cell adds a row", (await src()).includes("| c | d |\n| e |  |\n\nLoppu"), JSON.stringify((await src()).slice(-40)));
    await put(tbl, "Loppu");
    await pg.keyboard.press("Backspace");
    await frames();
    check("View keys: Backspace after a table does not join the paragraph into its row", (await src()) === tbl, JSON.stringify((await src()).slice(-30)));
    await put(tbl, "Loppu");
    await pg.keyboard.press("Shift+Tab");
    await pg.keyboard.type("X");
    await frames();
    check("View keys: Shift+Tab at the start of the paragraph after a table goes to its last cell", (await src()).includes("| c | Xd |\n\nLoppu"), JSON.stringify((await src()).slice(-40)));
    const tbl2 = body + "Ennen\n\n| a | b |\n| --- | --- |\n";
    await put(tbl2, "Ennen");
    await pg.keyboard.press("End");
    await pg.keyboard.press("Tab");
    await pg.keyboard.type("X");
    await frames();
    check("View keys: Tab at the end of the paragraph before a table goes to its first cell", (await src()).includes("Ennen\n\n| Xa | b |"), JSON.stringify((await src()).slice(-40)));
    await keyTo(body + "## Otsikko\n", "Otsikko", "Enter", "\n\n## Otsikko\n", "Enter at a heading's start keeps it a heading");
    await put(body + "## Otsikko\n", "sikko");
    await pg.keyboard.press("Enter");
    await frames();
    check("View keys: Enter in a heading makes two headings", (await src()).endsWith("## Ot\n\n## sikko\n"), JSON.stringify((await src()).slice(-30)));
    // a new numbered item numbers the ones after it on, in one undo step
    const num = body + "1. aa\n2. bb\n3. cc\n";
    await put(num, "aa");
    await pg.keyboard.press("End");
    await pg.keyboard.press("Enter");
    await pg.keyboard.type("uusi");
    await frames();
    const n1 = await src();
    await pg.keyboard.press("Control+z");
    await pg.keyboard.press("Control+z");
    await frames();
    const n2 = await src();
    check("View keys: Enter in a numbered list numbers the next items on, one undo takes it back", n1.endsWith("1. aa\n2. uusi\n3. bb\n4. cc\n") && n2 === num, JSON.stringify({ n1: n1.slice(-34), n2: n2.slice(-24) }));
    // Enter at a paragraph's end: an empty line of its own, the caret on it,
    // the next paragraph below it; Backspace there takes it away
    const paras = body + "Eka\n\nToka\n";
    await put(paras, "Eka");
    const tokaY0 = await pg.evaluate((o) => window.__app.docScreenAt(o), paras.indexOf("Toka"));
    await pg.keyboard.press("End");
    await pg.keyboard.press("Enter");
    await frames();
    const e1 = await src();
    const caretShown = await pg.evaluate(() => window.__app.docScreenAt(window.__app.mdEditor.caretOffset()));
    const tokaY1 = await pg.evaluate((o) => window.__app.docScreenAt(o), e1.indexOf("Toka"));
    await pg.keyboard.press("Backspace");
    await frames();
    const e2 = await src();
    const yOf = (s) => Number(String(s).split(",")[1]);
    check("View keys: Enter after a paragraph shows an empty line with the caret on it, Backspace takes it away", caretShown !== "" && yOf(tokaY1) > yOf(tokaY0) + 10 && yOf(caretShown) < yOf(tokaY1) && e2 === paras, JSON.stringify({ caretShown, tokaY0, tokaY1, e1: e1.slice(-16), e2: e2.slice(-14) }));
    await keyTo(body + "```js\nlet a\n```\n", "let a", "Tab", "```js\n    let a\n```\n", "Tab in code writes four spaces");
    // undo a word at a time; Ctrl+Shift+Z redoes
    await put(body + "Teksti\n", "Teksti");
    await pg.keyboard.press("End");
    await pg.keyboard.type(" yksi kaksi");
    await frames();
    await pg.keyboard.press("Control+z");
    await frames();
    const u1 = await src();
    await pg.keyboard.press("Control+Shift+z");
    await frames();
    const u2 = await src();
    check("View keys: Ctrl+Z takes back the last word, Ctrl+Shift+Z brings it back", u1.endsWith("Teksti yksi \n") && u2.endsWith("Teksti yksi kaksi\n"), JSON.stringify({ u1: u1.slice(-20), u2: u2.slice(-20) }));
    // a space after bold goes outside its marks
    await put(body + "Sana **lihava**\n", "lihava");
    await pg.keyboard.press("End");
    await pg.keyboard.type(" ja");
    await frames();
    check("View keys: a space typed after bold goes outside its stars", (await src()).endsWith("Sana **lihava** ja\n"), JSON.stringify((await src()).slice(-24)));
    // Ctrl+Backspace a word; Ctrl+A what the page shows; three clicks a paragraph
    await put(body + "Yksi kaksi kolme\n", "kolme");
    await pg.keyboard.press("End");
    await pg.keyboard.press("Control+Backspace");
    await frames();
    check("View keys: Ctrl+Backspace takes the word before the caret", (await src()).endsWith("Yksi kaksi \n"), JSON.stringify((await src()).slice(-20)));
    const fm = "---\ntitle: X\n---\n\n" + body + "Alku\n\nLoppu\n";
    await put(fm, "Loppu");
    await pg.keyboard.press("Control+a");
    await frames();
    const all = await pg.evaluate(() => { const e = window.__app.mdEditor; return [e.anchorOffset(), e.caretOffset()]; });
    check("View keys: Ctrl+A selects what the page shows, not the front matter", Math.min(...all) === fm.indexOf("Avaimet") && Math.max(...all) === fm.indexOf("Loppu") + 5, JSON.stringify(all));
    const para = body + "Ensimmäinen kappale. Toinen lause.\n\nSeuraava\n";
    await put(para, "Toinen");
    const [px3, py3] = await at(para.indexOf("Toinen") + 2);
    await pg.evaluate(({ x, y }) => {
      const c = document.getElementById("c");
      const ev = (type, buttons, detail) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons, clientX: x, clientY: y, detail }));
      ev("pointerdown", 1, 1); ev("pointerup", 0, 1); ev("pointerdown", 1, 2); ev("pointerup", 0, 2); ev("pointerdown", 1, 3); ev("pointerup", 0, 3);
    }, { x: px3, y: py3 });
    await frames();
    const tri = await pg.evaluate(() => { const e = window.__app.mdEditor; return [e.anchorOffset(), e.caretOffset()]; });
    check("View keys: three clicks select the paragraph", Math.min(...tri) === para.indexOf("Ensimmäinen") && Math.max(...tri) === para.indexOf("lause.") + 6, JSON.stringify(tri));
    // a click on a task's box ticks it
    const tasks = body + "- [ ] tee\n- [x] tehty\n";
    await put(tasks, "tee");
    const [tx, ty] = await at(tasks.indexOf("tee"));
    const box = await pg.evaluate(({ y }) => { const a = window.__app; const sc = a.edDocPane.scale(a.docView.width()); return sc; }, { y: ty });
    await pg.mouse.click(tx - 9 * box, ty + 4);
    await frames();
    check("View keys: a click on a task's box ticks it", (await src()).endsWith("- [x] tee\n- [x] tehty\n"), JSON.stringify((await src()).slice(-26)));
    // the clipboard: a copy carries HTML too, a pasted HTML table lands as a table
    const rich = body + "Sana **lihava** ja [linkki](https://sliqtly.com).\n\nLoppu\n";
    await put(rich, "Sana");
    await pg.evaluate((r) => window.__app.docSelect(r.indexOf("Sana"), r.indexOf(".\n\nLoppu") + 1), rich);
    const copied = await pg.evaluate(() => {
      const dt = new DataTransfer();
      document.getElementById("keys").dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true }));
      return { text: dt.getData("text/plain"), html: dt.getData("text/html") };
    });
    check("View keys: a copy carries the Markdown and HTML with its bold and link", copied.text.includes("**lihava**") && copied.html.includes("<strong>lihava</strong>") && copied.html.includes('href="https://sliqtly.com"'), JSON.stringify(copied));
    await put(rich, "Loppu");
    await pg.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData("text/html", "<table><tr><td>Nimi</td><td>Arvo</td></tr><tr><td>a</td><td>1</td></tr></table>");
      dt.setData("text/plain", "Nimi\tArvo\na\t1");
      document.getElementById("keys").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await frames();
    // the paste window first: its columns, numbers and rows
    const ptOpen = await pg.evaluate(() => window.__app.shareIsOpen() && window.__app.panels.dialogKind === "pastetable");
    await pg.evaluate(() => {
      const a = window.__app;
      a.panelsJson();
      const walk = (e) => { if (e.id === "pn-pt-ok") return e; for (const k of e.children || []) { const r = walk(k); if (r) return r; } return null; };
      const b = walk(a.panels.host.lastPage);
      if (b) { a.pointerDown(b.calculatedX + 8, b.calculatedY + 8, false, 1); a.pointerUp(); }
    });
    await frames();
    const pasted = await src();
    check("View keys: a table pasted from a spreadsheet asks first, then lands as a Markdown table", ptOpen && /\n\n\| Nimi \| Arvo \|\n\|[-: |]+\|\n\| a +\| +1 \|\n\nLoppu/.test(pasted), JSON.stringify({ ptOpen, end: pasted.slice(-80) }));
    // Ctrl/⌘+click on a link opens it; a plain click puts the caret in it
    const lnk = body + "Katso [sivu](https://example.com/k) nyt\n";
    await put(lnk, "Katso");
    await pg.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
    const [lx, ly] = await at(lnk.indexOf("sivu") + 2);
    await pg.mouse.click(lx, ly + 4);
    await frames();
    await pg.waitForTimeout(700);
    const plain = await pg.evaluate(() => window.__opened.length);
    await pg.keyboard.down(process.platform === "darwin" ? "Meta" : "Control");
    await pg.mouse.click(lx, ly + 4);
    await pg.keyboard.up(process.platform === "darwin" ? "Meta" : "Control");
    await pg.waitForFunction(() => window.__opened.length > 0, null, { timeout: 3000 }).catch(() => {});
    const opened = await pg.evaluate(() => window.__opened);
    check("View keys: Ctrl+click opens a link, a plain click edits it", plain === 0 && opened.length === 1 && opened[0].startsWith("https://example.com/k") && (await src()) === lnk, JSON.stringify({ plain, opened }));
    // plain lines pasted into a list item stay in it
    const pli = body + "- aa\n- bb\n";
    await put(pli, "aa");
    await pg.keyboard.press("End");
    await pg.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData("text/plain", " x\ny");
      document.getElementById("keys").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await frames();
    check("View keys: lines pasted into a list item stay in it", (await src()).endsWith("- aa x\n  y\n- bb\n"), JSON.stringify((await src()).slice(-24)));
    // a formula is one thing: Backspace after it takes all of $x^2$
    const fm2 = body + "Kaava $x^2$ tässä\n";
    await put(fm2, " tässä");
    const mathShown = await pg.evaluate((o) => window.__app.docScreenAt(o), fm2.indexOf("$x"));
    await pg.keyboard.press("Backspace");
    await frames();
    check("View keys: Backspace after a formula takes it whole", (await src()).endsWith("Kaava  tässä\n") && mathShown !== "", JSON.stringify({ mathShown, s: (await src()).slice(-20) }));
    // a click on an emoji puts the caret beside it, never inside its pair
    const emo = body + "Peukku \u{1F44D}\u{1F3FD} jee\n";
    await put(emo, "jee");
    const e0 = emo.indexOf("\u{1F44D}");
    const [ex0, ey0] = (await pg.evaluate((o) => window.__app.docScreenAt(o), e0)).split(",").map(Number);
    const [ex1] = (await pg.evaluate((o) => window.__app.docScreenAt(o), e0 + 4)).split(",").map(Number);
    const hits = [];
    const moved = [];
    for (const f of [0.2, 0.4, 0.6, 0.8]) {
      // apart by more than the 400 ms that makes near presses a double or
      // triple click (web/main.js), which select the word or the line
      await pg.waitForTimeout(450);
      await pg.mouse.click(ex0 + (ex1 - ex0) * f, ey0);
      await frames();
      hits.push(await pg.evaluate(() => window.__app.mdEditor.caretOffset()));
      moved.push(await pg.evaluate((e0) => [window.__app.docScreenAt(e0), window.scrollX, window.scrollY, document.getElementById("stage").scrollLeft, document.getElementById("stage").scrollTop].join(" "), e0));
    }
    const eboxes = await pg.evaluate((e0) => window.__app.docView.caret.boxes.filter((b) => b.segSrc <= e0 + 8 && b.segSrc + b.segLen >= e0 - 8).map((b) => [b.segSrc, b.segLen, b.text, Math.round(b.x * 10) / 10, Math.round(b.w * 10) / 10]), e0);
    check("View keys: a click on an emoji puts the caret beside it", hits.every((h) => h === e0 || h === e0 + 4) && ex1 > ex0, JSON.stringify({ e0, hits, ex0, ex1, eboxes, moved }));
    // an input method's marked text shows at the caret on the page, its
    // commit is typed there
    const ime = body + "Sana\n";
    await put(ime, "Sana");
    await pg.keyboard.press("End");
    await frames();
    const pre = await pg.evaluate(() => {
      const k = document.getElementById("keys");
      k.dispatchEvent(new CompositionEvent("compositionstart", { data: "" }));
      k.dispatchEvent(new CompositionEvent("compositionupdate", { data: "にほ" }));
      const p = document.getElementById("preedit");
      const r = p.getBoundingClientRect();
      const caret = window.__app.docCaretBox();
      const out = { shown: getComputedStyle(p).display, text: p.textContent, x: r.left, caret };
      k.dispatchEvent(new CompositionEvent("compositionend", { data: "日本" }));
      out.after = getComputedStyle(p).display;
      return out;
    });
    await frames();
    const cx = Number(String(pre.caret).split(",")[0]);
    check("View keys: an input method's marked text shows at the caret, its commit is typed", pre.shown === "block" && pre.text === "にほ" && Math.abs(pre.x - cx) < 40 && pre.after === "none" && (await src()).endsWith("Sana日本\n"), JSON.stringify({ pre, s: (await src()).slice(-10) }));
    // Ctrl+↑/↓ a paragraph at a time
    const pp = body + "Eka kappale.\n\nToka kappale.\n";
    await put(pp, "kappale.\n");
    const ck = [];
    for (const k of ["Control+ArrowUp", "Control+ArrowUp", "Control+ArrowDown"]) {
      await pg.keyboard.press(k);
      await frames();
      ck.push(await pg.evaluate(() => window.__app.mdEditor.caretOffset()));
    }
    check("View keys: Ctrl+↑/↓ go a paragraph at a time", ck[0] === pp.indexOf("Eka") && ck[1] === pp.indexOf("Avaimet") && ck[2] === pp.indexOf("Eka"), JSON.stringify({ ck, eka: pp.indexOf("Eka") }));
    // bold and a link pasted from a web page stay bold and a link
    const web = body + "Alku: X\n";
    await put(web, "X");
    await pg.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData("text/html", "<meta charset='utf-8'><p>Hei <b>maailma</b> ja <a href='https://x.fi'>linkki</a></p>");
      dt.setData("text/plain", "Hei maailma ja linkki");
      document.getElementById("keys").dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await frames();
    check("View keys: bold and a link pasted from a web page stay so", (await src()).endsWith("Alku: Hei **maailma** ja [linkki](https://x.fi)X\n"), JSON.stringify((await src()).slice(-50)));
    if (shots) { fs.mkdirSync(shots, { recursive: true }); await pg.screenshot({ path: path.join(shots, "view-keys.png") }); }
    check("View keys: …without errors", kerr.length === 0, kerr.join(" | "));
    await ctx.close();
  }

  // The caret is exact on every sample deck: each character the View page
  // shows comes back from its own point (offset → point → offset), and each
  // run of words stands for the same characters in the Markdown (a typographic
  // quote or dash may stand in for its plain one).
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    await ctx.addInitScript(() => { try { localStorage.setItem("sliqtly.openIn", "view"); } catch (_) {} });
    const pg = await ctx.newPage();
    const verr = [];
    pg.on("pageerror", (e) => verr.push(e.message));
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pg.evaluate(() => window.__app.setEditing(true, false));
    const decks = fs.readdirSync(path.join(root, "samples")).filter((f) => f.endsWith(".md")).sort();
    const misses = [];
    let shownAll = 0;
    for (const f of decks) {
      const md = fs.readFileSync(path.join(root, "samples", f), "utf8");
      const r = await pg.evaluate((md) => {
        const A = window.__app;
        A.setSource(md);
        A.showTab("view");
        A.edDocEnsure();
        const cm = A.docView.caret;
        const t = A.source();
        const same = (a, b) => a === b || ("'’‘".includes(a) && "'’‘".includes(b)) || ("\"“”".includes(a) && "\"“”".includes(b));
        let shown = 0;
        const bad = [];
        for (let o = 0; o <= t.length; o++) {
          const c = cm.caret(o);
          if (c.length !== 3) continue;
          shown++;
          const back = cm.offsetAt(c[0] + 0.01, c[1] + c[2] * 0.5);
          if (back !== o && !cm.samePlace(o, back)) bad.push(`${o}→${back} ${JSON.stringify(cm.boxes.filter((b) => o >= b.segSrc && o <= b.segSrc + b.segLen).map((b) => [b.segSrc, b.segLen, b.text, b.kind, b.segAtom, b.x, b.w]))}`);
        }
        for (const b of cm.boxes) {
          if (b.segAtom) continue;
          const sl = t.slice(b.segSrc, b.segSrc + b.segLen);
          if (sl.length !== b.text.length || Array.from({ length: sl.length }, (_, k) => k).some((k) => !same(sl[k], b.text[k]))) bad.push(`box@${b.segSrc} ${JSON.stringify(b.text.slice(0, 16))}≠${JSON.stringify(sl.slice(0, 16))}`);
        }
        return { shown, bad: bad.slice(0, 3) };
      }, md);
      shownAll += r.shown;
      if (r.bad.length) misses.push(`${f}: ${r.bad.join(", ")}`);
    }
    check(`View caret: every shown character of the ${decks.length} sample decks maps to its own offset and back`, misses.length === 0 && shownAll > 10000, misses.slice(0, 4).join(" | ") || `${shownAll} characters`);
    check("View caret: …without errors", verr.length === 0, verr.join(" | "));
    await ctx.close();
  }

  // On the View page a picture is picked with a press: its side dragged
  // writes width=N%, Delete takes it out; a table's cells are words and Tab
  // goes from one to the next; the others editing with us show their carets.
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    await ctx.addInitScript(() => { try { localStorage.setItem("sliqtly.openIn", "view"); } catch (_) {} });
    const pg = await ctx.newPage();
    const verr = [];
    pg.on("pageerror", (e) => verr.push(e.message));
    await pg.goto(url + "?sample=welcome");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pg.waitForFunction(() => { const a = window.__app; if (!a.source().includes("logo.svg") || a.edDocRev() < 0) return false; return a.docView.caret.pics.length > 0; }, null, { timeout: 60000 });
    const src = () => pg.evaluate(() => window.__app.source());
    const st = () => pg.evaluate(() => ({ editing: window.__app.isEditing(), tab: window.__app.editorTab(), caret: window.__app.mdEditor.caretOffset(), anchor: window.__app.mdEditor.anchorOffset(), pic: window.__app.docPic }));
    const sel = async () => { const c = await st(); return (await src()).slice(Math.min(c.caret, c.anchor), Math.max(c.caret, c.anchor)); };
    const scr = (px, py) => pg.evaluate(([px, py]) => { const A = window.__app; const dw = A.docView.width(); const sc = A.edDocPane.scale(dw); return [A.edDocPane.left(dw) + px * sc, A.edDocPane.top(dw) + py * sc]; }, [px, py]);
    await pg.evaluate(() => { window.__app.setEditing(true, false); window.__app.showTab("view"); });
    await pg.waitForTimeout(300);
    const s0 = await src();
    const pr = await pg.evaluate(() => { const A = window.__app; A.edDocEnsure(); const cm = A.docView.caret; return cm.pics.length ? { r: cm.picRect(0), src: cm.picSrc(0) } : null; });
    check("View pictures: the page knows its picture", !!pr && s0.slice(pr.src).startsWith("![Sliqtly](media/logo.svg)"), JSON.stringify(pr));
    const [x, y] = await scr(pr.r[0] + pr.r[2] / 2, pr.r[1] + pr.r[3] / 2);
    await pg.mouse.click(x, y);
    await pg.waitForTimeout(200);
    check("View pictures: a press picks it", (await st()).pic === pr.src, JSON.stringify(await st()));
    const [rx, ry] = await scr(pr.r[0] + pr.r[2], pr.r[1] + pr.r[3] / 2);
    check("View pictures: its side shows the resize cursor", (await pg.evaluate(([x, y]) => window.__app.cursorAt(x, y), [rx - 1, ry])) === "ew-resize");
    await pg.mouse.move(rx - 1, ry);
    await pg.mouse.down();
    await pg.mouse.move(rx - 60, ry, { steps: 6 });
    await pg.mouse.up();
    await pg.waitForTimeout(300);
    const s1 = await src();
    const w = /!\[Sliqtly\]\(media\/logo\.svg\)\n\{width=(\d+)%\}\n/.exec(s1);
    check("View pictures: its side dragged in writes a smaller width", !!w && +w[1] > 5 && +w[1] < 35, JSON.stringify(s1.slice(80, 140)));
    check("…and it stays picked", (await st()).pic === pr.src, JSON.stringify(await st()));
    await pg.keyboard.press("Control+z");
    await pg.waitForTimeout(300);
    check("View pictures: Ctrl+Z gives the size back", (await src()) === s0);
    await pg.mouse.click(x, y);
    await pg.waitForTimeout(200);
    await pg.keyboard.press("Delete");
    await pg.waitForTimeout(300);
    check("View pictures: Delete takes the picked picture out", !(await src()).includes("logo.svg"));
    await pg.keyboard.press("Control+z");
    await pg.waitForTimeout(300);
    check("View pictures: …and Ctrl+Z puts it back", (await src()) === s0);
    // a table: the cells are words, Tab goes from one to the next
    await pg.evaluate(() => { const A = window.__app; A.setSource(A.source() + "\n\n## Taulu\n\n| Nimi | Määrä |\n| :--- | ---: |\n| omena | 3 |\n| päärynä | 5 |\n"); A.showTab("view"); });
    await pg.waitForTimeout(400);
    const o = (await src()).indexOf("omena") + 2;
    await pg.evaluate((o) => window.__app.docSetCaret(o, false), o);
    await pg.waitForTimeout(200);
    const [cx, cy] = (await pg.evaluate((o) => window.__app.docScreenAt(o), o)).split(",").map(Number);
    await pg.mouse.click(cx, cy);
    await pg.waitForTimeout(200);
    await pg.keyboard.type("X");
    await pg.waitForTimeout(200);
    check("View tables: a press in a cell and typing writes into it", (await src()).includes("| omXena | 3 |"), JSON.stringify((await src()).slice(-50)));
    await pg.keyboard.press("Tab");
    await pg.waitForTimeout(150);
    check("View tables: Tab selects the next cell", (await sel()) === "3", await sel());
    await pg.keyboard.press("Tab");
    await pg.waitForTimeout(150);
    check("View tables: …the next row's first after a row's last", (await sel()) === "päärynä", await sel());
    await pg.keyboard.press("Shift+Tab");
    await pg.waitForTimeout(150);
    check("View tables: Shift+Tab the cell before", (await sel()) === "3", await sel());
    await pg.keyboard.type("9");
    await pg.waitForTimeout(200);
    check("View tables: typing over the selected cell", (await src()).includes("| omXena | 9 |\n| päärynä | 5 |"), JSON.stringify((await src()).slice(-50)));
    // someone else editing: their caret and name on the page
    await pg.evaluate(() => { const A = window.__app; const t = A.source(); A.docSetCaret(t.indexOf("omXena"), false); A.setPeers("Kettu\t234\t88\t12\t" + (t.indexOf("päärynä") + 3) + "\t" + (t.indexOf("päärynä") + 3)); });
    await pg.waitForTimeout(300);
    const shown = await pg.evaluate(() => JSON.stringify(JSON.parse(window.__app.chromeJson()).list).includes("Kettu"));
    check("View: the others editing show their caret and name on the page", shown);
    check("View pictures and tables: …without errors", verr.length === 0, verr.join(" | "));
    await ctx.close();
  }

  // Comments on the View (Tero 2026-10-15): the page shows every slide's
  // comments as pins where it shows their points; "+ Add comment" and a
  // press on the page start one on the slide there, a pin opens its thread.
  // "Export review comments too": the PDF and the web page carry them as
  // numbered footnotes (pages grown for them, marks linking to the notes).
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
    await ctx.addInitScript(() => { try { localStorage.setItem("sliqtly.openIn", "view"); } catch (_) {} });
    const pg = await ctx.newPage();
    const cerr = [];
    pg.on("pageerror", (e) => cerr.push(e.message));
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const cv = await pg.evaluate(() => document.getElementById("c").getBoundingClientRect().toJSON());
    const pins = await pg.evaluate(() => {
      const a = window.__app, rv = a.review;
      a.takeRequest();
      rv.startDraft(1, 0.2, 0.3);
      a.text("Otsikko isommaksi");
      a.key("enter", false, false);
      a.reviewJson();
      return { tab: a.editorTab(), pins: rv.pins.filter((p) => p.tid.startsWith("rv-doc-")).length, rect: rv.docRects.slice(0, 4) };
    });
    check("View: a comment shows as a pin on the page", pins.tab === "view" && pins.pins === 1, JSON.stringify(pins));
    const add = await pg.evaluate(() => {
      const a = window.__app;
      a.reviewJson();
      const walk = (e) => { if (e.id === "rv-add") return e; for (const c of e.children || []) { const f = walk(c); if (f) return f; } return null; };
      const e = walk(a.review.host.lastPage);
      return e ? [e.calculatedX + e.calculatedWidth / 2, e.calculatedY + e.calculatedHeight / 2] : null;
    });
    await pg.mouse.click(cv.x + add[0], cv.y + add[1]);
    await pg.mouse.click(cv.x + pins.rect[0] + pins.rect[2] * 0.4, cv.y + pins.rect[1] + 60);
    await pg.keyboard.type("Sivulta");
    await pg.keyboard.press("Enter");
    await pg.waitForTimeout(200);
    const made = await pg.evaluate(() => { const t = window.__app.review.model.threads.at(-1); return { n: window.__app.review.model.threads.length, slide: t.slide, text: t.msgs[0]?.text }; });
    check("…+ Add comment and a press on the page start one on that slide", made.n === 2 && made.slide === 0 && made.text === "Sivulta", JSON.stringify(made));
    const pin = await pg.evaluate(() => { const a = window.__app; a.reviewJson(); const p = a.review.pins.find((p) => p.tid.startsWith("rv-doc-")); return p ? [p.midX(), p.midY(), p.tid.slice(7)] : null; });
    await pg.mouse.click(cv.x + pin[0], cv.y + pin[1]);
    await pg.waitForTimeout(200);
    check("…a pin on the page opens its thread", (await pg.evaluate(() => window.__app.review.openId)) === pin[2]);
    await pg.keyboard.press("Escape");
    const got = {};
    for (const kind of ["html", "pdf"]) {
      const dl = pg.waitForEvent("download", { timeout: 120000 });
      await pg.evaluate((k) => window.__exportWithComments(k, false, true), kind);
      const file = await (await dl).path();
      got[kind] = fs.readFileSync(file);
    }
    const html = got.html.toString("utf8");
    check("…the web page has the comments as footnotes linked from their marks", /id="cref-1"/.test(html) && /id="comment-2"/.test(html) && html.includes("Otsikko isommaksi"), String(html.length));
    const pdf = got.pdf.toString("latin1");
    const boxes = [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => Number(m[2]));
    check("…the PDF's commented pages grow for the footnotes", boxes.length >= 2 && Math.max(...boxes) > Math.min(...boxes), JSON.stringify(boxes));
    check("…without errors", cerr.length === 0, cerr.join(" | "));
    await ctx.close();
  }

  // The presentations open in a tab of the browser, a tab each in the row
  // under the top bar (PresApp deck tabs, EVGUI DocTabsCtl, web/decktabs.js):
  // a sample's tab takes the deck's id when it is kept, a press opens a
  // deck, a drag moves its tab, the row lasts over a reload, closing the tab
  // in front opens the one used before and keeps the deck, a finger swipes.
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
    const derr = [];
    const pg = await ctx.newPage();
    pg.on("pageerror", (e) => derr.push(e.message));
    await pg.goto(url + "?sample=esittely");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const row = (p) => p.evaluate(() => window.__app.deckTabsState().split("\n"));
    const keysOf = (r) => r.slice(1).map((l) => l.split("\t")[0]);
    const front = (p, k) => p.waitForFunction((k) => window.__app.deckTabFront() === k, k, { timeout: 30000 }).then(() => p.waitForTimeout(600), () => {});
    const go = async (p, k) => { await p.evaluate((k) => { window.__app.request("deck:switch:" + k); window.__handleRequests(); }, k); await front(p, k); };
    const boxOf = (p, id) => p.evaluate((id) => {
      const a = window.__app;
      a.chromeJson();
      const walk = (el) => { if (!el) return null; if (el.id === id) return el; for (let i = 0; i < el.getChildCount(); i++) { const f = walk(el.getChild(i)); if (f) return f; } return null; };
      const el = walk(a.chromeRoot);
      return el ? [el.calculatedX + el.calculatedWidth / 2, el.calculatedY + el.calculatedHeight / 2, el.calculatedWidth] : null;
    }, id);
    const drag = async (p, id, dx) => {
      const b = await boxOf(p, id);
      if (!b) return;
      await p.mouse.move(b[0], b[1]);
      await p.mouse.down();
      for (let i = 1; i <= 8; i++) await p.mouse.move(b[0] + (dx * i) / 8, b[1]);
      await p.mouse.up();
      await p.waitForTimeout(400);
      await p.evaluate(() => window.__handleRequests());
    };
    const one = await row(pg);
    // a deck that takes a moment to open: the logo of the page's start is
    // not shown again (it flashed over the editor at every switch)
    const slow = await pg.evaluate(async () => {
      const el = document.getElementById("brandIntro");
      let shown = false;
      const seen = new MutationObserver(() => { if (!el.hidden) shown = true; });
      seen.observe(el, { attributes: true });
      let busy = false;
      await window.__loadingScreen(() => new Promise((ok) => setTimeout(() => { busy = document.body.classList.contains("busy"); ok(); }, 800)));
      seen.disconnect();
      return { shown: shown || !el.hidden, busy, after: document.body.classList.contains("busy") };
    });
    await go(pg, "sample:uutta");
    await pg.evaluate(() => window.__app.setSource("# Myynti 2027\n\nLuvut.\n"));
    await pg.waitForFunction(() => !window.__app.deckTabFront().startsWith("sample:"), null, { timeout: 15000 }).catch(() => {});
    const kept = await row(pg);
    const keptId = kept[0];
    await go(pg, "sample:welcome");
    const three = await row(pg);
    const shape = await pg.evaluate(() => {
      const a = window.__app;
      a.chromeJson();
      const walk = (el, id) => { if (!el) return null; if (el.id === id) return el; for (let i = 0; i < el.getChildCount(); i++) { const f = walk(el.getChild(i), id); if (f) return f; } return null; };
      const r = walk(a.chromeRoot, "decktabs");
      const t = walk(a.chromeRoot, "decktabs-tab-sample:welcome");
      return { y: r.calculatedY, h: r.calculatedHeight, bar: a.toolbar.barH, parts: t.getChildCount(), edY: a.tabRect.y };
    });
    // a press on the first tab opens its deck
    await drag(pg, "decktabs-tab-sample:esittely", 0);
    await front(pg, "sample:esittely");
    const pressed = (await row(pg))[0];
    // mid-drag: a see-through copy under the pointer, the tab's place a slot
    const mid = await (async () => {
      const b = await boxOf(pg, "decktabs-tab-sample:esittely");
      await pg.mouse.move(b[0], b[1]);
      await pg.mouse.down();
      for (let i = 1; i <= 4; i++) await pg.mouse.move(b[0] + 20 * i, b[1]);
      await pg.waitForTimeout(200);
      const g = await boxOf(pg, "decktabs-ghost");
      const slot = await pg.evaluate(() => window.__app.deckTabs.tabEls.some((e) => / ui-doctab-state-slot/.test(" " + e.className)));
      await pg.mouse.move(b[0], b[1]);
      await pg.mouse.up();
      await pg.waitForTimeout(300);
      const gone = !(await boxOf(pg, "decktabs-ghost"));
      return { dx: g ? Math.round(g[0] - b[0]) : null, slot, gone };
    })();
    // dragged past the others: last
    await drag(pg, "decktabs-tab-sample:esittely", 420);
    const moved = keysOf(await row(pg));
    await pg.reload();
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await pg.waitForTimeout(800);
    const reloaded = await row(pg);
    // the tab in front closed: the one used before opens, the deck is kept
    await drag(pg, "decktabs-close-sample:esittely", 0);
    await front(pg, "sample:welcome");
    const closed = await row(pg);
    await go(pg, keptId);
    const back = await pg.evaluate(() => window.__app.source());
    check("deck tabs: the row is under the top bar and the editor under it", shape.y === shape.bar && shape.h === 40 && shape.edY === shape.bar + 40 && shape.parts === 5, JSON.stringify(shape));
    check("deck tabs: a deck slow to open shows no logo, only a busy pointer", !slow.shown && slow.busy && !slow.after, JSON.stringify(slow));
    check("deck tabs: the deck shown has the one tab", one.length === 2 && one[0] === "sample:esittely", one.join(" | "));
    check("deck tabs: a sample's tab takes the deck's id once it is kept", keptId && !keptId.startsWith("sample:") && kept[2] === keptId + "\tMyynti 2027", kept.join(" | "));
    check("deck tabs: another deck adds a tab, in front", keysOf(three).join() === ["sample:esittely", keptId, "sample:welcome"].join() && three[0] === "sample:welcome", three.join(" | "));
    check("deck tabs: a press on a tab opens its deck", pressed === "sample:esittely", pressed);
    check("deck tabs: a dragged tab's copy follows the pointer over a slot, and goes on release", mid.dx === 80 && mid.slot && mid.gone, JSON.stringify(mid));
    check("deck tabs: a tab dragged past the others goes last", moved.join() === [keptId, "sample:welcome", "sample:esittely"].join(), moved.join());
    check("deck tabs: the row and the tab in front last over a reload", keysOf(reloaded).join() === moved.join() && reloaded[0] === "sample:esittely", reloaded.join(" | "));
    check("deck tabs: closing the tab in front opens the one used before", closed[0] === "sample:welcome" && keysOf(closed).join() === [keptId, "sample:welcome"].join(), closed.join(" | "));
    check("deck tabs: a closed tab's deck is still kept", back.includes("Myynti 2027"), back.slice(0, 40));
    // a finger: a swipe to the right brings the deck on the left
    const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
    const m = await phone.newPage();
    m.on("pageerror", (e) => derr.push(e.message));
    await m.goto(url + "?sample=esittely");
    await m.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await go(m, "sample:uutta");
    const rb = await boxOf(m, "decktabs");
    await m.evaluate(([x, y]) => { const a = window.__app; a.setTouch(true); a.pointerDown(x, y, false, 1); a.pointerMove(x + 120, y + 4); a.pointerUp(); window.__handleRequests(); }, [rb[0] - 60, rb[1]]);
    await front(m, "sample:esittely");
    const swiped = await row(m);
    check("deck tabs: a swipe to the right brings the deck on the left", swiped[0] === "sample:esittely", swiped.join(" | "));
    check("no page errors with deck tabs", derr.length === 0, derr.join(" | "));
    await phone.close();
    await ctx.close();
  }

  // Slides and elements copied and pasted (src/PresClip.rgr, docs/clipboard.md):
  // Ctrl+C on the strip or a picked element writes Sliqtly's clipboard text,
  // Ctrl+V asks first and puts slides after the selected one, an element or a
  // diagram onto it, the format's Markdown alone into the editor and its
  // styles alone into the theme; the deck pasted into keeps its styles, a
  // picture of the same name is replaced or kept beside, Ctrl+Z takes it all
  // back, Ctrl+Shift+V leaves the styles out.
  {
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: url });
    const page = await ctx.newPage();
    await page.goto(url + "?sample=esittely");
    await page.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    await page.waitForTimeout(1500);
    const app = (f, ...a) => page.evaluate(([f, a]) => window.__app[f](...a), [f, a]);
    const lay = () => page.evaluate(() => JSON.parse(window.__app.layoutJson()));
    const count = () => page.evaluate(() => window.__app.deck.slideCount());
    const md = () => page.evaluate(() => window.__app.source());
    const clip = () => page.evaluate(() => navigator.clipboard.readText());
    const setClip = (t) => page.evaluate((t) => navigator.clipboard.writeText(t), t);
    const btn = (id) => page.evaluate((id) => {
      const a = window.__app; a.chartJson();
      const walk = (e) => { if (e.id === id) return e; for (const c of e.children || []) { const f = walk(c); if (f) return f; } return null; };
      const d = a.chart.host.lastPage && walk(a.chart.host.lastPage);
      return d ? [d.calculatedX + d.calculatedWidth / 2, d.calculatedY + d.calculatedHeight / 2] : null;
    }, id);
    const press = async (id) => { const b = await btn(id); if (!b) return false; await page.mouse.click(b[0], b[1]); await page.waitForTimeout(400); return true; };
    const isConfirm = () => page.evaluate(() => window.__app.chart.isOpen && window.__app.chart.mode === "confirm");
    const confirmText = () => page.evaluate(() => window.__app.chart.cfText);
    const mod = "Control";

    let l = await lay();
    const n0 = await count();
    // click thumb 1
    const th = l.thumbs.find((t) => t[0] === 1);
    await page.mouse.click(th[1] + 30, th[2] + 20);
    await page.waitForTimeout(300);
    check("strip has the keys", (await app("focusTarget")) === "strip", await app("focusTarget"));
    // the copy is written once its picture is drawn (slow on a software GPU)
    const copied = async (before) => {
      for (let i = 0; i < 60; i++) {
        await page.waitForTimeout(500);
        const now = await clip();
        if (now && now !== before) return now;
      }
      return await clip();
    };
    const before1 = await clip();
    await page.keyboard.press(`${mod}+c`);
    const c1 = await copied(before1);
    check("Ctrl+C on the strip copies the slide as Sliqtly text", c1.startsWith("===== Sliqtly clipboard v1: 1 slide ====="), c1.slice(0, 200));
    // …and a picture of the slide beside it, for apps that do not read the text
    const pic = () => page.evaluate(async () => {
      const items = await navigator.clipboard.read();
      const it = items[0];
      if (!it || !it.types.includes("image/png")) return { types: it ? it.types : [] };
      const bmp = await createImageBitmap(await it.getType("image/png"));
      const html = it.types.includes("text/html") ? await (await it.getType("text/html")).text() : "";
      return { types: it.types, w: bmp.width, h: bmp.height, html: html.includes("data:image/png;base64,") };
    });
    const p1 = await pic();
    check("…with a PNG of the slide and the same in HTML", p1.types.includes("text/plain") && p1.w >= 1200 && Math.abs(p1.w / p1.h - 16 / 9) < 0.05 && p1.html, JSON.stringify(p1));
    await page.keyboard.press(`${mod}+v`);
    await page.waitForTimeout(800);
    check("Ctrl+V on the strip asks first", await isConfirm(), await confirmText());
    const md0 = await md();
    await press("cf-ok");
    await page.waitForTimeout(800);
    check("the slide was pasted after the selected one", (await count()) === n0 + 1, `${n0} → ${await count()}`);
    check("the new slide is selected", (await lay()).slide === 2, String((await lay()).slide));
    await page.keyboard.press(`${mod}+z`);
    await page.waitForTimeout(800);
    check("Ctrl+Z takes the paste back", (await md()) === md0 && (await count()) === n0, `${await count()}`);
    await page.keyboard.press(`${mod}+y`);
    await page.waitForTimeout(800);
    check("Ctrl+Y puts it in again", (await count()) === n0 + 1);
    await page.keyboard.press(`${mod}+z`);
    await page.waitForTimeout(500);

    // a Mermaid diagram onto the slide
    await setClip("flowchart LR\n  A[Idea] --> B[Slide]");
    l = await lay();
    await page.mouse.click(l.thumbs.find((t) => t[0] === 1)[1] + 30, l.thumbs.find((t) => t[0] === 1)[2] + 20);
    await page.waitForTimeout(300);
    await page.keyboard.press(`${mod}+v`);
    await page.waitForTimeout(800);
    check("a Mermaid diagram is asked about", await isConfirm(), await confirmText());
    await press("cf-ok");
    await page.waitForTimeout(800);
    const m1 = await md();
    check("the diagram went onto slide 2 as a mermaid block", m1.includes("```mermaid\nflowchart LR\n  A[Idea] --> B[Slide]\n```") && (await count()) === n0, `${await count()}`);
    await page.waitForTimeout(800);

    // element copy: pick the diagram on slide 2, Ctrl+C
    l = await lay();
    await page.mouse.click(l.thumbs.find((t) => t[0] === 1)[1] + 30, l.thumbs.find((t) => t[0] === 1)[2] + 20);
    await page.waitForTimeout(300);
    // a double click picks the element (a single click is the slide's)
    await page.mouse.dblclick(880, 500);
    await page.waitForTimeout(500);
    const before2 = await clip();
    await page.keyboard.press(`${mod}+c`);
    const e1 = await copied(before2);
    check("Ctrl+C on a picked diagram copies the element", e1.startsWith("===== Sliqtly clipboard v1: 1 element (diagram) =====") && e1.includes("```mermaid"), e1.slice(0, 300));
    const p2 = await pic();
    check("…and a picture of the diagram alone, not the whole slide", p2.w > 0 && Math.abs(p2.w / p2.h - 16 / 9) > 0.05, JSON.stringify(p2));
    l = await lay();
    const t4 = l.thumbs.find((t) => t[0] === 3);
    await page.mouse.click(t4[1] + 30, t4[2] + 20);
    await page.waitForTimeout(300);
    await page.keyboard.press(`${mod}+v`);
    await page.waitForTimeout(800);
    check("an element is asked about", (await confirmText()) === "Add the diagram to slide 4?", await confirmText());
    await press("cf-ok");
    await page.waitForTimeout(500);
    const m2 = await md();
    check("the element went onto slide 4", (m2.split("A[Idea] --> B[Slide]").length - 1) === 2 && (await count()) === n0);
    await page.keyboard.press(`${mod}+z`);
    await page.waitForTimeout(500);

    // the Markdown editor: the copied element's Markdown alone at the caret
    await app("showTab", "md");
    await page.evaluate(() => { const a = window.__app; a.setFocus("editor"); a.mdEditor.moveCaret(0, 0, false); });
    await page.evaluate(() => document.getElementById("keys").focus());
    await page.keyboard.press(`${mod}+v`);
    await page.waitForTimeout(800);
    check("the format in the editor is asked about", await isConfirm(), await confirmText());
    await press("cf-ok");
    await page.waitForTimeout(500);
    const m3 = await md();
    check("…and its Markdown went in at the caret, no headers", m3.startsWith("```mermaid\nflowchart LR") && !m3.includes("Sliqtly clipboard"), m3.slice(0, 80));
    await page.keyboard.press(`${mod}+z`);
    await page.waitForTimeout(500);
    check("…and Ctrl+Z takes it out", (await md()).startsWith("---"), (await md()).slice(0, 40));

    // a slide copied from another deck with styles and a picture
    const png1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const png2 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";
    const env = (png) => [
      "===== Sliqtly clipboard v1: 1 slide =====", "from: Toinen esitys", "split-level: 2", "",
      "----- slide 1: markdown -----", "## Liitetty {.iso}", "", "![logo](media/logo.png)", "",
      "----- styles: css -----", ".iso { color: #e11; }", "h2 { color: lime; }", "",
      `----- file: media/logo.png (image/png, base64) -----`, png, "", "===== end of Sliqtly clipboard =====", ""].join("\n");
    await setClip(env(png1));
    l = await lay();
    await page.mouse.click(l.thumbs.find((t) => t[0] === 0)[1] + 30, l.thumbs.find((t) => t[0] === 0)[2] + 20);
    await page.waitForTimeout(300);
    const css0 = await app("themeCss");
    await page.keyboard.press(`${mod}+v`);
    await page.waitForTimeout(800);
    check("a slide with styles and a file: the question says so", (await confirmText()).includes("1 style rule comes along") && (await confirmText()).includes("left out") && (await confirmText()).includes("1 file comes along"), await confirmText());
    await press("cf-ok");
    await page.waitForTimeout(1000);
    const css1 = await app("themeCss");
    check("the new class's rule went to the theme, h2 did not", css1.includes(".iso { color: #e11; }") && !css1.includes("lime") && css1.includes("Pasted from Toinen esitys"), css1.slice(-200));
    const files1 = await page.evaluate(() => window.__app.source().includes("![logo](media/logo.png)"));
    check("the slide is in", files1 && (await count()) === n0 + 1);
    // the same name with other bytes: replace or keep both
    await setClip(env(png2));
    await page.keyboard.press(`${mod}+v`);
    await page.waitForTimeout(800);
    check("2nd paste: question, the strip still has the keys", (await confirmText()).startsWith("Add 1 slide as slide 3?"), await confirmText());
    check("…the style rule is here already", !(await confirmText()).includes("come along;"), await confirmText());
    await press("cf-ok");
    await page.waitForTimeout(800);
    check("a picture of the same name: asked to replace or keep both", (await confirmText()).includes("logo.png is already in this presentation"), await confirmText());
    await press("cf-alt");
    await page.waitForTimeout(1000);
    const m4 = await md();
    check("keep both: the pasted slide points at logo-2.png", m4.includes("![logo](media/logo-2.png)") && m4.includes("![logo](media/logo.png)"), "");
    await page.keyboard.press(`${mod}+z`);
    await page.waitForTimeout(800);
    check("undo: the 2nd slide out", !(await md()).includes("logo-2.png"));
    await page.keyboard.press(`${mod}+z`);
    await page.waitForTimeout(800);
    check("undo: the 1st paste out with its styles", (await count()) === n0 && (await app("themeCss")) === css0, (await app("themeCss")).slice(-120));

    // Paste without formatting: Ctrl+Shift+V
    await setClip(env(png1));
    await page.keyboard.press(`${mod}+Shift+v`);
    await page.waitForTimeout(800);
    check("without formatting: no styles in the question", (await confirmText()).startsWith("Add 1 slide") && !(await confirmText()).includes("come along;"), await confirmText());
    await press("cf-ok");
    await page.waitForTimeout(800);
    check("without formatting: the theme as it was", (await app("themeCss")) === css0);
    await page.keyboard.press(`${mod}+z`);
    await page.waitForTimeout(500);

    // the theme tab: the styles alone at the caret
    await setClip(env(png1));
    await app("showTab", "css");
    await page.evaluate(() => { const a = window.__app; a.setFocus("editor"); a.cssEditor.moveCaret(0, 0, false); });
    await page.evaluate(() => document.getElementById("keys").focus());
    await page.keyboard.press(`${mod}+v`);
    await page.waitForTimeout(800);
    check("the theme tab: asked", (await confirmText()) === "Paste the copied styles at the caret?", await confirmText());
    await press("cf-ok");
    await page.waitForTimeout(500);
    check("the theme tab: the styles alone at the top", (await app("themeCss")).startsWith(".iso { color: #e11; }\nh2 { color: lime; }\n/*"), (await app("themeCss")).slice(0, 80));
    await ctx.close();
  }

  // Export to Clipboard → Full presentation (docs/clipboard.md): the whole
  // deck as Sliqtly's clipboard text, and a paste of it in another browser
  // (a context of its own, no shared storage) makes a presentation of it
  // with the same Markdown, theme CSS and files; one too large is not
  // copied and the window says why.
  {
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
    const slide = ["===== Sliqtly clipboard v1: 1 slide =====", "from: Toinen", "split-level: 2", "",
      "----- slide 1: markdown -----", "## Liitetty {.iso}", "", "![logo](media/logo.png)", "",
      "----- styles: css -----", ".iso { color: #e11; }", "",
      "----- file: media/logo.png (image/png, base64) -----", png, "", "===== end of Sliqtly clipboard =====", ""].join("\n");
    const openCtx = async () => {
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: url });
      const page = await ctx.newPage();
      await page.goto(url + "?sample=esittely");
      await page.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
      await page.waitForTimeout(1500);
      return { ctx, page };
    };
    const okButton = async (page) => {
      const b = await page.evaluate(() => {
        const a = window.__app; a.chartJson();
        const walk = (e) => { if (e.id === "cf-ok") return e; for (const c of e.children || []) { const f = walk(c); if (f) return f; } return null; };
        const d = a.chart.host.lastPage && walk(a.chart.host.lastPage);
        return d ? [d.calculatedX + d.calculatedWidth / 2, d.calculatedY + d.calculatedHeight / 2] : null;
      });
      if (b) await page.mouse.click(b[0], b[1]);
      await page.waitForTimeout(500);
    };
    const onStrip = async (page) => {
      const l = await page.evaluate(() => JSON.parse(window.__app.layoutJson()));
      const t = l.thumbs.find((x) => x[0] === 0);
      await page.mouse.click(t[1] + 30, t[2] + 20);
      await page.waitForTimeout(300);
    };
    const A = await openCtx();
    await A.page.evaluate((t) => navigator.clipboard.writeText(t), slide);
    await onStrip(A.page);
    await A.page.keyboard.press("Control+v");
    await A.page.waitForTimeout(800);
    await okButton(A.page);
    await A.page.waitForTimeout(800);
    const srcA = await A.page.evaluate(() => window.__app.source());
    const cssA = await A.page.evaluate(() => window.__app.themeCss());
    const nA = await A.page.evaluate(() => window.__app.deck.slideCount());
    const menu = await A.page.evaluate(async () => {
      const a = window.__app;
      const find = (id) => { a.toolbarJson(); const w = (e) => { if (e.id === id) return e; for (const k of e.children || []) { const r = w(k); if (r) return r; } return null; }; return w(a.toolbar.host.lastPage); };
      const press = (e) => { a.pointerDown(e.calculatedX + 10, e.calculatedY + 8, false, 1); a.pointerUp(); };
      const wait = async (id) => { let r = null; for (let n = 0; n < 40 && !r; n++) { r = find(id); if (!r) await new Promise((ok) => setTimeout(ok, 100)); } return r; };
      press(find("tb-m-file-trigger"));
      press(await wait("tb-m-file-item-export"));
      press(await wait("tb-m-file-item-export-item-x-clip"));
      const row = await wait("tb-m-file-item-export-item-x-clip-item-cp-full");
      const c = find("tb-m-file-item-export-item-x-clip-content");
      const kids = c ? (c.children || []).map((k) => k.id.split("-item-").pop()) : [];
      if (row) press(row);
      window.__handleRequests();
      return { kids };
    });
    check("Export to Clipboard ends with Full presentation", menu.kids.filter((k) => !k.startsWith("sep")).join() === "cp-imgSlide,cp-md,cp-mdc,cp-comments,cp-slack,cp-slackMsg,cp-full", JSON.stringify(menu));
    let text = "";
    for (let i = 0; i < 20 && !text.includes("presentation,"); i++) {
      await A.page.waitForTimeout(300);
      text = await A.page.evaluate(() => navigator.clipboard.readText());
    }
    check("…it copies the whole deck: Markdown, theme and files", text.startsWith(`===== Sliqtly clipboard v1: presentation, ${nA} slides =====`) && text.includes("----- theme: css -----") && text.includes("----- file: media/logo.png (image/png, base64) -----"), text.slice(0, 200));
    const too = await A.page.evaluate(() => { const a = window.__app; a.clipWhole("media/logo.png\nmedia/video.mp4", ""); const w = a.clipTooLarge("67\n40000000"); return { w, open: a.clipSayTooLarge(w) && a.chart.isOpen }; });
    check("…one too large is not copied: the window names its largest file and offers the ZIP", too.open && too.w.includes("media/video.mp4") && too.w.includes("All files (.zip)"), JSON.stringify(too));
    // Export to Clipboard ▸ Image: the slide as a PNG (and HTML <img>), no text
    await A.page.evaluate(() => window.__copyImage("slide"));
    let types = [];
    for (let i = 0; i < 20 && !types.includes("image/png"); i++) {
      await A.page.waitForTimeout(300);
      types = await A.page.evaluate(async () => { try { return (await navigator.clipboard.read()).flatMap((it) => it.types); } catch (e) { return [String(e)]; } });
    }
    check("Export to Clipboard ▸ Image puts the slide on the clipboard as a PNG", types.includes("image/png") && !types.includes("text/plain"), JSON.stringify(types));
    await A.ctx.close();

    const B = await openCtx();
    await B.page.evaluate((t) => navigator.clipboard.writeText(t), text);
    const docs0 = (await B.page.evaluate(() => window.__allDocs())).length;
    await onStrip(B.page);
    await B.page.keyboard.press("Control+v");
    await B.page.waitForTimeout(800);
    const q = await B.page.evaluate(() => window.__app.chart.cfText);
    check("another browser: a pasted presentation asks to make a new one", q.includes("Make a new presentation") && q.includes(`It has ${nA} slides.`) && q.includes("1 file comes along."), q);
    await okButton(B.page);
    await B.page.waitForTimeout(2500);
    const got = await B.page.evaluate(async () => ({ md: window.__app.source(), css: window.__app.themeCss(), files: await window.__docFiles(), docs: (await window.__allDocs()).length }));
    check("…the new presentation has the same Markdown, theme CSS and files", got.md === srcA && got.css === cssA && got.files.includes("media/logo.png") && got.docs === docs0 + 1, JSON.stringify({ md: got.md === srcA, css: got.css === cssA, files: got.files, docs: [docs0, got.docs] }));
    await B.ctx.close();
  }

  // Source code over a presented slide (PresCodeViewUi): a box with a
  // `::: code` link shows a ‹/› badge, a double click on it opens its file
  // read-only with the change (code/<file> + code/<file>.diff), and a press
  // held on a line pins a "Source code comment" to the NEW version's line.
  {
    const pc = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await pc.goto(url);
    await pc.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const oldCpp = '#include "api.h"\n\nStatus submit(const ReviewDTO& r) {\n  validate(r);\n  db.insert(r);\n  return Status::Ok;\n}\n';
    const newCpp = '#include "api.h"\n\nStatus submit(const ReviewDTO& r) {\n  if (r.body.empty()) return Status::Empty;\n  if (!validate(r)) return Status::Bad;\n  db.insert(r);\n  return Status::Ok;\n}\n';
    const diff = "--- a/src/api.cpp\n+++ b/src/api.cpp\n@@ -1,7 +1,8 @@\n #include \"api.h\"\n \n Status submit(const ReviewDTO& r) {\n-  validate(r);\n+  if (r.body.empty()) return Status::Empty;\n+  if (!validate(r)) return Status::Bad;\n   db.insert(r);\n   return Status::Ok;\n }\n";
    const sources = JSON.stringify({ version: 1, repos: { server: { url: "https://github.com/acme/server", host: "github", base: "9a1b3c7d", head: "4f2c1e0a" } }, files: [{ path: "api.cpp", repo: "server", repo_path: "src/api.cpp", commit: "4f2c1e0a", base_commit: "9a1b3c7d", status: "modified", diff: "api.cpp.diff" }] });
    const deck = "---\nslide-split-level: 2\n---\n# Review\n\n## Submit flow\n\n```mermaid\nflowchart LR\n  A[Client] --> B[API submit]\n```\n\n::: code\nB api.cpp#L3-6\n:::\n";
    await pc.evaluate(async ({ deck, files }) => {
      window.__app.setSource(deck);
      for (const [p, t] of Object.entries(files)) await window.__keepText(p, t);
    }, { deck, files: { "code/api.cpp": newCpp, "code/api.cpp.diff": diff, "code/sources.json": sources } });
    await pc.evaluate(() => { const a = window.__app; a.setReviewMode(true); a.present(true); window.__handleRequests(); a.next(); });
    await pc.waitForTimeout(5000);
    const nb = await pc.evaluate(() => { const a = window.__app; a.codeJson(); const b = a.codeView.badges.find((x) => x.id.startsWith("node:")); if (!b) return null; const [k, n] = b.id.split(":").slice(1).map(Number); const r = a.deck.codeNodeBox(a.slideShown(), k, n, a.stageTime()); const sc = a.slideScale(); return { ids: a.codeView.badges.map((x) => x.id), x: a.slideRect.x + (r[0] + r[2] / 2) * sc, y: a.slideRect.y + (r[1] + r[3] / 2) * sc }; });
    check("a box with a code link has its ‹/› badge, the diagram its count", !!nb && nb.ids.includes("dia:0"), JSON.stringify(nb));
    await pc.mouse.click(nb.x, nb.y);
    await pc.waitForTimeout(300);
    const one = await pc.evaluate(() => ({ open: window.__app.codeView.isOpen(), sel: window.__app.slideShown() }));
    check("…one click on it neither opens it nor goes on", !one.open && one.sel === 1, JSON.stringify(one));
    await pc.mouse.dblclick(nb.x, nb.y);
    await pc.waitForTimeout(800);
    const v = await pc.evaluate(() => { const c = window.__app.codeView; return { open: c.isOpen(), mode: c.view.mode, missing: c.missing, rows: c.rowsA.map((w) => w.kind).join(",") }; });
    check("…a double click opens the file with its change", v.open && v.mode === "diff" && !v.missing && v.rows.includes("del") && v.rows.includes("add"), JSON.stringify(v));
    // held on the removed line: the comment goes to the new line it stood before
    const del = await pc.evaluate(() => { const c = window.__app.codeView; window.__app.codeJson(); const i = c.rowsA.findIndex((w) => w.kind === "del"); const ed = c.edA; return [ed.layout.x + ed.layout.gutterW + 120, ed.layout.caretPixelY(i) + ed.layout.lineHeight / 2]; });
    await pc.mouse.move(del[0], del[1]);
    await pc.mouse.down();
    await pc.waitForTimeout(800);
    await pc.mouse.up();
    await pc.waitForTimeout(300);
    const d = await pc.evaluate(() => { const r = window.__app.review; return { drafting: r.drafting, path: r.draftCodePath, line: r.draftCodeLine, rem: [r.draftRemFrom, r.draftRemTo] }; });
    check("…a press held on a removed line starts a comment on the new line 4, old line 4 removed", d.drafting && d.path === "api.cpp" && d.line === 4 && d.rem[0] === 4, JSON.stringify(d));
    await pc.keyboard.type("Check the empty body");
    await pc.keyboard.press("Enter");
    await pc.waitForTimeout(400);
    const t = await pc.evaluate(() => { const a = window.__app; const th = a.review.model.threads[0]; a.review.openList(); a.reviewJson(); return { path: th && th.codePath, line: th && th.codeLine, commit: th && th.codeCommit, list: JSON.stringify(a.review.displayList().toJson()).includes("Source code comment"), mode: a.codeView.view.mode }; });
    check("…sent, it is a source code comment in the list, the viewer as it was", t.path === "api.cpp" && t.line === 4 && t.commit === "4f2c1e0a" && t.list && t.mode === "diff", JSON.stringify(t));
    await pc.keyboard.press("Escape");
    await pc.keyboard.press("Escape");
    await pc.waitForTimeout(500);
    const back = await pc.evaluate(() => ({ open: window.__app.codeView.isOpen(), sel: window.__app.slideShown() }));
    check("…Esc goes back to the slide", !back.open && back.sel === 1, JSON.stringify(back));
    // a slide script with allow: code drives the viewer (presentation.code)
    const script = 'import { presentation } from "Sliqtly";\nlet t = 0;\nexport function tick(dt) {\n  const c = presentation.code;\n  t += dt;\n  if (t > 0.3 && !c.isOpen && c.path === "") presentation.code.open("api.cpp#L4", { mode: "split" });\n  if (c.isOpen && c.mode === "split" && c.zoom === 0) c.setZoom(2);\n}\n';
    await pc.evaluate(async ({ script }) => {
      const a = window.__app;
      a.endPresent();
      await window.__keepText("apps/code.tsx", script);
      a.setSource(a.source().replace("## Submit flow", '## Submit flow {script=apps/code.tsx allow="code"}'));
      a.present(true);
      window.__handleRequests();
      a.next();
    }, { script });
    await pc.waitForFunction(() => window.__app.codeView.isOpen() && window.__app.codeView.view.zoom === 2, null, { timeout: 15000 }).catch(() => {});
    const sv = await pc.evaluate(() => { const c = window.__app.codeView; return { open: c.isOpen(), mode: c.view.mode, zoom: c.view.zoom, notes: window.__app.playNotes() }; });
    check("a slide script opens the viewer in split view and zooms it", sv.open && sv.mode === "split" && sv.zoom === 2, JSON.stringify(sv));
    await pc.close();
  }

  // A dialog over a program on the stage (```app) takes its own presses:
  // the program under it neither gets them nor the keyboard (Share's Copy
  // and a selection's Ctrl+C both went to the game under the dialog)
  {
    const pg = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    await pg.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await pg.goto(url + "?sample=pelit");
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const playing = () => pg.evaluate(() => { const a = window.__app; const r = a.slideRect; for (let y = r.y + 5; y < r.y + r.h; y += 10) for (let x = r.x + 5; x < r.x + r.w; x += 10) { const k = a.playAt(x, y); if (k) return { x, y, k }; } return null; });
    let box = null;
    for (let i = 0; i < 6 && !box; i += 1) {
      box = await playing();
      if (!box) { await pg.evaluate(() => window.__app.next()); await pg.waitForTimeout(500); }
    }
    const link = "https://example.test/r/abc/123";
    await pg.evaluate((link) => { window.__lastShareShow = link; window.__app.openShare(link, "", "note"); }, link);
    await pg.waitForTimeout(400);
    const under = box && await pg.evaluate(({ x, y }) => ({ layer: window.__app.layerAt(x, y), play: window.__app.playAt(x, y) }), box);
    check("a dialog over a program: the program is not under the pointer there", !!box && under.layer === "dialog" && under.play === "", JSON.stringify({ box, under }));
    // the Copy button and the link's field where they lie over the slide
    // (over the slide where it reaches it: the fonts decide how far it does)
    const spot = (id) => pg.evaluate((id) => { const a = window.__app; let best = null; let any = null; for (let y = 0; y < 860; y += 4) for (let x = 0; x < 1400; x += 4) if (a.panels.ownerAt(x, y) === id) { any = { x, y, over: false }; if (a.slideRect.has(x, y)) best = { x, y, over: true }; } return best || any; }, id);
    await pg.evaluate(() => navigator.clipboard.writeText("-"));
    const btn = await spot("pn-copy-show");
    if (btn) await pg.mouse.click(btn.x - 4, btn.y - 4);
    await pg.waitForTimeout(600);
    const copied = await pg.evaluate(() => navigator.clipboard.readText().catch(() => ""));
    const focus1 = await pg.evaluate(() => window.__app.playFocus());
    check("…its Copy button over the slide copies the link", !!btn && copied === link && focus1 === "", JSON.stringify({ btn, copied, focus1 }));
    await pg.evaluate(() => navigator.clipboard.writeText("-"));
    const fld = await spot("pn-url-show");
    if (fld) await pg.mouse.click(fld.x - 4, fld.y - 4, { clickCount: 3 });
    await pg.waitForTimeout(300);
    await pg.keyboard.press("Control+c");
    await pg.waitForTimeout(300);
    const keyed = await pg.evaluate(() => navigator.clipboard.readText().catch(() => ""));
    check("…the link selected in its field over the slide, Ctrl+C copies it", !!fld && keyed === link, JSON.stringify({ fld, keyed }));
    await pg.close();
  }

  // Ranger3D worlds and the slide strip: a world's picture keeps its canvas
  // when its slide is left, so the texture the strip's cached thumbnails
  // hold is never deleted under them (a deleted one drew whatever texture
  // was bound last: one world in every thumbnail)
  {
    const pg = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    await pg.addInitScript(() => {
      window.__deadBinds = 0;
      const P = WebGL2RenderingContext.prototype;
      const bind = P.bindTexture, del = P.deleteTexture;
      const dead = new WeakSet();
      P.deleteTexture = function (t) { if (t) dead.add(t); return del.call(this, t); };
      P.bindTexture = function (k, t) { if (t && dead.has(t)) window.__deadBinds += 1; return bind.call(this, k, t); };
    });
    await pg.goto(url);
    await pg.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
    const world = (c) => `let t = 0; function tick(dt) { t += dt; } function view() { return (<scene3d engine="ranger3d"><perspectiveCamera position={[0, 0, 5]} fov={40} lookAt={[0, 0, 0]} /><ambientLight intensity={1} /><mesh rotation={[0, t, 0]}><boxGeometry args={[3, 2, 1]} /><meshBasicMaterial color="${c}" /></mesh></scene3d>); }`;
    await pg.evaluate(([r, b]) => {
      const a = window.__app;
      a.setSource("# Red\n\n```app\nsrc: apps/red.tsx\nsize: 320x180\nallow: 3d\n```\n\n## Blue\n\n```app\nsrc: apps/blue.tsx\nsize: 320x180\nallow: 3d\n```\n");
      a.setChartData("apps/red.tsx", r);
      a.setChartData("apps/blue.tsx", b);
      a.selectSlide(0);
    }, [world("#ff0000"), world("#0000ff")]);
    const drawn = () => pg.evaluate(() => JSON.parse(window.__app.playScenesJson()).length > 0);
    await pg.waitForFunction(() => JSON.parse(window.__app.playScenesJson()).length > 0, null, { timeout: 60000 }).catch(() => {});
    await pg.waitForTimeout(4000);
    const first = await drawn();
    await pg.evaluate(() => window.__app.selectSlide(1));
    await pg.waitForTimeout(4000);
    await pg.evaluate(() => window.__app.selectSlide(0));
    await pg.waitForTimeout(4000);
    const dead = await pg.evaluate(() => window.__deadBinds);
    await pg.close();
    check("ranger3d worlds: back on a world's slide, no thumbnail draws with a deleted texture", first && dead === 0, JSON.stringify({ first, dead }));
  }

  // the interface in another language: ?lang=fi, the canvas bar and the page alike
  const pageFi = await browser.newPage({ viewport: { width: 1200, height: 760 } });
  await pageFi.goto(url + "?lang=fi&sample=talous");
  await pageFi.waitForFunction(() => window.__pageStarted === true, null, { timeout: 90000 });
  const fi = await pageFi.evaluate(() => ({
    lang: document.documentElement.lang,
    bar: window.__app.toolbarJson().includes("Esitä"),
    html: document.getElementById("present").textContent,
    langSel: document.getElementById("lang").value,
    langBar: window.__app.toolbarJson().includes("Suomi"),
    sample: window.__app.source().includes("# Oma talous haltuun"),
  }));
  await pageFi.close();
  check("?lang=fi: the bar drawn and the page's own words in Finnish", fi.lang === "fi" && fi.bar && /Esitä/.test(fi.html) && fi.langSel === "fi" && fi.langBar && fi.sample, JSON.stringify(fi));

  } // part 2
} catch (e) {
  // a step that threw (a wait without its .catch, a crashed page) ends the
  // run: listed with the failed checks, whose summary still follows
  check("the run goes on to its end", false, (e.stack || String(e)).split("\n").slice(0, 3).join(" | "));
} finally {
  await browser.close();
  server.close();
}
if (failures) log(`\n${failures} failed${part ? ` in part ${part}` : ""}:\n${failed.map((f) => `FAIL ${f}`).join("\n")}`);
else log(`all passed${part ? ` in part ${part}` : ""}`);
process.exit(failures ? 1 : 0);
