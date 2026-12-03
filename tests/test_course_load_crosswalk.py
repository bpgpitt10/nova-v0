"""A successful load writes the outline it found back to the crosswalk, so bad coordinates bite once."""
import os
import sys
import unittest
import urllib.parse
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "course_model"))
os.environ.setdefault("SUPABASE_SECRET_KEY", "")
import course_load_worker as worker  # noqa: E402

REPORT = {"osmCourse": {"type": "relation", "id": 15701177, "name": "Dunes West Golf Club", "areaHa": 84.2},
          "center": {"lat": 32.9123, "lon": -79.8301}}


class CrosswalkTests(unittest.TestCase):
    def test_update_from_a_load(self):
        body = worker.crosswalk_update(REPORT)
        self.assertEqual((body["osm_type"], body["osm_id"], body["lat"], body["lon"]), ("relation", 15701177, 32.9123, -79.8301))
        self.assertEqual((body["status"], body["verified"], body["distance_m"]), ("matched", True, 0))

    def test_nothing_without_an_outline(self):
        self.assertIsNone(worker.crosswalk_update({}))
        self.assertIsNone(worker.crosswalk_update({"osmCourse": {"type": "node", "id": 1}, "center": {"lat": 1, "lon": 2}}))

    def test_patch_targets_the_gspro_key(self):
        calls = []
        with patch.object(worker, "rest", lambda method, path, body=None, key=None: calls.append((method, path, body)) or [{}]):
            worker.record_in_crosswalk({"gspro_course_key": "duneswest_gsp"}, REPORT, "k")
        method, path, body = calls[0]
        self.assertEqual(method, "PATCH")
        self.assertEqual(urllib.parse.unquote(path), 'course_crosswalk?gspro_keys=cs.{"duneswest_gsp"}')
        self.assertEqual(body["osm_id"], 15701177)

    def test_no_key_no_write_and_errors_never_fail_the_load(self):
        with patch.object(worker, "rest", side_effect=AssertionError("should not be called")):
            worker.record_in_crosswalk({"gspro_course_key": None}, REPORT, "k")
        with patch.object(worker, "rest", side_effect=RuntimeError("network")):
            worker.record_in_crosswalk({"gspro_course_key": "x_gsp"}, REPORT, "k")  # prints, doesn't raise



WILDWOOD = {"name": "Wildwood Green", "gspro_keys": ["WildwoodGreen_GSP"], "gspro_folder": "WildwoodGreen_GSP"}
STREAMSONG = [{"name": "Streamsong Red", "gspro_keys": ["streamsong_gsp"], "gspro_folder": "streamsong_gsp"},
              {"name": "Streamsong Blue", "gspro_keys": ["streamsongblue_gsp"], "gspro_folder": "streamsongblue_gsp"}]
NAME_SEARCH = {"id": "r1", "course_name": "Wildwood Green Golf Club", "osm_type": "way", "osm_id": 189279367,
               "gspro_course_key": None}


