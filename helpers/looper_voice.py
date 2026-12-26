"""EXPERIMENTAL: local voice commands for Looper.

"Looper, arm three wood" / "Looper, lock the three wood" -> {"action": "arm", "club": "3W"}

Everything voice-related lives in this module so it can be merged into the
companion, or left out, as one piece. The companion calls three things:
``available()``, ``LISTENER.poll(since)`` and ``selftest(wav)``.

Design:
  * Speech is recognised on this PC by Vosk with a small English model that
    sits next to the executable (``voice/model``). No audio leaves the PC and
    none is stored.
  * The microphone is only open while the Looper page is asking for commands
    (it polls); a few seconds after the page stops, the microphone closes.
  * The recogniser is given a fixed list of phrases, so chatter, a TV or a
    ball strike cannot become a command, and a command only counts when it
    follows a wake word in the same breath.
  * This module never sends input to GSPro. It only reports what it heard;
    the Looper page decides what to do with it.
"""
from __future__ import annotations

import json
import os
import sys
import threading
import time
import wave
from collections import deque
from pathlib import Path

SCHEMA_VERSION = "voice-commands-v2"
SAMPLE_RATE = 16000
BLOCK_FRAMES = 4000  # 0.25 s
KEEPALIVE_S = 6.0  # the page polls about twice a second
DUPLICATE_WINDOW_S = 1.5
RETRY_AFTER_FAILURE_S = 5.0  # no microphone: try again now and then, not on every poll
MAX_EVENTS = 50

# "caddy" is the same word to a listener; the recogniser may spell it either way.
WAKE_WORDS = ("looper", "caddie", "caddy")
# After a wake word on its own, a command may follow without repeating it.
WAKE_WINDOW_S = 5.0

_NUMBERS = {
    1: "one", 2: "two", 3: "three", 4: "four", 5: "five",
    6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten",
    11: "eleven", 12: "twelve", 13: "thirteen", 14: "fourteen", 15: "fifteen",
    16: "sixteen", 17: "seventeen", 18: "eighteen", 19: "nineteen",
    20: "twenty", 30: "thirty",
}
_NUMBER_VALUES = {word: value for value, word in _NUMBERS.items()}
DEFAULT_AIM_YARDS = 3  # "aim left" with no number: one aim step
MAX_AIM_YARDS = 30


def _club_phrases() -> dict[str, str]:
    """Spoken club name -> Looper club id (src/lib/bagConfig.ts)."""
    clubs = {"driver": "Driver", "mini driver": "Mini Driver"}
    for number in (2, 3, 4, 5, 7, 9):
        clubs[f"{_NUMBERS[number]} wood"] = f"{number}W"
    for number in (2, 3, 4, 5, 6, 7):
        clubs[f"{_NUMBERS[number]} hybrid"] = f"{number}H"
        clubs[f"{_NUMBERS[number]} rescue"] = f"{number}H"
    for number in range(1, 10):
        clubs[f"{_NUMBERS[number]} iron"] = f"{number}i"
    for spoken, club in (("pitching", "PW"), ("approach", "AW"), ("gap", "GW"),
                         ("sand", "SW"), ("lob", "LW")):
        clubs[f"{spoken} wedge"] = club
        clubs[spoken] = club
    return clubs


CLUB_PHRASES = _club_phrases()

# ---- How people actually say it -------------------------------------------
# Several wordings per command. The recogniser matches sounds, not meaning, so
# every wording here is a deliberate addition: each extra word is one more
# thing chatter can be mistaken for. Add what players really say (the miss
# log on their account shows it), not every synonym.

# Said around a command and ignored: "give me the three wood", "show flyover".
# No "to" or "for": they sound like "two" and "four".
FILLER_WORDS = frozenset((
    "the", "a", "my", "me", "please", "give", "get", "show", "open", "use",
    "hit", "with", "switch", "change", "grab", "take", "pull", "want", "i",
    "need", "now", "go", "can", "you", "we",
))

