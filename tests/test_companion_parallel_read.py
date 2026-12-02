"""The companion's minimap, wind, distance box and lie reads run side by side (2 Dec 2026)."""
import sys
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "helpers"))

import gspro_live_observations as observations  # noqa: E402


class ParallelReadTest(unittest.TestCase):
    def test_side_by_side_takes_the_slowest_not_the_sum(self):
        def slow(name, seconds):
            def job():
                time.sleep(seconds)
                return {"status": "READY", "name": name}
            return job

        jobs = {"minimap": slow("minimap", 0.30), "wind": slow("wind", 0.25), "hud": slow("hud", 0.20), "lie": slow("lie", 0.30)}
        started = time.perf_counter()
        read, ms = observations._run_reads(jobs)
        together = time.perf_counter() - started
        self.assertLess(together, 0.65, "four reads of up to 0.3 s each, side by side")
        self.assertEqual({name: value["name"] for name, value in read.items()}, {name: name for name in jobs})
        # Each read still reports its own time.
        self.assertGreaterEqual(ms["wind"], 240)
        self.assertLess(ms["hud"], 290)

        started = time.perf_counter()
        observations._run_reads(jobs, side_by_side=False)
        self.assertGreater(time.perf_counter() - started, 1.0, "in a row: the sum")

    def test_one_reader_failing_leaves_the_others(self):
        frame = {"status": "captured"}
        with mock.patch.object(observations.wind_ocr, "read_wind_from_capture", side_effect=RuntimeError("boom")), \
                mock.patch.object(observations.lie_ocr, "read_lie_from_capture", return_value={"status": "READY", "upDownDegrees": 2.0, "ocrRawText": "x", "capture": {}}), \
                mock.patch.object(observations.hud_ocr, "read_hud_from_capture", return_value={"status": "READY", "distanceYds": 150}):
            read, ms = observations._run_reads({
                "wind": lambda: observations._read_wind(frame),
                "hud": lambda: observations._read_hud(frame),
                "lie": lambda: observations._read_lie(frame),
            })
        self.assertEqual(read["wind"]["status"], "UNAVAILABLE")
        self.assertEqual(read["wind"]["note"], "RuntimeError")
        self.assertEqual(read["lie"], {"status": "READY", "upDownDegrees": 2.0}, "raw text and capture details are not passed on")
        self.assertEqual(read["hud"]["distanceYds"], 150)
        self.assertEqual(set(ms), {"wind", "hud", "lie"})

    def test_whole_read_keeps_its_shape(self):
        window = {"status": "connected", "imagePath": None}
        frame = {"status": "captured", "windowWidth": 4, "windowHeight": 4, "_private_bgra": bytes(64)}
        with mock.patch.object(observations.native, "find_gspro_window", return_value=window), \
                mock.patch.object(observations.native, "discover_gspro_data_directory", return_value={"status": "unavailable"}), \
                mock.patch.object(observations.native, "public_gspro_window_status", return_value={"status": "connected"}), \
                mock.patch.object(observations.native, "public_data_folder_status", return_value={"status": "unavailable"}), \
                mock.patch.object(observations, "read_structured_state", return_value={"status": "unavailable"}), \
                mock.patch.object(observations.capture, "probe_gspro_capture", return_value=frame), \
                mock.patch.object(observations, "_image_observation", return_value={"status": "captured", "timingMs": {"markerDetection": 5}}), \
                mock.patch.object(observations.wind_ocr, "read_wind_from_capture", return_value={"status": "READY", "speedMph": 7, "directionDegrees": 90}), \
                mock.patch.object(observations.lie_ocr, "read_lie_from_capture", return_value={"status": "READY", "upDownDegrees": 1.0}), \
                mock.patch.object(observations.hud_ocr, "read_hud_from_capture", return_value={"status": "READY"}):
            result = observations.collect_observations()
        self.assertEqual(result["ocr"]["wind"]["speedMph"], 7)
        self.assertEqual(result["ocr"]["lie"]["upDownDegrees"], 1.0)
        self.assertEqual(result["ocr"]["hud"]["status"], "READY")
        self.assertEqual(result["minimap"]["status"], "captured")
        timing = result["timingMs"]
        for key in ("nativeCapture", "minimapTotal", "windOcr", "lieOcr", "hudOcr", "reads", "total"):
            self.assertIn(key, timing)
        self.assertTrue(timing["sideBySide"])
        self.assertNotIn("_private_bgra", str(result), "the frame never leaves the request")

    def test_gspro_closed_reads_nothing_but_the_minimap_report(self):
        window = {"status": "not-running"}
        with mock.patch.object(observations.native, "find_gspro_window", return_value=window), \
                mock.patch.object(observations.native, "discover_gspro_data_directory", return_value={"status": "unavailable"}), \
                mock.patch.object(observations.native, "public_gspro_window_status", return_value={"status": "not-running"}), \
                mock.patch.object(observations.native, "public_data_folder_status", return_value={"status": "unavailable"}), \
                mock.patch.object(observations, "read_structured_state", return_value={"status": "unavailable"}), \
                mock.patch.object(observations.capture, "probe_gspro_capture", return_value={"status": "unavailable"}), \
                mock.patch.object(observations.wind_ocr, "read_wind_from_capture") as wind:
            result = observations.collect_observations()
        wind.assert_not_called()
        self.assertEqual(result["ocr"]["wind"]["status"], "UNAVAILABLE")
        self.assertFalse(result["timingMs"]["sideBySide"])


if __name__ == "__main__":
    unittest.main()
