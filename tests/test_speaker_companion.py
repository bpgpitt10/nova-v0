"""EXPERIMENTAL speaker: Looper says a line in a Piper voice (no real Piper or sound card here)."""

from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "helpers"))
import looper_speaker as sp  # noqa: E402


class SpeakerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.folder = Path(self.tmp.name)
        self.played: list[bytes] = []
        self.said: list[tuple[str, str]] = []
        self.speeds: list[float] = []
        self.downloads: list[str] = []
        self.done = threading.Event()

        def download(url, target):
            self.downloads.append(url)
            target.write_bytes(b"model")

        def synthesize(text, model, speed):
            self.said.append((text, model.name))
            self.speeds.append(speed)
            return b"RIFF" + text.encode()

        def play(wav):
            self.played.append(wav)
            self.done.set()

        self.speaker = sp.Speaker(self.folder, play=play, synthesize=synthesize, download=download)

    def tearDown(self):
        self.tmp.cleanup()

    def wait_until(self, check, seconds=3.0):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if check():
                return True
            time.sleep(0.02)
        return False

    def test_first_use_downloads_then_speaks(self):
        first = self.speaker.speak("Seven iron, one fifty-two.", "scottish")
        self.assertEqual(first["status"], "downloading")
        self.assertTrue(self.wait_until(lambda: self.speaker.ready("scottish")))
        self.assertEqual(sorted(u.rsplit("/", 1)[1] for u in self.downloads),
                         ["en_GB-alba-medium.onnx", "en_GB-alba-medium.onnx.json"])
        self.assertTrue(all(u.startswith(sp.VOICE_BASE + "/en_GB/alba/medium/") for u in self.downloads))
        second = self.speaker.speak("Seven iron, one fifty-two.", "scottish")
        self.assertEqual(second["status"], "speaking")
        self.assertTrue(self.done.wait(3))
        self.assertEqual(self.said, [("Seven iron, one fifty-two.", "en_GB-alba-medium.onnx")])

    def test_only_known_voices_and_plain_text(self):
        self.assertEqual(self.speaker.speak("hi", "elvis")["reason"], "unknown-voice")
        self.assertEqual(self.speaker.speak("   ", "american")["reason"], "no-text")
        self.assertEqual(self.speaker.speak(None, "american")["reason"], "no-text")
        self.assertEqual(sp.clean_text("Seven <b>iron</b> {now}"), "Seven b iron b now")
        self.assertEqual(len(sp.clean_text("x" * 1000)), sp.MAX_TEXT)
        # The cheeky lines' apostrophes survive.
        self.assertEqual(sp.clean_text("Don\u2019t overthink it."), "Don\u2019t overthink it.")

    def test_speed(self):
        # 15% faster unless the site asks otherwise; a silly value is the default; kept in a sane range.
        self.assertEqual(sp.clean_speed(None), 1.15)
        self.assertEqual(sp.clean_speed("fast"), 1.15)
        self.assertEqual(sp.clean_speed(True), 1.15)
        self.assertEqual(sp.clean_speed(1.3), 1.3)
        self.assertEqual(sp.clean_speed(9), sp.MAX_SPEED)
        self.assertEqual(sp.clean_speed(0.1), sp.MIN_SPEED)
        (self.folder / "en_US-lessac-medium.onnx").write_bytes(b"m")
        (self.folder / "en_US-lessac-medium.onnx.json").write_bytes(b"{}")
        self.assertEqual(self.speaker.speak("Driver.", "american", 1.3)["speed"], 1.3)
        self.assertTrue(self.done.wait(3))
        self.assertEqual(self.speeds, [1.3])

    def test_states(self):
        self.assertEqual(set(self.speaker.voice_states()), set(sp.VOICES))
        self.assertEqual(self.speaker.voice_states()["american"], "not-downloaded")


class SpeakEndpointTest(unittest.TestCase):
    """Only Looper's site, with the speak intent, can make the PC talk."""

    def request(self, port, headers, body):
        from http.client import HTTPConnection
        import json
        client = HTTPConnection("127.0.0.1", port, timeout=5)
        try:
            client.request("POST", "/companion/v1/speak", body=body, headers={**headers, "Host": f"127.0.0.1:{port}"})
            response = client.getresponse()
            raw = response.read()
            return response.status, json.loads(raw) if raw else {}
        finally:
            client.close()

    def test_authorization_and_speaking(self):
        from http.server import ThreadingHTTPServer
        from unittest import mock
        import json
        import looper_companion as companion

        said = []

        class FakeSpeaker:
            def speak(self, text, voice, speed=None):
                said.append((text, voice))
                return {"status": "speaking", "voice": voice}

        server = ThreadingHTTPServer(("127.0.0.1", 0), companion.LooperCompanionHandler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        good = {"Origin": "https://thelooper.golf", "Content-Type": "application/json", "X-Looper-Intent": "speak"}
        body = json.dumps({"text": "Seven iron.", "voice": "scottish"}).encode()
        try:
            with mock.patch.object(companion.speaker, "engine_error", return_value=None), \
                    mock.patch.object(companion.speaker, "speaker", return_value=FakeSpeaker()):
                status, reply = self.request(server.server_address[1], good, body)
                self.assertEqual(status, 200)
                self.assertEqual(reply["status"], "speaking")
                self.assertEqual(said, [("Seven iron.", "scottish")])
                for drop in ("Origin", "X-Looper-Intent", "Content-Type"):
                    status, _ = self.request(server.server_address[1], {k: v for k, v in good.items() if k != drop}, body)
                    self.assertEqual(status, 403, drop)
                status, _ = self.request(server.server_address[1], {**good, "X-Looper-Intent": "aim-click"}, body)
                self.assertEqual(status, 403)
                status, reply = self.request(server.server_address[1], good, b"not json")
                self.assertEqual(reply["reason"], "invalid-request")
                self.assertEqual(len(said), 1)
            with mock.patch.object(companion.speaker, "engine_error", return_value="no-engine:ImportError"):
                status, reply = self.request(server.server_address[1], good, body)
                self.assertEqual((reply["status"], reply["reason"]), ("unavailable", "no-engine:ImportError"))
        finally:
            server.shutdown()
            server.server_close()


if __name__ == "__main__":
    unittest.main()