# Lets go of the club, nothing else.
CLEAR_PHRASES = frozenset(("cancel", "never mind", "stop"))
# Back to how the sim had it (Brian, 23 Dec): the club is unlocked and the sim's own aim comes back
# (its reset-aim key). With "Every shot" on, Looper aims without being asked, so this is the way out.
# "wind" phrases keep "reset wind"; "your line" is still Looper's own aim (AIM_RESET_PHRASES).
RESET_PHRASES = frozenset(
    ("reset", "disarm", "clear", "unlock", "release", "start over", "aim reset", "let go", "drop it",
     "default aim", "default line", "game aim", "game line", "normal aim")
    + tuple(f"{verb} {what}" for verb in ("reset", "clear") for what in ("aim", "line", "shot", "it", "club", "all", "everything"))
    + tuple(f"{verb} {what}" for verb in ("disarm", "unlock", "release") for what in ("aim", "it", "that", "club", "shot"))
    + tuple(f"undo {what}" for what in ("aim", "line", "that", "it"))
    + ("reset aim line", "clear aim line", "disarm and reset", "reset and disarm")
)
CONFIRM_PHRASES = frozenset(("confirm", "yes", "do it", "yes do it"))
# Arm whatever club the screen is showing.
ARM_SHOWN_PHRASES = frozenset((
    "arm", "arm it", "arm that", "arm that one", "that one", "lock it", "lock it in", "send it",
))
# The same aim again, for whatever is on screen: the button's "tap to retry" (Brian, 21 Nov).
RETRY_PHRASES = frozenset(("retry", "try again", "again", "redo", "re aim", "aim again", "do it again"))
# Arm Looper's own pick, even if another club is being looked at.
ARM_RECOMMENDED_PHRASES = frozenset((
    "your call", "your pick", "your club", "arm your pick", "arm your call",
    "recommended", "arm recommended", "play", "arm play",
))
# The card's two views (the Simple / Details switch on the card, Brian 9 Dec).
# "show" is filler, so "show details" is "details".
VIEW_PHRASES = {
    "details": "details", "detailed": "details", "detailed view": "details", "details view": "details",
    "full view": "details", "full card": "details",
    "simple": "simple", "simple view": "simple", "simple card": "simple", "hide details": "simple",
}
# The Details panel in the page header (what the companion heard, follow state).
DIAGNOSTICS_PHRASES = frozenset(("diagnostics", "hide diagnostics"))
# The switches over the shot map.
MAP_LAYER_PHRASES = {
    "ninety five": "95", "ninety five percent": "95",
    "practice shots": "practice", "practice": "practice",
    "risk tail": "risk", "risk": "risk",
}
# "lock" is the core word for arming (Brian, 9 Dec): "lock seven iron", "lock in the seven
# iron", "lock it in". Anything "arm" does, "lock" does.
ARM_WORDS = frozenset(("arm", "lock"))
# The three aim lines on the map, for the club on screen. Said alone it shows
# the line; with "arm" in front it arms it.
AIM_LINE_PHRASES = {
    "best": "best", "best line": "best", "best aim": "best",
    "second best": "second", "second best line": "second", "second line": "second", "second": "second",
    "safest": "safest", "safest line": "safest", "safe line": "safest", "safe": "safest", "safe one": "safest",
}
# Chip shots around the green (Brian, 21 Nov): "Looper, pitch", "show me the flop shot".
# Said alone it shows that chip; with "arm" in front it aims it. Not "lob": that is the lob wedge.
CHIP_PHRASES = {
    "bump and run": "bump", "bump": "bump", "bump run": "bump",
    "chip": "chip", "chip shot": "chip",
    "pitch": "pitch", "pitch shot": "pitch",
    "flop": "flop", "flop shot": "flop",
    # Partial wedges, 40 yd to the shortest club (Brian, 23 Nov): the four flights on the Wedge Lab
    # card. Same command as a chip; the page shows whichever card the distance calls for.
    # "flight it" and "flight" are how "flighted" tends to be heard.
    "runner": "runner", "runner shot": "runner", "run it": "runner",
    "flighted": "flighted", "flighted shot": "flighted", "flighted wedge": "flighted",
    "flight it": "flighted", "flight": "flighted",
    "standard": "standard", "standard shot": "standard", "stock": "standard", "stock shot": "standard",
    "high": "high", "high shot": "high", "high one": "high",
}
# Back to Looper's own line, club still locked in.
AIM_RESET_PHRASES = frozenset((
    "aim center", "center", "center it", "center aim",
    "your line", "aim your line", "back center", "your aim", "aim your aim",
))
# Any of these with "wind" (or "wind" alone) re-reads the wind.
WIND_VERBS = frozenset(("refresh", "update", "new", "fix", "check", "reset", "read", "reread"))
# "refresh" with no "wind": read GSPro's screen again. In on-course practice that is the yardage after a
# ball is dropped somewhere new, as the card's Refresh button does (Brian, 26 Dec).
REFRESH_PHRASES = frozenset(f"{verb}{what}" for verb in ("refresh", "update")
                            for what in ("", " it", " shot", " yards", " distance", " screen"))
