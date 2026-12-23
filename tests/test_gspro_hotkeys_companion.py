"""EXPERIMENTAL GSPro shortcut presses: what is allowed, and when nothing is sent."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "helpers"))

import gspro_hotkeys as hotkeys  # noqa: E402
import looper_voice as voice  # noqa: E402

CONNECTED = {"status": "connected", "hwnd": 4242, "minimized": False}


class PressHotkeyTest(unittest.TestCase):
    def press(self, name, window=CONNECTED, in_front=True):
        sent = []
        result = hotkeys.press_hotkey(
            name,
            find_window=lambda: window,
            front=lambda hwnd: in_front,
            send=lambda vk, ctrl: sent.append((vk, ctrl)),
        )
        return result, sent

    def test_named_shortcut_is_pressed_once(self):
        result, sent = self.press("flyover")
        self.assertEqual(result, {"status": "sent", "key": "flyover"})
        self.assertEqual(sent, [(0x4F, False)])

    def test_mulligan_uses_ctrl(self):
        result, sent = self.press("mulligan")
        self.assertEqual(result["status"], "sent")
        self.assertEqual(sent, [(0x4D, True)])

    def test_muni_keys_from_its_controls_screen(self):
        # 13 Dec: Muni Golf's own keys (F1 Controls), sent into Muni's window.
        def press(name):
            sent = []
            result = hotkeys.press_hotkey(name, keys=hotkeys.MUNI_HOTKEYS, find_window=lambda: CONNECTED,
                                          front=lambda hwnd: True, send=lambda vk, ctrl: sent.append((vk, ctrl)))
            return result, sent
        self.assertEqual(press("flyover")[1], [(0x48, False)])     # H
        self.assertEqual(press("scorecard")[1], [(0x53, False)])   # S
        self.assertEqual(press("heatmap")[1], [(0x47, False)])     # G
        self.assertEqual(press("mulligan")[1], [(0x4D, False)])    # M, no Ctrl
        self.assertEqual(press("greengrid"), ({"status": "blocked", "reason": "unknown-key"}, []))   # GSPro only

    def test_reset_aim_and_the_rest_of_munis_keys(self):
        self.assertEqual(self.press("aimreset")[1], [(0x41, False)])      # A in GSPro
        self.assertEqual(self.press("skipflyover")[1], [(0x4F, False)])   # the flyover key stops it there
        sent = []
        def press(name):
            sent.clear()
            result = hotkeys.press_hotkey(name, keys=hotkeys.MUNI_HOTKEYS, find_window=lambda: CONNECTED,
                                          front=lambda hwnd: True, send=lambda *keys: sent.append(keys))
            self.assertEqual(result, {"status": "sent", "key": name})
            return sent[0]
        for name, vk in (("aimreset", "R"), ("clubup", "I"), ("clubdown", "K"), ("freecam", "F"), ("teemove", "T")):
            self.assertEqual(press(name), (ord(vk), False), name)
        self.assertEqual(press("skipflyover"), (0x0D, False))
        self.assertEqual(press("nextplayer"), (0xBE, False))
        self.assertEqual(press("prevplayer"), (0xBC, False))
        self.assertEqual(press("fastforward"), (0x20, False, hotkeys.HOLD_S["fastforward"]))   # held down
        self.assertLess(hotkeys.HOLD_S["fastforward"], 3.5)   # the page waits 4 s for an answer
        # One key, one meaning.
        used = list(hotkeys.MUNI_HOTKEYS.values())
        self.assertEqual(len(used), len(set(used)))

    def test_only_named_shortcuts(self):
        for name in ("a", "enter", "", None, 79, "FLYOVER", "alt+f4"):
            result, sent = self.press(name)
            self.assertEqual(result, {"status": "blocked", "reason": "unknown-key"})
            self.assertEqual(sent, [])

    def test_nothing_is_sent_without_gspro_in_front(self):
        for window, in_front, reason in (
            ({"status": "not-connected"}, True, "gspro-not-connected"),
            ({**CONNECTED, "minimized": True}, True, "gspro-minimized"),
            ({"status": "connected", "hwnd": None}, True, "gspro-not-connected"),
            (CONNECTED, False, "gspro-not-in-front"),
        ):
            result, sent = self.press("scorecard", window=window, in_front=in_front)
            self.assertEqual(result["status"], "blocked")
            self.assertEqual(result["reason"], reason)
            self.assertEqual(sent, [])

    def test_every_voice_view_has_a_shortcut(self):
        for key in set(voice.GSPRO_VIEWS.values()):
            self.assertTrue(key in hotkeys.HOTKEYS or key in hotkeys.MUNI_HOTKEYS, key)


if __name__ == "__main__":
    unittest.main()
