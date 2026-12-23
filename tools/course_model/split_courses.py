#!/usr/bin/env python3
"""Two 18s drawn inside one OpenStreetMap outline (Antelope Hills, Prescott AZ, 14 Dec 2026: a North
and a South course, every hole number mapped twice, no outline of their own). The loader used to stop
there. This sorts the hole lines into the two courses so one of them can be loaded.

How the holes are sorted:
  1. By what the mapper wrote, when a tag splits them cleanly (name "North 7", course=South ...).
  2. Else by walking each course: from hole n's end, hole n+1 is the copy that starts nearer.
Each course gets a compass name from where its holes sit ("north" / "south", or "east" / "west"),
which is how a load asks for one: a course name ending "(North)".

Pure functions over OSM elements with `geometry`; no network.
"""
from __future__ import annotations

import math
import re
from typing import Any

PARTS = ('north', 'south', 'east', 'west')
PART_IN_NAME = re.compile(r'\((north|south|east|west)\)\s*$', re.IGNORECASE)
#: Tags a mapper may use to say which course a hole belongs to.
COURSE_TAGS = ('course', 'golf:course', 'golf:course:name', 'course:name', 'name', 'description', 'note')


def part_from_name(name: str | None) -> str | None:
    """'Antelope Hills Golf Course (North)' -> 'north'."""
    found = PART_IN_NAME.search(name or '')
    return found.group(1).lower() if found else None


def _points(el: dict[str, Any]) -> list[tuple[float, float]]:
    out = []
    for p in el.get('geometry') or []:
        lat, lon = p.get('lat'), p.get('lon')
        if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
            out.append((float(lat), float(lon)))
    return out


def _metres(a: tuple[float, float], b: tuple[float, float]) -> float:
    k = math.cos(math.radians((a[0] + b[0]) / 2))
    return math.hypot((a[0] - b[0]) * 111_320.0, (a[1] - b[1]) * 111_320.0 * k)


def _ref(el: dict[str, Any]) -> int | None:
    tags = el.get('tags') or {}
    ref = str(tags.get('ref') or '').strip()
    return int(ref) if tags.get('golf') == 'hole' and ref.isdigit() and 1 <= int(ref) <= 18 else None


def _label(el: dict[str, Any]) -> str | None:
    """What the mapper wrote about the course, with the hole number and filler words taken out."""
    tags = el.get('tags') or {}
    for key in COURSE_TAGS:
        text = re.sub(r'\b(hole|no|number|course|par|the)\b|[#.\d]+', ' ', str(tags.get(key) or ''), flags=re.IGNORECASE)
        text = re.sub(r'\s+', ' ', text).strip(' -:,').lower()
        if text:
            return text
    return None


def _by_tag(by_ref: dict[int, list[dict[str, Any]]]) -> list[dict[int, dict[str, Any]]] | None:
    groups: dict[str, dict[int, dict[str, Any]]] = {}
    for ref, els in by_ref.items():
        for el in els:
            label = _label(el)
            if label is None or ref in groups.setdefault(label, {}):
                return None
            groups[label][ref] = el
    return list(groups.values()) if len(groups) == 2 and all(len(g) >= 9 for g in groups.values()) else None


def _by_walking(by_ref: dict[int, list[dict[str, Any]]]) -> list[dict[int, dict[str, Any]]] | None:
    refs = sorted(by_ref)
    if len(by_ref[refs[0]]) != 2:
        return None
    courses = [{refs[0]: by_ref[refs[0]][0]}, {refs[0]: by_ref[refs[0]][1]}]

    def gap(course: dict[int, dict[str, Any]], el: dict[str, Any]) -> float:
        # From the course's last hole to this one, either drawing direction: the nearer pair of ends.
        last, pts = _points(course[max(course)]), _points(el)
        return min(_metres(p, q) for p in (last[0], last[-1]) for q in (pts[0], pts[-1]))

    def spread(course: dict[int, dict[str, Any]], el: dict[str, Any]) -> float:
        return _metres(_centre([p for hole in course.values() for p in _points(hole)]), _centre(_points(el)))

    for ref in refs[1:]:
        els = by_ref[ref]
        if len(els) == 1:
            # Drawn for one course only (Antelope Hills' hole 3): it goes to the course it follows on from.
            courses[0 if gap(courses[0], els[0]) <= gap(courses[1], els[0]) else 1][ref] = els[0]
            continue
        a, b = els
        straight, crossed = gap(courses[0], a) + gap(courses[1], b), gap(courses[0], b) + gap(courses[1], a)
        if abs(straight - crossed) < 30:
            # Too close to call (9 green to 10 tee can pass the clubhouse for both courses): go by
            # which keeps each course's holes together.
            straight, crossed = spread(courses[0], a) + spread(courses[1], b), spread(courses[0], b) + spread(courses[1], a)
        first_el, second_el = (a, b) if straight <= crossed else (b, a)
        courses[0][ref], courses[1][ref] = first_el, second_el
    return courses