# The last shot, on the Practice Range (Brian, 26 Dec): "Looper, delete", "Looper, felt perfect", "Looper,
# mishit". Whole phrases only, so a club or an aim never deletes a shot. "mishit" may not be in the small
# model's words; it is listened for as the two words it sounds like.
def _shot_marks() -> dict[str, str]:
    marks = {f"{verb}{what}": "delete" for verb in ("delete", "remove")
             for what in ("", " it", " that", " shot", " that shot", " last shot", " that one", " last one")}
    marks |= {phrase: "perfect" for phrase in (
        "perfect", "felt perfect", "that felt perfect", "perfect shot", "pure", "felt pure", "that was pure", "that was perfect")}
    marks |= {phrase: "mishit" for phrase in (
        "mishit", "miss hit", "a miss hit", "that was a miss hit", "bad shot", "bad strike", "bad contact", "bad swing")}
    marks |= {phrase: "undo" for phrase in ("undo delete", "bring it back", "put it back", "keep it")}
    return marks


SHOT_MARKS = _shot_marks()
AIM_VERBS = frozenset(("aim", "move", "it"))
AIM_QUALIFIERS = frozenset(("yards", "yard", "more", "little", "bit", "over"))
CLUB_STEP_UP = frozenset(("up", "more", "longer"))
CLUB_STEP_DOWN = frozenset(("down", "less", "shorter"))

# GSPro's own views. Recognised so they are never mistaken for a club
# ("flyover" used to come out as "five wood"); the page decides what to do.
GSPRO_VIEWS = {
    "flyover": "flyover",
    "fly over": "flyover",
    "overview": "flyover",
    "hole overview": "flyover",
    # GSPro's flyover key starts and stops it, so ending one is the same key press there (said with no
    # flyover running, it starts one). Muni Golf has its own key to skip it.
    "end flyover": "skipflyover",
    "cancel flyover": "skipflyover",
    "stop flyover": "skipflyover",
    "kill flyover": "skipflyover",
    "escape flyover": "skipflyover",
    "exit flyover": "skipflyover",
    "skip flyover": "skipflyover",
    "hole flyover": "flyover",
    "play flyover": "flyover",
    "start flyover": "flyover",
    "fly hole": "flyover",
    "hole preview": "flyover",
    "preview hole": "flyover",
    "scorecard": "scorecard",
    "scores": "scorecard",
    "hide scorecard": "scorecard",
    "close scorecard": "scorecard",
    "score card": "scorecard",
    "card": "scorecard",
    "score": "scorecard",
    "mulligan": "mulligan",
    "do over": "mulligan",
    "breakfast ball": "mulligan",
    "hit again": "mulligan",
    "heat map": "heatmap",
    "slope map": "heatmap",
    "green map": "heatmap",
    "green slope": "heatmap",
    "slopes": "heatmap",
    "hide heat map": "heatmap",
    "green grid": "greengrid",
    "grid": "greengrid",
    "shot cam": "shotcam",
    "shot camera": "shotcam",
    "pin": "pin",
    "flag": "pin",
    "pin indicator": "pin",
    "putt mode": "putt",
    "putting mode": "putt",
    "putter": "putt",
    "putting": "putt",
    "hide": "hideui",
    "hide screen": "hideui",
    "hide display": "hideui",
    "hide everything": "hideui",
    "clear screen": "hideui",
    "tee left": "teeleft",
    "tee right": "teeright",
    "tee box left": "teeleft",
    "tee box right": "teeright",
    "slide left": "teeleft",
    "slide right": "teeright",
    "rangefinder": "rangefinder",
    "range finder": "rangefinder",
    "dots": "dots",
    "green dots": "dots",
    "aim camera": "aimcam",
    "aim view": "aimcam",
    "landing view": "aimcam",
    "camera": "aimcam",
    "target view": "aimcam",
    "view target": "aimcam",
    "ball camera": "ballcam",
    "camera ball": "ballcam",
    "back ball": "ballcam",
    "behind ball": "ballcam",
    "go to ball": "gotoball",
    "play from ball": "gotoball",
    "next hole": "nexthole",
    "previous hole": "prevhole",
    "last hole": "prevhole",
    # Muni Golf's own (13 Dec, its Controls screen).
    "ball view": "ballcam",
    "replay": "replay",
    "shot replay": "replay",
    "instant replay": "replay",
    "watch replay": "replay",
    "stop replay": "replay",
    "end replay": "replay",
    "shot preview": "preview",
    "preview": "preview",
    "preview shot": "preview",
    "hide preview": "preview",
    "zoom": "zoom",
    "zoom in": "zoom",
    "zoom out": "zoom",
    # The rest of its keys (23 Dec, from a player's full list).
    "free camera": "freecam",
    "free cam": "freecam",
    "drone": "freecam",
    "drone view": "freecam",
    "fly camera": "freecam",
    "tee move": "teemove",
    "move tee": "teemove",
    "move tee box": "teemove",
    "next player": "nextplayer",
    "skip player": "nextplayer",
    "previous player": "prevplayer",
    "last player": "prevplayer",
    "fast forward": "fastforward",
    "speed up": "fastforward",
    "speed it up": "fastforward",
    "hurry up": "fastforward",
    # "club up" steps Looper's club; this is the club in the game.
    "game club up": "clubup",
    "game club down": "clubdown",
}
# Two spellings of one sound halve the recogniser's confidence: listen for one.
_NOT_LISTENED = frozenset(("caddie", "fly over", "score card", "range finder", "mishit"))


