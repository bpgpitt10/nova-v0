"""EXPERIMENTAL Muni Golf: what only Muni's screen shows (read-only).

Muni doesn't save the slope under the ball or the wind for each shot, but shows both: the lie
box (lie, sidehill, slope, the speed and spin the lie keeps; bottom left by default, but players
can move, resize and recolor it) and the wind chip at the top middle. One capture of Muni's own
window, small crops, read locally. When the lie box isn't where it was, every word in the window
is read once to find it again. Nothing is clicked, focused or written; the picture never leaves
the PC.

Measured on Brian's screenshots of 29 Nov and 7 Dec (about 3840x2160, Jefferson District and
Pebble Beach), including one with the box moved mid-screen; "Left" and "Down" both read.
"""
from __future__ import annotations

import difflib
import re
import time
from typing import Any, Callable

import cv2
import numpy as np

# x1, y1, x2, y2 as fractions of Muni's window.
WIND_CHIP = (0.425, 0.0, 0.495, 0.058)   # the speed and the compass letter, right of the arrow disc

_DEGREES = r"(\d{1,2}(?:[.,]\d)?)\s*[°'\"*o]?\s*"
_SIDE = re.compile(_DEGREES + r"(right|left)\b", re.I)
_SLOPE = re.compile(_DEGREES + r"(up|down|dn)\b", re.I)
_WIND = re.compile(r"(\d{1,2})\s*(?:mph|mpn|mph\.)", re.I)
_LIES = ("semi-rough", "deep rough", "greenside sand", "pine straw", "fairway", "rough", "green",
         "fringe", "sand", "tee", "dirt", "water", "path", "rock")


def _number(text: str) -> float:
    return float(text.replace(",", "."))


def parse_lie_panel(text: str) -> dict[str, Any]:
    """Degrees as Muni words them: sidehill + is "Right", slope + is "Up"."""
    flat = re.sub(r"\s+", " ", text or "")
    side, slope = _SIDE.search(flat), _SLOPE.search(flat)
    lowered = flat.lower().replace("—", "-").replace("semi rough", "semi-rough").replace("deep-rough", "deep rough")
    lie = next((name for name in _LIES if re.search(r"\b" + re.escape(name) + r"\b", lowered)), None)
    sidehill = None if side is None else _number(side.group(1)) * (1 if side.group(2).lower() == "right" else -1)
    up = None if slope is None else _number(slope.group(1)) * (1 if slope.group(2).lower() == "up" else -1)
    ok = sidehill is not None and up is not None and abs(sidehill) <= 45 and abs(up) <= 45
    return {
        "status": "READY" if ok else "UNAVAILABLE",
        "lie": lie,
        "sidehillDegrees": sidehill if ok else None,
        "slopeDegrees": up if ok else None,
    }


def parse_wind_chip(text: str) -> dict[str, Any]:
    flat = re.sub(r"\s+", " ", text or "")
    speed = _WIND.search(flat)
    if speed is None or int(speed.group(1)) > 60:
        return {"status": "UNAVAILABLE", "speedMph": None, "cardinal": None}
    tail = flat[speed.end():].upper()
    cardinal = re.search(r"\b(NE|NW|SE|SW|N|E|S|W)\b", tail)
    return {"status": "READY", "speedMph": int(speed.group(1)), "cardinal": cardinal.group(1) if cardinal else None}


