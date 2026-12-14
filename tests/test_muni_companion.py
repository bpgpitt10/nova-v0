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


class MuniScreenTest(unittest.TestCase):
    """What Muni's lie panel and wind chip say (Jefferson 2, 29 Nov: "Semi-Rough", "1.7° Right", "1.1° Up", "9 MPH N")."""

    def test_lie_panel(self):
        import muni_screen
        read = muni_screen.parse_lie_panel("Semi-Rough | 1.7° Right | 1.1° Up")
        self.assertEqual(read, {"status": "READY", "lie": "semi-rough", "sidehillDegrees": 1.7, "slopeDegrees": 1.1})
        other = muni_screen.parse_lie_panel("Deep Rough | 3.0° Left | 2.5° Down")
        self.assertEqual((other["lie"], other["sidehillDegrees"], other["slopeDegrees"]), ("deep rough", -3.0, -2.5))
        self.assertEqual(muni_screen.parse_lie_panel("Tee | 0.0° Right | 0.0° Up")["slopeDegrees"], 0.0)
        # One side unread: nothing is used (never half a lie).
        self.assertEqual(muni_screen.parse_lie_panel("Rough |  | 1.1° Up")["status"], "UNAVAILABLE")
        self.assertEqual(muni_screen.parse_lie_panel("")["status"], "UNAVAILABLE")

    def test_wind_chip(self):
        import muni_screen
        self.assertEqual(muni_screen.parse_wind_chip("9 mph | N"), {"status": "READY", "speedMph": 9, "cardinal": "N"})
        self.assertEqual(muni_screen.parse_wind_chip("10 mph | \\")["cardinal"], None)
        self.assertEqual(muni_screen.parse_wind_chip("")["status"], "UNAVAILABLE")

    def test_degree_ring_is_cut_from_the_number(self):
        import cv2
        import numpy as np
        import muni_screen
        ink = np.zeros((60, 400), np.uint8)
        cv2.putText(ink, "1.7", (10, 50), cv2.FONT_HERSHEY_SIMPLEX, 1.6, 255, 3)
        cv2.circle(ink, (120, 16), 6, 255, 2)
        cv2.putText(ink, "Right", (160, 50), cv2.FONT_HERSHEY_SIMPLEX, 1.6, 255, 3)
        number, word = muni_screen.split_number_and_word(ink)
        self.assertLess(number.shape[1], 120)
        self.assertFalse(word[:30, :30].any(), "the ring is in neither half")
        self.assertTrue(word.any())

    def test_point_is_split_from_the_digits(self):
        import cv2
        import numpy as np
        import muni_screen
        ink = np.zeros((60, 200), np.uint8)
        cv2.putText(ink, "7", (10, 50), cv2.FONT_HERSHEY_SIMPLEX, 1.6, 255, 3)
        cv2.circle(ink, (52, 47), 3, 255, -1)
        cv2.putText(ink, "9", (64, 50), cv2.FONT_HERSHEY_SIMPLEX, 1.6, 255, 3)
        whole, tenth = muni_screen.split_at_point(ink)
        self.assertLess(whole.shape[1], 52)
        self.assertFalse(tenth[:, :6].any() and tenth.shape[1] > 140, "the point is in neither side")
        self.assertTrue(whole.any() and tenth.any())
        no_point = np.zeros((60, 200), np.uint8)
        cv2.putText(no_point, "12", (10, 50), cv2.FONT_HERSHEY_SIMPLEX, 1.6, 255, 3)
        self.assertIsNone(muni_screen.split_at_point(no_point))

    def test_dark_text_on_a_light_box_is_still_ink(self):
        import numpy as np
        import muni_screen
        light = np.full((20, 80), 30, np.uint8)
        light[6:14, 10:20] = 230
        dark = 255 - light
        self.assertTrue((muni_screen._ink(light, values_only=False) == muni_screen._ink(dark, values_only=False)).all())

    def test_lie_box_found_by_its_labels(self):
        import muni_screen
        find = muni_screen.find_lie_labels
        # Default layout (7 Dec, 4K): SIDEHILL at x 38, SLOPE 240 px right, both 24 px tall.
        side, slope = find([("LIE", 28, 1575, 30, 22), ("SIDEHILL", 38, 1684, 120, 24), ("SLOPE", 278, 1684, 75, 24)])
        self.assertEqual((side, slope), ((38, 1684, 24), (278, 1684, 24)))
        # Misread letters still count; a SLOPE elsewhere on the screen is not this box's.
        side, slope = find([("SIDEHIL1", 900, 800, 100, 20), ("SLOPE", 2500, 300, 70, 20), ("SL0PE", 1100, 801, 70, 20)])
        self.assertEqual((side, slope), ((900, 800, 20), (1100, 801, 20)))
        # One label alone still places the box; the other is where it would be.
        self.assertEqual(find([("SIDEHILL", 50, 60, 120, 24)]), ((50, 60, 24), None))
        self.assertEqual(find([("SLOPE", 290, 60, 75, 24)]), ((50, 60, 24), (290, 60, 24)))
        self.assertIsNone(find([("SPEED", 38, 1760, 80, 24), ("Right", 60, 1720, 90, 36)]))

    def test_moved_box_is_searched_once_then_remembered(self):
        import numpy as np
        import muni_screen

        class Clock:
            now = 0.0

            def __call__(self):
                return self.now

        frame = np.zeros((2160, 3840, 3), np.uint8)
        moved = ((900.0, 1300.0, 24.0), (1140.0, 1300.0, 24.0))
        searches, shown = [], {"box": True}

        def words(picture):
            searches.append(picture.shape)
            if not shown["box"]:
                return []
            scale = picture.shape[1] / 3840
            return [("SIDEHILL", round(900 * scale), round(1300 * scale), round(120 * scale), round(24 * scale)),
                    ("SLOPE", round(1140 * scale), round(1300 * scale), round(75 * scale), round(24 * scale))]

        real_read = muni_screen.read_lie_at
        def read_at(_frame, labels, _ocr):
            near = abs(labels[0][0] - 900) < 30 and abs(labels[0][1] - 1300) < 30 and shown["box"]
            return {"status": "READY" if near else "UNAVAILABLE", "lie": "tee",
                    "sidehillDegrees": 0.0 if near else None, "slopeDegrees": 0.0 if near else None}
        muni_screen.read_lie_at = read_at
        try:
            clock = Clock()
            spot = muni_screen.LieBoxSpot(clock)
            first = spot.read(frame, None, words)
            self.assertEqual((first["status"], first["box"]), ("READY", "found"))
            self.assertTrue(searches)
            searched = len(searches)
            clock.now = 1.0
            self.assertEqual(spot.read(frame, None, words)["box"], "remembered")
            self.assertEqual(len(searches), searched, "a remembered box is read without a search")
            # The box goes away (hidden or popped out): one search, then none for SEARCH_EVERY_S.
            shown["box"] = False
            clock.now = 20.0
            self.assertEqual(spot.read(frame, None, words)["box"], "not-found")
            searched = len(searches)
            clock.now = 25.0
            self.assertEqual(spot.read(frame, None, words)["status"], "UNAVAILABLE")
            self.assertEqual(len(searches), searched)
            self.assertEqual(spot.labels[(3840, 2160)][0], moved[0], "the last good spot is kept")
        finally:
            muni_screen.read_lie_at = real_read

    def test_a_missed_lie_box_is_kept_on_this_pc(self):
        import muni_screen
        import numpy as np
        import tempfile
        from pathlib import Path
        frame = np.zeros((2160, 3840, 3), np.uint8)
        frame[1600:1700, 30:500] = 200
        crop = muni_screen.lie_miss_crop(frame)
        self.assertTrue(0 < crop.shape[0] <= 300 and 0 < crop.shape[1] <= 700)   # the panel, not the screen
        self.assertGreater(int(crop.max()), 0)
        now = [100.0]
        muni_screen._lie_miss_at = None
        with tempfile.TemporaryDirectory() as folder:
            folder = Path(folder)
            first = muni_screen.save_lie_miss(frame, folder, lambda: now[0])
            self.assertTrue(first and (folder / first).exists())
            self.assertIsNone(muni_screen.save_lie_miss(frame, folder, lambda: now[0] + 5))   # not every poll
            for index in range(8):   # only the newest six stay
                (folder / f"muni-lie-2026010{index}-000000.png").write_bytes(b"x")
            now[0] += 60
            self.assertTrue(muni_screen.save_lie_miss(frame, folder, lambda: now[0]))
            self.assertEqual(len(list(folder.glob("muni-lie-*.png"))), 6)
        muni_screen._lie_miss_at = None

    def test_tesseract_tsv_words(self):
        import muni_screen
        tsv = ("level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n"
               "4\t1\t1\t1\t1\t0\t10\t20\t300\t24\t-1\t\n"
               "5\t1\t1\t1\t1\t1\t19\t842\t60\t12\t52.1\tSIDEHILL\n"
               "5\t1\t1\t1\t1\t2\t139\t842\t38\t12\t92.0\tSLOPE\n"
               "5\t1\t1\t1\t1\t3\t1\t1\t1\t1\t10\t \n")
        self.assertEqual(muni_screen._tsv_words(tsv), [("SIDEHILL", 19, 842, 60, 12), ("SLOPE", 139, 842, 38, 12)])

    def _muni_map(self, pin_covered=False):
        """Muni's minimap as drawn on Pebble 1 (8 Dec): 620 px wide, ball at the bottom, pin straight up."""
        import cv2
        import numpy as np
        m = np.zeros((948, 620, 3), np.uint8)
        m[:] = (40, 140, 60)
        cv2.circle(m, (310, 900), 8, (152, 251, 251), -1)            # ball, pale
        cv2.circle(m, (310, 900 - 300 * 2), 8, (255, 255, 255), -1)  # pin, 300 yd at 2 px/yd
        for yards, x in ((290, 304), (312, 316)):                    # front and back of the green
            cv2.circle(m, (x, round(900 - yards * 2)), 7, (20, 20, 20), -1)
            cv2.circle(m, (x, round(900 - yards * 2)), 5, (255, 255, 255), -1)
        if pin_covered:
            cv2.circle(m, (312, 300), 9, (25, 58, 253), -1)
        cv2.line(m, (40, 900), (200, 200), (255, 255, 255), 3)      # the hole's outline: not a dot
        return m

    def test_muni_minimap_scale_from_the_green(self):
        import muni_aim
        read = muni_aim.read_map(self._muni_map(), {"front": 290, "pin": 300, "back": 312}, 300.0)
        self.assertAlmostEqual(read.yards_to_px, 2.0, delta=0.03)
        self.assertEqual(read.ball, (310.0, 900.0))
        self.assertIn("pin", read.used)
        # The aim dot over the pin: the front and back of the green still give the scale.
        covered = muni_aim.read_map(self._muni_map(pin_covered=True), {"front": 290, "pin": 300, "back": 312}, 300.0)
        self.assertAlmostEqual(covered.yards_to_px, 2.0, delta=0.05)
        self.assertTrue({"front", "back"} <= set(covered.used))
        self.assertAlmostEqual(covered.pin[1], 300, delta=2, msg="the aim dot on the pin shows where the pin is")

    def test_muni_minimap_refusals(self):
        """Audit, 8 Dec: what must never give a scale."""
        import cv2
        import muni_aim
        yards = {"front": 290, "pin": 300, "back": 312}
        # Muni's PIN number not read (on the green it shows feet): no click.
        with self.assertRaisesRegex(ValueError, "PIN"):
            muni_aim.read_map(self._muni_map(), {"front": 290, "back": 312}, 300.0)
        # The green off the map (a par 5 tee): two layup dots that happen to fit FRONT and BACK.
        m = self._muni_map()
        m[:420] = (40, 140, 60)    # pin, front and back gone
        for yards_at in (225, 241):
            cv2.circle(m, (310, round(900 - yards_at * 2.6)), 7, (20, 20, 20), -1)
            cv2.circle(m, (310, round(900 - yards_at * 2.6)), 5, (255, 255, 255), -1)
        with self.assertRaises(ValueError):
            muni_aim.read_map(m, {"front": 290 * 225 // 225, "pin": 300, "back": 290 * 241 // 225}, 300.0)
        # A round patch of sand below the ball is not the ball.
        m = self._muni_map()
        cv2.circle(m, (300, 930), 8, (226, 226, 226), -1)
        self.assertEqual(muni_aim.read_map(m, yards, 300.0).ball, (310.0, 900.0))

    def _long_hole_map(self, px_per_yd=1.8, aim=(0, 231)):
        """A par 5 tee as Muni draws it: rings every 50 yd round the ball, the green off the top."""
        import cv2
        import numpy as np
        m = np.zeros((948, 620, 3), np.uint8)
        m[:] = (40, 140, 60)
        rng = np.random.default_rng(3)
        m = np.clip(m.astype(int) + rng.integers(-12, 12, m.shape), 0, 255).astype(np.uint8)
        ball = (310, 900)
        for d in (25, 50, 100, 150, 200, 250, 300, 350, 400, 450):
            cv2.circle(m, ball, round(d * px_per_yd), (150, 200, 160), 1, cv2.LINE_AA)
        cv2.circle(m, ball, 8, (255, 255, 255), -1)
        red = (round(ball[0] + aim[0] * px_per_yd), round(ball[1] - aim[1] * px_per_yd))
        cv2.circle(m, red, 9, (25, 58, 253), -1)
        cv2.rectangle(m, (red[0] + 14, red[1] - 14), (red[0] + 84, red[1] + 14), (40, 40, 40), -1)   # Muni's "231y" box
        cv2.putText(m, "231y", (red[0] + 18, red[1] + 8), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2)
        return m, red

    def test_muni_scale_without_the_green(self):
        """Green off the top: the scale from the aim dot's label, checked against the rings."""
        import math
        import muni_aim
        m, red = self._long_hole_map()
        rings = muni_aim.ring_scale(m, (310.0, 900.0))
        self.assertIsNotNone(rings)
        self.assertAlmostEqual(rings[0], 1.8, delta=0.03)
        self.assertGreaterEqual(rings[1], 3)
        yards = {"front": 521, "pin": 530, "back": 545}
        label = lambda distance: (lambda _png, _wl: f"{distance}y")
        read = muni_aim.read_map(m, yards, 530.0, label(231))
        self.assertEqual(read.used, ("aim-label", "rings"))
        self.assertAlmostEqual(read.yards_to_px, math.dist(red, (310, 900)) / 231, delta=0.01)
        # Without a reader, or a label the rings disagree with, or a pin that should be on the map: no.
        with self.assertRaises(ValueError):
            muni_aim.read_map(m, yards, 530.0)
        with self.assertRaises(ValueError):
            muni_aim.read_map(m, yards, 530.0, label(260))
        with self.assertRaises(ValueError):
            muni_aim.read_map(m, {"front": 380, "pin": 390, "back": 400}, 390.0, label(231))

    def test_muni_ball_with_white_aim_line(self):
        """Near the green Muni's aim line is white and runs into the ball (8 Dec, a 48 yd chip)."""
        import cv2
        import muni_aim
        m = self._muni_map()
        cv2.line(m, (310, 900), (310, 300), (255, 255, 255), 3)
        read = muni_aim.read_map(m, {"front": 290, "pin": 300, "back": 312}, 300.0)
        self.assertAlmostEqual(read.ball[0], 310, delta=1.5)
        self.assertAlmostEqual(read.ball[1], 900, delta=1.5)
        self.assertAlmostEqual(read.yards_to_px, 2.0, delta=0.05)

    def test_feet_and_inches_are_not_yards(self):
        import cv2
        import numpy as np
        import muni_aim
        ink = np.zeros((60, 200), np.uint8)
        cv2.putText(ink, "22' 9\"", (5, 50), cv2.FONT_HERSHEY_SIMPLEX, 1.6, 255, 3)
        self.assertTrue(muni_aim._feet_and_inches(ink))
        ink = np.zeros((60, 200), np.uint8)
        cv2.putText(ink, "229", (5, 50), cv2.FONT_HERSHEY_SIMPLEX, 1.6, 255, 3)
        self.assertFalse(muni_aim._feet_and_inches(ink))

    def test_muni_target_pixel(self):
        import muni_aim
        read = muni_aim.MapRead(ball=(310.0, 900.0), yards_to_px=2.0, pin=(310.0, 300.0), used=("pin",))
        # Ball to pin straight up the map whatever way the hole runs in Looper's yards.
        self.assertEqual(muni_aim.target_pixel(read, (0, 0), (0, 300), (10, 200)), (330.0, 500.0))
        tx, ty = muni_aim.target_pixel(read, (100, 0), (100 + 300, 0), (100 + 200, -10))   # hole runs right
        self.assertAlmostEqual(tx, 330.0)
        self.assertAlmostEqual(ty, 500.0)

    def test_muni_footer_labels(self):
        import muni_aim
        footer = muni_aim.find_footer([("FRONT", 3254, 2012, 85, 56), ("PIN", 740, 100, 41, 23),
                                       ("PIN", 3485, 2045, 41, 23), ("BACK", 3680, 2045, 72, 23)])
        self.assertEqual(footer.pin, (3505.5, 2045, 23))
        self.assertAlmostEqual(footer.front[0], 3296.5)
        # Two of the three are enough: the third is the same gap away.
        two = muni_aim.find_footer([("PIN", 3485, 2045, 41, 23), ("BACK", 3680, 2045, 72, 23)])
        self.assertAlmostEqual(two.front[0], 3505.5 - (3716 - 3505.5))
        ends = muni_aim.find_footer([("FRONT", 3254, 2045, 85, 23), ("BACK", 3680, 2045, 72, 23)])
        self.assertAlmostEqual(ends.pin[0], (3296.5 + 3716) / 2)
        self.assertIsNone(muni_aim.find_footer([("PIN", 740, 100, 41, 23), ("TO", 700, 100, 30, 23)]))

    def test_muni_plan_refuses_a_pin_that_disagrees(self):
        import numpy as np
        import muni_aim
        frame = np.zeros((1100, 700, 3), np.uint8)
        frame[100:1048, 40:660] = self._muni_map()
        footer = muni_aim.Footer((150.0, 1076.0, 23.0), (350.0, 1076.0, 23.0), (550.0, 1076.0, 23.0))

        class Spot:
            def __init__(self, yards):
                self.yards = yards

            def footer(self, *_, **_k):
                return footer, self.yards
        ready = muni_aim.plan(frame, ball_yds=(0, 0), pin_yds=(0, 300), target_yds=(-20, 230), ocr=None, words=None,
                              spot=Spot({"front": 290, "pin": 300, "back": 312}))
        self.assertEqual(ready["status"], "ready")
        self.assertAlmostEqual(ready["target"][0], 310 - 40, delta=3)
        self.assertAlmostEqual(ready["target"][1], ready["ball"][1] - 460, delta=3)
        off = muni_aim.plan(frame, ball_yds=(0, 0), pin_yds=(0, 290), target_yds=(0, 230), ocr=None, words=None,
                            spot=Spot({"front": 290, "pin": 300, "back": 312}))
        self.assertEqual(off["status"], "minimap-not-aligned")
        far = muni_aim.plan(frame, ball_yds=(0, 0), pin_yds=(0, 300), target_yds=(200, 230), ocr=None, words=None,
                            spot=Spot({"front": 290, "pin": 300, "back": 312}))
        self.assertEqual(far["status"], "target-off-map")

    def test_word_reader_finds_labels(self):
        """The real bundled reader (CI puts it on PATH): words with their places, no config files."""
        import cv2
        import numpy as np
        import muni_screen
        import gspro_native_wind_ocr as wind
        if wind._tesseract_bundle() is None:
            self.skipTest("no Tesseract here")
        picture = np.full((140, 1100), 255, np.uint8)
        cv2.putText(picture, "SIDEHILL", (40, 90), cv2.FONT_HERSHEY_SIMPLEX, 1.6, 0, 3)
        cv2.putText(picture, "SLOPE", (420, 90), cv2.FONT_HERSHEY_SIMPLEX, 1.6, 0, 3)
        found = muni_screen.find_lie_labels(muni_screen._words(picture))
        self.assertIsNotNone(found)
        self.assertLess(abs(found[0][0] - 40), 12)

    def test_green_yards(self):
        import numpy as np
        import muni_aim
        class Spot:
            def __init__(self, yards): self.yards = yards
            def footer(self, *_a, **_k): return None, self.yards
        frame = np.zeros((10, 10, 3), np.uint8)
        self.assertEqual(muni_aim.green_yards(frame, None, None, Spot({"front": 142, "pin": 150, "back": 161})),
                         {"status": "READY", "frontYds": 142, "pinYds": 150, "backYds": 161})
        self.assertEqual(muni_aim.green_yards(frame, None, None, Spot({"front": 142, "pin": 150}))["status"], "not-read")
        self.assertEqual(muni_aim.green_yards(frame, None, None, Spot({"front": 170, "back": 161}))["status"], "not-read")

    def test_footer_numbers_read_once_per_picture(self):
        import numpy as np
        import muni_aim
        footer = muni_aim.Footer(front=(30.0, 10.0, 6.0), pin=(60.0, 10.0, 6.0), back=(90.0, 10.0, 6.0))
        frame = np.zeros((60, 120, 3), np.uint8)
        frame[20:28, 25:35] = 255
        calls = []
        saved = muni_aim._read_yards
        try:
            muni_aim._read_yards = lambda ink, ocr: calls.append(1) or "123"
            ocr = lambda *_a: ""
            first = muni_aim.read_footer_yards(frame, footer, ocr)
            n = len(calls)
            self.assertEqual(muni_aim.read_footer_yards(frame, footer, ocr), first)
            self.assertEqual(len(calls), n, "same picture: not read again")
            frame[20:28, 55:65] = 255
            muni_aim.read_footer_yards(frame, footer, ocr)
            self.assertGreater(len(calls), n, "the numbers changed: read again")
        finally:
            muni_aim._read_yards = saved

    def test_aim_click_after_slow_map_read(self):
        """Reading the map takes seconds; the click goes on a fresh picture of the same map."""
        import numpy as np
        import muni_aim
        window = {"status": "connected", "hwnd": 7, "pid": 9, "minimized": False, "dpiAwareness": "per-monitor",
                  "bounds": {"left": 0, "top": 0, "width": 1000, "height": 600}}
        clock = [0.0]
        grey = lambda: np.full((600, 1000, 3), 40, np.uint8)
        frames = [grey() for _ in range(3)]
        def capture(_w):
            return frames.pop(0) if frames else grey()
        def slow_plan(*_a, **_k):
            clock[0] += 4.0
            return {"status": "ready", "box": (800, 300, 150, 250), "target": (75.0, 100.0)}
        clicks = []
        saved = muni_aim.plan
        try:
            muni_aim.plan = slow_plan
            args = dict(ball_yds=(0, 0), pin_yds=(0, 300), target_yds=(0, 250), shot_key="h1s1",
                        find_window=lambda: window, capture=capture, click=lambda p, **_k: clicks.append(p),
                        ocr=lambda *_a: "", words=lambda *_a: [], now=lambda: clock[0], sleep=lambda _s: None)
            result = muni_aim.aim_click(**args)
            self.assertEqual(result["status"], "clicked", result)
            self.assertEqual((clicks[0].desktop_x, clicks[0].desktop_y), (875, 400))
            moved = grey()
            moved[300:550, 800:950] = 200
            frames[:] = [grey(), moved]
            self.assertEqual(muni_aim.aim_click(**args)["reason"], "minimap-moved")
            # The page gave up (15 s): no click after the deadline.
            clicks.clear()
            frames[:] = [grey(), grey()]
            clock[0] = 0.0
            self.assertEqual(muni_aim.aim_click(**args, deadline=3.0)["reason"], "too-slow")
            self.assertEqual(clicks, [])
            # A window drawn small in one corner (black right and bottom edges): no click.
            black = np.zeros((600, 1000, 3), np.uint8)
            black[:400, :600] = 40
            frames[:] = [black, black]
            self.assertEqual(muni_aim.aim_click(**args)["reason"], "capture-mismatch")
            self.assertEqual(clicks, [])
        finally:
            muni_aim.plan = saved

    def test_game_window_among_launcher_and_data_screen(self):
        """Muni runs a launcher, the game and a data screen: the game is the one with the lie box or minimap."""
        import numpy as np
        import muni_screen
        launcher = {"hwnd": 1, "status": "connected"}
        data = {"hwnd": 2, "status": "connected"}
        game = {"hwnd": 3, "status": "connected"}
        saved = (muni_screen.muni_windows, muni_screen.capture_window, muni_screen.looks_like_game, muni_screen._GAME_HWND, muni_screen._GAME_SEARCHED_AT)
        checked = []
        try:
            muni_screen._GAME_HWND = None
            muni_screen._GAME_SEARCHED_AT = None
            muni_screen.muni_windows = lambda: [data, launcher, game]
            muni_screen.capture_window = lambda w: np.full((4, 4, 3), w["hwnd"], np.uint8)
            def looks(frame, _words):
                checked.append(int(frame[0, 0, 0]))
                return int(frame[0, 0, 0]) == 3
            muni_screen.looks_like_game = looks
            self.assertIs(muni_screen.muni_game_window(lambda _p: []), game)
            checked.clear()
            self.assertIs(muni_screen.muni_game_window(lambda _p: []), game)
            self.assertEqual(checked, [], "remembered: no search")
            muni_screen.muni_windows = lambda: [launcher]
            self.assertIs(muni_screen.muni_game_window(lambda _p: []), launcher, "only one window: that one")
            muni_screen.muni_windows = lambda: []
            self.assertIsNone(muni_screen.muni_game_window(lambda _p: []))
            # None shows the game: one look, then the biggest window for 30 s without looking again.
            muni_screen._GAME_HWND = None
            muni_screen._GAME_SEARCHED_AT = None
            muni_screen.muni_windows = lambda: [data, launcher]
            checked.clear()
            self.assertIs(muni_screen.muni_game_window(lambda _p: []), data)
            self.assertEqual(len(checked), 2)
            self.assertIs(muni_screen.muni_game_window(lambda _p: []), data)
            self.assertEqual(len(checked), 2, "not searched again straight away")
        finally:
            muni_screen.muni_windows, muni_screen.capture_window, muni_screen.looks_like_game, muni_screen._GAME_HWND, muni_screen._GAME_SEARCHED_AT = saved

    def test_the_launcher_is_never_the_game(self):
        # 13 Dec: "Looper, flyover" brought Muni's launcher to the front instead of the game.
        import muni_screen
        self.assertTrue(muni_screen.is_muni_launcher({"title": "Muni Golf Launcher", "processName": "munigolflauncher.exe"}))
        self.assertTrue(muni_screen.is_muni_launcher({"title": "", "processName": "munigolf-launcher.exe"}))
        self.assertFalse(muni_screen.is_muni_launcher({"title": "Muni Golf", "processName": "munigolf.exe"}))

    def test_a_round_not_written_since_muni_started_is_a_left_over(self):
        # 13 Dec: Looper opened on the last round's hole while a new round was loading.
        import looper_companion as companion
        started = 1_797_000_000.0
        self.assertTrue(companion.muni_round_is_left_over(started - 3600, started))
        self.assertTrue(companion.muni_round_is_left_over(str(int((started - 3600) * 1000)), started))   # milliseconds
        self.assertFalse(companion.muni_round_is_left_over(started + 30, started))     # written this run
        self.assertFalse(companion.muni_round_is_left_over(started - 3600, None))      # start time unknown: as before
        self.assertFalse(companion.muni_round_is_left_over("not a time", started))
        self.assertTrue(companion.muni_round_is_left_over("2020-01-01T00:00:00Z", started))

    def test_garbled_direction_word_is_the_nearer_of_the_two(self):
        # 12 Dec, Williamsport 2: "0.7° Right" came back as "0.7° q'xght" and the lie was thrown away.
        import muni_screen
        self.assertEqual(muni_screen.nearest_direction("q'xght", ("Left", "Right")), "Right")
        self.assertEqual(muni_screen.nearest_direction("Lett", ("Left", "Right")), "Left")
        self.assertEqual(muni_screen.nearest_direction("Dovvn", ("Up", "Down")), "Down")
        self.assertEqual(muni_screen.nearest_direction("Up", ("Up", "Down")), "Up")
        self.assertEqual(muni_screen.nearest_direction("xx", ("Up", "Down")), "xx")

    def test_not_running_off_windows(self):
        import muni_screen
        self.assertIn(muni_screen.read_muni_screen()["status"], ("not-running", "unavailable"))


if __name__ == "__main__":
    unittest.main()
