"""Read-only GSPro course-library access for the Looper web app.

Finds a course's layout files (<CourseKey>.GKD and its .GKDalt alternate
layouts) in the GSPro course library and returns their text to the browser on
this machine, so the web app no longer needs a folder grant. Nothing is
written, nothing leaves 127.0.0.1, and no paths are returned.

What a GSPro course folder looks like (FarmLinks, from the player's PC):
  farmlinks_al_2_7_gsp.GKD              main layout; file stem = live CourseKey
  Farmlinks Kids.GKDalt                 alternate layout; SceneFolderName = farmlinks_al_2_7_gsp
  farmlinks_al_2_7_gsp-<epoch>.GKD_BAK  old revisions (never read)
  farmlinks_al_2_7_gsp.unity3d, scorecards, splash images, ...

Library roots, first found wins per course:
  1. LOOPER_GSPRO_COURSES_DIR (explicit override; ';'-separated)
  2. a "Courses" folder beside or above the running GSPro executable, or one
     level down from any of those folders (GSPro 4.0 can run from a different
     folder than the courses, 8 Nov 2026: the old lookup found nothing)
  3. the courses folder that last held courses, and the same search for where
     GSPro was last seen running (so Round Setup works with GSPro closed;
     remembered in the companion's own settings file,
     %LOCALAPPDATA%\\Looper\\Companion\\gspro-location.json, the only write)
  4. the usual install folders on every drive: GSProV1\\Courses,
     GSProV1\\Core\\GSP\\Courses, GSPro\\Courses, GSProCourses
  5. when none of those holds a single course: a bounded look across every
     drive for a folder of GSPro courses kept somewhere else (14 Dec 2026: a
     player with his courses on another drive was told every course "isn't
     installed"). What it finds is remembered, so it runs once.
"""
from __future__ import annotations

import json
import os
import re
import threading
from pathlib import Path
from typing import Iterable

SCHEMA_VERSION = "looper-companion-course-layouts-v1"
MAX_LAYOUT_BYTES = 8 * 1024 * 1024
MAX_LAYOUT_FILES = 12
MAX_FOLDERS_VISITED = 1500
# One course lookup may walk as far as the library listing does: big libraries
# (two Valhallas) put a course past the first 1,500 folders (3 Nov 2026).
MAX_LOOKUP_VISITED = MAX_FOLDERS_VISITED * 4
MAX_DEPTH = 2
# Course keys are file stems such as "farmlinks_al_2_7_gsp"; GKDalt stems can
# hold spaces ("Farmlinks Kids"). No separators, no "..", no drive letters.
COURSE_KEY = re.compile(r"[A-Za-z0-9][A-Za-z0-9 _.()'&+-]{0,119}")

_lock = threading.Lock()
_scene_dirs: dict[str, Path] = {}
_texts: dict[tuple[str, int, int], str] = {}


def valid_course_key(key: str | None) -> bool:
    return bool(key) and COURSE_KEY.fullmatch(key) is not None and ".." not in key


def _location_file(environ) -> Path | None:
    override = environ.get("LOOPER_COMPANION_SETTINGS_DIR")
    if override:
        return Path(override) / "gspro-location.json"
    base = environ.get("LOCALAPPDATA")
    return Path(base) / "Looper" / "Companion" / "gspro-location.json" if base else None


def _remembered(environ) -> dict:
    target = _location_file(environ)
    if target is None:
        return {}
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _remember(environ, **values: str) -> None:
    data = _remembered(environ)
    if all(data.get(k) == v for k, v in values.items()):
        return
    target = _location_file(environ)
    if target is None:
        return
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_suffix(".tmp")
        tmp.write_text(json.dumps({**data, **values}), encoding="utf-8")
        os.replace(tmp, target)
    except OSError:
        pass  # remembering is a convenience only


def remembered_image_path(environ) -> str | None:
    value = _remembered(environ).get("imagePath")
    return value if isinstance(value, str) and value.lower().endswith(".exe") else None