def grammar(clubs: frozenset[str] | None = None) -> list[str]:
    """What the recogniser may hear. It strings these together freely, so the
    parser below decides what counts; "[unk]" soaks up everything else.

    ``clubs``: only these club ids are listenable (the player's bag)."""
    phrases: list[str] = list(WAKE_WORDS)
    phrases += [phrase for phrase, club in CLUB_PHRASES.items() if clubs is None or club in clubs]
    phrases += list(GSPRO_VIEWS)
    for table in (CLEAR_PHRASES, RESET_PHRASES, CONFIRM_PHRASES, ARM_SHOWN_PHRASES, ARM_RECOMMENDED_PHRASES, RETRY_PHRASES,
                  DIAGNOSTICS_PHRASES, AIM_RESET_PHRASES, REFRESH_PHRASES):
        phrases += sorted(table)
    phrases += list(VIEW_PHRASES)
    phrases += list(MAP_LAYER_PHRASES)
    phrases += list(AIM_LINE_PHRASES)
    phrases += list(CHIP_PHRASES)
    phrases += list(SHOT_MARKS)
    words: set[str] = set(FILLER_WORDS) | WIND_VERBS | AIM_VERBS | AIM_QUALIFIERS | ARM_WORDS
    words |= CLUB_STEP_UP | CLUB_STEP_DOWN | {"wind", "club", "left", "right", "one", "in"}
    phrases += sorted(words)
    phrases += list(_NUMBER_VALUES)
    phrases += ["ninety"]
    seen: set[str] = set()
    unique = [phrase for phrase in phrases
              if phrase not in _NOT_LISTENED and not (phrase in seen or seen.add(phrase))]
    return unique + ["[unk]"]


def _parse_number(words: list[str]) -> tuple[int | None, list[str]]:
    """Leading number words -> (value, remaining words). "twenty five" = 25."""
    if not words or words[0] not in _NUMBER_VALUES:
        return None, words
    value = _NUMBER_VALUES[words[0]]
    rest = words[1:]
    if value in (20, 30) and rest and rest[0] in _NUMBER_VALUES and _NUMBER_VALUES[rest[0]] < 10:
        value += _NUMBER_VALUES[rest[0]]
        rest = rest[1:]
    return value, rest


def _match_phrase(words: list[str], table: dict[str, str]) -> tuple[str | None, list[str]]:
    """Longest phrase from ``table`` at the start of ``words``."""
    spoken = " ".join(words)
    for phrase in sorted(table, key=len, reverse=True):
        if spoken == phrase or spoken.startswith(phrase + " "):
            return table[phrase], words[len(phrase.split()):]
    return None, words


