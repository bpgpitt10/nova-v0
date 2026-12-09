"""EXPERIMENTAL (28 Nov 2026): read Muni Golf's local round store for Looper's Rounds pages.

Muni keeps every round on the PC in %LOCALAPPDATA%\\MuniGolf\\Saved\\GolfStorage\\storage.sqlite
(rounds, holes with pins, every shot with ball data and start/end positions) and writes the
course it loads, with its scorecard, to Saved\\Logs\\MuniGolf*.log.

Read-only and lock-free: the database is copied to a temporary file and read there, so Looper
never holds a lock on Muni's file while Muni is saving. A copy taken while Muni is mid-write
(its rollback journal is present, or the file changed during the copy) is thrown away and the
caller tries again later. Nothing personal leaves this module: no emails, tokens or snapshots,
only the player id and name Muni shows on its scorecard.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import tempfile
from pathlib import Path
from typing import Any

STORAGE_RELATIVE = Path("MuniGolf") / "Saved" / "GolfStorage" / "storage.sqlite"
LOGS_RELATIVE = Path("MuniGolf") / "Saved" / "Logs"
MAX_ROUNDS = 200
MAX_LOG_BYTES = 64 * 1024 * 1024

ROUND_COLUMNS = (
    "id", "profile_id", "course_id", "course_version_id", "tee_id", "is_practice", "unit_of_measure",
    "altitude_feet", "elevation_mode", "wind_direction", "wind_speed", "green_stimp", "green_firmness",
    "fairway_firmness", "pin_selection_mode", "selected_pin_day", "gimme_radius", "scoring_type",
    "game_format", "enable_lie_angles", "enable_surface_penalties", "enable_mulligans",
    "auto_putt_one_putt_distance_feet", "auto_putt_two_putt_distance_feet", "selected_hole_numbers",
    "started_at", "completed_at",
)
SHOT_COLUMNS = (
    "id", "round_id", "round_hole_id", "shot_number", "is_putt", "is_auto", "is_mulligan", "is_conceded",
    "club_used", "ball_speed", "spin_axis", "total_spin", "hla", "vla", "back_spin", "side_spin",
    "club_speed", "angle_of_attack", "face_to_target", "dynamic_loft", "club_path",
    "carry_yards", "total_yards", "offline_yards", "apex_feet",
    # Muni's "raw" flight: flat ground and a clean lie, no wind, as its stats box shows it.
    "raw_carry_yards", "raw_offline_yards", "raw_apex_feet",
    "start_x", "start_y", "start_z", "end_x", "end_y", "end_z", "start_surface", "end_surface",
    "distance_to_pin", "distance_to_pin_after", "penalty_type", "taken_at", "ignored", "deleted_at",
)


def storage_path(local_app_data: str | None = None) -> Path | None:
    base = local_app_data or os.environ.get("LOCALAPPDATA")
    return Path(base) / STORAGE_RELATIVE if base else None


def logs_dir(local_app_data: str | None = None) -> Path | None:
    base = local_app_data or os.environ.get("LOCALAPPDATA")
    return Path(base) / LOGS_RELATIVE if base else None


def _stat(path: Path) -> tuple[int, int] | None:
    try:
        st = path.stat()
    except OSError:
        return None
    return (st.st_mtime_ns, st.st_size)


def _journal(path: Path) -> Path:
    return path.with_name(path.name + "-journal")


def snapshot_copy(db: Path, target: Path) -> bool:
    """Copy Muni's database without opening it. False when Muni was mid-write."""
    if _journal(db).exists() or Path(str(db) + "-wal").exists():
        return False
    before = _stat(db)
    if before is None:
        return False
    try:
        shutil.copyfile(db, target)
    except OSError:
        return False
    return _stat(db) == before and not _journal(db).exists()


def _columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in conn.execute(f'pragma table_info("{table}")')}


def _select(conn: sqlite3.Connection, table: str, wanted: tuple[str, ...], where: str = "", args: tuple = ()) -> list[dict]:
    have = _columns(conn, table)
    cols = [c for c in wanted if c in have]
    if not cols:
        return []
    conn.row_factory = sqlite3.Row
    sql = f'select {", ".join(cols)} from "{table}" {where}'
    return [dict(row) for row in conn.execute(sql, args)]


def _session_pins(snapshot: str | None) -> dict[str, list[float]]:
    try:
        data = json.loads(snapshot or "{}")
    except ValueError:
        return {}
    pins = {}
    for pin in data.get("pins") or []:
        try:
            pins[str(int(pin["holeNumber"]))] = [float(pin["x"]), float(pin["y"]), float(pin["z"])]
        except (KeyError, TypeError, ValueError):
            continue
    return pins