def remember_image_path(image_path: str, environ) -> None:
    _remember(environ, imagePath=image_path)


def remembered_courses_dir(environ) -> str | None:
    value = _remembered(environ).get("coursesDir")
    return value if isinstance(value, str) and value else None


def remember_courses_dir(folder: Path, env: dict | None = None) -> None:
    _remember(os.environ if env is None else env, coursesDir=str(folder))


# Folder names GSPro installs have used for the course library.
INSTALL_ROOTS = (("GSProV1", "Courses"), ("GSProV1", "Core", "GSP", "Courses"), ("GSPro", "Courses"),
                 ("GSProCourses",), ("GSPro Courses",))
MAX_SIBLINGS = 60


def _drives(environ) -> list[str]:
    system = (environ.get("SystemDrive") or "C:").rstrip("\\")
    drives = [system]
    if os.name == "nt":
        for letter in "CDEFGHIJKLMNOPQRSTUVWXYZ":
            drive = f"{letter}:"
            if drive.upper() != system.upper() and os.path.isdir(drive + "\\"):
                drives.append(drive)
    return drives


def _near(label: str, exe: str) -> list[tuple[str, Path]]:
    """Courses folders beside or above GSPro.exe, and one level down from each of those folders."""
    here = Path(exe).parent
    ancestors = [here, *list(here.parents)[:4]]
    out = [(label, a / "Courses") for a in ancestors]
    for ancestor in ancestors:
        _, dirs = _entries(ancestor)
        for child in sorted(dirs, key=lambda d: d.name.lower())[:MAX_SIBLINGS]:
            out.append((label, child / "Courses"))
    return out


# ---- a courses folder kept somewhere of the player's own choosing
WIDE_SEARCH_DEPTH = 4
WIDE_SEARCH_MAX_FOLDERS = 8000
WIDE_SEARCH_SECONDS = 4.0
WIDE_SEARCH_EVERY_S = 600.0
WIDE_SKIP = {"windows", "program files", "program files (x86)", "programdata", "system volume information",
             "recovery", "perflogs", "appdata", "node_modules", "msocache", "windowsapps", "onedrivetemp"}
_wide_searched_at: float | None = None


WIDE_HINTS = ("course", "gspro", "gsp", "golf", "sim")


def find_moved_library(starts: Iterable[Path], *, max_folders: int = WIDE_SEARCH_MAX_FOLDERS,
                       seconds: float = WIDE_SEARCH_SECONDS) -> Path | None:
    """The first folder of GSPro courses under these folders, nearest the top first: the folder
    above one that holds a .GKD course file. Folders named for golf are opened before the rest.
    Bounded by depth, folders opened and time; reads file and folder names and nothing else."""
    import time
    deadline = time.monotonic() + seconds
    queue: list[tuple[Path, int]] = [(Path(start), 0) for start in starts]
    opened = 0
    while queue and opened < max_folders and time.monotonic() < deadline:
        folder, depth = queue.pop(0)
        opened += 1
        files, dirs = _entries(folder)
        if any(name.lower().endswith(".gkd") for name in files):
            return folder.parent if depth > 0 else folder
        if depth > WIDE_SEARCH_DEPTH:  # a course folder may sit one below the deepest library
            continue
        children = [d for d in sorted(dirs, key=lambda d: d.name.lower()) if d.name.lower() not in WIDE_SKIP]
        hinted = [d for d in children if any(hint in d.name.lower() for hint in WIDE_HINTS)]
        queue[:0] = [(d, depth + 1) for d in hinted]
        queue.extend((d, depth + 1) for d in children if d not in hinted)
    return None


def _search_starts(environ) -> list[Path]:
    override = environ.get("LOOPER_GSPRO_SEARCH_DIRS")
    if override is not None:
        return [Path(part.strip()) for part in override.split(";") if part.strip()]
    # The other drives first: a library someone moved is rarely on the Windows drive, and that
    # drive has the most folders to get through.
    drives = _drives(environ)
    return [Path(drive + "\\") for drive in drives[1:] + drives[:1]]


