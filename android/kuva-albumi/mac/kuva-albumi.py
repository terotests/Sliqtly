#!/usr/bin/env python3
"""Kuva-albumi on the Mac: tick photos from the photo folder and copy them to
the kids' tablets (the Kuva-albumi app shows them on a map).

    python3 kuva-albumi.py [photo folder]     # default ~/photoalbum

Opens http://127.0.0.1:8765 in the browser. Standard library only; uses the
Mac's `sips` for pictures and `adb` for the tablet (USB, debugging on).

Everything stays on this Mac and the tablet: the cache and the ticks are in
~/.kuva-albumi, the server answers only this computer.
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import exif  # noqa: E402

PORT = int(os.environ.get("KUVA_ALBUMI_PORT", "8765"))
PKG = "fi.sliqtly.kuvaalbumi"
APK_URL = "https://github.com/terotests/Sliqtly/releases/download/kuva-albumi-android-latest/KuvaAlbumi.apk"
EXTS = (".heic", ".jpg", ".jpeg", ".png")
BIG = 2048     # longer side on the tablet
SMALL = 320    # tablet thumbnails
PICK = 300     # thumbnails here

ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
ROOT = os.path.abspath(os.path.expanduser(ARGS[0] if ARGS else "~/photoalbum"))
STATE = os.path.expanduser(os.environ.get("KUVA_ALBUMI_STATE", "~/.kuva-albumi"))
HERE = os.path.dirname(os.path.abspath(__file__))

lock = threading.Lock()
pics = threading.Semaphore(4)
photos = {}       # id -> {id, rel, folder, mtime, size, lat?, lon?, date?}
order = []        # ids, newest first
selected = set()
job = {"running": False, "log": [], "done": 0, "total": 0, "error": ""}


# --- the photo folder ---

def load_json(name, default):
    try:
        with open(os.path.join(STATE, name), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def save_json(name, data):
    os.makedirs(STATE, exist_ok=True)
    path = os.path.join(STATE, name)
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False)
    os.replace(path + ".tmp", path)


def iso(date, mtime):
    """EXIF "2025:07:14 15:23:01" → "2025-07-14T15:23:01"; the file time if none"""
    if date and len(date) >= 19 and date[4] == ":":
        return date[:4] + "-" + date[5:7] + "-" + date[8:10] + "T" + date[11:19]
    return time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(mtime))


def scan():
    cache = load_json("index.json", {})
    found = {}
    for dirpath, dirs, files in os.walk(ROOT):
        dirs[:] = sorted(d for d in dirs if not d.startswith((".", "_")))
        for name in files:
            if not name.lower().endswith(EXTS) or name.startswith("."):
                continue
            path = os.path.join(dirpath, name)
            rel = os.path.relpath(path, ROOT)
            try:
                st = os.stat(path)
            except OSError:
                continue
            pid = hashlib.sha1(rel.encode("utf-8")).hexdigest()[:12]
            old = cache.get(pid)
            if old and old.get("mtime") == int(st.st_mtime) and old.get("size") == st.st_size:
                found[pid] = old
                continue
            info = exif.read(path)
            p = {"id": pid, "rel": rel, "folder": os.path.dirname(rel), "mtime": int(st.st_mtime),
                 "size": st.st_size, "date": iso(info.get("date"), st.st_mtime)}
            if "lat" in info:
                p["lat"], p["lon"] = info["lat"], info["lon"]
            found[pid] = p
    save_json("index.json", found)
    with lock:
        photos.clear()
        photos.update(found)
        order[:] = sorted(found, key=lambda i: found[i]["date"], reverse=True)
        selected.intersection_update(found)


# --- pictures (sips on the Mac) ---

def convert(src, dst, side, quality):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    tmp = dst + ".tmp.jpg"
    with pics:
        if shutil.which("sips"):
            r = subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", str(quality),
                                "-Z", str(side), src, "--out", tmp], capture_output=True)
            ok = r.returncode == 0 and os.path.exists(tmp)
        else:  # not a Mac: Pillow if it is there (tests)
            try:
                from PIL import Image
                im = Image.open(src)
                exif_bytes = im.info.get("exif")
                im.thumbnail((side, side))
                im.convert("RGB").save(tmp, "JPEG", quality=quality, **({"exif": exif_bytes} if exif_bytes else {}))
                ok = True
            except Exception:
                ok = False
    if not ok:
        return False
    os.replace(tmp, dst)
    return True


def picture(pid, kind):
    """kind: pick (here), big and small (the tablet). Cached by mtime."""
    p = photos.get(pid)
    if not p:
        return None
    side, q = {"pick": (PICK, 70), "big": (BIG, 85), "small": (SMALL, 75)}[kind]
    dst = os.path.join(STATE, kind, "%s-%d.jpg" % (pid, p["mtime"]))
    if os.path.exists(dst) or convert(os.path.join(ROOT, p["rel"]), dst, side, q):
        return dst
    return None


# --- the tablet (adb) ---

def adb_path():
    for c in (shutil.which("adb"), os.path.expanduser("~/Library/Android/sdk/platform-tools/adb"),
              "/opt/homebrew/bin/adb", "/usr/local/bin/adb"):
        if c and os.path.exists(c):
            return c
    return None


def adb(serial, *args, check=True):
    a = adb_path()
    if not a:
        raise RuntimeError("adb puuttuu (brew install android-platform-tools)")
    r = subprocess.run([a, "-s", serial] + list(args), capture_output=True, text=True)
    if check and r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout).strip()[:300])
    return r.stdout


def devices():
    a = adb_path()
    if not a:
        return []
    out = subprocess.run([a, "devices", "-l"], capture_output=True, text=True).stdout
    found = []
    for line in out.splitlines()[1:]:
        parts = line.split()
        if len(parts) >= 2 and parts[1] == "device":
            model = next((x[6:] for x in parts if x.startswith("model:")), parts[0])
            found.append({"serial": parts[0], "model": model.replace("_", " ")})
        elif len(parts) >= 2:
            found.append({"serial": parts[0], "model": parts[1]})  # unauthorized, offline
    return found


def say(msg):
    with lock:
        job["log"].append(msg)


def ensure_app(serial):
    if "package:" in adb(serial, "shell", "pm", "path", PKG, check=False):
        return
    say("Asennetaan Kuva-albumi-sovellus…")
    apk = os.path.join(STATE, "KuvaAlbumi.apk")
    local = os.environ.get("KUVA_ALBUMI_APK")
    if local:
        shutil.copy(local, apk)
    else:
        urllib.request.urlretrieve(APK_URL, apk)
    adb(serial, "install", "-r", apk)


def album_dir(serial):
    out = adb(serial, "shell", "am", "broadcast", "-f", "32", "-n", PKG + "/.Ready")
    for line in out.splitlines():
        if 'data="' in line:
            return line.split('data="', 1)[1].rsplit('"', 1)[0]
    raise RuntimeError("sovellus ei vastannut: " + out.strip()[:200])


def sync(serials):
    with lock:
        want = [i for i in order if i in selected]
    try:
        for serial in serials:
            ensure_app(serial)
            d = album_dir(serial)
            have = set(adb(serial, "shell", "ls", d, check=False).split())
            have_t = set(adb(serial, "shell", "ls", d + "/t", check=False).split())
            names = {i + ".jpg" for i in want}
            missing = [i for i in want if i + ".jpg" not in have or i + ".jpg" not in have_t]
            extra = sorted(n for n in have if n.endswith(".jpg") and n not in names)
            extra_t = sorted(n for n in have_t if n.endswith(".jpg") and n not in names)
            with lock:
                job["total"] = len(missing)
                job["done"] = 0
            say("%s: %d uutta kuvaa, %d poistetaan" % (serial, len(missing), len(extra)))
            with tempfile.TemporaryDirectory() as tmp:
                for k in range(0, len(missing), 20):
                    batch = missing[k:k + 20]
                    os.makedirs(os.path.join(tmp, "t"), exist_ok=True)
                    bigs, smalls = [], []
                    for pid in batch:
                        b, s = picture(pid, "big"), picture(pid, "small")
                        if not b or not s:
                            say("ohitettu (ei voitu lukea): " + photos[pid]["rel"])
                            continue
                        bigs.append(os.path.join(tmp, pid + ".jpg"))
                        smalls.append(os.path.join(tmp, "t", pid + ".jpg"))
                        shutil.copy(b, bigs[-1])
                        shutil.copy(s, smalls[-1])
                    if bigs:
                        adb(serial, "push", *bigs, d + "/")
                        adb(serial, "push", *smalls, d + "/t/")
                    for f in bigs + smalls:
                        os.remove(f)
                    with lock:
                        job["done"] += len(batch)
                for k in range(0, len(extra), 100):
                    adb(serial, "shell", "rm", "-f", *[d + "/" + n for n in extra[k:k + 100]])
                for k in range(0, len(extra_t), 100):
                    adb(serial, "shell", "rm", "-f", *[d + "/t/" + n for n in extra_t[k:k + 100]])
                entries = []
                for pid in want:
                    p = photos[pid]
                    e = {"id": pid, "file": pid + ".jpg", "thumb": "t/" + pid + ".jpg", "date": p["date"]}
                    if "lat" in p:
                        e["lat"], e["lon"] = p["lat"], p["lon"]
                    entries.append(e)
                aj = os.path.join(tmp, "album.json")
                with open(aj, "w", encoding="utf-8") as f:
                    json.dump({"photos": entries}, f)
                adb(serial, "push", aj, d + "/album.json")
            album_dir(serial)  # the open album reloads
            on = load_json("tablets.json", {})
            on[serial] = want
            save_json("tablets.json", on)
            say("%s valmis: tabletilla %d kuvaa." % (serial, len(want)))
    except Exception as e:  # shown on the page
        with lock:
            job["error"] = str(e)
        say("Virhe: %s" % e)
    finally:
        with lock:
            job["running"] = False


# --- the page ---

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, kind="application/json; charset=utf-8", cache=False):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "max-age=86400" if cache else "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == "/":
            with open(os.path.join(HERE, "page.html"), encoding="utf-8") as f:
                return self.send(200, f.read(), "text/html; charset=utf-8")
        if u.path == "/api/photos":
            with lock:
                return self.send(200, {"root": ROOT, "photos": [photos[i] for i in order],
                                       "selected": sorted(selected)})
        if u.path == "/api/status":
            on = load_json("tablets.json", {})
            devs = devices()
            for d in devs:
                d["count"] = len(on.get(d["serial"], []))
                with lock:
                    d["pending"] = len(set(on.get(d["serial"], [])) ^ selected)
            with lock:
                return self.send(200, {"devices": devs, "adb": bool(adb_path()), "job": job})
        if u.path.startswith("/leaflet/") and ".." not in u.path:
            path = os.path.join(HERE, u.path.lstrip("/"))
            if os.path.isfile(path):
                kind = {"js": "text/javascript", "css": "text/css", "png": "image/png"}.get(path.rsplit(".", 1)[-1], "application/octet-stream")
                with open(path, "rb") as f:
                    return self.send(200, f.read(), kind, cache=True)
        if u.path.startswith("/thumb/"):
            pid = u.path[7:]
            path = picture(pid, "pick")
            if not path:
                return self.send(404, {"error": "no picture"})
            with open(path, "rb") as f:
                return self.send(200, f.read(), "image/jpeg", cache=True)
        self.send(404, {"error": "not found"})

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(n) or b"{}")
        if u.path == "/api/select":
            with lock:
                for i in body.get("ids", []):
                    if i in photos:
                        (selected.add if body.get("on") else selected.discard)(i)
                save_json("selected.json", sorted(selected))
                return self.send(200, {"selected": len(selected)})
        if u.path == "/api/sync":
            serials = body.get("serials") or [d["serial"] for d in devices() if d["model"] not in ("unauthorized", "offline")]
            if not serials:
                return self.send(400, {"error": "Tablettia ei löydy. Kytke se USB:llä ja salli virheenkorjaus."})
            with lock:
                if job["running"]:
                    return self.send(409, {"error": "Siirto on jo käynnissä."})
                job.update({"running": True, "log": [], "done": 0, "total": 0, "error": ""})
            threading.Thread(target=sync, args=(serials,), daemon=True).start()
            return self.send(200, {"ok": True})
        if u.path == "/api/rescan":
            scan()
            return self.send(200, {"count": len(photos)})
        self.send(404, {"error": "not found"})


def main():
    if not os.path.isdir(ROOT):
        sys.exit("Kansiota ei ole: " + ROOT)
    print("Luetaan kuvat:", ROOT)
    t = time.time()
    selected.update(load_json("selected.json", []))
    scan()
    placed = sum(1 for p in photos.values() if "lat" in p)
    print("%d kuvaa, %d sijainnilla (%.1f s)" % (len(photos), placed, time.time() - t))
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    url = "http://127.0.0.1:%d/" % PORT
    print("Avaa", url, "(Ctrl-C lopettaa)")
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
