#!/usr/bin/env python3
"""EXPERIMENTAL (13 Dec 2026): Pureplay rounds, caught by the companion.

Brian, 13 Dec: "Why is PurePlay web? Shouldn't it be built into the companion?" The first build
listened from a Looper tab, so a round played with no tab open was lost: Pureplay can't hand a round
over afterwards. The companion is running whenever the player plays, so it listens instead and keeps
what Pureplay sends in a file. Any Looper tab then reads the file through the companion and saves the
rounds to the player's account, the same way Muni rounds travel.

What this does:
  - Listens whenever Pureplay is running, once a Looper tab where Pureplay capture is switched on has
    told it to (no box for the player to tick; off on the live site until proven, 13 Dec). What it
    hears stays in a file on this PC. Looper asks the player once before any of it is saved to their
    account (Pureplay's terms 3.5 / 4.3); a "no" there turns this listener off (settings.json).
  - Connects to Pureplay's Accessory API on this PC (ws://127.0.0.1:9770/). Pureplay asks the player
    to approve "The Looper" once; the token it gives is kept beside the events.
  - Only listens. It never sends Pureplay a command.
  - Keeps each event as one JSON line in %LOCALAPPDATA%\\Looper\\Companion\\pureplay\\events.jsonl.
    The round is worked out on the site (src/pureplay/pureplayRound.ts), not here.

Protocol: github.com/PureplayGolf/Pureplay-Accessory docs/protocol.md (1.1). The conversation mirrors
src/pureplay/pureplaySession.ts; keep the two in step.

No websocket package is bundled with the companion, so the small client below speaks the protocol
with the standard library only (loopback, no TLS).
"""

from __future__ import annotations

import base64
import json
import os
import secrets
import socket
import struct
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

PUREPLAY_HOST = "127.0.0.1"
PUREPLAY_PORT = 9770
PUREPLAY_SUBPROTOCOL = "binary"
CLIENT_NAME = "The Looper"
SCHEMA_VERSION = "looper-companion-pureplay-v1"
RETRY_SECONDS = 20.0
MAX_EVENTS_BYTES = 8 * 1024 * 1024
MAX_FRAME_BYTES = 4 * 1024 * 1024
EVENTS_PER_READ = 3000


def default_store_dir() -> Path:
    base = os.environ.get("LOCALAPPDATA")
    root = Path(base) if base else Path.home() / "AppData" / "Local"
    return root / "Looper" / "Companion" / "pureplay"


# ---------------------------------------------------------------------------------------------
# The conversation (no socket in it, so it can be tested). Mirrors pureplaySession.ts.

def _obj(value: Any) -> dict[str, Any] | None:
    return value if isinstance(value, dict) else None


class Session:
    def __init__(self, token: str | None, version: str) -> None:
        self.token = token
        self.version = version
        self.paired = False

    def on_message(self, frame: Any) -> dict[str, Any]:
        """send: messages to send. status: the new link status or None. token: present when the
        saved token changes (None forgets it). event: a frame to keep. unsupported: stop."""
        step: dict[str, Any] = {"send": [], "status": None, "event": None}
        message = _obj(frame)
        if message is None:
            return step
        data = _obj(message.get("data")) or {}
        kind = message.get("type")
        if kind == "hello":
            major = data.get("version") if isinstance(data.get("version"), (int, float)) else 1
            if major != 1:
                return {**step, "unsupported": True}
            return {**step, "status": "pairing", "send": [
                {"type": "pair", "data": {"client": CLIENT_NAME, "version": self.version, "token": self.token}}]}
        if kind == "pairing.pending":
            return {**step, "status": "waiting-approval"}
        if kind == "paired":
            self.paired = True
            if isinstance(data.get("token"), str):
                self.token = data["token"]
            return {**step, "status": "listening", "token": self.token, "send": [
                {"type": "subscribe", "id": "looper-subscribe", "data": {"snapshot": True}}]}
        if kind == "response":
            error = _obj(message.get("error")) or _obj(data.get("error")) or {}
            code = error.get("code")
            if message.get("ok") is False:
                # Pureplay's own words for why it said no: an error we don't act on used to vanish here.
                step["detail"] = f"{code or 'error'}: {error.get('message') or ''}"[:200]
                if code == "rate_limited" and isinstance(error.get("retryAfterMs"), (int, float)):
                    step["waitSeconds"] = min(300.0, max(0.0, error["retryAfterMs"] / 1000.0))
            if message.get("ok") is False and not self.paired:
                if code == "unauthorised" and self.token:
                    self.token = None
                    return {**step, "status": "token-refused", "token": None}
                if code in ("unauthorised", "forbidden_scope"):
                    return {**step, "status": "refused"}
            return step
        if kind == "event":
            if message.get("event") == "match.started":
                return {**step, "event": message, "send": [{"type": "state.get", "id": "looper-round-start"}]}
            return {**step, "event": message}
        return step

    def on_close(self, code: int | None) -> str | None:
        if code == 4401:
            return "token-refused" if self.token else "refused"
        if code == 4403:
            return "refused"
        return None


