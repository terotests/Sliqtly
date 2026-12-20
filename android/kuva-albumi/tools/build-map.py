#!/usr/bin/env python3
"""The offline map of Finland and Sweden for Kuva-albumi: Natural Earth 10m
(public domain) land, lakes, rivers, borders, regions, roads and places,
cut to the Nordic box, as app/src/main/assets/map.bin.

    tools/build-map.py [geojson dir]   # downloads Natural Earth from GitHub when no dir is given

map.bin (big-endian):
    "KAM1", u8 layer count, then per layer:
        u8 kind (0 land, 1 lake, 2 river, 3 region line, 4 border, 5 road, 6 place)
        u32 feature count
        lines/areas: u8 rank, u16 part count, per part u16 point count + float32 x,y pairs
        places:      u8 rank, float32 x,y, u16 byte length + UTF-8 name
    x, y = Web Mercator in 0..1 (x east, y south), like map tiles at zoom 0.
"""
import json
import math
import os
import struct
import sys
import urllib.request

LON0, LON1, LAT0, LAT1 = 2.0, 34.0, 53.0, 71.8
NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "app", "src", "main", "assets", "map.bin")


def merc(lon, lat):
    x = (lon + 180.0) / 360.0
    s = math.sin(math.radians(max(-85.0, min(85.0, lat))))
    y = 0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)
    return x, y


X0, Y1 = merc(LON0, LAT0)
X1, Y0 = merc(LON1, LAT1)


def load(src, name):
    path = os.path.join(src, name + ".geojson")
    if not os.path.exists(path):
        os.makedirs(src, exist_ok=True)
        print("download", name)
        urllib.request.urlretrieve(NE + name + ".geojson", path)
    with open(path, encoding="utf-8") as f:
        return json.load(f)["features"]


def parts(geom):
    t, c = geom["type"], geom["coordinates"]
    if t == "Polygon":
        return [c]
    if t == "MultiPolygon":
        return c
    if t == "LineString":
        return [[c]]
    if t == "MultiLineString":
        return [[l] for l in c]
    return []


def clip_ring(pts):
    """Sutherland–Hodgman against the box: a filled area stays filled."""
    def cut(pts, inside, cross):
        out = []
        for i in range(len(pts)):
            a, b = pts[i - 1], pts[i]
            ia, ib = inside(a), inside(b)
            if ib:
                if not ia:
                    out.append(cross(a, b))
                out.append(b)
            elif ia:
                out.append(cross(a, b))
        return out

    def at_x(x):
        return lambda a, b: (x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]))

    def at_y(y):
        return lambda a, b: (a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]), y)

    for inside, cross in (
        (lambda p: p[0] >= X0, at_x(X0)),
        (lambda p: p[0] <= X1, at_x(X1)),
        (lambda p: p[1] >= Y0, at_y(Y0)),
        (lambda p: p[1] <= Y1, at_y(Y1)),
    ):
        if not pts:
            return []
        pts = cut(pts, inside, cross)
    return pts


def clip_line(pts):
    """Pieces of a line inside the box (one point past each edge, so lines reach it)."""
    def inside(p):
        return X0 <= p[0] <= X1 and Y0 <= p[1] <= Y1
    out, cur = [], []
    for i, p in enumerate(pts):
        if inside(p):
            if not cur and i > 0:
                cur.append(pts[i - 1])
            cur.append(p)
        elif cur:
            cur.append(p)
            out.append(cur)
            cur = []
    if cur:
        out.append(cur)
    return [c for c in out if len(c) >= 2]


