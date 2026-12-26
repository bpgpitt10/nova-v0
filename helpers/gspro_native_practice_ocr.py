"""GSPro's practice screen (Training Drills / on-course practice): the pin's flag tag and the hole box.

In practice GSPro shows no player box (top left) and writes nothing to its files until a swing, so
the only places the yardage and the hole are on screen are:

- the tag floating over the pin in the 3D view: a white-bordered square, the yards in big digits on
  top ("50"), the pin's height under it ("^ 1' 3"; not read yet: the bundled OCR drops the foot mark);
- the box at the top right: "Hole 3   Par 5   474 yds".

A second tag with a COLOURED border (the player's ball colour) is the aim point, not the pin, and
often sits on top of part of the pin's tag. It is told apart by its border and never read as the pin.

Worked out on Brian's three 4K frames of 22 Dec 2026 (50 yd, 63 yd, and a tee shot with both tags).
"""
from __future__ import annotations

import re

import cv2
import numpy as np

import gspro_native_hud_ocr as hud
from open_golf_coach_helper import utc_now_iso

# GSPro's own flat panel colours (BGR), exact in a lossless capture.
TAG_TOP_BGR = (33, 20, 13)      # behind the yards
TAG_BOTTOM_BGR = (60, 36, 24)   # behind the pin height
HOLE_BOX_BGR = (73, 46, 34)     # behind "Hole 3   Par 5   474 yds"
COLOUR_SLACK = 10
# The tag's inside is a square about 9% of the window's height.
TAG_MIN_SIDE = 0.045
TAG_MAX_SIDE = 0.16
# The tag floats over the 3D view, between the data tiles at either side.
VIEW_X = (0.16, 0.845)
VIEW_Y = (0.05, 0.80)
# Top-right box, second line: "Hole 3   Par 5   474 yds".
HOLE_LINE = (0.845, 0.056, 0.995, 0.092)
_HOLE = re.compile(r"H\s*o\s*l\s*e\s*(\d{1,2})", re.I)
_PAR = re.compile(r"P\s*a\s*r\s*(\d)", re.I)
_HOLE_YDS = re.compile(r"(\d{2,3})\s*y\s*d", re.I)


def _near(frame: np.ndarray, bgr: tuple[int, int, int]) -> np.ndarray:
    diff = np.abs(frame.astype(np.int16) - np.array(bgr, np.int16))
    return diff.max(axis=2) <= COLOUR_SLACK


def _border_kind(strip: np.ndarray) -> str | None:
    """'white' (the pin's tag), 'colour' (the aim point's tag) or None, for a thin strip of border."""
    if strip.size == 0:
        return None
    pixels = strip.reshape(-1, 3).astype(np.int16)
    high, low = pixels.max(axis=1), pixels.min(axis=1)
    white = ((low >= 225) & (high - low <= 18)).mean()
    colour = ((high >= 150) & (high - low >= 90)).mean()
    if white >= 0.8:
        return "white"
    if colour >= 0.8:
        return "colour"
    return None


def _panels(mask: np.ndarray, height: int) -> list[tuple[int, int, int, int]]:
    """Solid pieces of one panel colour that could be half a tag: (x, y, w, h)."""
    count, _, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=4)
    found = []
    for label in range(1, count):
        x, y, w, h, area = (int(stats[label, k]) for k in (cv2.CC_STAT_LEFT, cv2.CC_STAT_TOP, cv2.CC_STAT_WIDTH,
                                                           cv2.CC_STAT_HEIGHT, cv2.CC_STAT_AREA))
        if TAG_MIN_SIDE * height / 2 <= h <= TAG_MAX_SIDE * height / 2 and 0.2 * h <= w <= 2.4 * h and area >= 0.4 * w * h:
            found.append((x, y, w, h))
    return found


