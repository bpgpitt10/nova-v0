"""EXPERIMENTAL: press one of GSPro's own keyboard shortcuts.

Used by voice commands ("Looper, flyover"). Only the named shortcuts below can
be sent, one key press per request, and only into a GSPro window that is in
front; nothing here types text or sends arbitrary keys.

Keys are GSPro's default layout (published shortcut lists, Nov 2026):
https://thecoursecontrol.com/guides/gspro-keyboard-shortcuts/ and the
bblanton/gspro-control README agree on every key used here.
"""
from __future__ import annotations

import ctypes
import os
import time
from typing import Callable

SCHEMA_VERSION = "gspro-hotkey-v1"
KEY_HOLD_S = 0.06
MIN_INTERVAL_S = 0.6

VK_CONTROL = 0x11
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_SCANCODE = 0x0008

# name -> (virtual key, needs Ctrl)
HOTKEYS: dict[str, tuple[int, bool]] = {
    "flyover": (0x4F, False),    # O
    "skipflyover": (0x4F, False),  # O  the same key stops it
    "scorecard": (0x54, False),  # T
    "heatmap": (0x59, False),    # Y
    "greengrid": (0x47, False),  # G
    "shotcam": (0x4A, False),    # J
    "pin": (0x50, False),        # P  pin indicator
    "putt": (0x55, False),       # U  putt toggle
    "hideui": (0x48, False),     # H
    "mulligan": (0x4D, True),    # Ctrl+M (mulligans must be enabled in GSPro)
    # Added 9 Dec from GSPro's own list (gspro.gitbook.io keyboard-shortcuts).
    "teeleft": (0x43, False),    # C  ball further left on the tee box
    "teeright": (0x56, False),   # V  ball further right on the tee box
    "rangefinder": (0x52, False),  # R
    "dots": (0x44, False),       # D  vertical dots on the green
    "aimcam": (0x72, False),     # F3 camera: aim point, hole, ball in turn
    "ballcam": (0x35, False),    # 5  camera back on the ball
    "aimreset": (0x41, False),   # A  GSPro's own aim back (its published shortcut list)
    # On Course Practice only; nothing happens in a normal round.
    "gotoball": (0x38, False),   # 8  play the next shot from where the ball finished
    "prevhole": (0x39, False),   # 9
    "nexthole": (0x30, False),   # 0
}

# EXPERIMENTAL (13 Dec): Muni Golf's own keys, from its Controls screen (F1, Brian's screenshot).
# Same names as GSPro's where Muni has the same thing; a GSPro-only name is "unknown-key" here.
MUNI_HOTKEYS: dict[str, tuple[int, bool]] = {
    "flyover": (0x48, False),    # H
    "scorecard": (0x53, False),  # S  toggle scorecard
    "heatmap": (0x47, False),    # G  toggle green heat map
    "mulligan": (0x4D, False),   # M  (no Ctrl in Muni)
    "putt": (0x55, False),       # U  putter
    "hideui": (0x58, False),     # X  hide HUD
    "teeleft": (0xDB, False),    # [  tee shift left
    "teeright": (0xDD, False),   # ]  tee shift right
    "aimcam": (0x59, False),     # Y  aim view
    "ballcam": (0x42, False),    # B  ball view
    "nexthole": (0x4E, False),   # N  next hole
    "replay": (0x56, False),     # V  trigger replay
    "preview": (0x50, False),    # P  toggle shot preview
    "zoom": (0x09, False),       # Tab  toggle zoom
    # Added 23 Dec from a player's full list of its keys (golfsimulatorforum.com, 13 Oct 2026), which
    # agrees with the Controls screen on every key above that both have. Not yet pressed on a sim.
    "aimreset": (0x52, False),   # R  Muni's own aim back
    "skipflyover": (0x0D, False),  # Enter
    "clubup": (0x49, False),     # I
    "clubdown": (0x4B, False),   # K
    "freecam": (0x46, False),    # F  free camera on or off
    "teemove": (0x54, False),    # T  tee move mode (then the arrow keys)
    "nextplayer": (0xBE, False),  # .
    "prevplayer": (0xBC, False),  # ,
    "fastforward": (0x20, False),  # Space, held: speeds up the ball flight or the flyover
}

# Keys that only work while held down. Under the page's 4 s wait for an answer.
HOLD_S = {"fastforward": 2.5}


def _send_keys(vk: int, ctrl: bool, hold_s: float = KEY_HOLD_S) -> None:
    """One real key press (hardware-style scan codes, which Unity reads)."""
    user32 = ctypes.WinDLL("user32", use_last_error=True)

    def press(key: int, up: bool) -> None:
        scan = user32.MapVirtualKeyW(key, 0)
        user32.keybd_event(key, scan, KEYEVENTF_KEYUP if up else 0, 0)

    if ctrl:
        press(VK_CONTROL, False)
        time.sleep(0.02)
    press(vk, False)
    time.sleep(hold_s)
    press(vk, True)
    if ctrl:
        time.sleep(0.02)
        press(VK_CONTROL, True)


def _front_gspro(hwnd: int) -> bool:
    """Bring GSPro to the front (it only reads shortcuts when active)."""
    import gspro_direct_click as native_click

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.GetForegroundWindow.restype = ctypes.c_void_p
    user32.SetForegroundWindow.argtypes = [ctypes.c_void_p]
    native_click._bring_to_front(user32, hwnd)
    return int(user32.GetForegroundWindow() or 0) == hwnd


def press_hotkey(
    name: object,
    *,
    find_window: Callable[[], dict],
    front: Callable[[int], bool] | None = None,
    send: Callable[..., None] | None = None,
    keys: dict[str, tuple[int, bool]] | None = None,
) -> dict:
    """Press the named shortcut (GSPro's keys, or `keys` for another sim). Returns {"status": "sent" | "blocked", ...}."""
    table = HOTKEYS if keys is None else keys
    if not isinstance(name, str) or name not in table:
        return {"status": "blocked", "reason": "unknown-key"}
    vk, ctrl = table[name]
    window = find_window() or {}
    if window.get("status") != "connected":
        return {"status": "blocked", "reason": "gspro-not-connected", "key": name}
    if window.get("minimized"):
        return {"status": "blocked", "reason": "gspro-minimized", "key": name}
    hwnd = window.get("hwnd")
    if not isinstance(hwnd, int) or hwnd <= 0:
        return {"status": "blocked", "reason": "gspro-not-connected", "key": name}
    if front is None or send is None:
        if os.name != "nt":
            return {"status": "blocked", "reason": "windows-only", "key": name}
        front = front or _front_gspro
        send = send or _send_keys
    if not front(hwnd):
        return {"status": "blocked", "reason": "gspro-not-in-front", "key": name}
    if name in HOLD_S:
        send(vk, ctrl, HOLD_S[name])
    else:
        send(vk, ctrl)
    return {"status": "sent", "key": name}