# ---------------------------------------------------------------------------------------------
# A small websocket client (RFC 6455), enough for a local JSON feed.

class SocketClosed(Exception):
    def __init__(self, code: int | None = None) -> None:
        super().__init__(f"closed {code}")
        self.code = code


def encode_frame(payload: bytes, opcode: int = 2, mask: bytes | None = None) -> bytes:
    """One final frame from the client (always masked)."""
    key = mask if mask is not None else secrets.token_bytes(4)
    head = bytes([0x80 | opcode])
    size = len(payload)
    if size < 126:
        head += bytes([0x80 | size])
    elif size < 65536:
        head += bytes([0x80 | 126]) + struct.pack(">H", size)
    else:
        head += bytes([0x80 | 127]) + struct.pack(">Q", size)
    return head + key + bytes(b ^ key[i % 4] for i, b in enumerate(payload))


class FrameReader:
    """Feed it bytes; it hands back whole messages as (opcode, payload). Continuations are joined."""

    def __init__(self) -> None:
        self.buffer = bytearray()
        self.parts: list[bytes] = []
        self.part_opcode = 0

    def feed(self, data: bytes) -> list[tuple[int, bytes]]:
        self.buffer.extend(data)
        out: list[tuple[int, bytes]] = []
        while True:
            if len(self.buffer) < 2:
                return out
            first, second = self.buffer[0], self.buffer[1]
            size = second & 0x7F
            at = 2
            if size == 126:
                if len(self.buffer) < 4:
                    return out
                size = struct.unpack(">H", self.buffer[2:4])[0]
                at = 4
            elif size == 127:
                if len(self.buffer) < 10:
                    return out
                size = struct.unpack(">Q", self.buffer[2:10])[0]
                at = 10
            if size > MAX_FRAME_BYTES:
                raise SocketClosed(1009)
            masked = bool(second & 0x80)
            need = at + (4 if masked else 0) + size
            if len(self.buffer) < need:
                return out
            key = bytes(self.buffer[at:at + 4]) if masked else b""
            start = at + (4 if masked else 0)
            payload = bytes(self.buffer[start:start + size])
            if masked:
                payload = bytes(b ^ key[i % 4] for i, b in enumerate(payload))
            del self.buffer[:need]
            opcode = first & 0x0F
            final = bool(first & 0x80)
            if opcode >= 8:               # close, ping, pong: never split
                out.append((opcode, payload))
                continue
            if opcode != 0:
                self.parts = [payload]
                self.part_opcode = opcode
            else:
                self.parts.append(payload)
            if final:
                out.append((self.part_opcode, b"".join(self.parts)))
                self.parts = []


