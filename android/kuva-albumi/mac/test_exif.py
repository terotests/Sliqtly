"""The EXIF reader on a made-up JPEG (no real photos in the repo):
python3 android/kuva-albumi/mac/test_exif.py"""
import os
import struct
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import exif  # noqa: E402

# TIFF with a GPS IFD: 61°30'0"N 23°45'36"E
def ifd(entries, extra_off):
    b = struct.pack(">H", len(entries))
    for tag, typ, cnt, val in entries:
        b += struct.pack(">HHI", tag, typ, cnt) + val
    return b + b"\0\0\0\0"
rat = lambda *v: b"".join(struct.pack(">II", n, d) for n, d in v)
gps_off = 8 + 2 + 12 + 4
data_off = gps_off + 2 + 4 * 12 + 4
ifd0 = ifd([(0x8825, 4, 1, struct.pack(">I", gps_off))], 0)
gps = ifd([(1, 2, 2, b"N\0\0\0"), (2, 5, 3, struct.pack(">I", data_off)),
           (3, 2, 2, b"E\0\0\0"), (4, 5, 3, struct.pack(">I", data_off + 24))], 0)
tiff = b"MM\0*" + struct.pack(">I", 8) + ifd0 + gps + rat((61, 1), (30, 1), (0, 1)) + rat((23, 1), (45, 1), (36, 1))
app1 = b"Exif\0\0" + tiff
jpg = b"\xff\xd8\xff\xe1" + struct.pack(">H", len(app1) + 2) + app1 + b"\xff\xd9"
p = os.path.join(tempfile.mkdtemp(), "a.jpg")
open(p, "wb").write(jpg)
info = exif.read(p)
print(info)
assert abs(info["lat"] - 61.5) < 1e-6 and abs(info["lon"] - 23.76) < 1e-6, info
print("ok")