def read_store(db_copy: Path, max_rounds: int = MAX_ROUNDS) -> dict[str, Any]:
    """Rounds, holes, shots and players from a copy of Muni's database."""
    conn = sqlite3.connect(f"file:{db_copy}?mode=ro", uri=True)
    try:
        rounds = _select(conn, "rounds", ROUND_COLUMNS, "order by started_at desc limit ?", (max_rounds,))
        ids = [r["id"] for r in rounds]
        marks = ",".join("?" * len(ids))
        holes = _select(conn, "round_holes", ("id", "round_id", "hole_number", "pin_x", "pin_y", "pin_z"),
                        f"where round_id in ({marks})", tuple(ids)) if ids else []
        shots = _select(conn, "shots", SHOT_COLUMNS,
                        f"where round_id in ({marks}) and deleted_at is null", tuple(ids)) if ids else []
        players = _select(conn, "profiles", ("id", "display_name", "is_active"))
        sessions = []
        if "round_sessions" in {r[0] for r in conn.execute("select name from sqlite_master where type='table'")}:
            conn.row_factory = sqlite3.Row
            for row in conn.execute("select id, status, course_id, course_display_name, created_at, updated_at, snapshot "
                                    "from round_sessions order by updated_at desc limit ?", (max_rounds,)):
                try:
                    round_ids = [p.get("roundId") for p in json.loads(row["snapshot"] or "{}").get("players") or []]
                except ValueError:
                    round_ids = []
                sessions.append({
                    "id": row["id"], "status": row["status"], "courseId": row["course_id"],
                    "courseName": row["course_display_name"], "createdAt": row["created_at"],
                    "updatedAt": row["updated_at"], "roundIds": [r for r in round_ids if r],
                    "pins": _session_pins(row["snapshot"]),
                })
        return {"rounds": rounds, "holes": holes, "shots": shots, "players": players, "sessions": sessions}
    finally:
        conn.close()


_COURSE_REQUEST = re.compile(r"GET https://api\.munigolfsim\.com/api/directory/([0-9a-f-]{36})/course => 200")
_HOLE_PAR = re.compile(r'\{"number":(\d+),"par":(\d+)')


def _str_field(line: str, name: str) -> str | None:
    m = re.search(r'"%s":"((?:[^"\\]|\\.)*)"' % re.escape(name), line)
    return m.group(1) if m else None


def _num_field(line: str, name: str) -> float | None:
    m = re.search(r'"%s":(-?\d+(?:\.\d+)?)' % re.escape(name), line)
    return float(m.group(1)) if m else None


_course_cache: tuple[tuple, dict[str, dict[str, Any]]] | None = None


