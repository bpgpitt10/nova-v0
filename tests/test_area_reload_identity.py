"""An area reload keeps the live course's id and every GSPro name it already matches."""
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "course_model"))
os.environ.setdefault("SUPABASE_SECRET_KEY", "")
import course_load_worker as worker  # noqa: E402

LIVE = {"slug": "greywolf-golf-course", "course_id": "greywolf-panorama-bc",
        "gspro_aliases": ["GreyWolf_gsp", "Greywolf", "Greywolf Golf Course", "greywolf_gsp"]}
REQUEST = {"id": "r1", "slug": "greywolf-golf-course", "course_name": "Greywolf Golf Course",
           "location": "Panorama, BC", "lat": 50.47, "lon": -116.24, "osm_type": "way", "osm_id": 1209552048,
           "gspro_course_key": "Greywolf_gsp", "report": {"reload": True}}


class AreaReloadIdentity(unittest.TestCase):
    def run_work(self, live_rows):
        jobs = []

        def fake_rest(method, path, body=None, key=None):
            if path.startswith("loaded_courses?"):
                return []
            if path.startswith("loaded_course_areas?"):
                return live_rows
            return None

        def fake_load_one(job, on_stage=None, **_):
            jobs.append(job)
            return {"ready": False, "stages": [{"stage": "find", "ok": False, "error": ["stop here"]}]}

        with patch.object(worker, "rest", fake_rest), \
                patch.object(worker, "published", lambda slug: False), \
                patch.object(worker.load_course, "load_one", fake_load_one):
            worker.work(dict(REQUEST), "k")
        return jobs[0]

    def test_keeps_course_id_and_merges_names(self):
        job = self.run_work([LIVE])
        self.assertEqual(job["mode"], "area")
        self.assertTrue(job["reload"])
        self.assertEqual(job["courseId"], "greywolf-panorama-bc")
        self.assertEqual(job["gsproAliases"][0], "Greywolf_gsp")
        for name in LIVE["gspro_aliases"]:
            self.assertIn(name, job["gsproAliases"])
        self.assertEqual(len(job["gsproAliases"]), len(set(job["gsproAliases"])))

    def test_not_an_area_course_is_unchanged(self):
        job = self.run_work([])
        self.assertNotIn("mode", job)
        self.assertNotIn("courseId", job)
        self.assertEqual(job["gsproAliases"], ["Greywolf_gsp"])


if __name__ == "__main__":
    unittest.main()