def search_for_moved_library(env: dict | None = None, *, force: bool = False) -> Path | None:
    """Look across the drives for the courses folder, at most every ten minutes. Remembers a find."""
    global _wide_searched_at
    import time
    environ = os.environ if env is None else env
    now = time.monotonic()
    if not force and _wide_searched_at is not None and now - _wide_searched_at < WIDE_SEARCH_EVERY_S:
        return None
    _wide_searched_at = now
    found = find_moved_library(_search_starts(environ))
    if found is not None:
        remember_courses_dir(found, environ)
    return found


def _known_library(environ) -> bool:
    last = remembered_courses_dir(environ)
    return bool(last) and Path(last).is_dir()


def library_roots(
    *,
    image_path: str | None = None,
    env: dict | None = None,
) -> list[tuple[str, Path]]:
    environ = os.environ if env is None else env
    roots: list[tuple[str, Path]] = []
    for part in (environ.get("LOOPER_GSPRO_COURSES_DIR") or "").split(";"):
        if part.strip():
            roots.append(("override", Path(part.strip())))
    if image_path:
        remember_image_path(image_path, environ)
        roots.extend(_near("beside-gspro", image_path))
    last_dir = remembered_courses_dir(environ)
    if last_dir:
        roots.append(("last-courses", Path(last_dir)))
    last_exe = remembered_image_path(environ)
    if last_exe:
        roots.extend(_near("last-gspro", last_exe))
    for drive in _drives(environ):
        for parts in INSTALL_ROOTS:
            roots.append(("default-install", Path(f"{drive}\\", *parts)))
    out, seen = [], set()
    for label, path in roots:
        key = os.path.normcase(os.path.abspath(str(path)))
        if key not in seen:
            seen.add(key)
            out.append((label, path))
    return out


def _entries(path: Path) -> tuple[list[str], list[Path]]:
    files, dirs = [], []
    try:
        with os.scandir(path) as it:
            for entry in it:
                try:
                    if entry.is_file():
                        files.append(entry.name)
                    elif entry.is_dir() and not entry.name.startswith((".", "$")):
                        dirs.append(Path(entry.path))
                except OSError:
                    continue
    except OSError:
        pass
    return files, dirs


def _holds(files: Iterable[str], key: str) -> bool:
    wanted = {f"{key.lower()}.gkd", f"{key.lower()}.gkdalt"}
    return any(name.lower() in wanted for name in files)


def find_scene_dir(roots: list[tuple[str, Path]], key: str, max_visited: int = MAX_LOOKUP_VISITED):
    """(label, folder) of the first course folder holding <key>.GKD/.GKDalt."""
    visited = 0
    for label, root in roots:
        if not root.is_dir():
            continue
        queue: list[tuple[Path, int]] = [(root, 0)]
        while queue and visited < max_visited:
            folder, depth = queue.pop(0)
            visited += 1
            files, dirs = _entries(folder)
            if _holds(files, key):
                return label, folder
            if depth >= MAX_DEPTH:
                continue
            named = [d for d in dirs if d.name.lower() == key.lower()]
            others = sorted((d for d in dirs if d not in named), key=lambda d: d.name.lower())
            queue[:0] = [(d, depth + 1) for d in named]
            queue.extend((d, depth + 1) for d in others)
    return None


def _read_text(path: Path, stat: os.stat_result) -> str:
    cache_key = (os.path.normcase(str(path)), stat.st_mtime_ns, stat.st_size)
    with _lock:
        cached = _texts.get(cache_key)
    if cached is not None:
        return cached
    text = path.read_bytes().decode("utf-8-sig")
    with _lock:
        _texts[cache_key] = text
    return text


