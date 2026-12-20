"""Where and when a photo was taken: EXIF GPS, date and orientation from JPEG
and HEIC files, with the Python standard library only (the Mac's python3).

    info = read("IMG_1234.HEIC")   # {"lat": 61.5, "lon": 23.7, "date": "2025:07:14 15:23:01", "rot": 6} or {}
"""
import struct


def read(path):
    try:
        with open(path, "rb") as f:
            head = f.read(12)
            f.seek(0)
            if head[:2] == b"\xff\xd8":
                tiff = _jpeg_tiff(f)
            elif head[4:8] == b"ftyp":
                tiff = _heic_tiff(f)
            else:
                return {}
        return _tiff_info(tiff) if tiff else {}
    except (OSError, struct.error, ValueError, IndexError):
        return {}


# --- JPEG: the APP1 "Exif" segment ---

def _jpeg_tiff(f):
    f.read(2)
    while True:
        m = f.read(2)
        if len(m) < 2 or m[0] != 0xFF:
            return None
        if m[1] in (0xD9, 0xDA):  # end, start of scan: no EXIF before the picture
            return None
        n = struct.unpack(">H", f.read(2))[0]
        if m[1] == 0xE1:
            seg = f.read(n - 2)
            if seg[:6] == b"Exif\0\0":
                return seg[6:]
        else:
            f.seek(n - 2, 1)


# --- HEIC (ISO base media): meta → iinf finds the Exif item, iloc where it is ---

def _boxes(data, pos, end):
    while pos + 8 <= end:
        size, kind = struct.unpack(">I4s", data[pos:pos + 8])
        hdr = 8
        if size == 1:
            size = struct.unpack(">Q", data[pos + 8:pos + 16])[0]
            hdr = 16
        elif size == 0:
            size = end - pos
        if size < hdr:
            return
        yield kind, pos + hdr, pos + size
        pos += size


def _heic_tiff(f):
    # meta is near the start; 512 KB covers it (the picture data follows)
    data = f.read(512 * 1024)
    meta = None
    for kind, s, e in _boxes(data, 0, len(data)):
        if kind == b"meta":
            meta = (s + 4, e)  # full box: version and flags first
            break
    if not meta:
        return None
    exif_id = None
    locs = {}
    for kind, s, e in _boxes(data, meta[0], meta[1]):
        if kind == b"iinf":
            ver = data[s]
            p = s + 4 + (2 if ver == 0 else 4)
            for k2, s2, e2 in _boxes(data, p, e):
                if k2 != b"infe":
                    continue
                v2 = data[s2]
                if v2 < 2:
                    continue
                q = s2 + 4
                if v2 == 2:
                    iid = struct.unpack(">H", data[q:q + 2])[0]
                    q += 2
                else:
                    iid = struct.unpack(">I", data[q:q + 4])[0]
                    q += 4
                q += 2  # protection index
                if data[q:q + 4] == b"Exif":
                    exif_id = iid
        elif kind == b"iloc":
            locs = _iloc(data, s, e)
    if exif_id is None or exif_id not in locs:
        return None
    method, extents = locs[exif_id]
    if method != 0:
        return None
    blob = b""
    for off, length in extents:
        f.seek(off)
        blob += f.read(length)
    if len(blob) < 4:
        return None
    skip = struct.unpack(">I", blob[:4])[0]
    tiff = blob[4 + skip:]
    if tiff[:6] == b"Exif\0\0":
        tiff = tiff[6:]
    return tiff


def _uint(data, p, n):
    if n == 0:
        return 0, p
    if n == 4:
        return struct.unpack(">I", data[p:p + 4])[0], p + 4
    if n == 8:
        return struct.unpack(">Q", data[p:p + 8])[0], p + 8
    raise ValueError("size %d" % n)


