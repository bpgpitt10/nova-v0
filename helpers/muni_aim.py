"""EXPERIMENTAL Muni Golf Auto Aim: put Looper's aim into Muni with ONE minimap click.

Same rules as GSPro's (gspro_aim_click): only when the golfer presses Arm, only on a fresh
capture of Muni's own window, only inside the minimap with a margin, and checked afterwards.

How Muni's minimap is read (Brian's screenshots, 8 Dec, Pebble Beach 1, tee and fairway):

- The map is turned so the ball sits at the bottom and the pin straight above it.
- Ball: a pale filled dot near the bottom. Pin: a white filled dot the same size. The front and
  back of the green: smaller white dots with a dark ring. Aim: a red filled dot.
- Under the map, FRONT, PIN and BACK give the yards to each of those three dots.

So the scale is the dots' distance from the ball over the yards under the map (two of the three
are enough: the aim dot often covers the pin). Muni's PIN yards must agree with Looper's own
ball-to-pin distance, or nothing is clicked. The map is found by its FRONT, PIN, BACK labels,
so it can sit anywhere and be any size (Round Layout).
"""
from __future__ import annotations

import hashlib
import math
import re
import time
from dataclasses import dataclass
from typing import Any, Callable

import cv2
import numpy as np

import muni_screen

SCHEMA_VERSION = "looper-companion-aim-click-v1"   # the page reads Muni's answers the same way

# From the labels under the map, in label heights (a62c7b1a, 8 Dec: labels 23 px, map 620x948).
MAP_HALF_WIDTH = 13.5          # the map spans PIN's centre +- this
MAP_BOTTOM_ABOVE_LABELS = 1.2  # the map ends this far above the labels' top
MAP_HEIGHT = 41.2              # used when the map's top edge can't be seen
NUMBER_UNDER_LABEL = (-2.8, 1.3, 2.8, 3.4)   # x from the label's centre, y from its top
# Dots, as a share of the map's width (16 px and 10 px on a 620 px map).
BIG_DOT = 0.026
SMALL_DOT = 0.016
CLICK_MARGIN = 0.05            # never click this close to the map's edge (buttons sit around it)
SCALE_AGREE = 0.03             # the dots' scales must agree within 3%
PIN_YARDS_AGREE = (3.0, 0.02)  # Muni's PIN and Looper's ball-to-pin: within 3 yd or 2%
MAX_TILT = 0.04                # the pin is straight above the ball (dx / distance)
VERIFY_SHARE = 0.02            # the red dot within 2% of the map's width of the target
VERIFY_DELAY_S = 0.3
CAPTURE_ATTEMPTS = 4
SEARCH_EVERY_S = 10.0
GREEN_SEARCH_EVERY_S = 30.0


@dataclass(frozen=True)
class Footer:
    front: tuple[float, float, float]   # label x, y, height (FRONT)
    pin: tuple[float, float, float]
    back: tuple[float, float, float]


@dataclass(frozen=True)
class Dot:
    x: float
    y: float
    size: float      # mean of the box's width and height
    filled: bool
    white: bool = True   # pure white at its centre: Muni's marks; sand and paths are greyer


def _is(text: str, word: str) -> bool:
    return re.sub(r"[^A-Z]", "", (text or "").upper().replace("0", "O").replace("1", "I")) == word


def find_footer(words: list[tuple[str, int, int, int, int]]) -> Footer | None:
    """FRONT, PIN and BACK on one row, in that order, about 9 label heights apart. Two of the three
    are enough (the third is where it always is): small labels sometimes lose one word."""
    def boxes(word):
        return [(x, y, w, h) for text, x, y, w, h in words if h > 4 and _is(text, word)]
    fronts, pins, backs = boxes("FRONT"), boxes("PIN"), boxes("BACK")
    # Tesseract sometimes stretches a box up into what's above it: rows go by the boxes' bottoms.
    centre = lambda b: b[0] + b[2] / 2
    bottom = lambda b: b[1] + b[3]
    def row(a, b, ha):
        return abs(bottom(a) - bottom(b)) < 0.6 * ha
    for px, py, pw, ph in pins:
        pin = (px, py, pw, ph)
        f = [b for b in fronts if row(b, pin, ph) and 5 * ph < centre(pin) - centre(b) < 16 * ph]
        k = [b for b in backs if row(b, pin, ph) and 5 * ph < centre(b) - centre(pin) < 16 * ph]
        if f or k:
            gap = (centre(pin) - centre(f[0])) if f else (centre(k[0]) - centre(pin))
            top = bottom(pin) - ph
            return Footer((centre(pin) - gap, top, ph), (centre(pin), top, ph), (centre(pin) + gap, top, ph))
    for f in fronts:
        h = min(f[3], *(b[3] for b in backs)) if backs else f[3]
        for k in backs:
            h = min(f[3], k[3])
            if row(f, k, h) and 10 * h < centre(k) - centre(f) < 32 * h:
                top, mid = bottom(k) - h, (centre(f) + centre(k)) / 2
                return Footer((centre(f), top, h), (mid, top, h), (centre(k), top, h))
    return None