def _parse_aim(words: list[str]) -> dict | None:
    """"aim left five", "five yards left", "move it a little right", "left"."""
    rest = list(words)
    while rest and rest[0] in AIM_VERBS:
        rest = rest[1:]
    directions = [word for word in rest if word in ("left", "right")]
    if len(directions) != 1:
        return None
    rest = [word for word in rest if word not in ("left", "right") and word not in AIM_QUALIFIERS]
    yards, leftover = _parse_number(rest)
    if leftover:
        return None
    yards = DEFAULT_AIM_YARDS if yards is None else yards
    if not 1 <= yards <= MAX_AIM_YARDS:
        return None
    return {"action": "aim", "direction": directions[0], "yards": yards}


def _parse_words(rest: list[str]) -> dict | None:
    """The words after the wake word -> a command. Every word must belong to it
    (filler words aside), so half-heard sentences do nothing."""
    spoken_all = " ".join(rest)
    # Whole phrases first: some contain words that are filler elsewhere ("do it").
    if spoken_all in RETRY_PHRASES:
        return {"action": "retry"}
    if spoken_all in CONFIRM_PHRASES:
        return {"action": "confirm"}
    # "clear" with the aim to go back to: a site that doesn't know "aim" yet still lets go of the club.
    if spoken_all in RESET_PHRASES:
        return {"action": "clear", "aim": "reset"}
    if spoken_all in SHOT_MARKS:
        return {"action": "shot", "mark": SHOT_MARKS[spoken_all]}
    view, after_view = _match_phrase(rest, GSPRO_VIEWS)
    if view and not after_view:
        return {"action": "gspro", "key": view}
    words = [word for word in rest if word not in FILLER_WORDS]
    if not words:
        return None
    spoken = " ".join(words)
    if spoken in SHOT_MARKS:
        return {"action": "shot", "mark": SHOT_MARKS[spoken]}
    if spoken in CLEAR_PHRASES:
        return {"action": "clear"}
    if spoken in RESET_PHRASES:
        return {"action": "clear", "aim": "reset"}
    if spoken in RETRY_PHRASES:
        return {"action": "retry"}
    if spoken in CONFIRM_PHRASES:
        return {"action": "confirm"}
    if spoken in ARM_SHOWN_PHRASES:
        return {"action": "arm-shown"}
    # "lock" and "lock in" say what "arm" says: "lock in the seven iron" is "arm seven iron".
    if words[0] == "lock":
        words = ["arm"] + [word for word in words[1:] if word != "in"]
        spoken = " ".join(words)
        if spoken in ARM_SHOWN_PHRASES:
            return {"action": "arm-shown"}
    if "in" in words:
        return None
    if spoken in ARM_RECOMMENDED_PHRASES:
        return {"action": "arm-recommended"}
    if spoken in VIEW_PHRASES:
        return {"action": "view", "view": VIEW_PHRASES[spoken]}
    if spoken in DIAGNOSTICS_PHRASES:
        return {"action": "diagnostics"}
    if spoken in MAP_LAYER_PHRASES:
        return {"action": "map", "layer": MAP_LAYER_PHRASES[spoken]}
    if spoken in AIM_RESET_PHRASES:
        return {"action": "aim-reset"}
    if spoken in REFRESH_PHRASES:
        return {"action": "refresh"}
    if words.count("wind") == 1 and all(word == "wind" or word in WIND_VERBS for word in words):
        return {"action": "wind"}
    if "club" in words:
        others = [word for word in words if word not in ("club", "one")]
        if len(others) == 1 and others[0] in CLUB_STEP_UP:
            return {"action": "club-step", "direction": "up"}
        if len(others) == 1 and others[0] in CLUB_STEP_DOWN:
            return {"action": "club-step", "direction": "down"}
        return None
    view, after_view = _match_phrase(words, GSPRO_VIEWS)
    if view and not after_view:
        return {"action": "gspro", "key": view}
    club_words = words[1:] if words[0] == "arm" else words
    if " ".join(club_words) in CHIP_PHRASES:
        return {"action": "chip", "shot": CHIP_PHRASES[" ".join(club_words)], "arm": words[0] == "arm"}
    if " ".join(club_words) in AIM_LINE_PHRASES:
        return {"action": "aim-line", "line": AIM_LINE_PHRASES[" ".join(club_words)], "arm": words[0] == "arm"}
    club, after_club = _match_phrase(club_words, CLUB_PHRASES)
    if club and not after_club:
        return {"action": "arm", "club": club}
    # "lock seven", "arm three": the number alone. The page picks the club from the bag.
    if words[0] == "arm" and len(club_words) == 1 and _NUMBER_VALUES.get(club_words[0], 0) in range(1, 10):
        return {"action": "arm", "club": None, "number": _NUMBER_VALUES[club_words[0]]}
    # "switch to seven iron" is heard as "two seven iron".
    if len(club_words) > 1 and club_words[0] in ("two", "four"):
        club, after_club = _match_phrase(club_words[1:], CLUB_PHRASES)
        if club and not after_club:
            return {"action": "arm", "club": club}
    if "left" in words or "right" in words:
        return _parse_aim(words)
    return None


