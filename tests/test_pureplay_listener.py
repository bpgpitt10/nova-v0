"""Pureplay rounds caught by the companion (helpers/pureplay_listener.py). Run: python -m pytest tests/test_pureplay_listener.py"""
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "helpers"))

import pureplay_listener as P  # noqa: E402


class FakeClient:
    """Plays Pureplay's side: a list of batches, then closes with a code."""

    def __init__(self, batches, close_code=None):
        self.batches = list(batches)
        self.close_code = close_code
        self.sent = []
        self.closed = False

    def receive(self):
        if not self.batches:
            raise P.SocketClosed(self.close_code)
        return self.batches.pop(0)

    def send_json(self, message):
        self.sent.append(message)

    def close(self):
        self.closed = True


HELLO = {"type": "hello", "data": {"version": 1}}
PAIRED = {"type": "paired", "data": {"token": "tok-1"}}
STARTED = {"type": "event", "event": "match.started", "data": {"matchId": "m1"}}
SHOT = {"type": "event", "event": "shot.finished", "data": {"matchId": "m1", "n": 1}}


class SessionTest(unittest.TestCase):
    def test_pairs_then_subscribes_and_keeps_events(self):
        session = P.Session(None, "v")
        step = session.on_message(HELLO)
        self.assertEqual(step["status"], "pairing")
        self.assertEqual(step["send"][0]["data"], {"client": "The Looper", "version": "v", "token": None})
        self.assertEqual(session.on_message({"type": "pairing.pending"})["status"], "waiting-approval")
        step = session.on_message(PAIRED)
        self.assertEqual((step["status"], step["token"]), ("listening", "tok-1"))
        self.assertEqual(step["send"], [{"type": "subscribe", "id": "looper-subscribe", "data": {"snapshot": True}}])
        step = session.on_message(STARTED)
        self.assertEqual(step["event"], STARTED)
        self.assertEqual(step["send"], [{"type": "state.get", "id": "looper-round-start"}])
        self.assertEqual(session.on_message(SHOT)["send"], [])   # only listens: no command, ever

    def test_refusals_and_versions(self):
        self.assertTrue(P.Session(None, "v").on_message({"type": "hello", "data": {"version": 2}})["unsupported"])
        known = P.Session("old", "v")
        step = known.on_message({"type": "response", "ok": False, "error": {"code": "unauthorised"}})
        self.assertEqual((step["status"], step["token"]), ("token-refused", None))
        fresh = P.Session(None, "v")
        self.assertEqual(fresh.on_message({"type": "response", "ok": False, "error": {"code": "unauthorised"}})["status"], "refused")
        self.assertEqual(P.Session("t", "v").on_close(4401), "token-refused")
        self.assertEqual(P.Session(None, "v").on_close(4403), "refused")
        self.assertIsNone(P.Session(None, "v").on_close(1006))

    def test_says_why_pureplay_said_no(self):
        step = P.Session(None, "v").on_message({"type": "response", "id": None, "ok": False,
                                                "error": {"code": "rate_limited", "message": "Slow down.", "retryAfterMs": 120000}})
        self.assertEqual((step["detail"], step["waitSeconds"], step["status"]), ("rate_limited: Slow down.", 120.0, None))


