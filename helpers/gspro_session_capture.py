"""EXPERIMENTAL session capture (19 Dec 2026): keep everything GSPro writes while you play.

For learning how scrambles and online rounds work before Looper supports them. Brian, 19 Dec:
stop throwing away things that are useful. Nothing here is uploaded; it all stays on this PC in
%LOCALAPPDATA%\\Looper\\Companion\\captures\\<when the companion started>\\:

  events.jsonl   one line per thing that happened (a new round-file version, log growth, a file
                 that changed in GSPro's folders, a screenshot), with a short summary
  round\\        every version of currentRound.dat, whole (gzip), CurrentShot and all
  logs\\         everything appended to output_log.txt, Player.log and Player-prev.log (GSPro
                 overwrites these at each start, so they are otherwise lost)
  files\\        copies of other small GSPro files that change (settings, online/lobby files...)
  db\\           GSPro.db snapshots (SQLite backup, at most one every 2 minutes)
  screens\\      the GSPro window: on each new round-file version (and 3 s after), and every 10 s

Read-only toward GSPro: never writes in its folders, never sends input. Course files (.gkd and
the like) are never copied. Stops writing once the session folder reaches 4 GB, and starts nothing new once all sessions
together pass 20 GB; it never deletes anything. Turned off
by creating a file named capture-off in the captures folder.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import sqlite3
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

POLL_SECONDS = 1.0
INVENTORY_SECONDS = 10.0
SCREEN_EVERY_SECONDS = 10.0
SCREEN_AFTER_ROUND_SECONDS = 3.0
DB_EVERY_SECONDS = 120.0
MAX_SESSION_BYTES = 4 * 1024 ** 3
# All sessions together: past this a new session writes nothing (nothing old is ever deleted).
MAX_CAPTURES_BYTES = 20 * 1024 ** 3
MAX_LOG_READ_BYTES = 8 * 1024 ** 2
MAX_ROUND_BYTES = 64 * 1024 ** 2
MAX_COPY_BYTES = 10 * 1024 ** 2
MAX_INVENTORY_ENTRIES = 20000
SCREEN_MAX_WIDTH = 1920
LOG_FILES = ("output_log.txt", "Player.log", "Player-prev.log")
# Small files worth copying when they change. Course files and binaries never are.
COPY_EXTENSIONS = frozenset({
    ".json", ".txt", ".log", ".dat", ".xml", ".cfg", ".ini", ".csv", ".yaml", ".yml", ".config", "",
})
SKIP_DIR_NAMES = frozenset({
    "courses", "course", "gkd", "cache", "caches", "shadercache", "gicache", "unity", "crashes",
    "__pycache__", "monobleedingedge", "gspro_data", "managed", "plugins", "streamingassets",
})
SKIP_EXTENSIONS = frozenset({".gkd", ".unity3d", ".bundle", ".assets", ".resource", ".dll", ".exe", ".pdb"})


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def default_captures_dir() -> Path:
    override = os.environ.get("LOOPER_COMPANION_CAPTURE_DIR")
    if override:
        return Path(override)
    base = os.environ.get("LOCALAPPDATA")
    root = Path(base) if base else Path.home() / "AppData" / "Local"
    return root / "Looper" / "Companion" / "captures"


def summarize_round_file(text: str) -> dict:
    """What a version of currentRound.dat holds, in a few fields (the whole file is kept too)."""
    try:
        parsed = json.loads(text)
    except ValueError:
        return {"parsed": False}
    summary: dict = {"parsed": True}
    records: list[dict] = []
    if isinstance(parsed, list):
        records = [r for r in parsed if isinstance(r, dict)]
        summary["rootKeys"] = None
    elif isinstance(parsed, dict):
        summary["rootKeys"] = sorted(parsed.keys())
        for value in parsed.values():
            if isinstance(value, list):
                records.extend(r for r in value if isinstance(r, dict))
        current = parsed.get("CurrentShot") or parsed.get("currentShot")
        if isinstance(current, dict):
            summary["currentShot"] = {k: current.get(k) for k in (
                "RoundID", "Hole", "HoleShot", "GlobalShotNumber", "PlayerName", "UserGuid",
                "StartingSurface", "DistanceToPin") if k in current}
        # Any other root value that isn't the shot list: small ones in full (game mode, players...).
        others = {k: v for k, v in parsed.items()
                  if not isinstance(v, list) and k not in ("CurrentShot", "currentShot")}
        if others and len(json.dumps(others, default=str)) <= 4000:
            summary["otherRootValues"] = others
    summary["records"] = len(records)
    rounds: dict[str, int] = {}
    players: dict[str, int] = {}
    for record in records:
        rounds[str(record.get("RoundID"))] = rounds.get(str(record.get("RoundID")), 0) + 1
        name = record.get("PlayerName") or record.get("UserGuid")
        if name is not None:
            players[str(name)] = players.get(str(name), 0) + 1
    summary["recordsByRound"] = rounds
    summary["recordsByPlayer"] = players
    if records:
        last = max(records, key=lambda r: (r.get("GlobalShotNumber") or 0) if isinstance(r.get("GlobalShotNumber"), (int, float)) else 0)
        summary["latestRecord"] = {k: last.get(k) for k in (
            "RoundID", "ShotID", "Hole", "HoleShot", "GlobalShotNumber", "PlayerName",
            "StartingSurface", "EndingSurface", "DistanceToPin") if k in last}
        keys: set[str] = set()
        for record in records:
            keys.update(record.keys())
        summary["recordKeys"] = sorted(keys)
    return summary


class SessionCapture:
    """Polls GSPro's files and writes everything new into one session folder."""

    def __init__(
        self,
        captures_dir: Path,
        data_dir: Callable[[], Path | None],
        install_dir: Callable[[], Path | None] = lambda: None,
        screenshot: Callable[[], bytes | None] | None = None,
        clock: Callable[[], float] = time.monotonic,
        max_session_bytes: int = MAX_SESSION_BYTES,
        session_name: str | None = None,
    ) -> None:
        self._captures_dir = captures_dir
        self._data_dir = data_dir
        self._install_dir = install_dir
        self._screenshot = screenshot
        self._clock = clock
        self._max_bytes = max_session_bytes
        name = session_name or datetime.now().strftime("%Y-%m-%d_%H%M%S")
        self.session_dir = captures_dir / name
        self._lock = threading.Lock()
        self._bytes = 0
        self._seq = 0
        self._full = False
        self._round_stat: tuple[int, int] | None = None
        self._round_hash: str | None = None
        self._log_offsets: dict[str, int] = {}
        self._log_segments: dict[str, int] = {}
        self._inventory: dict[str, tuple[int, int]] | None = None
        self._last_inventory = -1e9
        self._last_screen = -1e9
        self._screen_due_at: float | None = None
        self._db_stat: tuple[int, int] | None = None
        self._last_db = -1e9
        self.counts = {"round": 0, "log": 0, "file": 0, "db": 0, "screen": 0, "errors": 0}

    # ---- writing -------------------------------------------------------------------------------

    def enabled(self) -> bool:
        return not (self._captures_dir / "capture-off").exists()

    def _room(self, size: int) -> bool:
        if self._bytes + size > self._max_bytes:
            if not self._full:
                self._full = True
                self._event({"kind": "capture-full", "bytes": self._bytes})
            return False
        return True

    def _write(self, relative: str, data: bytes) -> str | None:
        if not self._room(len(data)):
            return None
        path = self.session_dir / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "wb") as handle:
            handle.write(data)
        self._bytes += len(data)
        return relative.replace("\\", "/")

    def _append(self, relative: str, data: bytes) -> bool:
        if not self._room(len(data)):
            return False
        path = self.session_dir / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "ab") as handle:
            handle.write(data)
        self._bytes += len(data)
        return True

    def _event(self, event: dict) -> None:
        line = json.dumps({"at": _utc_iso(), **event}, separators=(",", ":"), default=str) + "\n"
        path = self.session_dir / "events.jsonl"
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(line)
        self._bytes += len(line)

    def _next(self) -> int:
        self._seq += 1
        return self._seq

    # ---- one pass ------------------------------------------------------------------------------

    def poll_once(self) -> None:
        if not self.enabled():
            return
        with self._lock:
            data_dir = self._data_dir()
            now = self._clock()
            for step in (
                lambda: self._capture_round(data_dir, now),
                lambda: self._capture_logs(data_dir),
                lambda: self._capture_db(data_dir, now),
                lambda: self._capture_inventory(data_dir, now),
                lambda: self._capture_screen(now),
            ):
                try:
                    step()
                except Exception as error:  # one failing step never stops the others
                    self.counts["errors"] += 1
                    if self.counts["errors"] <= 50:
                        self._event({"kind": "error", "error": f"{type(error).__name__}: {error}"})
            self._write_status()

    def _capture_round(self, data_dir: Path | None, now: float) -> None:
        if data_dir is None:
            return
        path = data_dir / "currentRound.dat"
        try:
            info = path.stat()
        except OSError:
            return
        stat = (info.st_size, info.st_mtime_ns)
        if stat == self._round_stat or info.st_size > MAX_ROUND_BYTES:
            return
        self._round_stat = stat
        data = path.read_bytes()
        digest = hashlib.sha1(data).hexdigest()
        if digest == self._round_hash:
            return
        self._round_hash = digest
        seq = self._next()
        stamp = datetime.now().strftime("%H%M%S_%f")[:-3]
        saved = self._write(f"round/{seq:06d}_{stamp}.dat.gz", gzip.compress(data, 6))
        self.counts["round"] += 1
        self._event({
            "kind": "round", "seq": seq, "file": saved, "bytes": len(data), "sha1": digest,
            "summary": summarize_round_file(data.decode("utf-8", errors="replace")),
        })
        # The screen right now and a few seconds later (after GSPro moves on).
        self._take_screen("round-change", seq)
        self._screen_due_at = now + SCREEN_AFTER_ROUND_SECONDS

    def _capture_logs(self, data_dir: Path | None) -> None:
        if data_dir is None:
            return
        for name in LOG_FILES:
            path = data_dir / name
            try:
                size = path.stat().st_size
            except OSError:
                continue
            offset = self._log_offsets.get(name)
            segment = self._log_segments.get(name, 0)
            if offset is None:
                # First look: keep what is already there too (the start of this GSPro session).
                offset = 0
            if size < offset:
                # GSPro restarted and began a new file: a new segment from the top.
                segment += 1
                offset = 0
                self._event({"kind": "log-restart", "log": name, "segment": segment})
            if size == offset:
                self._log_offsets[name] = offset
                self._log_segments[name] = segment
                continue
            with open(path, "rb") as handle:
                handle.seek(offset)
                data = handle.read(min(size - offset, MAX_LOG_READ_BYTES))
            target = f"logs/{name}.{segment:03d}.txt"
            if self._append(target, data):
                self.counts["log"] += 1
                offset += len(data)
            self._log_offsets[name] = offset
            self._log_segments[name] = segment

    def _capture_db(self, data_dir: Path | None, now: float) -> None:
        if data_dir is None or now - self._last_db < DB_EVERY_SECONDS:
            return
        path = data_dir / "GSPro.db"
        try:
            info = path.stat()
        except OSError:
            return
        stat = (info.st_size, info.st_mtime_ns)
        if stat == self._db_stat:
            return
        if not self._room(info.st_size):
            return
        self._last_db = now
        self._db_stat = stat
        seq = self._next()
        target = self.session_dir / f"db/{seq:06d}_GSPro.db"
        target.parent.mkdir(parents=True, exist_ok=True)
        source = sqlite3.connect(f"file:{path.as_posix()}?mode=ro", uri=True, timeout=2)
        try:
            dest = sqlite3.connect(str(target))
            try:
                source.backup(dest)
            finally:
                dest.close()
        finally:
            source.close()
        self._bytes += target.stat().st_size
        self.counts["db"] += 1
        self._event({"kind": "db", "seq": seq, "file": f"db/{target.name}", "bytes": target.stat().st_size})

    def _walk(self, root: Path, depth: int) -> dict[str, tuple[int, int]]:
        found: dict[str, tuple[int, int]] = {}
        stack: list[tuple[Path, int]] = [(root, 0)]
        while stack and len(found) < MAX_INVENTORY_ENTRIES:
            folder, level = stack.pop()
            try:
                entries = list(os.scandir(folder))
            except OSError:
                continue
            for entry in entries:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        if level < depth and entry.name.lower() not in SKIP_DIR_NAMES:
                            stack.append((Path(entry.path), level + 1))
                        continue
                    if Path(entry.name).suffix.lower() in SKIP_EXTENSIONS:
                        continue
                    info = entry.stat(follow_symlinks=False)
                except OSError:
                    continue
                found[str(Path(entry.path).relative_to(root))] = (info.st_size, info.st_mtime_ns)
        return found

    def _capture_inventory(self, data_dir: Path | None, now: float) -> None:
        if now - self._last_inventory < INVENTORY_SECONDS:
            return
        self._last_inventory = now
        roots: dict[str, Path] = {}
        if data_dir is not None:
            roots["data"] = data_dir
        install = self._install_dir()
        if install is not None:
            roots["install"] = install
        current: dict[str, tuple[int, int]] = {}
        for label, root in roots.items():
            for relative, stat in self._walk(root, 4 if label == "data" else 2).items():
                current[f"{label}/{relative}"] = stat
        previous = self._inventory
        self._inventory = current
        if previous is None:
            self._event({"kind": "inventory", "files": {k: list(v) for k, v in sorted(current.items())}})
            # Keep a first copy of the small files that may matter (settings and the like).
            for key in sorted(current):
                self._maybe_copy(roots, key, "first")
            return
        for key in sorted(set(previous) | set(current)):
            before, after = previous.get(key), current.get(key)
            if before == after:
                continue
            change = "added" if before is None else "removed" if after is None else "modified"
            self._event({"kind": "file", "change": change, "path": key, "size": after[0] if after else None})
            if after is not None:
                self._maybe_copy(roots, key, change)

    def _maybe_copy(self, roots: dict[str, Path], key: str, reason: str) -> None:
        label, _, relative = key.partition("/")
        name = Path(relative).name
        if label == "data" and (name in LOG_FILES or name in ("currentRound.dat", "GSPro.db")):
            return  # captured on their own
        if Path(name).suffix.lower() not in COPY_EXTENSIONS:
            return
        source = roots[label] / relative
        try:
            size = source.stat().st_size
        except OSError:
            return
        if size > MAX_COPY_BYTES:
            return
        try:
            data = source.read_bytes()
        except OSError:
            return
        seq = self._next()
        flat = relative.replace("\\", "__").replace("/", "__")
        saved = self._write(f"files/{label}__{flat}/{seq:06d}", data)
        if saved:
            self.counts["file"] += 1
            if reason != "first":
                self._event({"kind": "file-copy", "path": key, "file": saved, "bytes": len(data)})

    def _capture_screen(self, now: float) -> None:
        if self._screenshot is None:
            return
        if self._screen_due_at is not None and now >= self._screen_due_at:
            self._screen_due_at = None
            self._take_screen("after-round-change", None)
            return
        if now - self._last_screen >= SCREEN_EVERY_SECONDS:
            self._take_screen("every-10s", None)

    def _take_screen(self, reason: str, round_seq: int | None) -> None:
        if self._screenshot is None:
            return
        self._last_screen = self._clock()
        try:
            jpeg = self._screenshot()
        except Exception:
            jpeg = None
        if not jpeg:
            return
        seq = self._next()
        stamp = datetime.now().strftime("%H%M%S_%f")[:-3]
        saved = self._write(f"screens/{seq:06d}_{stamp}.jpg", jpeg)
        if saved:
            self.counts["screen"] += 1
            self._event({"kind": "screen", "reason": reason, "file": saved, "roundSeq": round_seq})

    def _write_status(self) -> None:
        status = {
            "updatedAt": _utc_iso(), "session": self.session_dir.name, "bytes": self._bytes,
            "capBytes": self._max_bytes, "full": self._full, "counts": self.counts,
        }
        path = self.session_dir / "status.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(status, indent=2), encoding="utf-8")

    def run_forever(self, stop: threading.Event) -> None:
        self._event({"kind": "start", "pid": os.getpid()})
        while not stop.is_set():
            self.poll_once()
            stop.wait(POLL_SECONDS)