def _clean_words(text: str | None) -> list[str]:
    if not text:
        return []
    return [word for word in text.lower().replace(",", " ").split() if word != "[unk]"]


def has_wake_word(text: str | None) -> bool:
    return any(word in WAKE_WORDS for word in _clean_words(text))


def parse_command(text: str | None, wake_open: bool = False) -> dict | None:
    """Recognised text -> a command, or None. Pure, so it is unit-tested.

    A command needs a wake word in the same breath, unless ``wake_open``: the
    wake word was said on its own a moment ago."""
    words = _clean_words(text)
    wake_at = next((i for i, word in enumerate(words) if word in WAKE_WORDS), None)
    if wake_at is None:
        return _parse_words(words) if wake_open else None
    rest = words[wake_at + 1:]
    # A second wake word starts over ("caddie ... caddie arm it").
    while any(word in WAKE_WORDS for word in rest):
        rest = rest[next(i for i, word in enumerate(rest) if word in WAKE_WORDS) + 1:]
    return _parse_words(rest)


def confidence(result: dict) -> float | None:
    """Lowest per-word confidence in a recogniser result (noise words aside)."""
    words = [entry for entry in result.get("result") or [] if entry.get("word") != "[unk]"]
    scores = [float(entry["conf"]) for entry in words if isinstance(entry.get("conf"), (int, float))]
    return round(min(scores), 3) if scores else None


def model_dir() -> Path:
    override = os.environ.get("LOOPER_VOICE_MODEL")
    if override:
        return Path(override)
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent / "voice" / "model"
    return Path(__file__).resolve().parent.parent / "voice-model"


_ENGINE_ERROR: str | None = None
_ENGINE_CHECKED = False


def _engine_error() -> str | None:
    """None when Vosk and the model can be used; otherwise why not."""
    global _ENGINE_ERROR, _ENGINE_CHECKED
    if _ENGINE_CHECKED:
        return _ENGINE_ERROR
    _ENGINE_CHECKED = True
    if not model_dir().is_dir():
        _ENGINE_ERROR = "no-model"
        return _ENGINE_ERROR
    try:
        import vosk  # noqa: F401
    except Exception as error:  # missing package or native library
        _ENGINE_ERROR = f"no-engine:{type(error).__name__}"
        return _ENGINE_ERROR
    _ENGINE_ERROR = None
    return None


def available() -> bool:
    return _engine_error() is None


_MODEL = None
_MODEL_LOCK = threading.Lock()


def _new_recognizer(clubs: frozenset[str] | None = None):
    """A fresh recogniser on the shared model (loading the model takes a second)."""
    global _MODEL
    import vosk

    vosk.SetLogLevel(-1)
    with _MODEL_LOCK:
        if _MODEL is None:
            _MODEL = vosk.Model(str(model_dir()))
    recognizer = vosk.KaldiRecognizer(_MODEL, SAMPLE_RATE, json.dumps(grammar(clubs)))
    recognizer.SetWords(True)  # per-word confidence
    return recognizer


def _level(data: bytes) -> float:
    """Loudness of one block of 16-bit audio, 0..1. Shown so a dead mic is obvious."""
    count = len(data) // 2
    if count == 0:
        return 0.0
    import array

    samples = array.array("h")
    samples.frombytes(data[: count * 2])
    total = 0
    for sample in samples[::8]:  # every 8th sample is plenty for a meter
        total += sample * sample
    used = max(1, len(samples[::8]))
    return min(1.0, (total / used) ** 0.5 / 32768.0)