def search_footer(frame: np.ndarray, words: muni_screen.Words) -> Footer | None:
    return muni_screen.search_window(frame, words, find_footer, lambda f, found, picture: _sharpen(f, found, words, picture))


def _sharpen(frame: np.ndarray, footer: Footer, words: muni_screen.Words, picture) -> Footer | None:
    """The labels again at full size, from the strip they sit on."""
    h = footer.pin[2]
    x1, y1 = max(0, round(footer.front[0] - 5 * h)), max(0, round(footer.pin[1] - h))
    strip = frame[y1:round(footer.pin[1] + 2 * h), x1:round(footer.back[0] + 5 * h)]
    if strip.size == 0:
        return None
    found = find_footer([(t, x + x1, y + y1, w, hh) for t, x, y, w, hh in words(picture(strip))])
    return found if found is not None and abs(found.pin[2] - h) < 0.3 * h else None


def map_box(frame: np.ndarray, footer: Footer) -> tuple[int, int, int, int]:
    """x1, y1, x2, y2 of the map: sides and bottom from the labels; the top is where Muni's dark
    panel starts again above the map (the course and hole lines), else the usual height."""
    height, width = frame.shape[:2]
    cx, top_of_labels, h = footer.pin
    x1, x2 = max(0, round(cx - MAP_HALF_WIDTH * h)), min(width, round(cx + MAP_HALF_WIDTH * h))
    y2 = round(top_of_labels - MAP_BOTTOM_ABOVE_LABELS * h)
    fallback = max(0, round(y2 - MAP_HEIGHT * h))
    hsv = cv2.cvtColor(frame[max(0, y2 - round(80 * h)):y2, x1:x2], cv2.COLOR_BGR2HSV)
    panel = ((hsv[..., 2] < 80) & (hsv[..., 1] < 60)).mean(axis=1)
    y1 = fallback
    run = 0
    for row in range(len(panel) - round(4 * h), -1, -1):
        run = run + 1 if panel[row] > 0.85 else 0
        if run >= max(3, round(0.3 * h)):
            y1 = max(0, y2 - len(panel)) + row + run
            break
    y2 = max(y1 + 1, y2)
    # The sides from the label size can come out a little wide when a label's box is read tall:
    # bring each side in to where Muni's dark panel stops, never out (a click must stay on the map).
    if y2 - y1 > 10 and x2 - x1 > 10:
        hsv = cv2.cvtColor(frame[y1:y2, x1:x2], cv2.COLOR_BGR2HSV)
        dark = ((hsv[..., 2] < 80) & (hsv[..., 1] < 60)).mean(axis=0)
        limit = round(0.15 * (x2 - x1))
        left = next((c for c in range(limit) if dark[c] <= 0.85), 0)
        right = next((c for c in range(limit) if dark[len(dark) - 1 - c] <= 0.85), 0)
        x1, x2 = x1 + left, x2 - right
    return x1, y1, x2, y2


# The last numbers read and the pictures they were read from: the live read asks every few seconds
# and the numbers only change when the ball moves.
_LAST_YARDS: tuple[Any, dict[str, int]] | None = None


def read_footer_yards(frame: np.ndarray, footer: Footer, ocr: muni_screen.Ocr) -> dict[str, int]:
    """The yards under FRONT, PIN and BACK (big white numbers)."""
    global _LAST_YARDS
    boxes = {}
    for name, (cx, y, h) in (("front", footer.front), ("pin", footer.pin), ("back", footer.back)):
        x1, y1, x2, y2 = NUMBER_UNDER_LABEL
        box = frame[max(0, round(y + y1 * h)):round(y + y2 * h), max(0, round(cx + x1 * h)):round(cx + x2 * h)]
        if box.size:
            boxes[name] = box
    key = (id(ocr), footer, tuple((name, box.shape, hashlib.blake2b(box.tobytes(), digest_size=8).digest()) for name, box in boxes.items()))
    if _LAST_YARDS is not None and _LAST_YARDS[0] == key:
        return dict(_LAST_YARDS[1])
    out = {}
    for name, box in boxes.items():
        ink = muni_screen._ink(cv2.cvtColor(box, cv2.COLOR_BGR2GRAY), values_only=False)
        if _feet_and_inches(ink):
            continue   # on the green Muni shows 22' 9": not yards (8 Dec, read as 229)
        text = _read_yards(ink, ocr)
        if text and text.isdigit() and 1 <= int(text) <= 700:
            out[name] = int(text)
    _LAST_YARDS = (key, dict(out))
    return out