def gspro_window_jpeg() -> bytes | None:
    """The GSPro window as a JPEG (Windows only), scaled to at most 1920 wide."""
    import cv2  # noqa: PLC0415  (bundled with the companion)
    import numpy as np  # noqa: PLC0415
    import gspro_native_discovery as native  # noqa: PLC0415
    import gspro_window_capture as capture  # noqa: PLC0415

    window = native.find_gspro_window(prefer_largest=True)
    if not isinstance(window, dict) or window.get("status") != "connected":
        return None
    result = capture.probe_gspro_capture(window, keep_pixels=True)
    pixels = result.get("_private_bgra")
    if not pixels:
        return None
    width, height = int(result["windowWidth"]), int(result["windowHeight"])
    frame = np.frombuffer(pixels, dtype=np.uint8).reshape(height, width, 4)[:, :, :3]
    if width > SCREEN_MAX_WIDTH:
        scale = SCREEN_MAX_WIDTH / width
        frame = cv2.resize(frame, (SCREEN_MAX_WIDTH, int(height * scale)), interpolation=cv2.INTER_AREA)
    ok, encoded = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), 70])
    return encoded.tobytes() if ok else None


def captures_total_bytes(captures_dir: Path) -> int:
    total = 0
    for folder, _dirs, files in os.walk(captures_dir):
        for name in files:
            try:
                total += (Path(folder) / name).stat().st_size
            except OSError:
                pass
    return total