def read_scene_layouts(folder: Path, scene_key: str) -> list[dict]:
    """The scene's main GKD and every GKDalt naming that scene (no GKD_BAK)."""
    files, _ = _entries(folder)
    out = []
    for name in sorted(files, key=lambda n: (not n.lower().endswith(".gkd"), n.lower())):
        lower = name.lower()
        kind = "main" if lower.endswith(".gkd") else "alt" if lower.endswith(".gkdalt") else None
        if kind is None:
            continue
        stem = name.rsplit(".", 1)[0]
        if kind == "main" and stem.lower() != scene_key.lower():
            continue
        path = folder / name
        try:
            stat = path.stat()
            if stat.st_size > MAX_LAYOUT_BYTES:
                continue
            text = _read_text(path, stat)
        except (OSError, UnicodeDecodeError):
            continue
        if kind == "alt":
            try:
                scene = json.loads(text).get("SceneFolderName")
            except (ValueError, AttributeError):
                continue
            if scene and str(scene).lower() != scene_key.lower():
                continue
        out.append({
            "fileName": name,
            "kind": kind,
            "size": stat.st_size,
            "lastModified": stat.st_mtime_ns // 1_000_000,
            "text": text,
        })
        if len(out) >= MAX_LAYOUT_FILES:
            break
    return out


def course_layouts(course_key: str | None, *, image_path: str | None = None, env: dict | None = None) -> dict:
    """Browser payload: layout files for one course. No paths."""
    base = {"service": "looper-companion", "schemaVersion": SCHEMA_VERSION, "courseKey": course_key}
    if not valid_course_key(course_key):
        return {**base, "status": "invalid-request", "layouts": []}
    key = course_key.lower()
    with _lock:
        known = _scene_dirs.get(key)
    found = None
    if known is not None and _holds(_entries(known)[0], course_key):
        found = ("cached", known)
    if found is None:
        roots = library_roots(image_path=image_path, env=env)
        found = find_scene_dir(roots, course_key)
        environ = os.environ if env is None else env
        if found is None and not _known_library(environ) and search_for_moved_library(env) is not None:
            roots = library_roots(image_path=image_path, env=env)
            found = find_scene_dir(roots, course_key)
        if found is None:
            searched = sorted({label for label, path in roots if path.is_dir()})
            return {**base, "status": "not-found", "searchedRoots": searched, "layouts": []}
        with _lock:
            _scene_dirs[key] = found[1]
    label, folder = found
    layouts = read_scene_layouts(folder, course_key)
    if not layouts:
        return {**base, "status": "not-found", "searchedRoots": [label], "layouts": []}
    return {**base, "status": "ready", "source": label, "layouts": layouts}


def clear_caches() -> None:
    global _wide_searched_at
    _wide_searched_at = None
    with _lock:
        _scene_dirs.clear()
        _texts.clear()


LIBRARY_SCHEMA_VERSION = "looper-companion-course-library-v1"
# GSPro's community library is past 3,000 courses; the list is alphabetical by folder, so a lower
# cap would drop the end of the alphabet from a full library.
MAX_LIBRARY_COURSES = 6000
MAX_LIST_VISITED = 20000


def _header(path: Path) -> dict | None:
    """CourseName / Location / hole count from a GKD or GKDalt (cached by mtime/size)."""
    try:
        stat = path.stat()
        if stat.st_size > MAX_LAYOUT_BYTES:
            return None
        raw = json.loads(_read_text(path, stat))
    except (OSError, UnicodeDecodeError, ValueError):
        return None
    if not isinstance(raw, dict) or not isinstance(raw.get("Holes"), list):
        return None
    pars = {}
    for hole in raw["Holes"]:
        if not isinstance(hole, dict):
            continue
        number, par = hole.get("HoleNumber"), hole.get("Par")
        if isinstance(number, int) and not isinstance(number, bool) and isinstance(par, int) \
                and not isinstance(par, bool) and 1 <= number <= 36 and 2 <= par <= 7:
            pars[str(number)] = par
    # The designer's own style tags (KeywordLinks, KeywordMountain, ...): Rounds
    # picks a backdrop to match the course.
    keywords = sorted(
        key[len("Keyword"):].lower()
        for key, value in raw.items()
        if isinstance(key, str) and key.startswith("Keyword") and key != "KeywordsString" and value is True
    )[:16]
    altitude = raw.get("altitudeV2", raw.get("altitude"))
    return {
        "courseName": str(raw.get("CourseName") or "")[:120],
        "keywords": keywords,
        "altitude": float(altitude) if isinstance(altitude, (int, float)) and not isinstance(altitude, bool) else None,
        "location": str(raw.get("Location") or "")[:120],
        "designer": str(raw.get("Designer") or "")[:80],
        "holes": len(raw["Holes"]),
        "pars": pars,
        "sceneFolderName": raw.get("SceneFolderName"),
    }


