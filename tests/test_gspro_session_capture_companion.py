"""EXPERIMENTAL session capture: keeps every GSPro file change on this PC, never touches GSPro."""

from pathlib import Path
import gzip
import json
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "helpers"))
import gspro_session_capture as cap  # noqa: E402


def round_file(shots, current=None, **root):
    body = {"Shots": shots, **root}
    if current is not None:
        body["CurrentShot"] = current
    return json.dumps(body)


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class SessionCaptureTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.data = root / "LocalLow" / "GSPro" / "GSPro"
        self.install = root / "GSPro"
        self.captures = root / "captures"
        self.data.mkdir(parents=True)
        (self.install / "Courses" / "Pebble").mkdir(parents=True)
        (self.install / "Courses" / "Pebble" / "pebble.gkd").write_bytes(b"x" * 100)
        (self.install / "GSPro.exe").write_bytes(b"MZ")
        (self.install / "GSPro.ini").write_text("[x]", encoding="utf-8")
        self.clock = Clock()
        self.screens = 0

        def screenshot():
            self.screens += 1
            return b"\xff\xd8jpeg"

        self.capture = cap.SessionCapture(
            self.captures, lambda: self.data, lambda: self.install,
            screenshot=screenshot, clock=self.clock, session_name="s1",
        )

    def tearDown(self):
        self.tmp.cleanup()

    def events(self):
        path = self.capture.session_dir / "events.jsonl"
        return [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]

    def tick(self, seconds=1.0):
        self.clock.now += seconds
        self.capture.poll_once()

    def test_every_round_file_version_is_kept_whole(self):
        shot = {"RoundID": 7, "ShotID": "a", "Hole": 0, "HoleShot": 1, "GlobalShotNumber": 1, "PlayerName": "Brian"}
        (self.data / "currentRound.dat").write_text(
            round_file([shot], {"RoundID": 7, "Hole": 0, "HoleShot": 2, "PlayerName": "Mike"}, GameMode="Scramble"),
            encoding="utf-8")
        self.tick()
        self.tick()  # unchanged file: no second copy
        second = dict(shot, ShotID="b", GlobalShotNumber=2, PlayerName="Mike")
        (self.data / "currentRound.dat").write_text(round_file([shot, second], {"RoundID": 7, "Hole": 0, "HoleShot": 3}),
                                                    encoding="utf-8")
        self.tick()
        rounds = [e for e in self.events() if e["kind"] == "round"]
        self.assertEqual(len(rounds), 2)
        first = rounds[0]["summary"]
        self.assertEqual(first["currentShot"], {"RoundID": 7, "Hole": 0, "HoleShot": 2, "PlayerName": "Mike"})
        self.assertEqual(first["otherRootValues"], {"GameMode": "Scramble"}, "unknown root fields are kept")
        self.assertEqual(rounds[1]["summary"]["recordsByPlayer"], {"Brian": 1, "Mike": 1})
        saved = gzip.decompress((self.capture.session_dir / rounds[1]["file"]).read_bytes()).decode()
        self.assertIn('"CurrentShot"', saved, "the whole file, not just the shots")
        # A screen at the change and one 3 s later.
        before = self.screens
        self.tick(3.1)
        self.assertEqual(self.screens, before + 1)
        reasons = [e["reason"] for e in self.events() if e["kind"] == "screen"]
        self.assertIn("round-change", reasons)
        self.assertIn("after-round-change", reasons)

    def test_logs_are_kept_across_a_gspro_restart(self):
        log = self.data / "Player.log"
        log.write_text("start\n", encoding="utf-8")
        self.tick()
        with open(log, "a", encoding="utf-8") as handle:
            handle.write("Hole 2 ready\n")
        self.tick()
        log.write_text("new\n", encoding="utf-8")  # GSPro restarted: a smaller, new file
        self.tick()
        logs = self.capture.session_dir / "logs"
        self.assertEqual((logs / "Player.log.000.txt").read_text(encoding="utf-8"), "start\nHole 2 ready\n")
        self.assertEqual((logs / "Player.log.001.txt").read_text(encoding="utf-8"), "new\n")
        self.assertTrue(any(e["kind"] == "log-restart" for e in self.events()))

    def test_other_files_changing_are_logged_and_small_ones_copied(self):
        (self.data / "settings.json").write_text('{"gimme": 3}', encoding="utf-8")
        self.tick()
        first = next(e for e in self.events() if e["kind"] == "inventory")
        self.assertIn("data/settings.json", first["files"])
        self.assertIn("install/GSPro.ini", first["files"])
        self.assertNotIn("install/GSPro.exe", first["files"], "programs are not listed")
        self.assertFalse(any("pebble.gkd" in k or "Courses" in k for k in first["files"]), "course folders skipped")
        (self.data / "online").mkdir()
        (self.data / "online" / "lobby.json").write_text('{"room": "Sunday scramble"}', encoding="utf-8")
        (self.data / "settings.json").write_text('{"gimme": 5}', encoding="utf-8")
        self.tick(cap.INVENTORY_SECONDS)
        changes = {(e["change"], e["path"]) for e in self.events() if e["kind"] == "file"}
        self.assertIn(("added", "data/" + str(Path("online/lobby.json"))), changes)
        self.assertIn(("modified", "data/settings.json"), changes)
        copies = [e for e in self.events() if e["kind"] == "file-copy"]
        self.assertEqual(len(copies), 2)
        texts = sorted((self.capture.session_dir / c["file"]).read_text(encoding="utf-8") for c in copies)
        self.assertEqual(texts, ['{"gimme": 5}', '{"room": "Sunday scramble"}'])

    def test_gspro_db_snapshot(self):
        db = sqlite3.connect(self.data / "GSPro.db")
        db.execute("create table DrivingRangeShot (id integer)")
        db.execute("insert into DrivingRangeShot values (1)")
        db.commit()
        db.close()
        self.tick()
        snaps = [e for e in self.events() if e["kind"] == "db"]
        self.assertEqual(len(snaps), 1)
        copy = sqlite3.connect(self.capture.session_dir / snaps[0]["file"])
        self.assertEqual(copy.execute("select count(*) from DrivingRangeShot").fetchone()[0], 1)
        copy.close()
        self.tick()  # not again within 2 minutes
        self.assertEqual(len([e for e in self.events() if e["kind"] == "db"]), 1)

    def test_size_cap_and_off_switch(self):
        small = cap.SessionCapture(self.captures, lambda: self.data, screenshot=None, clock=self.clock,
                                   max_session_bytes=10, session_name="s2")
        (self.data / "currentRound.dat").write_text(round_file([{"RoundID": 1}]), encoding="utf-8")
        small.poll_once()
        self.assertFalse((small.session_dir / "round").exists(), "nothing past the cap")
        self.assertTrue(json.loads((small.session_dir / "status.json").read_text())["full"])
        (self.captures / "capture-off").write_text("", encoding="utf-8")
        self.capture.poll_once()
        self.assertFalse(self.capture.session_dir.exists(), "capture-off stops everything")

    def test_never_writes_in_gspro_folders(self):
        (self.data / "currentRound.dat").write_text(round_file([]), encoding="utf-8")
        before = sorted(p.relative_to(self.tmp.name) for p in Path(self.tmp.name).rglob("*") if "captures" not in p.parts)
        for _ in range(3):
            self.tick(cap.INVENTORY_SECONDS)
        after = sorted(p.relative_to(self.tmp.name) for p in Path(self.tmp.name).rglob("*") if "captures" not in p.parts)
        self.assertEqual(before, after)

    def test_no_gspro_folder_yet(self):
        idle = cap.SessionCapture(self.captures, lambda: None, screenshot=None, clock=self.clock, session_name="s3")
        idle.poll_once()
        self.assertEqual(idle.counts["errors"], 0)


if __name__ == "__main__":
    unittest.main()