def _centre(points: list[tuple[float, float]]) -> tuple[float, float]:
    return (sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points))


def split_two_courses(elements: list[dict[str, Any]]) -> list[dict[str, Any]] | None:
    """Two courses from hole lines where the hole numbers are drawn twice, else None.
    Each: {'part': 'north', 'holes': {1: element, ...}, 'complete': bool, 'lat': ..., 'lon': ...}.
    A hole drawn once goes to one course, and the other is then not complete."""
    by_ref: dict[int, list[dict[str, Any]]] = {}
    for el in elements:
        ref = _ref(el)
        if ref is not None and len(_points(el)) >= 2:
            by_ref.setdefault(ref, []).append(el)
    twice = [ref for ref, els in by_ref.items() if len(els) == 2]
    if sorted(by_ref) not in (list(range(1, 19)), list(range(1, 10))) or len(twice) < 9 \
            or any(len(els) > 2 for els in by_ref.values()):
        return None
    groups = _by_tag(by_ref) or _by_walking(by_ref)
    if not groups:
        return None
    cents = [_centre([p for el in group.values() for p in _points(el)]) for group in groups]
    north_south = abs(cents[0][0] - cents[1][0]) * 111_320.0
    east_west = abs(cents[0][1] - cents[1][1]) * 111_320.0 * math.cos(math.radians(cents[0][0]))
    if max(north_south, east_west) < 40:
        return None   # two courses on top of each other: no honest compass name
    if north_south >= east_west:
        parts = ('north', 'south') if cents[0][0] > cents[1][0] else ('south', 'north')
    else:
        parts = ('east', 'west') if cents[0][1] > cents[1][1] else ('west', 'east')
    return sorted(({'part': part, 'holes': group, 'complete': len(group) == len(by_ref),
                    'lat': round(c[0], 6), 'lon': round(c[1], 6)}
                   for part, group, c in zip(parts, groups, cents)), key=lambda course: course['part'])


def keep_one_course(payload: dict[str, Any], part: str) -> list[int] | None:
    """Drop the other course's hole lines from an OSM payload. Returns the kept hole numbers, or
    None when the payload isn't two courses or has no such part (the payload is left alone)."""
    courses = split_two_courses(payload.get('elements') or [])
    chosen = next((c for c in courses or [] if c['part'] == part), None)
    if not chosen:
        return None
    keep = {id(el) for el in chosen['holes'].values()}
    payload['elements'] = [el for el in payload['elements'] if _ref(el) is None or id(el) in keep]
    return sorted(chosen['holes'])


def _green_centre(el: dict[str, Any]) -> tuple[float, float] | None:
    pts = _points(el)
    return _centre(pts) if pts else None


def greens_of_part(elements: list[dict[str, Any]], part_holes: set[Any], other_holes: set[Any]) -> set[str]:
    """The greens that belong to one of two courses in an outline: each green goes to the course whose
    hole lines pass nearest it ("way/123" ids). For a course with a hole or two missing from the map
    (Mountain Valley's Valley, 19 Dec: no hole 2), its greens are still all drawn; the green of the
    missing hole sits beside its neighbours. `part_holes` / `other_holes` are hole-line ids."""
    lines: dict[str, list[tuple[float, float]]] = {'part': [], 'other': []}
    for el in elements:
        key = 'part' if el.get('id') in part_holes else 'other' if el.get('id') in other_holes else None
        if key and _ref(el) is not None:
            lines[key].extend(_points(el))
    if not lines['part']:
        return set()
    kept: set[str] = set()
    for el in elements:
        if (el.get('tags') or {}).get('golf') != 'green':
            continue
        centre = _green_centre(el)
        if centre is None:
            continue
        near_part = min(_metres(centre, p) for p in lines['part'])
        near_other = min((_metres(centre, p) for p in lines['other']), default=float('inf'))
        if near_part <= near_other:
            kept.add(f"{el.get('type')}/{el.get('id')}")
    return kept