class NameSearchLinkTests(unittest.TestCase):
    """A course loaded by name search gets its GSPro key from the crosswalk row on the same outline
    (27 Nov: Wildwood Green, Bellerive and Rich Harvest Farms loaded with no GSPro key)."""

    def lookup(self, rows, request=NAME_SEARCH, name="Wildwood Green Golf Club"):
        calls = []
        def fake_rest(method, path, body=None, key=None):
            calls.append((method, urllib.parse.unquote(path)))
            return rows
        with patch.object(worker, "rest", fake_rest):
            keys = worker.crosswalk_keys_for_outline(request, name, "k")
        return keys, calls

    def test_wildwood_one_matched_row_names_agree(self):
        keys, calls = self.lookup([WILDWOOD])
        self.assertEqual(keys, ["WildwoodGreen_GSP"])
        method, path = calls[0]
        self.assertEqual(method, "GET")
        self.assertIn("status=eq.matched", path)
        self.assertIn("osm_type=eq.way", path)
        self.assertIn("osm_id=eq.189279367", path)

    def test_streamsong_two_rows_on_one_outline(self):
        request = {**NAME_SEARCH, "course_name": "Streamsong Blue", "osm_id": 1}
        self.assertEqual(self.lookup(STREAMSONG, request, "Streamsong Blue")[0], ["streamsongblue_gsp"])
        self.assertEqual(self.lookup(STREAMSONG, request, "Streamsong Red")[0], ["streamsong_gsp"])
        # The resort's own name picks neither.
        self.assertEqual(self.lookup(STREAMSONG, request, "Streamsong Resort")[0], [])

    def test_shared_outline_needs_the_exact_name(self):
        # "Links" is a filler word, so the Links Course "contains" the Lake Course: not enough on a shared outline.
        rtj = [{"name": "RTJ Grand National (Lake Course)", "gspro_keys": ["RTJ_GrandNational_Lake"]},
               {"name": "RTJ Grand National (Links Course)", "gspro_keys": ["RTJ_GrandNational_Links"]},
               {"name": "RTJ Grand National (Short Course)", "gspro_keys": ["RTJ_GrandNational_Short"]}]
        self.assertEqual(worker.crosswalk_keys_for_name(rtj, "RTJ Grand National (Lake Course)"), ["RTJ_GrandNational_Lake"])
        oakland = [{"name": "Oakland Hills - South Course", "gspro_keys": ["OaklandHills-South_gsp"]},
                   {"name": "Oakland Hills - North Course", "gspro_keys": ["OaklandHills-North_gsp"]}]
        self.assertEqual(worker.crosswalk_keys_for_name(oakland, "Oakland Hills South Course"), ["OaklandHills-South_gsp"])

    def test_two_versions_of_the_same_course_both_link(self):
        # Oak Quarry: two GSPro versions of one course on one outline, both named for it.
        oak = [{"name": "Oak Quarry Golf Club", "gspro_keys": ["oak_quarry_gsp"]},
               {"name": "Oak Quarry", "gspro_keys": ["oakquarry_gsp"]}]
        self.assertEqual(worker.crosswalk_keys_for_name(oak, "Oak Quarry"), ["oak_quarry_gsp", "oakquarry_gsp"])

    def test_a_wrong_crosswalk_row_is_not_linked(self):
        # TPC Twin Cities' outline carries a crosswalk row for Northern Twin Cities: names disagree.
        row = {"name": "Northern Twin Cities Golf Course", "gspro_keys": ["northtwincities_gsp"]}
        self.assertEqual(worker.crosswalk_keys_for_name([row], "TPC Twin Cities"), [])

    def test_no_crosswalk_row_no_outline_or_lookup_failure(self):
        self.assertEqual(self.lookup([])[0], [])
        with patch.object(worker, "rest", side_effect=AssertionError("should not be called")):
            self.assertEqual(worker.crosswalk_keys_for_outline({**NAME_SEARCH, "osm_id": None}, "Wildwood", "k"), [])
            self.assertEqual(worker.crosswalk_keys_for_outline({**NAME_SEARCH, "osm_type": "node"}, "Wildwood", "k"), [])
        with patch.object(worker, "rest", side_effect=RuntimeError("network")):
            self.assertEqual(worker.crosswalk_keys_for_outline(NAME_SEARCH, "Wildwood Green", "k"), [])

    def test_publish_adds_the_key_and_keeps_the_aliases(self):
        import json
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            slug = "wildwood-green"
            (root / "artifacts" / "course-geometry" / slug).mkdir(parents=True)
            (root / "public" / "course-geometry" / slug).mkdir(parents=True)
            (root / "artifacts" / "course-geometry" / slug / "runtime-ready-v1.json").write_text(json.dumps(
                {"runtimeReady": True, "courseId": "wildwood-green", "courseName": "Wildwood Green Golf Club",
                 "gsproAliases": ["Wildwood Green Golf Club"]}))
            (root / "public" / "course-geometry" / slug / "course-v1.json").write_text("{}")
            posted = []

            class Response:
                def __enter__(self):
                    return self
                def __exit__(self, *args):
                    return False
                def read(self):
                    return b""

            def fake_urlopen(req, timeout=None):
                if "loaded_courses" in req.full_url:
                    posted.append(json.loads(req.data))
                return Response()

            with patch.object(worker, "ROOT", root), \
                    patch.object(worker, "require_valid", lambda path: ("sha", 2)), \
                    patch.object(worker, "storage_upload", lambda *a, **k: None), \
                    patch.object(worker, "rest", lambda *a, **k: [WILDWOOD]), \
                    patch.object(worker.urllib.request, "urlopen", fake_urlopen):
                worker.publish_to_storage(NAME_SEARCH, slug, "k")
            self.assertEqual(posted[0]["gspro_aliases"], ["Wildwood Green Golf Club", "WildwoodGreen_GSP"])

            # The lookup failing leaves the load as it was.
            posted.clear()
            with patch.object(worker, "ROOT", root), \
                    patch.object(worker, "require_valid", lambda path: ("sha", 2)), \
                    patch.object(worker, "storage_upload", lambda *a, **k: None), \
                    patch.object(worker, "rest", side_effect=RuntimeError("crosswalk down")), \
                    patch.object(worker.urllib.request, "urlopen", fake_urlopen):
                worker.publish_to_storage(NAME_SEARCH, slug, "k")
            self.assertEqual(posted[0]["gspro_aliases"], ["Wildwood Green Golf Club"])


if __name__ == "__main__":
    unittest.main()