def green_yards(frame: np.ndarray, ocr: muni_screen.Ocr, words: muni_screen.Words, spot: MapSpot | None = None) -> dict[str, Any]:
    """Muni's own FRONT / PIN / BACK yards for the live card (8 Dec: Looper's map edges were ~2 yd off).
    READY only when FRONT and BACK were both read and are in order."""
    # A whole-window word search is heavy on the sim PC while Muni runs: for these numbers alone,
    # at most every 30 s (Arm searches whenever it's pressed).
    _, yards = (spot or MAP_SPOT).footer(frame, ocr, words, search_every=GREEN_SEARCH_EVERY_S)
    front, back = yards.get("front"), yards.get("back")
    if front is None or back is None or back < front:
        return {"status": "not-read"}
    return {"status": "READY", "frontYds": front, "pinYds": yards.get("pin"), "backYds": back}


def _feet_and_inches(ink: np.ndarray) -> bool:
    """Muni's ' and " marks: short marks at the top of the line, beside full-height digits."""
    count, _, stats, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    marks = [tuple(int(v) for v in stats[i][:5]) for i in range(1, count) if stats[i][4] >= 6]
    if not marks:
        return False
    line_top = min(m[1] for m in marks)
    line = max(m[1] + m[3] for m in marks) - line_top
    return any(h < 0.45 * line and y + h < line_top + 0.55 * line and h >= 0.12 * line for _, y, _, h, _ in marks)


def _digits(ink: np.ndarray) -> list[np.ndarray]:
    """The number's digits, left to right (each is one mark in Muni's font)."""
    count, _, stats, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    marks = sorted((tuple(int(v) for v in stats[i][:4]) for i in range(1, count) if stats[i][4] >= 6), key=lambda m: m[0])
    if not marks:
        return []
    line = max(m[3] for m in marks)
    return [ink[:, x:x + w] for x, y, w, h in marks if h >= 0.6 * line]


def _read_yards(ink: np.ndarray, ocr: muni_screen.Ocr) -> str | None:
    """A big whole number. Read whole (shown twice, five sizes, two agreeing); when that drops a
    digit, digit by digit. Muni's thin "1" is the one Tesseract loses at the front of a number
    (8 Dec: "171" read "71" at most sizes), and a narrow full-height mark is always a 1."""
    digits = _digits(ink)
    whole = _read_whole(ink, ocr)
    if whole is not None and (not digits or len(whole) == len(digits)):
        return whole
    out = ""
    for digit in digits:
        cols, rows = np.nonzero(digit.any(axis=0))[0], np.nonzero(digit.any(axis=1))[0]
        if len(cols) and len(rows) and (cols[-1] - cols[0] + 1) < 0.35 * (rows[-1] - rows[0] + 1):
            out += "1"
            continue
        one = muni_screen._read_whole_number(digit, ocr)
        if not one or len(one) != 1:
            return None
        out += one
    return out or None


def _read_whole(ink: np.ndarray, ocr: muni_screen.Ocr) -> str | None:
    twice = muni_screen._twice(ink)
    if twice is None:
        return None
    reads = []
    for height in (36, 48, 64, 80, 96):
        png = muni_screen._page(twice, height)
        text = re.sub(r"[^0-9]", "", ocr(png, "0123456789")) if png else ""
        half = len(text) // 2
        reads.append(text[:half] if half and len(text) % 2 == 0 and text[:half] == text[half:] else "")
    return muni_screen._agreed(reads)


