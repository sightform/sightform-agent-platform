#!/usr/bin/env python3
"""
palette_check.py - does a screenshot use the reference colours?

Usage:
    python3 palette_check.py screenshot.png --variant mono
    python3 palette_check.py screenshot.png --variant fieldnote --threshold 8

What it does (plain version):
  1. Shrinks the screenshot and groups its pixels into the 64 most common colours (Pillow "quantize").
  2. For every colour measured from the reference images (REFERENCE below), finds the closest of those 64.
  3. Measures "how different" the two colours look with Delta E (CIE76) in the Lab colour space.
     Rough guide: < 3 hard to see, 3-8 close, > 8 clearly different.
  4. Prints a table and exits with code 1 if any REQUIRED colour is further than --threshold.

Only needs Pillow:  pip install pillow
"""

import argparse
import sys

from PIL import Image

# Colours pixel-sampled from the x6sense reference images (see references/fidelity-rubric.md).
# required=True means the colour covers a large area in the reference, so a replica must contain it.
REFERENCE = {
    "mono": [
        ("backdrop top", "#A7A7A7", True),
        ("backdrop bottom", "#7E7E7E", True),
        ("glass panes", "#A8A8A8", True),
        ("selected row", "#C3C9C7", False),
        ("kpi card", "#9C9F9F", False),
        ("rail", "#242426", True),
        ("ink", "#101010", False),
        ("mint delta", "#A9D8C6", False),
    ],
    "frost": [
        ("backdrop", "#D3D3D3", True),
        ("clear glass", "#CECCCD", True),
        ("blue lens body", "#7E97B6", True),
        ("blue sphere", "#7498D2", False),
        ("tint segment", "#B5C1D1", False),
        ("ink", "#050B17", False),
    ],
    "frost-cool": [
        ("backdrop top", "#CBD5E1", True),
        ("backdrop bottom", "#A2AEBE", True),
        ("toolbar glass", "#B1BDCB", True),
        ("connect pill", "#D2DCE5", True),
        ("icon ink", "#4A5466", False),
    ],
    "fieldnote": [
        ("backdrop", "#E2E3E7", True),
        ("window", "#EEEFF1", True),
        ("main pane", "#F5F6F8", True),
        ("lime", "#C7DD45", True),
        ("black pill", "#111112", False),
        ("ink", "#262A2D", False),
    ],
}


def hex_to_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def rgb_to_lab(rgb):
    """sRGB (0-255) -> CIE Lab (D65). Standard formulas, no extra libraries."""

    def lin(c):
        c = c / 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (lin(c) for c in rgb)
    x = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047
    y = 0.2126 * r + 0.7152 * g + 0.0722 * b
    z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883

    def f(t):
        return t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116

    fx, fy, fz = f(x), f(y), f(z)
    return (116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz))


def delta_e(a, b):
    la, lb = rgb_to_lab(a), rgb_to_lab(b)
    return sum((p - q) ** 2 for p, q in zip(la, lb)) ** 0.5


def dominant_colours(path, count=64):
    img = Image.open(path).convert("RGB")
    img.thumbnail((400, 400))  # speed: colour stats barely change when shrunk
    q = img.quantize(colors=count, method=Image.Quantize.FASTOCTREE)
    palette = q.getpalette()[: count * 3]
    usage = sorted(q.getcolors(), reverse=True)  # [(pixel_count, palette_index), ...]
    total = sum(n for n, _ in usage)
    return [
        (tuple(palette[i * 3 : i * 3 + 3]), n / total)
        for n, i in usage
    ]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("screenshot")
    ap.add_argument("--variant", choices=sorted(REFERENCE), required=True)
    ap.add_argument("--threshold", type=float, default=8.0, help="max Delta E for required colours (default 8)")
    args = ap.parse_args()

    found = dominant_colours(args.screenshot)
    failed = False
    print(f"{'reference colour':<18} {'want':<8} {'closest':<8} {'dE':>5}  share  status")
    for name, want_hex, required in REFERENCE[args.variant]:
        want = hex_to_rgb(want_hex)
        best, share = min(found, key=lambda c: delta_e(want, c[0]))
        d = delta_e(want, best)
        ok = d <= args.threshold
        status = "ok" if ok else ("FAIL" if required else "check")
        failed |= required and not ok
        got = "#%02X%02X%02X" % best
        print(f"{name:<18} {want_hex:<8} {got:<8} {d:5.1f}  {share:5.1%}  {status}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