def _iloc(data, s, e):
    ver = data[s]
    p = s + 4
    a, b = data[p], data[p + 1]
    p += 2
    off_size, len_size, base_size = a >> 4, a & 15, b >> 4
    idx_size = (b & 15) if ver in (1, 2) else 0
    if ver < 2:
        count = struct.unpack(">H", data[p:p + 2])[0]
        p += 2
    else:
        count = struct.unpack(">I", data[p:p + 4])[0]
        p += 4
    out = {}
    for _ in range(count):
        if ver < 2:
            iid = struct.unpack(">H", data[p:p + 2])[0]
            p += 2
        else:
            iid = struct.unpack(">I", data[p:p + 4])[0]
            p += 4
        method = 0
        if ver in (1, 2):
            method = struct.unpack(">H", data[p:p + 2])[0] & 15
            p += 2
        p += 2  # data reference index
        base, p = _uint(data, p, base_size)
        n = struct.unpack(">H", data[p:p + 2])[0]
        p += 2
        ext = []
        for _ in range(n):
            if idx_size:
                _, p = _uint(data, p, idx_size)
            off, p = _uint(data, p, off_size)
            length, p = _uint(data, p, len_size)
            ext.append((base + off, length))
        out[iid] = (method, ext)
    return out


# --- TIFF: IFD0 orientation, Exif IFD date, GPS IFD ---

def _tiff_info(t):
    if t[:2] == b"II":
        en = "<"
    elif t[:2] == b"MM":
        en = ">"
    else:
        return {}

    def u16(p):
        return struct.unpack(en + "H", t[p:p + 2])[0]

    def u32(p):
        return struct.unpack(en + "I", t[p:p + 4])[0]

    def ifd(p):
        tags = {}
        if p <= 0 or p + 2 > len(t):
            return tags
        for i in range(u16(p)):
            q = p + 2 + i * 12
            if q + 12 > len(t):
                break
            tags[u16(q)] = (u16(q + 2), u32(q + 4), q + 8)
        return tags

    def val_pos(entry, size):
        typ, cnt, q = entry
        return q if size * cnt <= 4 else u32(q)

    def short(entry):
        return u16(entry[2])

    def ascii(entry):
        p = val_pos(entry, 1)
        return t[p:p + entry[1]].split(b"\0")[0].decode("ascii", "replace")

    def rationals(entry):
        p = val_pos(entry, 8)
        out = []
        for i in range(entry[1]):
            n, d = u32(p + i * 8), u32(p + i * 8 + 4)
            out.append(n / d if d else 0.0)
        return out

    info = {}
    ifd0 = ifd(u32(4))
    if 0x0112 in ifd0:
        info["rot"] = short(ifd0[0x0112])
    if 0x8769 in ifd0:
        ex = ifd(u32(ifd0[0x8769][2]))
        for tag in (0x9003, 0x9004):
            if tag in ex:
                d = ascii(ex[tag]).strip()
                if d and not d.startswith("0000"):
                    info["date"] = d
                    break
    if "date" not in info and 0x0132 in ifd0:
        d = ascii(ifd0[0x0132]).strip()
        if d and not d.startswith("0000"):
            info["date"] = d
    if 0x8825 in ifd0:
        g = ifd(u32(ifd0[0x8825][2]))
        if 2 in g and 4 in g:
            la, lo = rationals(g[2]), rationals(g[4])
            if len(la) == 3 and len(lo) == 3:
                lat = la[0] + la[1] / 60 + la[2] / 3600
                lon = lo[0] + lo[1] / 60 + lo[2] / 3600
                if 1 in g and ascii(g[1]).upper().startswith("S"):
                    lat = -lat
                if 3 in g and ascii(g[3]).upper().startswith("W"):
                    lon = -lon
                if (lat, lon) != (0.0, 0.0):
                    info["lat"] = round(lat, 6)
                    info["lon"] = round(lon, 6)
    return info


if __name__ == "__main__":
    import sys
    for a in sys.argv[1:]:
        print(a, read(a))