def _open_microphone(sounddevice):
    """The default microphone at 16 kHz, or at its own rate when it refuses 16 kHz.

    Returns (stream, rate, device_name).
    """
    try:
        name = str(sounddevice.query_devices(kind="input").get("name") or "microphone")
    except Exception:
        name = "microphone"
    try:
        stream = sounddevice.RawInputStream(
            samplerate=SAMPLE_RATE, blocksize=BLOCK_FRAMES, dtype="int16", channels=1)
        return stream, SAMPLE_RATE, name
    except Exception:
        rate = int(sounddevice.query_devices(kind="input")["default_samplerate"])
        stream = sounddevice.RawInputStream(
            samplerate=rate, blocksize=max(1, rate // 4), dtype="int16", channels=1)
        return stream, rate, name


def _to_16k(data: bytes, rate: int, state):
    """Resample one block to 16 kHz (linear). Returns (data, state)."""
    if rate == SAMPLE_RATE:
        return data, state
    import array

    samples = array.array("h")
    samples.frombytes(data[: (len(data) // 2) * 2])
    if not samples:
        return b"", state
    step = rate / SAMPLE_RATE
    position = max(0.0, state or 0.0)
    out = array.array("h")
    last = len(samples) - 1
    while position < last:
        index = int(position)
        fraction = position - index
        out.append(int(samples[index] * (1 - fraction) + samples[index + 1] * fraction))
        position += step
    return out.tobytes(), position - len(samples)


class VoiceListener:
    """Opens the microphone while polled; keeps the last few commands."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._events: deque[dict] = deque(maxlen=MAX_EVENTS)
        self._seq = 0
        self._thread: threading.Thread | None = None
        self._wanted_until = 0.0
        self._status = "off"
        self._reason: str | None = None
        self._last: tuple[str, float] | None = None
        self._device: str | None = None
        self._failed_at = float("-inf")
        self._mic_level = 0.0
        # The last thing heard with a wake word in it, command or not, so the
        # player can see why nothing happened ("heard Looper, then nothing").
        self._last_heard: dict | None = None
        self._clubs: frozenset[str] | None = None  # the player's bag, when the page sent it
        self._wake_until = 0.0
        # A wake word in the words still being spoken: the page lights up before the
        # sentence ends, the way a smart speaker does (Brian, 9 Dec).
        self._partial_wake = False

    def awake(self) -> bool:
        """Heard a wake word and waiting on the rest: mid-sentence, or the few seconds after "Looper" alone."""
        return self._partial_wake or time.monotonic() < self._wake_until

    def handle_partial(self, text: str | None) -> None:
        self._partial_wake = has_wake_word(text)

    def poll(self, since: int | None, listen: bool = True, clubs: frozenset[str] | None = None) -> dict:
        if clubs is not None:
            self._clubs = clubs or None
        error = _engine_error()
        if error:
            return self._payload("unavailable", error, since)
        if listen:
            with self._lock:
                self._wanted_until = time.monotonic() + KEEPALIVE_S
                idle = self._thread is None or not self._thread.is_alive()
                if idle and time.monotonic() - self._failed_at >= RETRY_AFTER_FAILURE_S:
                    self._status, self._reason = "starting", None
                    self._thread = threading.Thread(
                        target=self._run, name="looper-voice", daemon=True)
                    self._thread.start()
        with self._lock:
            return self._payload(self._status, self._reason, since)

    def _payload(self, status: str, reason: str | None, since: int | None) -> dict:
        events = [event for event in self._events if since is None or event["seq"] > since]
        return {
            "service": "looper-companion",
            "schemaVersion": SCHEMA_VERSION,
            "status": status,
            "reason": reason,
            "latest": self._seq,
            "wakeWords": list(WAKE_WORDS),
            "device": self._device,
            "level": round(self._mic_level, 3),
            "lastHeard": self._last_heard,
            "awake": status == "listening" and self.awake(),
            # A first poll (no "since") only learns where the list ends, so a
            # page that opens mid-round never replays old commands.
            "events": events if since is not None else [],
        }

    def handle_text(self, text: str | None, conf: float | None = None) -> dict | None:
        now = time.monotonic()
        self._partial_wake = False  # the sentence is over
        wake_open = now < self._wake_until
        woke = has_wake_word(text)
        command = parse_command(text, wake_open=wake_open)
        # "Looper" on its own: a command may follow in the next few seconds.
        waiting = False
        if woke and command is None:
            words = _clean_words(text)
            waiting = bool(words) and words[-1] in WAKE_WORDS
        if woke or (wake_open and command is not None):
            with self._lock:
                self._wake_until = now + WAKE_WINDOW_S if waiting else 0.0
                self._last_heard = {
                    "text": text,
                    "at": int(time.time() * 1000),
                    "command": command is not None,
                    "waiting": waiting,
                    "conf": conf,
                }
        if not command:
            return None
        key = json.dumps(command, sort_keys=True)
        with self._lock:
            if self._last and self._last[0] == key and now - self._last[1] < DUPLICATE_WINDOW_S:
                return None
            self._last = (key, now)
            self._seq += 1
            event = {
                "seq": self._seq,
                "at": int(time.time() * 1000),
                "heard": text,
                "conf": conf,
                "club": None,
                **command,
            }
            self._events.append(event)
            return event

    def _run(self) -> None:
        try:
            import sounddevice

            listening_for = self._clubs
            recognizer = _new_recognizer(listening_for)
            stream, rate, name = _open_microphone(sounddevice)
            block = BLOCK_FRAMES if rate == SAMPLE_RATE else max(1, rate // 4)
            resample_state = None
            with stream:
                with self._lock:
                    self._status, self._reason, self._device = "listening", None, name
                while time.monotonic() < self._wanted_until:
                    raw, _overflowed = stream.read(block)
                    data, resample_state = _to_16k(bytes(raw), rate, resample_state)
                    self._mic_level = _level(data)
                    if data and recognizer.AcceptWaveform(data):
                        result = json.loads(recognizer.Result())
                        self.handle_text(result.get("text"), confidence(result))
                    elif data:
                        self.handle_partial(json.loads(recognizer.PartialResult()).get("partial"))
                    if self._clubs != listening_for:
                        # The bag changed: only its clubs stay listenable.
                        listening_for = self._clubs
                        recognizer = _new_recognizer(listening_for)
            with self._lock:
                self._status, self._reason, self._mic_level = "off", None, 0.0
        except Exception as error:  # no microphone, device busy, driver error
            name = type(error).__name__
            with self._lock:
                self._failed_at = time.monotonic()
                self._mic_level = 0.0
                self._status = "unavailable"
                self._reason = "no-microphone" if "PortAudio" in name else f"error:{name}"


LISTENER = VoiceListener()


def selftest(wav_path: str) -> dict:
    """Run a 16 kHz mono WAV through the same recogniser and parser (CI, support)."""
    error = _engine_error()
    if error:
        return {"status": "unavailable", "reason": error, "heard": [], "commands": []}
    recognizer = _new_recognizer()
    results: list[dict] = []
    with wave.open(wav_path, "rb") as audio:
        if audio.getframerate() != SAMPLE_RATE or audio.getnchannels() != 1 or audio.getsampwidth() != 2:
            return {"status": "unavailable", "reason": "wav-format", "heard": [], "commands": []}
        while True:
            data = audio.readframes(BLOCK_FRAMES)
            if not data:
                break
            if recognizer.AcceptWaveform(data):
                results.append(json.loads(recognizer.Result()))
    results.append(json.loads(recognizer.FinalResult()))
    results = [result for result in results if result.get("text")]
    heard = [result["text"] for result in results]
    commands = []
    for result in results:
        command = parse_command(result["text"])
        if command:
            commands.append({"club": None, **command, "conf": confidence(result)})
    return {"status": "ok", "reason": None, "heard": heard, "commands": commands}


def run_selftest_cli(argv: list[str]) -> bool:
    """``--voice-selftest in.wav out.json``. True when the arguments were ours."""
    if "--voice-selftest" not in argv:
        return False
    at = argv.index("--voice-selftest")
    wav_path = argv[at + 1] if len(argv) > at + 1 else ""
    out_path = argv[at + 2] if len(argv) > at + 2 else ""
    try:
        result = selftest(wav_path)
    except Exception as error:
        result = {"status": "error", "reason": f"{type(error).__name__}: {error}", "heard": [], "commands": []}
    text = json.dumps(result)
    if out_path:
        Path(out_path).write_text(text, encoding="utf-8")
    else:
        print(text)
    return True


if __name__ == "__main__":
    if not run_selftest_cli(sys.argv):
        print(json.dumps({"grammarPhrases": len(grammar()), "available": available()}))
