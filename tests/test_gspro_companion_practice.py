"""GSPro's practice screen: the pin's flag tag (yards, or feet on the green) and the hole box.

Every fixture is cut from a full-screen GSPro frame Brian sent from his sim on 22 Dec 2026 and is put
back where it was in a frame of the same size, so the reader finds it the way it would on a sim.
"""
from pathlib import Path
import sys
import unittest

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "helpers"))
import gspro_native_practice_ocr as practice  # noqa: E402

FIXTURES = Path(__file__).resolve().parent / "fixtures"
# name: frame size, where the tag crop was, where the hole-box crop was
FRAMES = {
    "50yd": ((3822, 2150), (2321, 472), (3229, 120)),
    "63yd": ((3766, 2156), (2266, 489), (3182, 120)),
    "94yd": ((3820, 2154), (2315, 458), (3227, 120)),
    "aim_on_pin_143yd": ((3754, 2146), (2194, 443), (3172, 120)),
    "chip_17yd": ((3826, 2150), (2340, 558), (3232, 120)),
    "putt_23ft1": ((3820, 2152), (2321, 307), (3227, 120)),
    "tee_337yd_aim_208yd": ((3824, 2160), (2144, 461), (3231, 120)),
}
SKY = (235, 200, 160)


def frame_of(name: str) -> np.ndarray:
    (width, height), tag_at, hole_at = FRAMES[name]
    frame = np.full((height, width, 3), SKY, np.uint8)
    for kind, (x, y) in (("tag", tag_at), ("hole", hole_at)):
        crop = cv2.imread(str(FIXTURES / f"gspro_practice_{kind}_{name}.png"))
        frame[y:y + crop.shape[0], x:x + crop.shape[1]] = crop
    return frame


def report_of(frame: np.ndarray) -> dict:
    height, width = frame.shape[:2]
    return {"status": "captured", "quality": {"nonblank": True}, "windowWidth": width, "windowHeight": height,
            "_private_bgra": cv2.cvtColor(frame, cv2.COLOR_BGR2BGRA).tobytes()}


def read(name: str) -> dict:
    return practice.read_practice_from_capture(report_of(frame_of(name)))