class FramesTest(unittest.TestCase):
    def test_what_looper_sends_is_text(self):
        # Pureplay's own examples send strings; on a real Pureplay PC a binary request got no answer (1 Jan 2027).
        sent = []
        client = P.WebSocketClient.__new__(P.WebSocketClient)
        client.sock = type("Sock", (), {"sendall": lambda self, data: sent.append(data)})()
        client.send_json({"type": "pair"})
        [(opcode, payload)] = P.FrameReader().feed(sent[0])
        self.assertEqual((opcode, json.loads(payload)), (1, {"type": "pair"}))

    def test_client_frames_are_masked_and_read_back(self):
        for size in (5, 300, 70000):
            payload = bytes(range(256)) * (size // 256) + bytes(size % 256)
            frame = P.encode_frame(payload, 2, mask=b"\x01\x02\x03\x04")
            self.assertTrue(frame[1] & 0x80)
            self.assertEqual(P.FrameReader().feed(frame), [(2, payload)])

    def test_split_bytes_fragments_and_pings(self):
        reader = P.FrameReader()
        first = bytes([0x02, 3]) + b"abc"          # binary, not final
        rest = bytes([0x80, 2]) + b"de"            # continuation, final
        ping = bytes([0x89, 1]) + b"p"
        stream = first + ping + rest
        got = []
        for byte in stream:
            got += reader.feed(bytes([byte]))
        self.assertEqual(got, [(9, b"p"), (2, b"abcde")])


class ListenerTest(unittest.TestCase):
    def listener(self, folder, clients):
        queue = list(clients)
        return P.PureplayListener(Path(folder), "v", connect=lambda: queue.pop(0), clock=lambda: "2026-12-13T12:00:00Z")

    def test_off_until_a_tab_says_listen(self):
        with tempfile.TemporaryDirectory() as folder:
            listener = self.listener(folder, [])
            self.assertFalse(listener.read(0)["enabled"])
            listener.set_enabled(True)
            self.assertTrue(self.listener(folder, []).settings["enabled"])   # kept across a restart
            listener.set_enabled(False)
            self.assertFalse(self.listener(folder, []).settings["enabled"])

    def test_a_round_is_kept_and_read_from_a_place(self):
        with tempfile.TemporaryDirectory() as folder:
            client = FakeClient([[HELLO], [PAIRED], [STARTED, SHOT]])
            listener = self.listener(folder, [client])
            listener.set_enabled(True)
            self.assertIsNone(listener.run_once(threading.Event()))
            self.assertEqual([m["type"] for m in client.sent], ["pair", "subscribe", "state.get"])
            self.assertTrue(client.closed)
            read = listener.read(0)
            self.assertEqual([e["n"] for e in read["events"]], [1, 2])
            self.assertEqual(read["events"][1], {"n": 2, "at": "2026-12-13T12:00:00Z", "frame": SHOT})
            self.assertEqual(read["lastSeq"], 2)
            self.assertEqual([e["n"] for e in listener.read(1)["events"]], [2])
            # The token and the place survive a restart; the next connection pairs with the token.
            again = self.listener(folder, [FakeClient([[HELLO]])])
            self.assertEqual((again.settings["token"], again.seq, again.settings["enabled"]), ("tok-1", 2, True))
            self.assertEqual(again.settings["storeId"], listener.settings["storeId"])

    def test_turning_it_off_forgets_the_pairing(self):
        with tempfile.TemporaryDirectory() as folder:
            listener = self.listener(folder, [FakeClient([[HELLO], [PAIRED]])])
            listener.set_enabled(True)
            listener.run_once(threading.Event())
            listener.set_enabled(False)
            self.assertIsNone(json.loads((Path(folder) / "settings.json").read_text())["token"])
            self.assertEqual(listener.read(0)["events"], [])

    def test_a_removed_app_asks_again(self):
        with tempfile.TemporaryDirectory() as folder:
            listener = self.listener(folder, [FakeClient([[HELLO], [PAIRED]])])
            listener.set_enabled(True)
            listener.run_once(threading.Event())
            listener.connect = lambda: FakeClient([[HELLO]], close_code=4401)
            self.assertEqual(listener.run_once(threading.Event()), "token-refused")
            self.assertIsNone(listener.settings["token"])

    def test_pureplay_not_running_is_quiet(self):
        with tempfile.TemporaryDirectory() as folder:
            listener = self.listener(folder, [])
            listener.set_enabled(True)
            def refuse():
                raise ConnectionRefusedError()
            listener.connect = refuse
            self.assertIsNone(listener.run_once(threading.Event()))


if __name__ == "__main__":
    unittest.main()