def read_courses_cached(logs: Path | None) -> dict[str, dict[str, Any]]:
    """read_courses, re-read only when a log file changed size (the live feed asks every second or two)."""
    global _course_cache
    if logs is None or not logs.is_dir():
        return {}
    try:
        key = tuple(sorted((p.name, p.stat().st_size) for p in logs.glob("MuniGolf*.log")))
    except OSError:
        return {}
    # The current log grows all the time; a course is only printed when it loads, so re-reading
    # every 30 s of growth is plenty. Key on names plus the size rounded to 256 KB.
    key = tuple((name, size // 262144) for name, size in key)
    if _course_cache and _course_cache[0] == key:
        return _course_cache[1]
    courses = read_courses(logs)
    _course_cache = (key, courses)
    return courses


def read_courses(logs: Path | None) -> dict[str, dict[str, Any]]:
    """Course name, location, OpenStreetMap id and pars from Muni's logs (the course it loaded).

    Muni prints the course's directory entry when it loads it. Long lines are cut short in the log,
    so the pars of later holes can be missing: the web app estimates those from the hole length.
    """
    courses: dict[str, dict[str, Any]] = {}
    if logs is None or not logs.is_dir():
        return courses
    for path in sorted(logs.glob("MuniGolf*.log"), key=lambda p: _stat(p) or (0, 0)):
        try:
            if path.stat().st_size > MAX_LOG_BYTES:
                continue
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        for index, line in enumerate(lines):
            match = _COURSE_REQUEST.search(line)
            if not match:
                continue
            # The response is the next line Muni wrote (blank lines skipped: CRLF logs can split oddly).
            body = next((later for later in lines[index + 1:index + 4] if later.strip()), "")
            if "Response:" not in body:
                continue
            course_id = match.group(1)
            pars = {int(h): int(p) for h, p in _HOLE_PAR.findall(body)}
            osm = re.search(r'"osm":\{"osmType":"(\w+)","osmId":"(\d+)"', body)
            previous = courses.get(course_id, {})
            courses[course_id] = {
                "name": _str_field(body, "name") or previous.get("name"),
                "city": _str_field(body, "city") or previous.get("city"),
                "state": _str_field(body, "state") or previous.get("state"),
                "lat": _num_field(body, "lat") or previous.get("lat"),
                "lon": _num_field(body, "lon") or previous.get("lon"),
                "osm": {"type": osm.group(1), "id": osm.group(2)} if osm else previous.get("osm"),
                "pars": {**previous.get("pars", {}), **pars},
            }
    return courses


def read_muni(local_app_data: str | None = None) -> dict[str, Any]:
    """Everything the web app needs to show Muni rounds. Status: ok, absent, busy or error."""
    db = storage_path(local_app_data)
    if db is None or not db.is_file():
        return {"status": "absent", "rounds": [], "holes": [], "shots": [], "players": [], "sessions": [], "courses": {}}
    with tempfile.TemporaryDirectory(prefix="looper-muni-") as tmp:
        copy = Path(tmp) / "storage.sqlite"
        if not snapshot_copy(db, copy):
            return {"status": "busy", "rounds": [], "holes": [], "shots": [], "players": [], "sessions": [], "courses": {}}
        try:
            store = read_store(copy)
        except sqlite3.Error as error:
            return {"status": "error", "detail": type(error).__name__, "rounds": [], "holes": [], "shots": [],
                    "players": [], "sessions": [], "courses": {}}
    return {"status": "ok", **store, "courses": read_courses(logs_dir(local_app_data))}


LIVE_SETTINGS = (
    "windDirection", "windSpeed", "temperatureF", "greenStimp", "greenFirmness", "fairwayFirmness",
    "pinSelectionMode", "selectedPinDay", "gimmeRadius", "altitudeSource", "customAltitudeFeet", "altitudeFeet",
    "bUseCourseElevation", "bEnableLieAngles", "bEnableSurfacePenalties", "unitOfMeasure",
    "autoPuttOnePuttDistanceFeet", "autoPuttTwoPuttDistanceFeet",
)
MAX_GROUND_POINTS = 600

# What Muni saved for the round itself (30 Nov): the green speed, firmness, wind and what each lie takes
# off the ball. The live snapshot only has the names ("Breezy"); these are the numbers.
ROUND_CONDITION_COLUMNS = (
    "green_stimp", "green_firmness", "fairway_firmness", "altitude_feet", "temperature",
    "wind_direction", "wind_speed", "wind_speed_mph", "wind_toward_deg", "wind_speed_min_mph", "wind_speed_max_mph",
    "wind_direction_range_deg", "wind_gust_mph", "enable_surface_penalties", "enable_lie_angles",
    "lie_angle_strength_pct", "putt_roll_percent", "turf_wetness_pct",
    "bunker_greenside_yd", "bunker_fairway_yd", "elevation_mode", "physics_model",
)
SURFACE_COLUMNS = ("firmness_in", "speed_ft", "grass_mm", "lie_speed_kept_pct", "lie_spin_kept_pct")


def _columns(conn: sqlite3.Connection, table: str) -> set[str]:
    try:
        return {row[1] for row in conn.execute(f"pragma table_info({table})")}
    except sqlite3.Error:
        return set()


def _round_conditions(conn: sqlite3.Connection, round_id: str | None, settings: dict[str, Any]) -> dict[str, Any]:
    """The round's own settings and per-lie penalties. Older Muni stores without a column just leave it out."""
    out: dict[str, Any] = {"round": {}, "surfaces": {}}
    if round_id:
        have = _columns(conn, "rounds")
        wanted = [name for name in ROUND_CONDITION_COLUMNS if name in have]
        if wanted:
            row = conn.execute(f"select {', '.join(wanted)} from rounds where id = ?", (round_id,)).fetchone()
            if row is not None:
                out["round"] = {name: row[index] for index, name in enumerate(wanted) if row[index] is not None}
        have = _columns(conn, "round_surface_settings")
        wanted = [name for name in SURFACE_COLUMNS if name in have]
        if wanted and "surface" in have:
            for row in conn.execute(f"select surface, {', '.join(wanted)} from round_surface_settings where round_id = ?", (round_id,)):
                out["surfaces"][str(row[0])] = {name: row[index + 1] for index, name in enumerate(wanted) if row[index + 1] is not None}
    # Not in the tables (an older store): the snapshot's own copy.
    if not out["surfaces"] and isinstance(settings.get("turf"), dict):
        for surface, values in settings["turf"].items():
            if isinstance(values, dict) and "lieSpeedKeptPct" in values:
                out["surfaces"][surface] = {"lie_speed_kept_pct": values.get("lieSpeedKeptPct"), "lie_spin_kept_pct": values.get("lieSpinKeptPct")}
    if "wind_speed_min_mph" not in out["round"] and isinstance(settings.get("wind"), dict):
        wind = settings["wind"]
        for source, name in (("speedMinMph", "wind_speed_min_mph"), ("speedMaxMph", "wind_speed_max_mph"), ("directionRangeDeg", "wind_direction_range_deg")):
            if wind.get(source) is not None:
                out["round"][name] = wind[source]
    return out


def _xyz(value: Any) -> list[float] | None:
    try:
        point = [float(value["x"]), float(value["y"]), float(value["z"])]
    except (KeyError, TypeError, ValueError):
        return None
    return point if any(point) else None


def read_live(db_copy: Path) -> dict[str, Any] | None:
    """The round in progress: hole, the ball and aim for the next shot, every pin, and Muni's settings.

    Muni rewrites this after each shot. Also the lie the ball is in (the last shot's end surface) and
    the points Muni has recorded on the ground of this course, for placing it on Looper's map.
    """
    conn = sqlite3.connect(f"file:{db_copy}?mode=ro", uri=True)
    try:
        conn.row_factory = sqlite3.Row
        row = conn.execute("select id, course_id, course_display_name, snapshot, created_at, updated_at from round_sessions "
                           "where status = 'in_progress' order by updated_at desc limit 1").fetchone()
        if row is None:
            return None
        try:
            snap = json.loads(row["snapshot"] or "{}")
        except ValueError:
            return None
        players = snap.get("players") or []
        active = snap.get("activePlayerProfileId")
        player = next((p for p in players if p.get("profileId") == active), players[0] if players else None)
        if not player:
            return None
        shot = player.get("shot") or {}
        round_id = player.get("roundId")
        hole = snap.get("currentHoleNumber")
        last = None
        if round_id:
            last_row = conn.execute(
                "select s.id, s.shot_number, s.end_surface, s.start_surface, s.distance_to_pin_after, s.is_putt, s.taken_at, "
                "h.hole_number from shots s join round_holes h on h.id = s.round_hole_id "
                "where s.round_id = ? and s.deleted_at is null order by cast(s.taken_at as integer) desc, s.shot_number desc limit 1",
                (round_id,)).fetchone()
            last = dict(last_row) if last_row else None
        ground: list[list[float]] = []
        course_id = row["course_id"]
        for r in conn.execute(
                "select s.end_x, s.end_y, s.end_z from shots s join rounds r on r.id = s.round_id "
                "where r.course_id = ? and s.deleted_at is null and s.end_x is not null "
                "order by cast(s.taken_at as integer) desc limit ?", (course_id, MAX_GROUND_POINTS)):
            ground.append([r[0], r[1], r[2]])
        for r in conn.execute("select h.pin_x, h.pin_y, h.pin_z from round_holes h join rounds r on r.id = h.round_id "
                              "where r.course_id = ? and h.pin_x is not null limit ?", (course_id, MAX_GROUND_POINTS)):
            ground.append([r[0], r[1], r[2]])
        settings = snap.get("settings") or {}
        return {
            "sessionId": row["id"],
            "updatedAt": row["updated_at"],
            "courseId": course_id,
            "courseName": row["course_display_name"],
            "roundId": round_id,
            "playerCount": len(players),
            "playerName": player.get("displayName"),
            "teeId": player.get("teeId"),
            "holeNumber": hole,
            "shotNumber": shot.get("shotNumber"),
            "holed": bool(shot.get("holed")),
            "ball": _xyz(shot.get("ballLocation")),
            "aim": _xyz(shot.get("aimPoint")),
            "pins": _session_pins(row["snapshot"]),
            "settings": {key: settings.get(key) for key in LIVE_SETTINGS if key in settings},
            "lastShot": last,
            "groundPoints": ground,
            "conditions": _round_conditions(conn, round_id, settings),
        }
    finally:
        conn.close()


def read_muni_live(local_app_data: str | None = None) -> dict[str, Any]:
    """Status: live (a round in progress), idle (Muni installed, no round), absent, busy or error."""
    db = storage_path(local_app_data)
    if db is None or not db.is_file():
        return {"status": "absent"}
    with tempfile.TemporaryDirectory(prefix="looper-muni-") as tmp:
        copy = Path(tmp) / "storage.sqlite"
        if not snapshot_copy(db, copy):
            return {"status": "busy"}
        try:
            live = read_live(copy)
        except sqlite3.Error as error:
            return {"status": "error", "detail": type(error).__name__}
    if live is None:
        return {"status": "idle"}
    course = read_courses_cached(logs_dir(local_app_data)).get(live["courseId"] or "")
    return {"status": "live", **live, "course": course}
