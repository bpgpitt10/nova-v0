"""EXPERIMENTAL Muni Golf reader for the Looper Companion (28 Nov 2026).

Reads a copy of Muni's storage.sqlite (never locks or writes Muni's file) and the course Muni
logged when it loaded it.
"""

from pathlib import Path
import json
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "helpers"))
import muni_files  # noqa: E402

COURSE = "5373a13d-4643-4f1e-9018-02469bd28525"
ROUND = "7e5cfb91-4569-5bbe-d5d8-d7b1281c5ae0"


def make_store(root: Path) -> Path:
    db = root / muni_files.STORAGE_RELATIVE
    db.parent.mkdir(parents=True)
    conn = sqlite3.connect(db)
    conn.executescript("""
        create table rounds (id text primary key, profile_id text, course_id text, tee_id text, green_stimp real,
            gimme_radius text, started_at text not null, completed_at text, sync_status text,
            green_firmness text, wind_direction text, wind_speed text, wind_toward_deg real,
            wind_speed_min_mph real, wind_speed_max_mph real, wind_direction_range_deg real);
        create table round_surface_settings (round_id text, surface text, firmness_in real, speed_ft real, grass_mm real,
            lie_speed_kept_pct real, lie_spin_kept_pct real);
        create table round_holes (id text primary key, round_id text, hole_number integer, pin_x real, pin_y real, pin_z real);
        create table shots (id text primary key, round_id text, round_hole_id text, shot_number integer, is_putt integer,
            is_auto integer, is_mulligan integer, club_used text, ball_speed real, hla real, start_x real, start_y real,
            start_z real, end_x real, end_y real, end_z real, start_surface text, end_surface text, distance_to_pin real,
            distance_to_pin_after real, taken_at text, ignored integer, deleted_at text);
        create table profiles (id text primary key, display_name text, email text, auth_token text, is_active integer);
        create table round_sessions (id text primary key, status text, course_id text, course_display_name text,
            current_hole_number integer, snapshot text, created_at text, updated_at text);
    """)
    conn.execute("insert into rounds values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                 (ROUND, "p1", COURSE, "Blue", 10, "autoPutt", "1795921822", None, "synced", "normal", "north", "breezy", 0.0, 8.0, 12.0, 22.5))
    conn.execute("insert into round_surface_settings values (?, 'semiRough', 0.47, 2.77, 25, 97, 95)", (ROUND,))
    conn.execute("insert into round_surface_settings values (?, 'rough', 0.62, 1.52, 50, 92, 85)", (ROUND,))
    conn.execute("insert into round_holes values ('h1', ?, 1, 92581, 35715, 582)", (ROUND,))
    conn.execute("insert into shots values ('s1', ?, 'h1', 1, 0, 0, 0, 'DR', 120.9, 1.2, 66338, 37757, 1101, 84706, 37463, 900,"
                 " 'tee', 'rough', 287.9, 88.2, '1795921854', 0, null)", (ROUND,))
    conn.execute("insert into shots values ('s2', ?, 'h1', 2, 0, 0, 0, 'GW', 66.3, 0, 84706, 37463, 900, 84146, 36201, 900,"
                 " 'rough', 'rough', 88.2, 92.4, '1795921865', 0, '2026-11-29')", (ROUND,))
    conn.execute("insert into profiles values ('p1', 'Brian', 'someone@example.com', 'secret-token', 1)")
    snapshot = {"currentHoleNumber": 4, "activePlayerProfileId": "p1",
                "players": [{"profileId": "p1", "roundId": ROUND, "displayName": "Brian", "teeId": "Blue",
                             "shot": {"ballLocation": {"x": 64436.2, "y": 68378.5, "z": 1119.0}, "shotNumber": 1}}],
                "settings": {"windSpeed": "NoWind", "greenStimp": 10, "challengeParams": {"x": 1}}, "pins": [{"holeNumber": 1, "x": 92581, "y": 35715, "z": 582}]}
    conn.execute("insert into round_sessions values ('r1', 'in_progress', ?, 'Jefferson District Golf Course', 4, ?, '1795921822', '1795922079')",
                 (COURSE, json.dumps(snapshot)))
    conn.commit()
    conn.close()
    logs = root / muni_files.LOGS_RELATIVE
    logs.mkdir(parents=True)
    (logs / "MuniGolf.log").write_text(
        f"[x]LogApi: GET https://api.munigolfsim.com/api/directory/{COURSE}/course => 200\r\n"
        '[x]LogApi:   Response: {"id":"%s","name":"Jefferson District Golf Course","city":"Falls Church","lat":38.8799,'
        '"lon":-77.2151,"osm":{"osmType":"way","osmId":"51854019"},"holes":[{"number":1,"par":4,"handicapIndex":7},'
        '{"number":2,"par":4,"handicapIndex":5},{"number":3,"par":3,"ha... (7429 chars)\r\n' % COURSE,
        encoding="utf-8", newline="")
    return db


class MuniFilesTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_absent_when_muni_is_not_installed(self):
        self.assertEqual(muni_files.read_muni(str(self.root))["status"], "absent")

    def test_reads_rounds_holes_shots_and_course(self):
        db = make_store(self.root)
        before = db.read_bytes()
        data = muni_files.read_muni(str(self.root))
        self.assertEqual(data["status"], "ok")
        self.assertEqual([r["id"] for r in data["rounds"]], [ROUND])
        self.assertEqual(data["holes"][0]["pin_x"], 92581)
        # Deleted shots are left out.
        self.assertEqual([s["id"] for s in data["shots"]], ["s1"])
        self.assertEqual(data["shots"][0]["club_used"], "DR")
        session = data["sessions"][0]
        self.assertEqual(session["roundIds"], [ROUND])
        self.assertEqual(session["pins"]["1"], [92581.0, 35715.0, 582.0])
        self.assertNotIn("snapshot", session)
        course = data["courses"][COURSE]
        self.assertEqual(course["name"], "Jefferson District Golf Course")
        self.assertEqual(course["osm"], {"type": "way", "id": "51854019"})
        self.assertEqual(course["pars"], {1: 4, 2: 4, 3: 3})
        # Muni's file is untouched.
        self.assertEqual(db.read_bytes(), before)

    def test_no_emails_or_tokens_leave(self):
        make_store(self.root)
        text = json.dumps(muni_files.read_muni(str(self.root)))
        self.assertNotIn("someone@example.com", text)
        self.assertNotIn("secret-token", text)

    def test_live_round_in_progress(self):
        make_store(self.root)
        live = muni_files.read_muni_live(str(self.root))
        self.assertEqual(live["status"], "live")
        self.assertEqual(live["courseId"], COURSE)
        self.assertEqual(live["holeNumber"], 4)
        self.assertEqual(live["roundId"], ROUND)
        self.assertEqual(live["pins"]["1"], [92581.0, 35715.0, 582.0])
        # The lie for the next shot comes from the last shot Muni recorded (the deleted one is skipped).
        self.assertEqual(live["lastShot"]["id"], "s1")
        self.assertEqual(live["lastShot"]["end_surface"], "rough")
        self.assertEqual(live["course"]["osm"], {"type": "way", "id": "51854019"})
        self.assertTrue(len(live["groundPoints"]) >= 2)
        # The round's own numbers: green speed, the wind's range and what each lie takes off the ball.
        self.assertEqual(live["conditions"]["round"]["green_stimp"], 10)
        self.assertEqual(live["conditions"]["round"]["wind_speed_min_mph"], 8.0)
        self.assertEqual(live["conditions"]["round"]["wind_speed_max_mph"], 12.0)
        self.assertEqual(live["conditions"]["round"]["wind_toward_deg"], 0.0)
        self.assertEqual(live["conditions"]["surfaces"]["semiRough"]["lie_speed_kept_pct"], 97)
        self.assertEqual(live["conditions"]["surfaces"]["rough"]["lie_spin_kept_pct"], 85)
        text = json.dumps(live)
        self.assertNotIn("someone@example.com", text)
        self.assertNotIn("secret-token", text)

    def test_idle_without_a_round(self):
        db = make_store(self.root)
        conn = sqlite3.connect(db)
        conn.execute("update round_sessions set status = 'completed'")
        conn.commit()
        conn.close()
        self.assertEqual(muni_files.read_muni_live(str(self.root))["status"], "idle")

    def test_busy_while_muni_is_writing(self):
        db = make_store(self.root)
        journal = db.with_name(db.name + "-journal")
        journal.write_bytes(b"x")
        self.assertEqual(muni_files.read_muni(str(self.root))["status"], "busy")
        journal.unlink()
        self.assertEqual(muni_files.read_muni(str(self.root))["status"], "ok")


if __name__ == "__main__":
    unittest.main()