class PracticeScreenTests(unittest.TestCase):
    def test_yards_off_the_pins_tag(self):
        for name, yards in (("50yd", 50.0), ("63yd", 63.0), ("94yd", 94.0), ("chip_17yd", 17.0)):
            result = read(name)
            self.assertEqual((result["status"], result["distanceToPinYds"], result["distanceUnit"], result["distanceFrom"]),
                             ("READY", yards, "yards", "pin-tag"), name)

    def test_on_the_green_the_tag_is_feet_and_inches(self):
        result = read("putt_23ft1")
        self.assertEqual(result["status"], "READY")
        self.assertEqual(result["distanceUnit"], "feet")
        self.assertAlmostEqual(result["distanceToPinYds"], (23 + 1 / 12) / 3, places=2)

    def test_the_hole_box(self):
        for name, hole in (("50yd", (3, 5, 474)), ("94yd", (11, 5, 529)), ("tee_337yd_aim_208yd", (4, 4, 338))):
            result = read(name)
            self.assertEqual((result["holeNumber"], result["par"], result["holeYds"]), hole, name)

    def test_the_aim_tag_is_never_read_as_the_pin(self):
        # Tee shot: the pin's white tag (337) with the player's red aim tag (208) over its right side.
        frame = frame_of("tee_337yd_aim_208yd")
        tags = practice.find_flag_tags(frame)
        self.assertEqual(sorted(tag["border"] for tag in tags), ["colour", "white"])
        result = practice.read_practice_from_capture(report_of(frame))
        self.assertEqual((result["distanceToPinYds"], result["distanceFrom"]), (337.0, "pin-tag"))

    def test_a_digit_hidden_behind_the_aim_tag_gives_no_number(self):
        # The same frame with the aim tag slid 45 px further over the pin's tag: the 7 is covered,
        # and what shows ("33") is a believable, wrong yardage. It must not be used.
        frame = frame_of("tee_337yd_aim_208yd")
        tags = practice.find_flag_tags(frame)
        ax, ay, aw, ah = next(tag["box"] for tag in tags if tag["border"] == "colour")
        pad = 14
        aim = frame[ay - pad:ay + ah + pad, ax - pad:ax + aw + pad].copy()
        frame[ay - pad:ay + ah + pad, ax - pad:ax + aw + pad + 60] = SKY
        frame[ay - pad:ay + ah + pad, ax - pad - 45:ax + aw + pad - 45] = aim
        result = practice.read_practice_from_capture(report_of(frame))
        self.assertEqual(result["status"], "UNKNOWN", result)
        self.assertIsNone(result["distanceToPinYds"])

    def test_aim_tag_on_top_of_the_pins_tag(self):
        # Only a strip of the pin's tag shows. The aim tag's number is the pin's because the two
        # tags are level with each other: the aim point is at the pin.
        result = read("aim_on_pin_143yd")
        self.assertEqual((result["status"], result["distanceToPinYds"], result["distanceFrom"]),
                         ("READY", 143.0, "aim-tag-on-pin"))

    def test_aim_tag_over_the_pin_but_not_level_is_not_the_pin(self):
        # The same picture with the strip of the pin's tag moved up 8 px: the aim point is nearer or
        # farther than the pin, so its number says nothing about the pin.
        frame = frame_of("aim_on_pin_143yd")
        tags = practice.find_flag_tags(frame)
        sx, sy, sw, sh = next(tag["box"] for tag in tags if tag["sliver"])
        pad = 14
        strip = frame[sy - pad:sy + sh + pad, sx - pad:sx + sw].copy()
        frame[sy - pad:sy + sh + pad, sx - pad:sx + sw] = SKY
        frame[sy - pad - 8:sy + sh + pad - 8, sx - pad:sx + sw] = strip
        result = practice.read_practice_from_capture(report_of(frame))
        self.assertEqual(result["status"], "UNKNOWN", result)

    def test_nothing_on_a_frame_with_no_tag(self):
        frame = np.full((2160, 3840, 3), SKY, np.uint8)
        result = practice.read_practice_from_capture(report_of(frame))
        self.assertEqual(result["status"], "UNKNOWN")
        self.assertIsNone(result["distanceToPinYds"])
        self.assertIsNone(result["holeNumber"])
        # A round's player box (no practice tag anywhere) reads as nothing too.
        band = cv2.imread(str(FIXTURES / "gspro4_player_box_368yd.png"))
        frame[0:band.shape[0], 0:band.shape[1]] = band
        self.assertEqual(practice.read_practice_from_capture(report_of(frame))["status"], "UNKNOWN")

    def test_a_smaller_window_reads_the_same_or_nothing(self):
        # Half size (about 1080p). Never a different number.
        for name, yards in (("50yd", 50.0), ("94yd", 94.0), ("tee_337yd_aim_208yd", 337.0)):
            small = cv2.resize(frame_of(name), None, fx=0.5, fy=0.5, interpolation=cv2.INTER_AREA)
            result = practice.read_practice_from_capture(report_of(small))
            self.assertIn(result["distanceToPinYds"], (yards, None), name)

    def test_digits_are_told_apart_with_room_to_spare(self):
        digits = list(practice.GLYPHS)
        self.assertEqual(sorted(digits), list("0123456789"))
        for digit in digits:
            self.assertEqual(practice.match_digit(practice.GLYPHS[digit]), digit)
        closest = max(float((practice.GLYPHS[a] & practice.GLYPHS[b]).sum()) / float((practice.GLYPHS[a] | practice.GLYPHS[b]).sum())
                      for a in digits for b in digits if a != b)
        self.assertLess(closest, practice.GLYPH_MIN_SCORE, "two different digits must not both pass")

    def test_no_picture_or_path_in_what_is_sent(self):
        result = read("50yd")
        for value in result.values():
            self.assertNotIsInstance(value, (bytes, np.ndarray))
        self.assertNotIn("\\", str(result))


if __name__ == "__main__":
    unittest.main()