def list_installed_courses(*, image_path: str | None = None, env: dict | None = None) -> dict:
    """Every course in the GSPro library: key (main GKD stem), name, location,
    hole count, par per hole and alternate layout names. No paths, no geometry."""
    listing = _list_installed_courses(image_path=image_path, env=env)
    # No course anywhere Looper knows to look: the library may be kept on another drive.
    if listing["status"] == "not-found" and search_for_moved_library(env) is not None:
        listing = _list_installed_courses(image_path=image_path, env=env)
    return listing


def _list_installed_courses(*, image_path: str | None = None, env: dict | None = None) -> dict:
    roots = library_roots(image_path=image_path, env=env)
    courses: dict[str, dict] = {}
    alternates: list[tuple[str, str]] = []
    searched = []
    # Every library folder that holds courses is listed, not just the first (14 Dec 2026: a player
    # whose courses are on D:\\GSProV1\\Courses was shown two courses, the practice ranges GSPro keeps
    # beside itself on C:, and told the course he was playing wasn't installed). A course found in
    # two folders is listed once, from the earlier one.
    visited = 0
    biggest: tuple[int, Path] | None = None
    for label, root in roots:
        if not root.is_dir() or visited >= MAX_LIST_VISITED or len(courses) >= MAX_LIBRARY_COURSES:
            continue
        before = len(courses)
        queue: list[tuple[Path, int]] = [(root, 0)]
        in_root = 0
        while queue and in_root < MAX_FOLDERS_VISITED * 4 and visited < MAX_LIST_VISITED and len(courses) < MAX_LIBRARY_COURSES:
            folder, depth = queue.pop(0)
            visited += 1
            in_root += 1
            files, dirs = _entries(folder)
            for name in files:
                lower = name.lower()
                if lower.endswith(".gkd"):
                    key = name[:-4]
                    if key.lower() in courses:
                        continue
                    header = _header(folder / name)
                    if header:
                        courses[key.lower()] = {"courseKey": key, **{k: v for k, v in header.items() if k != "sceneFolderName"},
                                                "alternateLayouts": []}
                        with _lock:  # the next layout request for this course goes straight here
                            _scene_dirs.setdefault(key.lower(), folder)
                elif lower.endswith(".gkdalt"):
                    header = _header(folder / name)
                    if header and header.get("sceneFolderName"):
                        alternates.append((str(header["sceneFolderName"]).lower(), name[:-7]))
            if depth < MAX_DEPTH:
                queue.extend((d, depth + 1) for d in sorted(dirs, key=lambda d: d.name.lower()))
        added = len(courses) - before
        if added:
            searched.append(label)
            if biggest is None or added > biggest[0]:
                biggest = (added, root)
    if biggest is not None:
        remember_courses_dir(biggest[1], env)  # the main library: found again even if GSPro moves or is closed
    for scene, alt in alternates:
        if scene in courses and alt not in courses[scene]["alternateLayouts"]:
            courses[scene]["alternateLayouts"].append(alt)
    listed = sorted(courses.values(), key=lambda c: (c["courseName"] or c["courseKey"]).lower())
    return {"service": "looper-companion", "schemaVersion": LIBRARY_SCHEMA_VERSION,
            "status": "ready" if listed else "not-found", "searchedRoots": searched,
            "courses": listed}