def simplify(pts, tol):
    """Douglas–Peucker, iterative."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]
        bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        n = math.hypot(dx, dy) or 1e-12
        best, bi = 0.0, -1
        for i in range(a + 1, b):
            d = abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / n
            if d > best:
                best, bi = d, i
        if best > tol:
            keep[bi] = True
            stack.append((a, bi))
            stack.append((bi, b))
    return [p for p, k in zip(pts, keep) if k]


def simplify_ring(r, tol):
    """A closed ring: split at the point farthest from the first one."""
    r = [p for i, p in enumerate(r) if i == 0 or p != r[i - 1]]
    while len(r) > 1 and r[-1] == r[0]:
        r.pop()
    if len(r) < 4:
        return r
    far = max(range(len(r)), key=lambda i: (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2)
    return simplify(r[:far + 1], tol) + simplify(r[far:] + [r[0]], tol)[1:-1]


# ~40 m on the ground at 60°N: far below what Natural Earth 10m draws
TOL = 40.0 / 40075000.0 * 2


def shapes(features, area, rank_of=lambda p: 0, keep=lambda p: True):
    out = []
    for f in features:
        props = {k.lower(): v for k, v in (f.get("properties") or {}).items()}
        if not f.get("geometry") or not keep(props):
            continue
        rings = []
        for poly in parts(f["geometry"]):
            for ring in poly:
                pts = [merc(x, y) for x, y in ((c[0], c[1]) for c in ring)]
                if not pts:
                    continue
                xs = [p[0] for p in pts]
                ys = [p[1] for p in pts]
                if max(xs) < X0 or min(xs) > X1 or max(ys) < Y0 or min(ys) > Y1:
                    continue
                if area:
                    if len(pts) > 1 and pts[0] == pts[-1]:
                        pts = pts[:-1]  # GeoJSON rings repeat the first point
                    r = clip_ring(pts)
                    if len(r) >= 3:
                        r = simplify_ring(r, TOL)
                        if len(r) >= 3:
                            rings.append(r)
                else:
                    for piece in clip_line(pts):
                        piece = simplify(piece, TOL)
                        if len(piece) >= 2:
                            rings.append(piece)
        if rings:
            rank = rank_of(props)
            try:
                rank = int(rank)
            except (TypeError, ValueError):
                rank = 10
            out.append((max(0, min(255, rank)), rings))
    return out


def write_layer(buf, kind, items):
    buf.append(struct.pack(">BI", kind, len(items)))
    pts = 0
    for rank, rings in items:
        buf.append(struct.pack(">BH", rank, len(rings)))
        for r in rings:
            buf.append(struct.pack(">H", len(r)))
            buf.append(struct.pack(">%df" % (2 * len(r)), *[v for p in r for v in p]))
            pts += len(r)
    return pts


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, ".ne-cache")
    land = shapes(load(src, "ne_10m_land"), True) + shapes(load(src, "ne_10m_minor_islands"), True)
    lakes = shapes(load(src, "ne_10m_lakes"), True, lambda p: p.get("scalerank", 5)) + \
        shapes(load(src, "ne_10m_lakes_europe"), True, lambda p: p.get("scalerank", 10))
    rivers = shapes(load(src, "ne_10m_rivers_lake_centerlines"), False, lambda p: p.get("scalerank", 5)) + \
        shapes(load(src, "ne_10m_rivers_europe"), False, lambda p: p.get("scalerank", 10))
    regions = shapes(load(src, "ne_10m_admin_1_states_provinces_lines"), False, lambda p: p.get("scalerank", 5),
                     lambda p: p.get("adm0_name") in ("Finland", "Sweden", "Norway", "Estonia"))
    borders = shapes(load(src, "ne_10m_admin_0_boundary_lines_land"), False)
    roads = shapes(load(src, "ne_10m_roads"), False, lambda p: p.get("scalerank", 10),
                   lambda p: p.get("type") in ("Major Highway", "Secondary Highway", "Road", "Beltway"))

    places = []
    for f in load(src, "ne_10m_populated_places_simple"):
        p = {k.lower(): v for k, v in f["properties"].items()}
        lon, lat = f["geometry"]["coordinates"][:2]
        x, y = merc(lon, lat)
        if X0 <= x <= X1 and Y0 <= y <= Y1:
            name = p.get("name") or ""
            places.append((int(p.get("scalerank", 10)), x, y, name))
    places.sort()

    buf = [b"KAM1", struct.pack(">B", 7)]
    total = 0
    for kind, items in ((0, land), (1, lakes), (2, rivers), (3, regions), (4, borders), (5, roads)):
        n = write_layer(buf, kind, items)
        print("layer %d: %d features, %d points" % (kind, len(items), n))
        total += n
    buf.append(struct.pack(">BI", 6, len(places)))
    for rank, x, y, name in places:
        b = name.encode("utf-8")
        buf.append(struct.pack(">BffH", rank, x, y, len(b)))
        buf.append(b)
    print("places: %d" % len(places))
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    data = b"".join(buf)
    with open(OUT, "wb") as f:
        f.write(data)
    print("%s: %d points, %d KB" % (os.path.relpath(OUT), total, len(data) // 1024))


if __name__ == "__main__":
    main()
