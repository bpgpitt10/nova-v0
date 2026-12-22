"""EXPERIMENTAL (21 Dec 2026): Looper talks you through the pick, on this PC, for free.

Piper (MIT, offline, fast on a normal CPU) turns a short line into speech and Windows plays it.
Voices download once, on first use, from Piper's own voice library into
%LOCALAPPDATA%\\Looper\\Companion\\voices (about 60 MB each). Nothing is sent anywhere: the text
stays on the PC. Only Looper's site can ask it to speak (same origin and intent rules as Aim).
"""

from __future__ import annotations

import io
import os
import re
import threading
import urllib.request
import wave
from pathlib import Path
from typing import Callable

SCHEMA_VERSION = "speak.1"
VOICE_BASE = "https://huggingface.co/rhasspy/piper-voices/resolve/v1.0.0/en"
#: Looper's voice id -> Piper model (path under VOICE_BASE, file stem).
VOICES: dict[str, tuple[str, str]] = {
    "american": ("en_US/lessac/medium", "en_US-lessac-medium"),
    "english": ("en_GB/alan/medium", "en_GB-alan-medium"),
    "scottish": ("en_GB/alba/medium", "en_GB-alba-medium"),
    "northern": ("en_GB/northern_english_male/medium", "en_GB-northern_english_male-medium"),
}
MAX_TEXT = 300
_SAFE = re.compile(r"[^A-Za-z0-9 ,.'\u2019!?\-:;%°]")


def voices_dir() -> Path:
    override = os.environ.get("LOOPER_COMPANION_VOICES_DIR")
    if override:
        return Path(override)
    base = os.environ.get("LOCALAPPDATA")
    root = Path(base) if base else Path.home() / "AppData" / "Local"
    return root / "Looper" / "Companion" / "voices"


def clean_text(text: object) -> str:
    """A short plain line: letters, digits and ordinary punctuation only."""
    if not isinstance(text, str):
        return ""
    return re.sub(r"\s+", " ", _SAFE.sub(" ", text)).strip()[:MAX_TEXT]


def engine_error() -> str | None:
    """None when this PC can speak; otherwise why not."""
    try:
        _piper_voice_class()
    except Exception as error:  # package or native library missing
        return f"no-engine:{type(error).__name__}"
    if os.name != "nt":
        return "not-windows"
    return None


def _piper_voice_class():
    """piper-tts 1.9 renamed the package to piper_tts; older builds only have piper."""
    try:
        from piper_tts import PiperVoice  # noqa: PLC0415
    except ImportError:
        from piper import PiperVoice  # noqa: PLC0415
    return PiperVoice


def _download(url: str, target: Path) -> None:
    part = target.with_suffix(target.suffix + ".part")
    with urllib.request.urlopen(url, timeout=60) as response, open(part, "wb") as out:  # noqa: S310 (fixed https host)
        while True:
            chunk = response.read(1 << 16)
            if not chunk:
                break
            out.write(chunk)
    part.replace(target)


def _play_windows(wav: bytes) -> None:
    import winsound  # noqa: PLC0415

    winsound.PlaySound(wav, winsound.SND_MEMORY | winsound.SND_NODEFAULT)


class Speaker:
    """Speaks one line at a time; a newer line replaces one still waiting."""

    def __init__(self, folder: Path | None = None,
                 play: Callable[[bytes], None] | None = None,
                 synthesize: Callable[[str, Path], bytes] | None = None,
                 download: Callable[[str, Path], None] = _download) -> None:
        self.folder = folder or voices_dir()
        self._play = play or _play_windows
        self._synthesize = synthesize or self._piper_wav
        self._download = download
        self._lock = threading.Lock()
        self._loaded: dict[str, object] = {}
        self._downloading: set[str] = set()
        self._failed: dict[str, str] = {}
        self._waiting: tuple[str, str] | None = None
        self._wake = threading.Event()
        self.spoken = 0
        threading.Thread(target=self._run, name="looper-speaker", daemon=True).start()

    def model_path(self, voice: str) -> Path:
        return self.folder / f"{VOICES[voice][1]}.onnx"

    def ready(self, voice: str) -> bool:
        path = self.model_path(voice)
        return path.is_file() and path.with_suffix(".onnx.json").is_file()

    def voice_states(self) -> dict[str, str]:
        with self._lock:
            return {v: "ready" if self.ready(v) else "downloading" if v in self._downloading
                    else f"failed:{self._failed[v]}" if v in self._failed else "not-downloaded" for v in VOICES}

    def _fetch(self, voice: str) -> None:
        folder_url, stem = VOICES[voice]
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            for suffix in (".onnx.json", ".onnx"):
                target = self.folder / f"{stem}{suffix}"
                if not target.is_file():
                    self._download(f"{VOICE_BASE}/{folder_url}/{stem}{suffix}", target)
            with self._lock:
                self._failed.pop(voice, None)
        except Exception as error:
            with self._lock:
                self._failed[voice] = type(error).__name__
        finally:
            with self._lock:
                self._downloading.discard(voice)

    def speak(self, text: object, voice: object) -> dict:
        line = clean_text(text)
        if not line:
            return {"status": "blocked", "reason": "no-text"}
        if voice not in VOICES:
            return {"status": "blocked", "reason": "unknown-voice"}
        if not self.ready(voice):
            with self._lock:
                if voice not in self._downloading:
                    self._downloading.add(voice)
                    threading.Thread(target=self._fetch, args=(voice,), name="looper-voice-download", daemon=True).start()
            return {"status": "downloading", "voice": voice}
        with self._lock:
            self._waiting = (line, voice)
        self._wake.set()
        return {"status": "speaking", "voice": voice}

    def _piper_wav(self, text: str, model: Path) -> bytes:
        PiperVoice = _piper_voice_class()  # noqa: N806

        key = str(model)
        piper_voice = self._loaded.get(key)
        if piper_voice is None:
            piper_voice = PiperVoice.load(str(model))
            self._loaded[key] = piper_voice
        buffer = io.BytesIO()
        with wave.open(buffer, "wb") as wav:
            # piper-tts 1.3 calls it synthesize_wav; 1.2 wrote WAV from synthesize.
            if hasattr(piper_voice, "synthesize_wav"):
                piper_voice.synthesize_wav(text, wav)
            else:
                piper_voice.synthesize(text, wav)
        return buffer.getvalue()

    def _run(self) -> None:
        while True:
            self._wake.wait()
            with self._lock:
                job, self._waiting = self._waiting, None
                self._wake.clear()
            if job is None:
                continue
            line, voice = job
            try:
                wav = self._synthesize(line, self.model_path(voice))
                self._play(wav)
                self.spoken += 1
            except Exception:
                pass  # a line that can't be spoken is skipped; the card still shows it


_SPEAKER: Speaker | None = None
_SPEAKER_LOCK = threading.Lock()


def speaker() -> Speaker:
    global _SPEAKER
    with _SPEAKER_LOCK:
        if _SPEAKER is None:
            _SPEAKER = Speaker()
        return _SPEAKER


def available() -> bool:
    return engine_error() is None