# Muni lets players move the lie box (Round Layout), resize it and change its font and colors, so
# the box is found by its own two labels, "SIDEHILL" and "SLOPE", and each line is read relative to
# them, in label heights from the label's top left (x1, y1, x2, y2). Measured on the 7 Dec screenshots.
VALUE_UNDER_LABEL = (-0.4, 1.2, 8.9, 3.4)     # "3.0° Right" under "SIDEHILL"; "2.2° Down" under "SLOPE"
NAME_ABOVE_SIDEHILL = (-0.6, -3.45, 19.0, -1.35)   # "Sand", under "LIE"
SLOPE_RIGHT_OF_SIDEHILL = 10.0                # the SLOPE label starts 10 label heights right of SIDEHILL
# Where the SIDEHILL label sits in Muni's default layout (x, y, label height as fractions of the window).
DEFAULT_SIDEHILL = (38 / 3840, 1684 / 2160, 24 / 2160)
SEARCH_EVERY_S = 15.0                         # a full-window search at most this often, when the box isn't read
WIND_FIELDS = {"speed": (0.27, 0.22, 0.68, 0.68), "cardinal": (0.27, 0.68, 0.68, 1.0)}
READ_HEIGHTS_PX = (72, 96, 128)   # each number is read at three sizes and two must agree
VALUE_BRIGHTNESS = 200            # Muni's values are white; its labels ("MPH", "SIDEHILL") are grey


def field(frame: np.ndarray, bounds: tuple[float, float, float, float], inner: tuple[float, float, float, float]) -> np.ndarray | None:
    """One line of a panel, grey, as it is on screen."""
    height, width = frame.shape[:2]
    x1, y1, x2, y2 = bounds
    w, h = (x2 - x1) * width, (y2 - y1) * height
    region = frame[round(y1 * height + inner[1] * h):round(y1 * height + inner[3] * h),
                   round(x1 * width + inner[0] * w):round(x1 * width + inner[2] * w)]
    return cv2.cvtColor(region, cv2.COLOR_BGR2GRAY) if region.size and region.shape[0] >= 6 else None


def _ink(grey: np.ndarray, *, values_only: bool) -> np.ndarray:
    """Text as 255 on 0. Grass and sky show through the panel, so the cut is the text's own brightness."""
    big = cv2.resize(grey, None, fx=4, fy=4, interpolation=cv2.INTER_CUBIC)
    if values_only:
        return cv2.threshold(big, VALUE_BRIGHTNESS, 255, cv2.THRESH_BINARY)[1]
    ink = cv2.threshold(big, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]
    # Text is a small part of a line: more ink than background means dark text on a light box.
    return 255 - ink if np.count_nonzero(ink) > ink.size / 2 else ink