class WebSocketClient:
    def __init__(self, host: str = PUREPLAY_HOST, port: int = PUREPLAY_PORT, timeout: float = 3.0) -> None:
        self.sock = socket.create_connection((host, port), timeout=timeout)
        key = base64.b64encode(secrets.token_bytes(16)).decode("ascii")
        request = (
            f"GET / HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n"
            f"Sec-WebSocket-Protocol: {PUREPLAY_SUBPROTOCOL}\r\n\r\n"
        )
        self.sock.sendall(request.encode("ascii"))
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = self.sock.recv(4096)
            if not chunk:
                raise SocketClosed()
            head += chunk
            if len(head) > 65536:
                raise SocketClosed()
        status, _, rest = head.partition(b"\r\n\r\n")
        if b" 101 " not in status.split(b"\r\n", 1)[0]:
            raise SocketClosed()
        self.reader = FrameReader()
        self.pending = self.reader.feed(rest) if rest else []
        self.sock.settimeout(1.0)

    def send_json(self, message: dict[str, Any]) -> None:
        # A text frame, as a browser sends a string and as Pureplay's own examples do. Only what Pureplay
        # sends is binary: on a real Pureplay PC (1 Jan 2027) a request sent as binary got no answer.
        self.sock.sendall(encode_frame(json.dumps(message).encode("utf-8"), 1))

    def receive(self) -> list[Any]:
        """Parsed JSON messages that have arrived (possibly none within the second). Raises SocketClosed."""
        messages = self.pending
        self.pending = []
        if not messages:
            try:
                data = self.sock.recv(65536)
            except socket.timeout:
                return []
            if not data:
                raise SocketClosed()
            messages = self.reader.feed(data)
        out: list[Any] = []
        for opcode, payload in messages:
            if opcode == 8:
                raise SocketClosed(struct.unpack(">H", payload[:2])[0] if len(payload) >= 2 else None)
            if opcode == 9:
                self.sock.sendall(encode_frame(payload, 10))
                continue
            if opcode in (1, 2):
                try:
                    out.append(json.loads(payload.decode("utf-8")))
                except (ValueError, UnicodeDecodeError):
                    continue
        return out

    def close(self) -> None:
        try:
            self.sock.sendall(encode_frame(struct.pack(">H", 1000), 8))
        except OSError:
            pass
        try:
            self.sock.close()
        except OSError:
            pass


# ---------------------------------------------------------------------------------------------
# The listener: settings, the events file, and the loop.

