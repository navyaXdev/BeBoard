#!/usr/bin/env python3
"""
Generate multi-resolution Windows ICO (16, 24, 32, 48, 64, 128, 256) and 512x512
square PNG for electron-builder from BeBoard's official transparent logo.
Preserves original proportions (letterboxed onto transparent square canvas; never stretched).
"""
import os
import struct
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SRC = os.path.join(ROOT, "public", "branding", "beboard-logo-full.png")
OUT_DIR = os.path.join(ROOT, "app", "assets", "icons")
OUT_PNG = os.path.join(OUT_DIR, "icon.png")
OUT_ICO = os.path.join(OUT_DIR, "icon.ico")
SIZES = [16, 24, 32, 48, 64, 128, 256]


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    src = Image.open(SRC).convert("RGBA")

    # Letterbox onto a 512x512 transparent square canvas with balanced breathing margin
    canvas_size = 512
    target_w = 480
    target_h = round(target_w * src.height / src.width)
    if target_h > target_w:
        target_h = 480
        target_w = round(target_h * src.width / src.height)

    fitted = src.resize((target_w, target_h), Image.Resampling.LANCZOS)
    square = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    square.paste(fitted, ((canvas_size - target_w) // 2, (canvas_size - target_h) // 2), fitted)
    square.save(OUT_PNG, "PNG", optimize=True)

    # Build standard ICO container with PNG payloads at every requested resolution
    png_payloads: list[tuple[int, bytes]] = []
    for size in SIZES:
        frame = square.resize((size, size), Image.Resampling.LANCZOS)
        from io import BytesIO
        buf = BytesIO()
        frame.save(buf, "PNG", optimize=True)
        png_payloads.append((size, buf.getvalue()))

    # ICONDIR: reserved(2)=0, type(2)=1 (ICO), count(2)
    header = struct.pack("<HHH", 0, 1, len(png_payloads))
    entries = bytearray()
    data = bytearray()
    offset = 6 + 16 * len(png_payloads)

    for size, payload in png_payloads:
        dim = 0 if size >= 256 else size
        entries += struct.pack(
            "<BBBBHHII",
            dim,            # width (0 means 256)
            dim,            # height (0 means 256)
            0,              # color count
            0,              # reserved
            1,              # color planes
            32,             # bits per pixel
            len(payload),   # image size in bytes
            offset,         # offset in file
        )
        data += payload
        offset += len(payload)

    with open(OUT_ICO, "wb") as f:
        f.write(header)
        f.write(entries)
        f.write(data)

    # Verify written ICO header & entry sizes directly from disk
    with open(OUT_ICO, "rb") as f:
        raw = f.read()
    reserved, ico_type, count = struct.unpack_from("<HHH", raw, 0)
    parsed_sizes = []
    for i in range(count):
        w, h, _, _, planes, bpp, size_bytes, off = struct.unpack_from("<BBBBHHII", raw, 6 + i * 16)
        parsed_sizes.append((256 if w == 0 else w, 256 if h == 0 else h, bpp, size_bytes))
    print(f"OUT_PNG={OUT_PNG} size={os.path.getsize(OUT_PNG)} bytes dims={square.size}")
    print(f"OUT_ICO={OUT_ICO} size={len(raw)} bytes reserved={reserved} type={ico_type} count={count}")
    for entry in parsed_sizes:
        print(f"  entry: {entry[0]}x{entry[1]} {entry[2]}bpp ({entry[3]} bytes)")


if __name__ == "__main__":
    main()