def find_dots(map_bgr: np.ndarray) -> list[Dot]:
    """Round, bright, near-white dots the size Muni draws its ball, pin and green marks.

    Read three ways, the same dot kept once: bright pixels; the same with thin lines taken off (near
    the green Muni's aim line is white and joins the ball, 8 Dec); and pure white only (a ball in a
    bunker sits on near-white sand, 8 Dec)."""
    width = map_bgr.shape[1]
    hsv = cv2.cvtColor(map_bgr, cv2.COLOR_BGR2HSV)
    bright = ((hsv[..., 2] > 205) & (hsv[..., 1] < 150)).astype(np.uint8) * 255
    white = ((hsv[..., 2] >= 246) & (hsv[..., 1] < 30)).astype(np.uint8) * 255
    k = max(5, round(0.009 * width))   # wider than the aim line (3 px at 4K), narrower than a dot
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    dots: list[Dot] = []
    for mask in (bright, cv2.morphologyEx(bright, cv2.MORPH_OPEN, kernel), white, cv2.morphologyEx(white, cv2.MORPH_OPEN, kernel)):
        count, _, stats, centroids = cv2.connectedComponentsWithStats(mask, connectivity=8)
        for i in range(1, count):
            x, y, w, h, area = (int(v) for v in stats[i])
            size = (w + h) / 2
            if not (0.6 * SMALL_DOT * width <= size <= 1.4 * BIG_DOT * width) or not 0.75 < w / h < 1.33:
                continue
            if area / (w * h) < 0.62:   # text and outlines are thin; a filled dot is about 0.78
                continue
            cx, cy = float(centroids[i][0]), float(centroids[i][1])
            if any(math.dist((cx, cy), (d.x, d.y)) < 0.5 * max(size, d.size) for d in dots):
                continue
            ix, iy = round(cx), round(cy)
            centre = hsv[max(0, iy - 1):iy + 2, max(0, ix - 1):ix + 2, 2]
            # The green's front and back (and layup marks) have a dark ring; the ball and pin don't.
            # Size alone mixed them up: near the top of the map the pin is drawn smaller (8 Dec).
            filled = not _ringed(hsv, cx, cy, size) and size >= 0.55 * BIG_DOT * width
            dots.append(Dot(cx, cy, size, filled, bool(centre.size and centre.max() >= 245)))
    return dots


def _ringed(hsv: np.ndarray, x: float, y: float, size: float) -> bool:
    """A dark ring just outside the dot (median brightness under 80 on 16 points)."""
    r = size / 2 + 1.5
    values = []
    for k in range(16):
        t = 2 * math.pi * k / 16
        px, py = round(x + r * math.cos(t)), round(y + r * math.sin(t))
        if 0 <= py < hsv.shape[0] and 0 <= px < hsv.shape[1]:
            values.append(int(hsv[py, px, 2]))
    return bool(values) and float(np.median(values)) < 80