class PureplayListener:
    def __init__(self, store_dir: Path, version: str,
                 connect: Callable[[], Any] = WebSocketClient,
                 clock: Callable[[], str] = lambda: datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")) -> None:
        self.dir = Path(store_dir)
        self.version = version
        self.connect = connect
        self.clock = clock
        self.lock = threading.Lock()
        self.status = "off"
        self.detail: str | None = None
        self.wait_seconds = 0.0
        self.wake = threading.Event()
        self.settings = self._read_settings()
        self.seq = self._last_seq()

    # -- files
    @property
    def _settings_path(self) -> Path:
        return self.dir / "settings.json"

    @property
    def _events_path(self) -> Path:
        return self.dir / "events.jsonl"

    def _read_settings(self) -> dict[str, Any]:
        try:
            saved = json.loads(self._settings_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            saved = {}
        saved = saved if isinstance(saved, dict) else {}
        return {
            # Off until a Looper tab where Pureplay is switched on says to listen (13 Dec: Pureplay stays off on
            # the live site until it is proven). No box for the player to tick: the tab says so by itself.
            # Events stay in this file on the PC; Looper asks before saving them (Pureplay's terms 3.5 / 4.3).
            "enabled": saved.get("enabled") is True,
            "token": saved.get("token") if isinstance(saved.get("token"), str) else None,
            # A new id means a new events file: a tab holding an old place starts again from the top.
            "storeId": saved.get("storeId") if isinstance(saved.get("storeId"), str) else secrets.token_hex(8),
        }

    def _write_settings(self) -> None:
        try:
            self.dir.mkdir(parents=True, exist_ok=True)
            self._settings_path.write_text(json.dumps(self.settings), encoding="utf-8")
        except OSError:
            pass   # the round is still listened to; the choice is asked for again after a restart

    def _lines(self) -> list[str]:
        try:
            return self._events_path.read_text(encoding="utf-8").splitlines()
        except OSError:
            return []

    def _last_seq(self) -> int:
        for line in reversed(self._lines()):
            try:
                return int(json.loads(line)["n"])
            except (ValueError, KeyError, TypeError):
                continue
        return 0

    def _keep(self, frame: Any) -> None:
        with self.lock:
            self.seq += 1
            line = json.dumps({"n": self.seq, "at": self.clock(), "frame": frame}, separators=(",", ":"))
            try:
                self.dir.mkdir(parents=True, exist_ok=True)
                with self._events_path.open("a", encoding="utf-8") as handle:
                    handle.write(line + "\n")
                if self._events_path.stat().st_size > MAX_EVENTS_BYTES:
                    lines = self._lines()
                    self._events_path.write_text("\n".join(lines[len(lines) // 2:]) + "\n", encoding="utf-8")
            except OSError:
                pass

    # -- what the site asks
    def set_enabled(self, enabled: bool) -> None:
        with self.lock:
            if enabled == self.settings["enabled"]:
                return
            # Turning it off forgets the pairing too, as the box on the Rounds page says.
            self.settings = {**self.settings, "enabled": enabled, **({} if enabled else {"token": None})}
            self._write_settings()
            if not enabled:
                self.status = "off"
        self.wake.set()

    def read(self, after: int) -> dict[str, Any]:
        with self.lock:
            enabled, status, store_id, last = self.settings["enabled"], self.status, self.settings["storeId"], self.seq
            events = []
            if enabled:
                for line in self._lines():
                    try:
                        entry = json.loads(line)
                    except ValueError:
                        continue
                    if isinstance(entry, dict) and isinstance(entry.get("n"), int) and entry["n"] > after:
                        events.append(entry)
                        if len(events) >= EVENTS_PER_READ:
                            break
        return {"status": status if enabled else "off", "detail": self.detail, "enabled": enabled, "storeId": store_id,
                "lastSeq": last, "events": events}

    # -- the loop
    def _set_status(self, status: str) -> None:
        with self.lock:
            if self.settings["enabled"]:
                self.status = status

    def _enabled(self) -> bool:
        with self.lock:
            return bool(self.settings["enabled"])

    def run_once(self, stop: threading.Event) -> str | None:
        """One connection, start to finish. Returns why it ended: a status to show, or None (look again)."""
        session = Session(self.settings["token"], self.version)
        try:
            client = self.connect()
        except (OSError, SocketClosed):
            return None
        ended: str | None = None
        try:
            while not stop.is_set() and self._enabled():
                for frame in client.receive():
                    step = session.on_message(frame)
                    if step.get("detail"):
                        self.detail = step["detail"]
                    if step.get("waitSeconds"):
                        self.wait_seconds = step["waitSeconds"]
                    if step["status"] in ("waiting-approval", "listening"):
                        self.detail = None
                    if step.get("unsupported"):
                        return "unsupported"
                    if "token" in step:
                        with self.lock:
                            self.settings = {**self.settings, "token": step["token"]}
                            self._write_settings()
                    if step["status"]:
                        self._set_status(step["status"])
                    for out in step["send"]:
                        client.send_json(out)
                    if step["status"] in ("token-refused", "refused"):
                        return step["status"]
                    if step["event"] is not None:
                        self._keep(step["event"])
        except SocketClosed as closed:
            ended = session.on_close(closed.code)
            if ended == "token-refused":
                with self.lock:
                    self.settings = {**self.settings, "token": None}
                    self._write_settings()
        except OSError:
            ended = None
        finally:
            try:
                client.close()
            except Exception:
                pass
        return ended

    def run_forever(self, stop: threading.Event, retry_seconds: float = RETRY_SECONDS) -> None:
        while not stop.is_set():
            if not self._enabled():
                self.wake.wait(timeout=5.0)
                self.wake.clear()
                continue
            self._set_status("looking" if self.status in ("off", "listening", "pairing") else self.status)
            try:
                ended = self.run_once(stop)
            except Exception:   # never take the companion down over Pureplay
                ended = None
            if ended == "token-refused":
                continue        # ask the player to approve again, straight away
            self._set_status(ended or "looking")
            if ended == "unsupported":
                # A Pureplay this build can't read: look again only when the choice is made again.
                self.wake.wait(timeout=600.0)
            else:
                # Told to wait (a request just timed out or was turned down): asking sooner shows no prompt.
                self.wake.wait(timeout=max(retry_seconds, self.wait_seconds))
                self.wait_seconds = 0.0
            self.wake.clear()