def _page(ink: np.ndarray, height_px: int) -> bytes | None:
    """Dark text on white, trimmed to the text and scaled to height_px."""
    ys, xs = np.nonzero(ink)
    if len(xs) < 8:
        return None
    text = ink[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    scale = height_px / text.shape[0]
    text = cv2.resize(text, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
    page = cv2.copyMakeBorder(255 - text, 24, 24, 24, 24, cv2.BORDER_CONSTANT, value=255)
    ok, png = cv2.imencode(".png", page)
    return png.tobytes() if ok else None


def split_number_and_word(ink: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    """"1.7° Right" -> the number without its degree ring, and the word.

    The ring is the one mark that sits wholly in the top half of the line. The number ends at
    the ring; with no ring found, at the widest gap."""
    count, _, stats, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    marks = sorted((tuple(int(v) for v in stats[i][:4]) for i in range(1, count) if stats[i][4] >= 12), key=lambda m: m[0])
    if len(marks) < 2:
        return None
    top = min(m[1] for m in marks)
    bottom = max(m[1] + m[3] for m in marks)
    line = bottom - top
    rings = [m for m in marks if m[1] + m[3] < top + line * 0.5 and m[3] < line * 0.4 and m is not marks[0]]
    if rings:
        cut_from, cut_to = rings[0][0], rings[0][0] + rings[0][2]
    else:
        gaps = [(marks[i + 1][0] - (marks[i][0] + marks[i][2]), i) for i in range(len(marks) - 1)]
        gap, i = max(gaps)
        if gap < line * 0.2:
            return None
        cut_from = cut_to = marks[i][0] + marks[i][2] + gap // 2
    number, word = ink[:, :cut_from], ink[:, cut_to:]
    return (number, word) if number.any() and word.any() else None


def _agreed(reads: list[str]) -> str | None:
    counts: dict[str, int] = {}
    for text in reads:
        if text:
            counts[text] = counts.get(text, 0) + 1
    best = max(counts, key=counts.get, default=None)
    return best if best is not None and counts[best] >= 2 else None


Ocr = Callable[[bytes, str], str]   # PNG of one line, the characters it may hold ('' = any) -> text


def _twice(ink: np.ndarray) -> np.ndarray | None:
    """The same number twice, side by side: a lone thin digit ("9") often reads as nothing, "9 9" reads."""
    ys, xs = np.nonzero(ink)
    if len(xs) < 8:
        return None
    text = ink[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    return np.hstack([text, np.zeros((text.shape[0], max(8, text.shape[0] // 2)), np.uint8), text])


def split_at_point(ink: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    """"7.9" -> "7" and "9": the point is the one small mark on the line's baseline. Read alone,
    each side keeps its digits; read together, the point is often lost ("7.9" -> "79")."""
    count, _, stats, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    marks = sorted((tuple(int(v) for v in stats[i][:4]) for i in range(1, count) if stats[i][4] >= 12), key=lambda m: m[0])
    if len(marks) < 3:
        return None
    top, bottom = min(m[1] for m in marks), max(m[1] + m[3] for m in marks)
    line = bottom - top
    points = [m for m in marks[1:-1] if m[3] < line * 0.35 and m[2] < line * 0.4 and m[1] + m[3] >= bottom - line * 0.15]
    if len(points) != 1:
        return None
    x, _, w, _ = points[0]
    left, right = ink[:, :x], ink[:, x + w:]
    return (left, right) if left.any() and right.any() else None


def _read_number(ink: np.ndarray, ocr: Ocr) -> str | None:
    """A number with its decimal point ("1.7"): each side of the point on its own when the point is
    found, else the whole number read at three sizes, two agreeing."""
    sides = split_at_point(ink)
    if sides is not None:
        whole, tenth = _read_whole_number(sides[0], ocr), _read_whole_number(sides[1], ocr)
        if whole and tenth and len(whole) <= 2 and len(tenth) == 1:
            return f"{whole}.{tenth}"
    reads = []
    for height in READ_HEIGHTS_PX:
        png = _page(ink, height)
        text = re.sub(r"[^0-9.]", "", ocr(png, "0123456789.")) if png else ""
        reads.append(text.strip("."))
        if len(reads) == 2 and reads[0] and reads[0] == reads[1]:
            break   # two agree: a third read can't change the answer (13 Dec: each read is a program run)
    return _agreed(reads)


def _read_whole_number(ink: np.ndarray, ocr: Ocr) -> str | None:
    """A whole number ("9", "10"), shown twice and read at three sizes; both halves and two reads must agree."""
    twice = _twice(ink)
    reads = []
    for height in (40, 64, 96):
        png = _page(twice, height) if twice is not None else None
        text = re.sub(r"[^0-9]", "", ocr(png, "0123456789")) if png else ""
        half = len(text) // 2
        reads.append(text[:half] if half and len(text) % 2 == 0 and text[:half] == text[half:] else "")
        if len(reads) == 2 and reads[0] and reads[0] == reads[1]:
            break
    return _agreed(reads)


def _read_text(ink: np.ndarray, ocr: Ocr) -> str:
    png = _page(ink, 96)
    return ocr(png, "").strip() if png else ""


def nearest_direction(word: str, choices: tuple[str, str]) -> str:
    """The box shows one of two words per line ("Left"/"Right", "Up"/"Down"). A garbled read is taken
    as the one it is clearly closer to (12 Dec: "Right" came back as "q'xght"); else left as read."""
    import difflib
    seen = re.sub(r"[^a-z]", "", word.lower())
    if not seen or seen in (c.lower() for c in choices):
        return word
    scores = sorted(((difflib.SequenceMatcher(None, seen, c.lower()).ratio(), c) for c in choices), reverse=True)
    return scores[0][1] if scores[0][0] >= 0.4 and scores[0][0] - scores[1][0] >= 0.15 else word


def _read_degrees(grey: np.ndarray | None, ocr: Ocr, choices: tuple[str, str] = ("Left", "Right")) -> str:
    if grey is None:
        return ""
    parts = split_number_and_word(_ink(grey, values_only=False))
    if parts is None:
        return ""
    number = _read_number(parts[0], ocr)
    # Muni always shows the tenth ("0.0°"): a number without its point lost it in the reading (1.7 -> 17).
    return f"{number}° {nearest_direction(_read_text(parts[1], ocr), choices)}" if number and re.fullmatch(r"\d{1,2}\.\d", number) else ""


Words = Callable[[np.ndarray], list[tuple[str, int, int, int, int]]]   # grey picture -> (word, x, y, w, h)
Labels = tuple[tuple[float, float, float], tuple[float, float, float] | None]   # SIDEHILL (x, y, h), SLOPE or None


def _is_word(text: str, word: str, least: float) -> bool:
    letters_only = re.sub(r"[^A-Z]", "", (text or "").upper().replace("0", "O").replace("1", "I"))
    return len(letters_only) >= 3 and difflib.SequenceMatcher(None, letters_only, word).ratio() >= least


def find_lie_labels(words: list[tuple[str, int, int, int, int]]) -> Labels | None:
    """The lie box's two labels among the words read off the whole window.

    A SIDEHILL with a SLOPE beside it is the box. Either alone still is (the other was misread),
    since nothing else on Muni's screen says SIDEHILL, and a lone SLOPE is checked by the read."""
    sides = [(x, y, h) for text, x, y, w, h in words if h > 4 and _is_word(text, "SIDEHILL", 0.75)]
    slopes = [(x, y, h) for text, x, y, w, h in words if h > 4 and _is_word(text, "SLOPE", 0.8)]
    for side in sides:
        x, y, h = side
        beside = [s for s in slopes if abs(s[1] - y) < 0.6 * h and 6 * h < s[0] - x < 14 * h]
        if beside:
            return side, min(beside, key=lambda s: s[0] - x)
    if sides:
        return sides[0], None
    if slopes:
        x, y, h = slopes[0]
        return (x - SLOPE_RIGHT_OF_SIDEHILL * h, y, h), slopes[0]
    return None


def _box(frame: np.ndarray, label: tuple[float, float, float], inner: tuple[float, float, float, float]) -> np.ndarray | None:
    """One line of the lie box, grey: inner is in label heights from the label's top left."""
    height, width = frame.shape[:2]
    x, y, h = label
    x1, y1 = max(0, round(x + inner[0] * h)), max(0, round(y + inner[1] * h))
    x2, y2 = min(width, round(x + inner[2] * h)), min(height, round(y + inner[3] * h))
    if x2 - x1 < 6 or y2 - y1 < 6:
        return None
    return cv2.cvtColor(frame[y1:y2, x1:x2], cv2.COLOR_BGR2GRAY)


def read_lie_at(frame: np.ndarray, labels: Labels, ocr: Ocr) -> dict[str, Any]:
    side, slope = labels
    x, y, h = side
    slope = slope or (x + SLOPE_RIGHT_OF_SIDEHILL * h, y, h)
    name_grey = _box(frame, side, NAME_ABOVE_SIDEHILL)
    # The three lines at once (13 Dec: one after another took 4 to 8 s on Brian's PC). Each read starts
    # its own program (the bundled reader, or Windows' through PowerShell), so they can run side by side.
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=3) as pool:
        name_job = pool.submit(lambda: _read_text(_ink(name_grey, values_only=False), ocr) if name_grey is not None else "")
        side_job = pool.submit(_read_degrees, _box(frame, side, VALUE_UNDER_LABEL), ocr)
        up_job = pool.submit(_read_degrees, _box(frame, slope, VALUE_UNDER_LABEL), ocr, ("Up", "Down"))
        name, sidehill, up = name_job.result(), side_job.result(), up_job.result()
    # The speed and spin the lie keeps are on the box too, but Muni saves those with the round.
    text = f"{name} | {sidehill} | {up}"
    # "read" is what each line came back as, so a miss says which line failed (12 Dec).
    return {**parse_lie_panel(text), "read": text[:80]}


def default_lie_labels(width: int, height: int) -> Labels:
    x, y, h = DEFAULT_SIDEHILL
    return (x * width, y * height, h * height), None


def light_text(bgr: np.ndarray) -> np.ndarray:
    """Muni's labels and numbers are light and colorless: keep only those, black on white. Sky,
    grass and trees drop out, so a box over a busy background still reads (8 Dec, box top left)."""
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    return np.where((hsv[..., 2] > 150) & (hsv[..., 1] < 60), 0, 255).astype(np.uint8)


#: Ways to show the window to the word reader, best first; the last two keep colored text.
PICTURES: tuple[Callable[[np.ndarray], np.ndarray], ...] = (
    light_text,
    lambda bgr: 255 - cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY),
    lambda bgr: cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY),
)


#: What the last search saw (window size, words read), for the reason a box wasn't found.
LAST_SEARCH: dict[str, Any] = {}


def search_window(frame: np.ndarray, words: Words, find: Callable[[list], Any],
                  sharpen: Callable[[np.ndarray, Any, Callable[[np.ndarray], np.ndarray]], Any] | None = None) -> Any:
    """Read every word in the window until find() recognizes something. A 4K window is read at half
    size first (labels are still about 12 px tall there), then sharpened at full size."""
    # Muni's labels are about 23 px tall in a 4K window. Read where they come out 12 to 23 px:
    # half size first on 4K; a window captured smaller (8 Dec, Brian's PC: 2586 wide at 150%
    # display scaling, labels 15 px) is also read enlarged.
    scales = (0.5, 1.0) if frame.shape[1] >= 3000 else (1.0, 1.5)
    LAST_SEARCH.update(frame=[int(frame.shape[1]), int(frame.shape[0])], words=0)
    for scale in scales:
        small = frame if scale == 1.0 else cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        for picture in PICTURES:
            seen = words(picture(small))
            LAST_SEARCH["words"] += len(seen)
            found = find([(t, round(x / scale), round(y / scale), round(w / scale), round(h / scale))
                          for t, x, y, w, h in seen])
            if found is not None:
                return found if scale >= 1.0 or sharpen is None else sharpen(frame, found, picture) or found
    return None


def search_lie_labels(frame: np.ndarray, words: Words) -> Labels | None:
    """Every word in the window, to find the lie box's labels."""
    return search_window(frame, words, find_lie_labels, lambda f, found, picture: _sharpen(f, found, words, picture))


def _sharpen(frame: np.ndarray, labels: Labels, words: Words, picture) -> Labels | None:
    """The labels' place again at full size, from just the strip they sit on: at half size a small
    box's labels can be a few pixels off, enough to cut the first digit off a value."""
    x, y, h = labels[0]
    x1, y1 = max(0, round(x - 2 * h)), max(0, round(y - h))
    strip = frame[y1:round(y + 2 * h), x1:round(x + 22 * h)]
    if strip.size == 0:
        return None
    found = find_lie_labels([(t, wx + x1, wy + y1, ww, wh) for t, wx, wy, ww, wh in words(picture(strip))])
    return found if found is not None and abs(found[0][2] - h) < 0.3 * h else None


class LieBoxSpot:
    """Where the lie box was last read, for this window size. Lives as long as the companion."""

    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self.clock = clock
        self.labels: dict[tuple[int, int], Labels] = {}
        self.searched_at: float | None = None

    def read(self, frame: np.ndarray, ocr: Ocr, words: Words | None) -> dict[str, Any]:
        """Where it was last read (or Muni's default spot) first; if that reads nothing, search the
        window, at most every SEARCH_EVERY_S. `box` says which: remembered, default, found, not-found."""
        height, width = frame.shape[:2]
        size = (width, height)
        known = self.labels.get(size)
        read = read_lie_at(frame, known or default_lie_labels(width, height), ocr)
        if read["status"] == "READY":
            self.labels[size] = known or default_lie_labels(width, height)
            return {**read, "box": "remembered" if known else "default"}
        now = self.clock()
        if words is None or (self.searched_at is not None and now - self.searched_at < SEARCH_EVERY_S):
            return {**read, "box": "remembered" if known else "default"}
        self.searched_at = now
        found = search_lie_labels(frame, words)
        if found is None:
            return {**read, "box": "not-found", "search": dict(LAST_SEARCH)}
        read = read_lie_at(frame, found, ocr)
        if read["status"] == "READY":
            self.labels[size] = found
        return {**read, "box": "found"}


LIE_BOX = LieBoxSpot()


def read_muni_lie(frame: np.ndarray, ocr: Ocr, words: Words | None = None, spot: LieBoxSpot | None = None) -> dict[str, Any]:
    return (spot or LIE_BOX).read(frame, ocr, words)


def read_muni_wind(frame: np.ndarray, ocr: Ocr) -> dict[str, Any]:
    speed = field(frame, WIND_CHIP, WIND_FIELDS["speed"])
    cardinal = field(frame, WIND_CHIP, WIND_FIELDS["cardinal"])
    number = _read_whole_number(_ink(speed, values_only=True), ocr) if speed is not None else None
    letters = _read_text(_ink(cardinal, values_only=False), ocr) if cardinal is not None else ""
    return parse_wind_chip(f"{number} mph | {letters}" if number and number.isdigit() else "")


def read_muni_frame(frame: np.ndarray, ocr: Ocr, *, wind: bool = True, words: Words | None = None,
                    spot: LieBoxSpot | None = None) -> dict[str, Any]:
    """frame: Muni's window, BGR. ocr: PNG bytes of one line -> text ('' when it can't read).
    words: a picture -> every word on it with its place, to find a lie box that was moved."""
    out: dict[str, Any] = {"lie": read_muni_lie(frame, ocr, words, spot)}
    if wind:
        out["wind"] = read_muni_wind(frame, ocr)
    return out


def _ocr(png: bytes, whitelist: str) -> str:
    """Numbers: the bundled reader first, told they are numbers. Words: Windows' own reader first."""
    import gspro_native_wind_ocr as wind
    readers = (lambda: wind._ocr_png_with_tesseract(png, psm=7, whitelist=whitelist), lambda: wind._ocr_png_with_windows(png))
    for reader in (readers if whitelist else readers[::-1]):
        result = reader()
        if result.get("status") == "ok" and result.get("rawText"):
            return str(result["rawText"])
    return ""


def _tsv_words(text: str) -> list[tuple[str, int, int, int, int]]:
    """Tesseract's TSV: level page block par line word left top width height conf text."""
    words = []
    for row in text.splitlines()[1:]:
        cells = row.split("\t")
        if len(cells) == 12 and cells[0] == "5" and cells[11].strip():
            try:
                words.append((cells[11].strip(), int(cells[6]), int(cells[7]), int(cells[8]), int(cells[9])))
            except ValueError:
                continue
    return words


def _words(picture: np.ndarray) -> list[tuple[str, int, int, int, int]]:
    """Every word on a picture with its place, from the bundled reader. Stays on the PC."""
    import subprocess
    import tempfile
    from pathlib import Path
    import gspro_native_wind_ocr as wind
    bundle = wind._tesseract_bundle()
    ok, png = cv2.imencode(".png", picture)
    if bundle is None or not ok:
        return []
    engine, tessdata = bundle
    path = None
    try:
        with tempfile.NamedTemporaryFile(prefix="looper-muni-lie-", suffix=".png", delete=False) as output:
            path = output.name
            output.write(png.tobytes())
        # The TSV switch, not the "tsv" config file: the bundled reader ships without configs/
        # (8 Dec on the sim: every search came back empty).
        args = [str(engine), path, "stdout", "-l", "eng", "--psm", "11",
                "-c", "tessedit_create_txt=0", "-c", "tessedit_create_tsv=1"]
        if tessdata is not None:
            args.extend(["--tessdata-dir", str(tessdata)])
        done = subprocess.run(args, capture_output=True, text=True, check=False, timeout=8,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return _tsv_words(done.stdout) if done.returncode == 0 else []
    except (OSError, subprocess.TimeoutExpired):
        return []
    finally:
        if path is not None:
            Path(path).unlink(missing_ok=True)


# Muni runs up to three windows: its launcher, the game and a second data screen (Brian, 8 Dec). The
# game is the one with Muni's lie box or minimap on it; once found it is remembered while it's open.
_GAME_HWND: int | None = None
_GAME_SEARCHED_AT: float | None = None
GAME_SEARCH_EVERY_S = 30.0


def is_muni_launcher(window: dict) -> bool:
    """Muni's launcher (course directory, Play button) is a Muni process too; never the game
    (13 Dec: "Looper, flyover" brought the launcher to the front)."""
    return "launcher" in str(window.get("title") or "").lower() or "launcher" in str(window.get("processName") or "").lower()


def muni_windows() -> list[dict]:
    import gspro_native_discovery as native
    found = native.find_gspro_window("munigolf", all_windows=True)
    return [w for w in found.get("windows", []) if not w.get("minimized") and not is_muni_launcher(w)]


def muni_game_window_for_keys() -> dict:
    """Muni's game window, shaped as the hotkey sender expects (status connected), or not running."""
    window = muni_game_window()
    return {**window, "status": "connected"} if window else {"status": "waiting", "reason": "muni_not_running"}


def window_by_hwnd(hwnd: int | None) -> dict:
    match = next((w for w in muni_windows() if w.get("hwnd") == hwnd), None)
    return match or {"status": "waiting", "reason": "muni_window_gone"}


def capture_window(window: dict) -> np.ndarray | None:
    import gspro_window_capture as capture
    report = capture.probe_gspro_capture(window, keep_pixels=True)
    raw = report.get("_private_bgra")
    width, height = int(report.get("windowWidth") or 0), int(report.get("windowHeight") or 0)
    if report.get("status") != "captured" or not isinstance(raw, bytes) or len(raw) != width * height * 4:
        return None
    return np.frombuffer(raw, dtype=np.uint8).reshape(height, width, 4)[:, :, :3]


def looks_like_game(frame: np.ndarray, words: Words) -> bool:
    """Muni's game window: its lie box or its minimap's FRONT / PIN / BACK are on it."""
    import muni_aim
    return search_window(frame, words, lambda found: find_lie_labels(found) or muni_aim.find_footer(found)) is not None


def muni_game_window(words: Words | None = None) -> dict | None:
    """The game window among Muni's windows: the remembered one, the only one, or the first that
    shows the lie box or minimap. None when Muni has no window open."""
    global _GAME_HWND
    windows = muni_windows()
    if not windows:
        return None
    remembered = next((w for w in windows if w.get("hwnd") == _GAME_HWND), None)
    if remembered is not None or len(windows) == 1:
        return remembered or windows[0]
    # Looking means a word search of each window: at most every 30 s while none shows the game.
    global _GAME_SEARCHED_AT
    now = time.monotonic()
    if _GAME_SEARCHED_AT is not None and now - _GAME_SEARCHED_AT < GAME_SEARCH_EVERY_S:
        return windows[0]
    _GAME_SEARCHED_AT = now
    for window in windows:
        frame = capture_window(window)
        if frame is not None and looks_like_game(frame, words or _words):
            _GAME_HWND = window.get("hwnd")
            return window
    return windows[0]


LIE_MISS_EVERY_S = 30.0
LIE_MISS_KEEP = 6
_lie_miss_at: float | None = None


def lie_miss_crop(frame: np.ndarray, labels: Labels | None = None) -> np.ndarray:
    """The strip of Muni's window the lie box was looked for in: around where it was last read
    (or Muni's default spot). Muni's own panel only: lie name, two labels, two angles."""
    height, width = frame.shape[:2]
    x, y, h = (labels or LIE_BOX.labels.get((width, height)) or default_lie_labels(width, height))[0]
    x1, y1 = max(0, round(x - 3 * h)), max(0, round(y - 6 * h))
    x2, y2 = min(width, round(x + 24 * h)), min(height, round(y + 6 * h))
    return frame[y1:y2, x1:x2]


def save_lie_miss(frame: np.ndarray, folder: Any = None, clock: Callable[[], float] = time.monotonic) -> str | None:
    """When the lie box isn't read, keep that strip on this PC so the miss can be looked at
    (nothing is sent anywhere). At most one every 30 s; the newest six are kept."""
    global _lie_miss_at
    now = clock()
    if _lie_miss_at is not None and now - _lie_miss_at < LIE_MISS_EVERY_S:
        return None
    try:
        if folder is None:
            import gspro_native_wind_ocr
            folder = gspro_native_wind_ocr._diagnostics_dir()
        if folder is None:
            return None
        crop = lie_miss_crop(frame)
        if crop.size == 0:
            return None
        ok, encoded = cv2.imencode(".png", crop)
        if not ok:
            return None
        folder.mkdir(parents=True, exist_ok=True)
        name = time.strftime("muni-lie-%Y%m%d-%H%M%S.png")
        (folder / name).write_bytes(encoded.tobytes())
        _lie_miss_at = now
        for old in sorted(folder.glob("muni-lie-*.png"))[:-LIE_MISS_KEEP]:
            old.unlink(missing_ok=True)
        return name
    except Exception:
        return None


def read_muni_screen(*, wind: bool = True) -> dict[str, Any]:
    """Status: ok, not-running, or unavailable (minimized, covered by nothing readable, not Windows).
    tookMs: how long each step took on this PC (12 Dec: the lie reached the pick about 10 s late)."""
    import time
    started = time.monotonic()
    took: dict[str, int] = {}

    def lap(name: str, since: float) -> float:
        now = time.monotonic()
        took[name] = int(round((now - since) * 1000))
        return now

    window = muni_game_window()
    mark = lap("window", started)
    if window is None:
        return {"status": "not-running"}
    frame = capture_window(window)
    mark = lap("capture", mark)
    if frame is None:
        return {"status": "unavailable", "reason": "capture"}
    from concurrent.futures import ThreadPoolExecutor

    def green() -> dict[str, Any]:
        try:
            import muni_aim
            return muni_aim.green_yards(frame, _ocr, _words)
        except Exception as error:   # the lie and wind still go back
            return {"status": "not-read", "reason": str(error)[:120]}

    # Wind and the green's yards alongside the lie, not after it (13 Dec).
    with ThreadPoolExecutor(max_workers=2) as pool:
        wind_job = pool.submit(read_muni_wind, frame, _ocr) if wind else None
        green_job = pool.submit(green)
        out = {"status": "ok", "lie": read_muni_lie(frame, _ocr, _words, None)}
        mark = lap("lie", mark)
        if wind_job is not None:
            out["wind"] = wind_job.result()
        out["green"] = green_job.result()
        mark = lap("wind+green", mark)
    if out.get("lie", {}).get("status") != "READY":
        saved = save_lie_miss(frame)
        if saved:
            out["lie"] = {**out["lie"], "diagnosticFile": saved}
    took["total"] = int(round((time.monotonic() - started) * 1000))
    out["tookMs"] = took
    return out