def find_flag_tags(frame: np.ndarray) -> list[dict]:
    """Every flag tag in the 3D view: its inside box, where the yards end, and what its border says.

    A tag is a darker panel (the yards) with a lighter one of the same width right under it (the
    height). A tag another tag sits on keeps its full box as long as its top edge shows; when only a
    strip shows it comes back as a "sliver": too little to read, but it says the pin's tag is there.
    """
    height, width = frame.shape[:2]
    x0, x1 = int(width * VIEW_X[0]), int(width * VIEW_X[1])
    y0, y1 = int(height * VIEW_Y[0]), int(height * VIEW_Y[1])
    view = frame[y0:y1, x0:x1]
    uppers = _panels(_near(view, TAG_TOP_BGR), height)
    lowers = _panels(_near(view, TAG_BOTTOM_BGR), height)
    tags = []
    for ux, uy, uw, uh in uppers:
        under = [(lx, ly, lw, lh) for lx, ly, lw, lh in lowers
                 if abs(ly - (uy + uh)) <= max(3, uh // 20) and 0.7 * uh <= lh <= 1.3 * uh
                 and (abs(lx - ux) <= 3 or abs((lx + lw) - (ux + uw)) <= 3)]
        if not under:
            continue
        lx, ly, lw, lh = max(under, key=lambda panel: panel[2])
        x, y, w, h = ux, uy, uw, (ly + lh) - uy
        gx, gy = x0 + x, y0 + y
        edge = max(2, h // 50)   # well inside the border, which is at least h/32 thick
        gap = max(1, h // 100)
        # The left edge under the yards only: lower down another tag can sit over it.
        left = _border_kind(frame[gy + uh // 6:gy + uh - uh // 6, max(0, gx - gap - edge):max(0, gx - gap)])
        right = _border_kind(frame[gy + uh // 6:gy + uh - uh // 6, gx + w + gap:gx + w + gap + edge])
        above = _border_kind(frame[max(0, gy - gap - edge):max(0, gy - gap), gx + w // 6:gx + w - w // 6])
        kinds = [kind for kind in (above, left, right) if kind]
        if not kinds:
            continue
        sliver = w < 0.8 * h
        # A whole tag shows its own border above it. A strip shows it only on its open side.
        kind = above or ("white" if kinds.count("white") >= kinds.count("colour") else "colour")
        if sliver:
            kind = left if left and left != right else right if right and right != left else kind
        tags.append({"box": (gx, gy, w, h), "split": uh, "border": kind, "sliver": sliver})
    return tags


# GSPro's condensed digits, as 20 x 32 masks, cut from the flag tags in Brian's frames of 22 Dec 2026. Tesseract read "50" as 90, 20 and 660 on that face, so the
# tag's yards are matched against these instead: a digit counts only when it is clearly one of them.
GLYPH_W, GLYPH_H = 20, 32
GLYPH_MIN_SCORE = 0.86
GLYPH_MIN_LEAD = 0.05
_GLYPH_ROWS = {
    "0": (
        "......########......",
        "....#############...",
        "..################..",
        ".##################.",
        ".##################.",
        "########....#######.",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "########....#######.",
        ".##################.",
        ".##################.",
        "..################..",
        "...##############...",
        ".....#########......",
    ),
    "1": (
        "............########",
        ".........###########",
        "......##############",
        "..##################",
        "####################",
        "####################",
        "####################",
        "..##################",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
        ".........###########",
    ),
    "2": (
        "......########......",
        "....#############...",
        "...###############..",
        "..#################.",
        ".##################.",
        ".#######....########",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "............########",
        "............#######.",
        "............#######.",
        "...........#######..",
        "..........########..",
        "..........#######...",
        ".........########...",
        "........########....",
        ".......########.....",
        ".......#######......",
        "......#######.......",
        ".....########.......",
        "....########........",
        "...########.........",
        "..########..........",
        ".########...........",
        ".#######............",
        "###################.",
        "####################",
        "####################",
        "####################",
        "###################.",
    ),
    "3": (
        "......#######.......",
        "....############....",
        "..###############...",
        ".#################..",
        ".##################.",
        "########....#######.",
        "#######.....#######.",
        "#######......######.",
        "#######......######.",
        ".............######.",
        "............#######.",
        "............#######.",
        "..........########..",
        ".......###########..",
        ".......##########...",
        ".......#########....",
        ".......###########..",
        "........###########.",
        "............#######.",
        "............########",
        ".............#######",
        ".............#######",
        "######.......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "########....########",
        ".##################.",
        ".##################.",
        "..################..",
        "...#############....",
        ".....#########......",
    ),
    "4": (
        "..........#######...",
        "..........#######...",
        ".........#######....",
        "........########....",
        "........########....",
        "........########....",
        ".......#########....",
        "......##########....",
        "......##########....",
        ".....#####.#####....",
        ".....#####.#####....",
        ".....####..#####....",
        "....#####..#####....",
        "...#####...#####....",
        "...#####...#####....",
        "..#####....#####....",
        "..#####....#####....",
        ".######....#####....",
        ".#####.....#####....",
        "#####......#####....",
        "####################",
        "####################",
        "####################",
        "####################",
        "..........#######...",
        "...........#####....",
        "...........#####....",
        "...........#####....",
        "...........#####....",
        "...........#####....",
        "...........#####....",
        "...........#####....",
    ),
    "5": (
        "..################..",
        ".##################.",
        ".##################.",
        ".##################.",
        ".#################..",
        ".######.............",
        ".######.............",
        ".######.............",
        ".######.............",
        ".######.............",
        ".######.########....",
        ".################...",
        ".#################..",
        ".##################.",
        ".########..########.",
        ".######.....#######.",
        ".#####.......######.",
        ".............######.",
        ".............#######",
        ".............#######",
        ".............#######",
        ".............#######",
        "######.......#######",
        "#######......######.",
        "#######.....#######.",
        "#######.....#######.",
        "#######.....#######.",
        ".##################.",
        ".##################.",
        "..###############...",
        "...##############...",
        "......########......",
    ),
    "6": (
        "......#######.......",
        "...#############....",
        "..###############...",
        ".#################..",
        ".#################..",
        "########...########.",
        "#######.....#######.",
        "#######.....#######.",
        "#######......######.",
        "#######.............",
        "#######.............",
        "#######.............",
        "#######....###......",
        "#################...",
        "##################..",
        "###################.",
        "###################.",
        "########....#######.",
        "#######.....########",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......######.",
        "#######.....#######.",
        "########....#######.",
        ".##################.",
        ".#################..",
        "..###############...",
        "....############....",
        "......########......",
    ),
    "7": (
        "####################",
        "####################",
        "####################",
        "###################.",
        "##################..",
        "............#######.",
        "............#######.",
        "............######..",
        "...........#######..",
        "...........#######..",
        "..........########..",
        "..........#######...",
        "..........#######...",
        "..........######....",
        ".........#######....",
        ".........#######....",
        ".........#######....",
        "........########....",
        "........#######.....",
        "........#######.....",
        ".......#######......",
        ".......#######......",
        ".......#######......",
        "......########......",
        "......########......",
        "......#######.......",
        ".....########.......",
        ".....########.......",
        ".....#######........",
        "....########........",
        "....########........",
        "....#######.........",
    ),
    "8": (
        "......########......",
        "....############....",
        "...##############...",
        "..################..",
        ".#################..",
        ".#######....#######.",
        ".######.....#######.",
        ".######.....#######.",
        ".######.....#######.",
        ".######.....#######.",
        ".######.....#######.",
        ".#######....#######.",
        ".#################..",
        "..###############...",
        "...#############....",
        "...#############....",
        "..################..",
        ".########.########..",
        ".#######....#######.",
        "#######.....#######.",
        "#######......######.",
        "######.......######.",
        "######.......#######",
        "######.......#######",
        "#######......######.",
        "#######......######.",
        "#######.....#######.",
        ".##################.",
        ".#################..",
        "..###############...",
        "...#############....",
        "......########......",
    ),
    "9": (
        ".....##########.....",
        "....#############...",
        "..################..",
        ".##################.",
        ".##################.",
        "########....########",
        "########.....#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "#######......#######",
        "########.....#######",
        "########....########",
        "####################",
        ".###################",
        ".###################",
        "...#################",
        ".....#####...#######",
        ".............#######",
        ".............#######",
        ".............#######",
        ".#######.....#######",
        ".#######.....#######",
        ".#######.....#######",
        ".#######....########",
        ".##################.",
        "..#################.",
        "...###############..",
        "....#############...",
        "......#########.....",
    ),
}
GLYPHS = {digit: np.array([[c == "#" for c in row] for row in rows]) for digit, rows in _GLYPH_ROWS.items()}


def match_digit(mask: np.ndarray) -> str | None:
    """Which digit a glyph is, or None when it is not clearly one."""
    shape = cv2.resize(mask.astype(np.float32), (GLYPH_W, GLYPH_H), interpolation=cv2.INTER_AREA) > 0.5
    scores = sorted(((float((shape & glyph).sum()) / max(1.0, float((shape | glyph).sum())), digit)
                     for digit, glyph in GLYPHS.items()), reverse=True)
    best, second = scores[0], scores[1]
    if best[0] < GLYPH_MIN_SCORE or best[0] - second[0] < GLYPH_MIN_LEAD:
        return None
    return best[1]


def _covered_columns(tag: dict, others: list[dict], frame: np.ndarray | None = None) -> tuple[int, int] | None:
    """Columns of this tag's inside (from, to) that another tag sits on top of, or None."""
    x, y, w, h = tag["box"]
    spans = []
    for other in others:
        # The aim point's tag (coloured border) is drawn over the pin's (white), never under it.
        if other is tag or other["border"] != "colour" or tag["border"] != "white":
            continue
        ox, oy, ow, oh = other["box"]
        edge = oh // 26 + 2       # its border (7 px on a 221 px tag) and a hair more
        if frame is not None:
            # Measured, not guessed: the pin's number can run right up to the other tag's border.
            rows = frame[oy + oh // 4:oy + oh - oh // 4]

            def coloured(column: int) -> bool:
                if not 0 <= column < frame.shape[1]:
                    return False
                pixels = rows[:, column].astype(np.int16)
                return bool(((pixels.max(axis=1) - pixels.min(axis=1)) >= 90).mean() >= 0.6)
            edge = 0
            while edge < oh // 8 and coloured(ox - 1 - edge):
                edge += 1
            edge += 1             # the anti-aliased column outside it
        if oy - edge >= y + tag["split"] or oy + oh + edge <= y:
            continue              # not over the yards
        left, right = max(x, ox - edge), min(x + w, ox + ow + edge)
        if right > left:
            spans.append((left - x, right - x))
    if not spans:
        return None
    return min(a for a, _ in spans), max(b for _, b in spans)


def read_tag_yards(frame: np.ndarray, tag: dict, others: list[dict] | None = None) -> tuple[float | None, str]:
    """The big number on a tag, in yards, with what was read; or (None, why not)."""
    x, y, w, h = tag["box"]
    top, bottom = y + max(2, h // 40), y + tag["split"] - max(1, h // 80)
    section = frame[top:bottom, x:x + w]
    covered = _covered_columns(tag, others or [], frame)
    lum = 0.0722 * section[:, :, 0].astype(np.float32) + 0.7152 * section[:, :, 1] + 0.2126 * section[:, :, 2]
    # A small window draws small, soft digits: read them at the size the masks were cut at (4K).
    zoom = max(1.0, 100.0 / max(1, section.shape[0]))
    if zoom > 1.05:
        lum = cv2.resize(lum, None, fx=zoom, fy=zoom, interpolation=cv2.INTER_CUBIC)
        x, w = int(round(x * zoom)), int(round(w * zoom))
        if covered:
            covered = (int(covered[0] * zoom), int(covered[1] * zoom))
    else:
        zoom = 1.0
    ink = (lum > 140).astype(np.uint8)
    if covered:
        # Only the other tag's INSIDE is blanked (its own digits are in there). Its border is not
        # ink, and the pin's last digit can sit hard against it: blanking the border's columns too
        # shaved that digit (the 7 of "337" on the tee frame).
        other = next(o for o in (others or []) if o is not tag and o["border"] == "colour")
        ox, ow = int(round(other["box"][0] * zoom)), int(round(other["box"][2] * zoom))
        ink[:, max(0, ox - x):max(0, min(w, ox + ow - x))] = 0
    count, labels, stats, _ = cv2.connectedComponentsWithStats(ink, connectivity=8)
    rows = ink.shape[0]
    pieces = []
    for label in range(1, count):
        gx, gy, gw, gh, area = (int(stats[label, k]) for k in (cv2.CC_STAT_LEFT, cv2.CC_STAT_TOP, cv2.CC_STAT_WIDTH,
                                                               cv2.CC_STAT_HEIGHT, cv2.CC_STAT_AREA))
        if area < 6 or gw < 3 or gx <= 0 or gx + gw >= w:
            continue   # specks, and the hairline where the panel meets its border
        if gh >= 0.45 * rows:
            pieces.append((gx, gw, match_digit(labels[gy:gy + gh, gx:gx + gw] == label)))
        elif gh <= 0.3 * rows and gy + gh >= 0.6 * rows and gw <= 0.12 * w:
            pieces.append((gx, gw, "."))   # a decimal point, low in the line
        elif gh <= 0.45 * rows and gy + gh <= 0.6 * rows and gw <= 0.1 * w:
            pieces.append((gx, gw, "'"))   # a foot mark, high in the line: on the green it is 23' 1
        else:
            return None, "something on the tag that is not a digit"
    pieces.sort()
    if not pieces or any(piece[2] is None for piece in pieces):
        return None, "a digit on the tag was not clear"
    text = "".join(piece[2] for piece in pieces)
    feet = re.fullmatch(r"(\d{1,3})'(\d{1,2})?", text)
    if feet and int(feet.group(2) or 0) > 11:
        return None, f"read {text!r}, which is not feet and inches"
    if not feet and not re.fullmatch(r"\d{1,3}(\.\d)?", text):
        return None, f"read {text!r}, which is not a yardage"
    # The number is centred on the tag. If another tag covers part of this one, a hidden digit
    # would leave what is seen off-centre: then the number is wrong, and is not used.
    start, end = pieces[0][0], pieces[-1][0] + pieces[-1][1]
    if covered:
        # A whole hidden digit moves the middle by half a digit (7% of the tag); a digit cut in two
        # fails the match above. Where the number runs right up to the other tag, be stricter still.
        touching = (covered[0] > w / 2 and end >= covered[0] - 2) or (covered[1] < w / 2 and start <= covered[1] + 2)
        if abs((start + end) / 2.0 - w / 2.0) > (0.02 if touching else 0.035) * w:
            return None, "part of the number is hidden behind the other tag"
    # On the green GSPro gives feet and inches; everywhere else, yards.
    value = round((int(feet.group(1)) + int(feet.group(2) or 0) / 12.0) / 3.0, 2) if feet else float(text)
    return (value, text) if 0 < value <= 800 else (None, f"read {text!r}, out of range")


def read_hole_box(frame: np.ndarray) -> dict:
    height, width = frame.shape[:2]
    x1, y1, x2, y2 = HOLE_LINE
    roi = frame[int(height * y1):int(height * y2), int(width * x1):int(width * x2)]
    empty = {"holeNumber": None, "par": None, "holeYds": None}
    # Only a line of text on GSPro's panel colour is the hole box; sky or a course is not.
    if roi.size == 0 or _near(roi, HOLE_BOX_BGR).mean() < 0.55:
        return empty
    votes: dict[tuple, int] = {}
    for size in (48, 64, 80):
        result = hud._ocr_crop(roi, size, dark_text=False, psm=7, whitelist="HoleParyds0123456789 ")
        text = result.get("rawText") or "" if result.get("status") == "ok" else ""
        hole, par, yds = _HOLE.search(text), _PAR.search(text), _HOLE_YDS.search(text)
        if hole and 1 <= int(hole.group(1)) <= 18:
            key = (int(hole.group(1)), int(par.group(1)) if par and 3 <= int(par.group(1)) <= 6 else None,
                   int(yds.group(1)) if yds else None)
            votes[key] = votes.get(key, 0) + 1
    if not votes:
        return empty
    holes: dict[int, int] = {}
    for (hole_number, _, _), n in votes.items():
        holes[hole_number] = holes.get(hole_number, 0) + n
    hole_number, seen = max(holes.items(), key=lambda kv: kv[1])
    if seen < 2:
        return empty
    best = max((key for key in votes if key[0] == hole_number), key=lambda key: votes[key])
    return {"holeNumber": hole_number, "par": best[1], "holeYds": best[2]}


# When the aim tag sits right on top of the pin's tag, the pin's number can't be seen. The aim
# tag's number is the pin's only if the aim point IS the pin: the two tags hang the same distance
# above their points, so they must be level with each other (a point nearer or farther sits lower or
# higher on screen) and close side to side. Level tells little at long range, so not past 170 yd.
AIM_OVER_PIN_MAX_YDS = 170
AIM_OVER_PIN_LEVEL = 2.0 / 2160    # of the window's height
AIM_OVER_PIN_SIDE = 0.5            # of a tag's width


def read_practice_from_capture(report: dict) -> dict:
    """The pin's yardage and the hole, off GSPro's practice screen. READY only with a yardage."""
    frame = hud._frame(report)
    if frame is None:
        return {"status": "UNAVAILABLE", "distanceToPinYds": None, "distanceFrom": None, "elevationFt": None,
                "holeNumber": None, "par": None, "holeYds": None, "observedAt": utc_now_iso(),
                "note": "GSPro window capture unavailable."}
    hole = read_hole_box(frame)
    tags = find_flag_tags(frame)
    pins = [tag for tag in tags if tag["border"] == "white" and not tag["sliver"]]
    hidden = [tag for tag in tags if tag["border"] == "white" and tag["sliver"]]
    aims = [tag for tag in tags if tag["border"] == "colour" and not tag["sliver"]]
    yards, source, height_ft, raw, note = None, None, None, None, "No flag tag on GSPro's screen."
    if len(pins) == 1:
        yards, raw = read_tag_yards(frame, pins[0], tags)
        if yards is not None:
            source, note = "pin-tag", "Pin's flag tag: yards to the pin."
        else:
            note = f"Pin's flag tag not read: {raw}."
    elif len(pins) > 1:
        note = "More than one white flag tag: not read."
    elif len(hidden) == 1 and len(aims) == 1:
        (px, py, pw, ph), (ax, ay, aw, ah) = hidden[0]["box"], aims[0]["box"]
        level = abs(py - ay) <= max(1.0, AIM_OVER_PIN_LEVEL * frame.shape[0])
        beside = abs(px - ax) <= AIM_OVER_PIN_SIDE * aw
        aim_yards, raw = read_tag_yards(frame, aims[0], [])
        if aim_yards is None:
            note = f"The aim tag covers the pin's tag, and the aim tag was not read: {raw}."
        elif not (level and beside) or aim_yards > AIM_OVER_PIN_MAX_YDS:
            note = "The aim tag covers the pin's tag, and the aim point is not at the pin: not read."
        else:
            yards, source = aim_yards, "aim-tag-on-pin"
            note = "The aim tag covers the pin's tag and sits level with it: the aim point is at the pin."
    elif hidden or aims:
        note = "The pin's flag tag is covered: not read."
    in_feet = yards is not None and raw is not None and "'" in raw
    return {"status": "READY" if yards is not None else "UNKNOWN",
            "distanceToPinYds": yards, "distanceUnit": "feet" if in_feet else "yards" if yards is not None else None,
            "distanceFrom": source, "elevationFt": height_ft,
            "holeNumber": hole["holeNumber"], "par": hole["par"], "holeYds": hole["holeYds"],
            "flagTags": len(tags), "observedAt": utc_now_iso(), "rawText": raw, "note": note}


__all__ = ["find_flag_tags", "match_digit", "read_hole_box", "read_practice_from_capture", "read_tag_yards"]