def find_red_dots(map_bgr: np.ndarray) -> list[tuple[float, float, int]]:
    """Muni's aim marker: saturated red round dots (roofs are orange and duller). x, y, area."""
    width = map_bgr.shape[1]
    hsv = cv2.cvtColor(map_bgr, cv2.COLOR_BGR2HSV)
    red = ((((hsv[..., 0] <= 8) | (hsv[..., 0] >= 172)) & (hsv[..., 1] > 170) & (hsv[..., 2] > 190))).astype(np.uint8) * 255
    # The aim line runs over the dot and can cut it in two (8 Dec, 4K): close the gap first.
    k = max(3, round(0.006 * width))
    red = cv2.morphologyEx(red, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    count, _, stats, centroids = cv2.connectedComponentsWithStats(red, connectivity=8)
    out = []
    for i in range(1, count):
        w, h, area = int(stats[i][2]), int(stats[i][3]), int(stats[i][4])
        size = (w + h) / 2
        if not (0.6 * BIG_DOT * width <= size <= 1.5 * BIG_DOT * width) or area / (w * h) < 0.5:
            continue
        out.append((float(centroids[i][0]), float(centroids[i][1]), area))
    return out


def find_red_dot(map_bgr: np.ndarray, near: tuple[float, float] | None = None) -> tuple[float, float] | None:
    best = None
    for x, y, area in find_red_dots(map_bgr):
        rank = math.dist((x, y), near) if near else -area
        if best is None or rank < best[0]:
            best = (rank, (x, y))
    return best[1] if best else None


@dataclass(frozen=True)
class MapRead:
    ball: tuple[float, float]
    yards_to_px: float
    pin: tuple[float, float] | None
    used: tuple[str, ...]


def read_map(map_bgr: np.ndarray, yards: dict[str, int], looper_pin_yards: float, ocr: muni_screen.Ocr | None = None) -> MapRead:
    """Ball, and pixels per yard from the green's dots and the yards under the map. With the green
    off the top of the map (a long hole's tee), from Muni's aim dot label and its distance rings
    instead (needs ocr). Raises with a short reason when the map can't be trusted."""
    try:
        return _read_map_green(map_bgr, yards)
    except ValueError as error:
        if ocr is None or str(error) not in ("the green isn't on Muni's map", "green dots not found") or "pin" not in yards:
            raise
        fallback = _read_map_without_green(map_bgr, yards, ocr)
        if fallback is None:
            raise
        return fallback


def _find_ball(map_bgr: np.ndarray) -> Dot:
    height, width = map_bgr.shape[:2]
    dots = [d for d in find_dots(map_bgr) if d.white]
    balls = [d for d in dots if d.filled and d.y > 0.6 * height and abs(d.x - width / 2) < 0.2 * width]
    if not balls:
        raise ValueError("ball dot not found")
    return max(balls, key=lambda d: d.y)


# Muni's distance rings around the ball, in yards (8 Dec screenshots: 25y, 50y, then every 50).
RINGS = (25, 50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 550, 600)
RING_WORK_WIDTH = 620     # rings are read on the map at about 4K size (thin lines blur when smaller)
RINGS_AGREE = 0.03        # the aim label's scale and the rings' within 3%


def ring_scale(map_bgr: np.ndarray, ball: tuple[float, float]) -> tuple[float, int] | None:
    """Pixels per yard from Muni's distance rings (thin light circles around the ball), and how many
    rings it rests on. None with fewer than three. Checked on 8 Dec screenshots: within 1-2% of
    the green's dots at 4K and at Brian's capture size."""
    up = max(1.0, RING_WORK_WIDTH / map_bgr.shape[1])
    work = cv2.resize(map_bgr, None, fx=up, fy=up, interpolation=cv2.INTER_CUBIC) if up > 1.05 else map_bgr
    up = work.shape[1] / map_bgr.shape[1]
    v = cv2.cvtColor(work, cv2.COLOR_BGR2HSV)[..., 2].astype(np.float32)
    k = max(3, round(work.shape[1] * 0.008)) | 1
    top = cv2.morphologyEx(v, cv2.MORPH_TOPHAT, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    h, w = v.shape
    bx, by = ball[0] * up, ball[1] * up
    rmax = int(math.hypot(max(bx, w - bx), by))
    angles = np.linspace(math.radians(200), math.radians(340), 420)   # the arc above the ball
    profile = np.zeros(rmax + 2)
    for r in range(4, rmax + 1):
        xs, ys = bx + r * np.cos(angles), by + r * np.sin(angles)
        ok = (xs >= 0) & (xs < w - 1) & (ys >= 0) & (ys < h - 1)
        if ok.sum() >= 20:
            profile[r] = float(np.median(top[ys[ok].astype(int), xs[ok].astype(int)]))
    best = None
    for s in np.arange(0.3, 12.0, 0.002):
        radii = [d * s for d in RINGS if 6 < d * s < (rmax - 2) / 1.07]
        if len(radii) < 3:
            continue
        on = np.mean([profile[int(round(r)) - 1:int(round(r)) + 2].max() for r in radii])
        off = np.mean([profile[int(round(r * f))] for r in radii for f in (0.94, 1.06)])
        if best is None or on - off > best[0]:
            best = (on - off, s)
    if best is None or best[0] < 0.8:
        return None
    # Each ring's own peak near where the best scale puts it, then one least-squares scale.
    num = den = 0.0
    rings = 0
    for d in RINGS:
        r0 = d * best[1]
        lo, hi = int(r0 * 0.97) - 1, int(r0 * 1.03) + 2
        if r0 < 8 or hi >= len(profile):
            continue
        seg = profile[lo:hi]
        if seg.max() <= np.median(profile[max(0, lo - 10):hi + 10]) + 0.5:
            continue
        i = int(np.argmax(seg))
        r = float(lo + i)
        if 0 < i < len(seg) - 1:
            curve = seg[i - 1] - 2 * seg[i] + seg[i + 1]
            if curve != 0:
                r += 0.5 * (seg[i - 1] - seg[i + 1]) / curve
        num += r * d
        den += d * d
        rings += 1
    if rings < 3:
        return None
    return num / den / up, rings


def read_red_label(map_bgr: np.ndarray, red: tuple[float, float], ocr: muni_screen.Ocr) -> int | None:
    """The yards Muni writes beside its aim dot ("231y"): ball to aim. None if it can't be read."""
    width = map_bgr.shape[1]
    dot = BIG_DOT * width
    x1, x2 = int(red[0] + 0.7 * dot), int(min(width, red[0] + 0.7 * dot + 0.17 * width))
    y1, y2 = int(max(0, red[1] - 1.1 * dot)), int(min(map_bgr.shape[0], red[1] + 1.1 * dot))
    crop = map_bgr[y1:y2, x1:x2]
    if crop.size == 0:
        return None
    grey = cv2.resize(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY), None, fx=4, fy=4, interpolation=cv2.INTER_CUBIC)
    png = muni_screen._page(cv2.threshold(grey, 200, 255, cv2.THRESH_BINARY)[1], 48)
    found = re.search(r"(\d{1,3})\s*y", ocr(png, "0123456789y") if png else "")
    return int(found.group(1)) if found else None


def _read_map_without_green(map_bgr: np.ndarray, yards: dict[str, int], ocr: muni_screen.Ocr) -> MapRead | None:
    """The green off the top of the map: the scale from Muni's aim dot (its label is its distance
    from the ball), checked against the distance rings. Muni turns its map so the pin is straight
    above the ball (every 8 Dec screenshot, the aim 60 yd off line too); the pin must be past the
    top of the map at this scale, or something else is wrong."""
    ball = _find_ball(map_bgr)
    rings = ring_scale(map_bgr, (ball.x, ball.y))
    if rings is None:
        return None
    for x, y, _ in find_red_dots(map_bgr):
        label = read_red_label(map_bgr, (x, y), ocr)
        pixels = math.dist((x, y), (ball.x, ball.y))
        if not label or label < 20 or pixels < 20:
            continue
        scale = pixels / label
        if abs(scale - rings[0]) > RINGS_AGREE * rings[0]:
            continue
        if ball.y - yards["pin"] * scale > 0:
            return None   # the pin would be on the map: it should have been seen
        return MapRead((ball.x, ball.y), scale, None, ("aim-label", "rings"))
    return None


def _read_map_green(map_bgr: np.ndarray, yards: dict[str, int]) -> MapRead:
    height, width = map_bgr.shape[:2]
    # Muni's ball, pin and green marks are pure white; a round patch of sand is greyer (8 Dec).
    dots = [d for d in find_dots(map_bgr) if d.white]
    ball = _find_ball(map_bgr)
    marks = [d for d in dots if d is not ball and d.y < ball.y - 0.05 * height]
    # Muni's aim dot starts on the pin and hides it (most screenshots, 8 Dec): a red dot may be the
    # pin too, but only counts beside another dot that agrees.
    reds = [Dot(x, y, BIG_DOT * width, True) for x, y, _ in find_red_dots(map_bgr) if y < ball.y - 0.05 * height]
    # Each dot could be the pin (big) or the front or back (small): try each scale, keep the one
    # most dots agree with.
    roles = ([("pin", d) for d in marks if d.filled] + [("pin", d) for d in reds]
             + [(r, d) for d in marks if not d.filled for r in ("front", "back")])
    # Muni's own PIN number is what ties its map to Looper's ball and pin (plan() checks they
    # agree). Without it nothing shows the two are on the same ball, so no click.
    if "pin" not in yards:
        raise ValueError("Muni's PIN yards not read")
    known = dict(yards)
    best: tuple[int, float, list] | None = None
    for role, dot in roles:
        if role not in known:
            continue
        scale = math.dist((dot.x, dot.y), (ball.x, ball.y)) / known[role]
        # Muni's numbers are whole yards: half a yard is 5% at 10 yd (8 Dec, a 10 yd bunker shot).
        agree = [(r, d) for r, d in roles if r in known
                 and abs(math.dist((d.x, d.y), (ball.x, ball.y)) / scale - known[r]) <= max(SCALE_AGREE * known[r], 0.6)]
        agree = list({r: (r, d) for r, d in agree}.values())   # one dot per role
        if best is None or len(agree) > len(best[2]):
            best = (len(agree), scale, agree)
    if best is None or (best[0] < 2 and not any(r == "pin" and d not in reds for r, d in best[2])):
        raise ValueError("green dots not found")
    used = best[2]
    scale = sum(math.dist((d.x, d.y), (ball.x, ball.y)) for _, d in used) / sum(known[r] for r, _ in used)
    pin = next(((d.x, d.y) for r, d in used if r == "pin"), None)
    if pin is None:
        # The pin must show where Muni's PIN number puts it (its white dot, or the aim dot on it).
        # Two other markers can agree by chance (8 Dec, a par 5 tee: layup dots at 225 and 246 yd
        # fitted FRONT 441 and BACK 472, with the green off the map).
        expect = (ball.x, ball.y - known["pin"] * scale)
        # Any dot there counts, filled or not: with the aim moved off the pin Muni draws the pin
        # as a ring like the front and back (12 Dec, Williamsport 2 tee: rings at 404, 419 and 425 yd
        # at the top of the map, and Looper said the green wasn't on it).
        near = [d for d in [*reds, *marks] if math.dist((d.x, d.y), expect) <= max(4.0, 0.6 * BIG_DOT * width)]
        near.sort(key=lambda d: math.dist((d.x, d.y), expect))
        if not near:
            raise ValueError("the green isn't on Muni's map")
        pin = (near[0].x, near[0].y)
    # Muni draws the pin and the green's front and back on the ball-to-pin line: every dot used
    # must be straight above the ball, or the map isn't turned the way Looper assumes.
    if any(abs(d.x - ball.x) > max(2.0, MAX_TILT * (ball.y - d.y)) for _, d in used):
        raise ValueError("pin not straight above the ball")
    return MapRead((ball.x, ball.y), scale, pin, tuple(sorted(r for r, _ in used)))


def target_pixel(read: MapRead, ball_yds, pin_yds, target_yds) -> tuple[float, float]:
    """Looper's hole yards (right, forward) to the map: ball to pin is straight up."""
    ux, uy = pin_yds[0] - ball_yds[0], pin_yds[1] - ball_yds[1]
    length = math.hypot(ux, uy)
    ux, uy = ux / length, uy / length
    dx, dy = target_yds[0] - ball_yds[0], target_yds[1] - ball_yds[1]
    along, side = dx * ux + dy * uy, dx * uy - dy * ux
    return read.ball[0] + side * read.yards_to_px, read.ball[1] - along * read.yards_to_px


class MapSpot:
    """Where the minimap's labels were last found, per window size, while the companion runs."""

    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self.clock = clock
        self.footers: dict[tuple[int, int], Footer] = {}
        self.searched_at: dict[tuple[int, int], float] = {}

    def footer(self, frame: np.ndarray, ocr: muni_screen.Ocr, words: muni_screen.Words, *, force: bool = False,
               search_every: float = SEARCH_EVERY_S) -> tuple[Footer | None, dict]:
        """force: search now even if a search found nothing a moment ago (Arm was pressed: the live
        read's last search may have been while the camera flew)."""
        size = (frame.shape[1], frame.shape[0])
        known = self.footers.get(size)
        if known is not None:
            yards = read_footer_yards(frame, known, ocr)
            if len(yards) >= 2:
                return known, yards
        now = self.clock()
        last = self.searched_at.get(size)
        if not force and last is not None and now - last < search_every:
            return None, {}
        self.searched_at[size] = now
        found = search_footer(frame, words)
        if found is None:
            return None, {}
        self.footers[size] = found
        return found, read_footer_yards(frame, found, ocr)


MAP_SPOT = MapSpot()


def _capture(capture, window, sleep):
    last = None
    for _ in range(CAPTURE_ATTEMPTS):
        try:
            return capture(window)
        except Exception as error:   # the capture lock is busy with another read
            last = error
            sleep(0.12)
    raise RuntimeError(f"Muni capture unavailable: {last}")


def plan(frame: np.ndarray, *, ball_yds, pin_yds, target_yds, ocr, words, spot: MapSpot) -> dict[str, Any]:
    """Where to click on this frame, or why not. Read-only."""
    footer, yards = spot.footer(frame, ocr, words, force=True)
    if footer is None:
        seen = muni_screen.LAST_SEARCH
        return {"status": "minimap-not-read",
                "detail": f"FRONT, PIN and BACK not found ({seen.get('words', 0)} words read in a {seen.get('frame')} window)"}
    x1, y1, x2, y2 = map_box(frame, footer)
    looper_pin = math.dist(ball_yds, pin_yds)
    if "pin" not in yards:
        return {"status": "minimap-not-read", "detail": f"Muni's PIN yards not read ({sorted(yards)} read)", "yards": yards}
    if abs(yards["pin"] - looper_pin) > max(PIN_YARDS_AGREE[0], PIN_YARDS_AGREE[1] * looper_pin):
        return {"status": "minimap-not-aligned",
                "detail": f"Muni says {yards['pin']} yd to the pin, Looper {looper_pin:.0f}"}
    try:
        read = read_map(frame[y1:y2, x1:x2], yards, looper_pin, ocr)
    except ValueError as error:
        return {"status": "minimap-not-read", "detail": str(error), "yards": yards}
    tx, ty = target_pixel(read, ball_yds, pin_yds, target_yds)
    w, h = x2 - x1, y2 - y1
    margin = CLICK_MARGIN * w
    if not (margin <= tx <= w - margin and margin <= ty <= h - margin):
        return {"status": "target-off-map", "yards": yards}
    return {
        "status": "ready",
        "box": [x1, y1, w, h],
        "target": [round(tx, 1), round(ty, 1)],
        "ball": [round(read.ball[0], 1), round(read.ball[1], 1)],
        "pin": None if read.pin is None else [round(read.pin[0], 1), round(read.pin[1], 1)],
        "yardsPerPixel": round(1 / read.yards_to_px, 3),
        "used": list(read.used),
        "yards": yards,
    }


# Mean pixel difference (0-255) under which a new picture shows the same minimap.
MAP_SAME_MAX_DIFF = 12.0


def _blank_share(frame: np.ndarray) -> float:
    """How much of the window's right and bottom edges came back black. A window Windows draws
    scaled (an app that isn't DPI aware) can come back drawn small in one corner, and a click
    placed from that picture would land in the wrong place."""
    h, w = frame.shape[:2]
    edges = np.concatenate([frame[:, int(w * 0.9):].reshape(-1, 3), frame[int(h * 0.9):].reshape(-1, 3)])
    return float((edges.max(axis=1) < 6).mean()) if edges.size else 1.0


def aim_click(*, ball_yds, pin_yds, target_yds, shot_key: str, find_window, capture, click,
              ocr=None, words=None, spot: MapSpot | None = None, deadline: float | None = None,
              now: Callable[[], float] = time.monotonic, sleep: Callable[[float], None] = time.sleep) -> dict:
    """Plan, click and verify on Muni's minimap. Never raises; the same answers as GSPro's.

    deadline (on now()'s clock): no click after it. The page stops waiting after 15 s and tells the
    player to aim by hand; a click arriving after that would undo their own aim."""
    import gspro_direct_click as direct_click

    def blocked(reason: str, **extra) -> dict:
        return {"schemaVersion": SCHEMA_VERSION, "status": "blocked", "reason": reason, **extra}

    for value in (*ball_yds, *pin_yds, *target_yds):
        if not isinstance(value, (int, float)) or not math.isfinite(value) or abs(value) > 5000:
            return blocked("invalid-request")
    if math.dist(ball_yds, pin_yds) < 2:
        return blocked("invalid-request")
    if not isinstance(shot_key, str) or not shot_key.strip() or len(shot_key) > 160:
        return blocked("missing-shot")
    ocr = ocr or muni_screen._ocr
    words = words or muni_screen._words
    spot = spot or MAP_SPOT

    window = find_window()
    if not isinstance(window, dict) or window.get("status") != "connected":
        return blocked("muni-not-connected")
    if window.get("minimized"):
        return blocked("muni-minimized")
    try:
        frame = _capture(capture, window, sleep)
        planned = plan(frame, ball_yds=ball_yds, pin_yds=pin_yds, target_yds=target_yds, ocr=ocr, words=words, spot=spot)
    except Exception as error:
        return blocked("minimap-not-read", detail=str(error)[:200])
    if planned["status"] != "ready":
        return blocked(planned["status"], detail=planned.get("detail"))
    if _blank_share(frame) > 0.98:
        return blocked("capture-mismatch", detail=f"Muni's window came back mostly black at its edges ({frame.shape[1]}x{frame.shape[0]})")
    x0, y0, w, h = planned["box"]
    # Reading the map takes a few seconds, longer than the click check's 1 s freshness limit. So
    # take a new picture and click only if the map in it is the one that was read (8 Dec: "Muni
    # window check failed" on every shot).
    try:
        fresh = _capture(capture, window, sleep)
        fresh_at = now()
        before, after = frame[y0:y0 + h, x0:x0 + w], fresh[y0:y0 + h, x0:x0 + w]
        if before.shape != after.shape or float(np.abs(before.astype(np.int16) - after.astype(np.int16)).mean()) > MAP_SAME_MAX_DIFF:
            return blocked("minimap-moved")
    except Exception as error:
        return blocked("minimap-not-read", detail=str(error)[:200])
    if deadline is not None and now() > deadline:
        return blocked("too-slow")
    try:
        prepared = direct_click.prepare_verified_minimap_click(
            window=window, minimap_roi=(x0, y0, w, h), target_roi_px=tuple(planned["target"]),
            snapshot_age_ms=(now() - fresh_at) * 1000, pin_registration_error_px=0.0,
            shot_key=shot_key, ui_confirmed=True)
    except ValueError as error:
        return blocked("preflight-failed", detail=str(error)[:160])
    try:
        click(prepared, latest_window=find_window, allow_native_input=True)
    except Exception as error:
        return blocked("click-failed", detail=str(error)[:160])
    result = {"schemaVersion": SCHEMA_VERSION, "status": "clicked", "minimap": planned, "verified": "not-checked"}
    sleep(VERIFY_DELAY_S)
    try:
        after = _capture(capture, find_window(), sleep)
        red = find_red_dot(after[y0:y0 + h, x0:x0 + w], near=tuple(planned["target"]))
    except Exception:
        return result
    if red is None:
        result["verified"] = "marker-not-seen"
        return result
    offset = math.dist(red, planned["target"])
    result["markerOffsetPx"] = round(offset, 1)
    result["verified"] = "match" if offset <= max(6.0, VERIFY_SHARE * w) else "mismatch"
    # Muni writes the aim's distance beside its dot: it must be Looper's distance to the target too.
    try:
        label = read_red_label(after[y0:y0 + h, x0:x0 + w], red, ocr)
    except Exception:
        label = None
    if label is not None:
        wanted = math.dist(ball_yds, target_yds)
        result["markerYards"] = label
        if abs(label - wanted) > max(3.0, 0.03 * wanted):
            result["verified"] = "mismatch"
    return result
