"""EXPERIMENTAL Muni Golf: what only Muni's screen shows (read-only).

Muni doesn't save the slope under the ball or the wind for each shot, but shows both: the lie
panel at the bottom left (lie, sidehill, slope, the speed and spin the lie keeps) and the wind
chip at the top middle. One capture of Muni's own window, two small crops, read locally. Nothing
is clicked, focused or written; the picture never leaves the PC.

Measured on Brian's three screenshots of 29 Nov (3830x2160, Jefferson District). Positions are
fractions of the window, so other sizes scale. Only one of the three had a slope that wasn't
zero ("1.7° Right", "1.1° Up"): "Left" and "Down" are what the other side is expected to say.
"""
from __future__ import annotations

import re
from typing import Any, Callable

import cv2
import numpy as np

# x1, y1, x2, y2 as fractions of Muni's window.
LIE_PANEL = (0.0, 0.725, 0.135, 0.855)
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


# Each field is read on its own line: x1, y1, x2, y2 as fractions of its panel.
LIE_FIELDS = {"name": (0.04, 0.14, 0.96, 0.36), "sidehill": (0.05, 0.55, 0.49, 0.76), "slope": (0.51, 0.55, 0.95, 0.76)}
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
    return cv2.threshold(big, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)[1]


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


def _read_number(ink: np.ndarray, ocr: Ocr) -> str | None:
    """A number with its decimal point ("1.7"), read at three sizes; two must agree."""
    reads = []
    for height in READ_HEIGHTS_PX:
        png = _page(ink, height)
        text = re.sub(r"[^0-9.]", "", ocr(png, "0123456789.")) if png else ""
        reads.append(text.strip("."))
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
    return _agreed(reads)


def _read_text(ink: np.ndarray, ocr: Ocr) -> str:
    png = _page(ink, 96)
    return ocr(png, "").strip() if png else ""


def _read_degrees(grey: np.ndarray | None, ocr: Ocr) -> str:
    if grey is None:
        return ""
    parts = split_number_and_word(_ink(grey, values_only=False))
    if parts is None:
        return ""
    number = _read_number(parts[0], ocr)
    # Muni always shows the tenth ("0.0°"): a number without its point lost it in the reading (1.7 -> 17).
    return f"{number}° {_read_text(parts[1], ocr)}" if number and re.fullmatch(r"\d{1,2}\.\d", number) else ""


def read_muni_lie(frame: np.ndarray, ocr: Ocr) -> dict[str, Any]:
    grey = {name: field(frame, LIE_PANEL, inner) for name, inner in LIE_FIELDS.items()}
    name = _read_text(_ink(grey["name"], values_only=False), ocr) if grey["name"] is not None else ""
    # The speed and spin the lie keeps are on the panel too, but Muni saves those with the round.
    return parse_lie_panel(f"{name} | {_read_degrees(grey['sidehill'], ocr)} | {_read_degrees(grey['slope'], ocr)}")


def read_muni_wind(frame: np.ndarray, ocr: Ocr) -> dict[str, Any]:
    speed = field(frame, WIND_CHIP, WIND_FIELDS["speed"])
    cardinal = field(frame, WIND_CHIP, WIND_FIELDS["cardinal"])
    number = _read_whole_number(_ink(speed, values_only=True), ocr) if speed is not None else None
    letters = _read_text(_ink(cardinal, values_only=False), ocr) if cardinal is not None else ""
    return parse_wind_chip(f"{number} mph | {letters}" if number and number.isdigit() else "")


def read_muni_frame(frame: np.ndarray, ocr: Ocr, *, wind: bool = True) -> dict[str, Any]:
    """frame: Muni's window, BGR. ocr: PNG bytes of one line -> text ('' when it can't read)."""
    out: dict[str, Any] = {"lie": read_muni_lie(frame, ocr)}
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


def read_muni_screen(*, wind: bool = True) -> dict[str, Any]:
    """Status: ok, not-running, or unavailable (minimized, covered by nothing readable, not Windows)."""
    import gspro_native_discovery as native
    import gspro_window_capture as capture
    window = native.find_gspro_window("munigolf")
    if window.get("status") != "connected":
        return {"status": "not-running"}
    report = capture.probe_gspro_capture(window, keep_pixels=True)
    raw = report.get("_private_bgra")
    width, height = int(report.get("windowWidth") or 0), int(report.get("windowHeight") or 0)
    if report.get("status") != "captured" or not isinstance(raw, bytes) or len(raw) != width * height * 4:
        return {"status": "unavailable", "reason": str(report.get("reason") or report.get("status"))}
    frame = np.frombuffer(raw, dtype=np.uint8).reshape(height, width, 4)[:, :, :3]
    return {"status": "ok", **read_muni_frame(frame, _ocr, wind=wind)}
