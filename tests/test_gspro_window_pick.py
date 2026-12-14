"""Which window is the game when more than one GSPro-named program is open (14 Dec 2026)."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "helpers"))
import gspro_native_discovery as native  # noqa: E402


def window(name: str, pid: int, width: int = 1920, height: int = 1080, minimized: bool = False) -> dict:
    return {"pid": pid, "hwnd": pid * 10, "processName": name, "title": name, "minimized": minimized,
            "bounds": {"left": 0, "top": 0, "width": width, "height": height}, "priority": 3}


class PickGameWindowTests(unittest.TestCase):
    def test_no_window(self):
        self.assertEqual(native.pick_game_window([])["reason"], "gspro_window_not_found")

    def test_one_window(self):
        picked = native.pick_game_window([window("gspro.exe", 1)])
        self.assertEqual((picked["status"], picked["pid"]), ("connected", 1))
        self.assertNotIn("priority", picked)

    def test_a_connector_named_for_gspro_does_not_hide_the_game(self):
        # Before: two GSPro-named programs meant "ambiguous", and no wind, lie or Auto Aim.
        picked = native.pick_game_window([window("gsproconnect.exe", 7, 900, 600), window("gspro.exe", 3)])
        self.assertEqual((picked["status"], picked["pid"]), ("connected", 3))
        # Even when the connector's window is the bigger one.
        picked = native.pick_game_window([window("gspro-lm-link.exe", 7, 3840, 2160), window("gspro.exe", 3, 1280, 720)])
        self.assertEqual(picked["pid"], 3)

    def test_still_ambiguous_when_the_name_does_not_settle_it(self):
        for pair in ([window("gspro.exe", 1), window("gspro.exe", 2)], [window("gsproa.exe", 1), window("gsprob.exe", 2)]):
            picked = native.pick_game_window(pair)
            self.assertEqual((picked["status"], picked["processCount"]), ("ambiguous", 2))

    def test_muni_takes_the_biggest_unminimized_window(self):
        picked = native.pick_game_window([window("munigolf.exe", 1, 800, 600), window("munigolf-launcher.exe", 2, 1920, 1080, minimized=True),
                                          window("munigolf-game.exe", 3, 1600, 900)], "munigolf", prefer_largest=True)
        self.assertEqual(picked["pid"], 3)


class CaptureSizeTests(unittest.TestCase):
    def test_a_window_maximized_on_a_4k_display_is_not_refused_for_its_size(self):
        import gspro_window_capture as capture
        import gspro_minimap_pipeline as pipeline
        maximized_4k = 3856 * 2176  # 3840 x 2160 plus the invisible borders of a maximized window
        self.assertLessEqual(maximized_4k, capture.MAX_CAPTURE_PIXELS)
        self.assertLessEqual(maximized_4k, pipeline.MAX_FRAME_PIXELS)
        too_big = capture.probe_gspro_capture({"status": "connected", "minimized": False, "hwnd": 1,
                                               "bounds": {"width": 7680, "height": 4320}})
        # (off Windows the probe stops earlier, at "windows_only")
        self.assertIn(too_big["reason"], ("invalid_window_dimensions", "windows_only"))


if __name__ == "__main__":
    unittest.main()
