#!/usr/bin/env python3
"""Fetch and preserve one course's OSM geometry from its exact course element.

Configured course boundary ways are fetched from the core OpenStreetMap API;
Overpass is reserved for course feature discovery. This removes an unnecessary
Overpass dependency from the simplest lookup in the pipeline.

Feature acquisition uses the exact boundary's tight bbox, split into small
golf/natural/landuse requests, then locally intersects features with the source
boundary. The result is rejected unless it contains exactly one golf=hole route
for refs 1 through 18. There is no broad-radius neighboring-course fallback.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, Iterable

from shapely.geometry import GeometryCollection, LineString, MultiLineString, Point, Polygon
from shapely.ops import polygonize, unary_union
from shapely.validation import make_valid

OVERPASS_URLS = (
    "https://overpass-api.de/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
)
OSM_API_BASE = "https://api.openstreetmap.org/api/0.6"
USER_AGENT = "LooperCourseCache/1.0 (+https://github.com/bpgpitt10/nova-v0)"
BOUNDARY_TOLERANCE_DEG = 0.00015
QUERY_MARGIN_DEG = 0.0006


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--timeout", type=int, default=45)
    return parser.parse_args()


def source_clause(config: dict[str, Any]) -> tuple[str, str, int]:
    source = config.get("osmCourseElement") or {}
    source_type = str(source.get("type") or "").lower()
    source_id = source.get("id")
    if source_type not in {"way", "relation"} or not isinstance(source_id, int):
        raise ValueError("config.osmCourseElement must contain type=way|relation and integer id")
    return ("rel" if source_type == "relation" else "way"), source_type, source_id


def fetch_json(query: str, timeout: int) -> tuple[dict[str, Any], str]:
    encoded = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_error: Exception | None = None
    for attempt in range(2):
        for endpoint in OVERPASS_URLS:
            request = urllib.request.Request(
                endpoint,
                data=encoded,
                headers={
                    "User-Agent": USER_AGENT,
                    "Content-Type": "application/x-www-form-urlencoded; charset=utf-8",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(request, timeout=timeout + 15) as response:
                    payload = json.loads(response.read().decode("utf-8"))
                return payload, endpoint
            except Exception as error:  # noqa: BLE001
                last_error = error
        if attempt < 1:
            time.sleep(2)
    raise RuntimeError(f"All Overpass endpoints failed: {last_error}")


def fetch_osm_way_full(way_id: int, timeout: int) -> tuple[dict[str, Any], str]:
    url = f"{OSM_API_BASE}/way/{way_id}/full"
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT}, method="GET")
    with urllib.request.urlopen(request, timeout=timeout + 15) as response:
        root = ET.fromstring(response.read())

    nodes: dict[int, tuple[float, float]] = {}
    for node in root.findall("node"):
        try:
            nodes[int(node.attrib["id"])] = (
                float(node.attrib["lat"]),
                float(node.attrib["lon"]),
            )
        except (KeyError, TypeError, ValueError):
            continue

    target = None
    for way in root.findall("way"):
        if int(way.attrib.get("id", "-1")) == way_id:
            target = way
            break
    if target is None:
        raise ValueError(f"OSM core API response did not contain configured way {way_id}")

    geometry = []
    for nd in target.findall("nd"):
        try:
            ref = int(nd.attrib["ref"])
        except (KeyError, TypeError, ValueError):
            continue
        point = nodes.get(ref)
        if point is not None:
            geometry.append({"lat": point[0], "lon": point[1]})
    if len(geometry) < 4:
        raise ValueError(f"Configured course way {way_id} did not resolve usable boundary geometry")

    tags = {
        tag.attrib.get("k", ""): tag.attrib.get("v", "")
        for tag in target.findall("tag")
        if tag.attrib.get("k")
    }
    return {"type": "way", "id": way_id, "tags": tags, "geometry": geometry}, url


def source_query(config: dict[str, Any], timeout: int) -> str:
    osm_clause, _, osm_id = source_clause(config)
    return f"[out:json][timeout:{timeout}];{osm_clause}(id:{osm_id});out geom;"


def fetch_source_element(config: dict[str, Any], timeout: int) -> tuple[dict[str, Any], str]:
    _, source_type, source_id = source_clause(config)
    if source_type == "way":
        return fetch_osm_way_full(source_id, timeout)

    payload, endpoint = fetch_json(source_query(config, timeout), timeout)
    elements = payload.get("elements") or []
    if len(elements) != 1:
        raise ValueError(f"Expected exactly one configured course source element; got {len(elements)}")
    return elements[0], endpoint


def coords(points: Iterable[dict[str, Any]]) -> list[tuple[float, float]]:
    output: list[tuple[float, float]] = []
    for point in points:
        lat = point.get("lat")
        lon = point.get("lon")
        if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
            output.append((float(lon), float(lat)))
    return output


def lines_for_element(element: dict[str, Any], *, outer_only: bool = False) -> list[LineString]:
    direct = coords(element.get("geometry") or [])
    output: list[LineString] = []
    if len(direct) >= 2:
        output.append(LineString(direct))
    for member in element.get("members") or []:
        if outer_only and member.get("role") not in ("outer", ""):
            continue
        member_coords = coords(member.get("geometry") or [])
        if len(member_coords) >= 2:
            output.append(LineString(member_coords))
    return output


def boundary_shape(element: dict[str, Any]):
    direct = coords(element.get("geometry") or [])
    if len(direct) >= 4 and direct[0] == direct[-1]:
        shape = make_valid(Polygon(direct))
        if not shape.is_empty:
            return shape

    lines = lines_for_element(element, outer_only=True)
    if not lines:
        raise ValueError("Course source element did not contain usable boundary geometry")
    merged = unary_union(lines)
    polygons = list(polygonize(merged))
    if not polygons:
        if isinstance(merged, (LineString, MultiLineString)):
            raise ValueError("Course source relation outer members did not close into a polygon")
        raise ValueError("Course source element did not form a polygon")
    return make_valid(unary_union(polygons))


def feature_shape(element: dict[str, Any]):
    direct = coords(element.get("geometry") or [])
    if len(direct) == 1:
        return Point(direct[0])
    if len(direct) >= 2:
        if len(direct) >= 4 and direct[0] == direct[-1]:
            return make_valid(Polygon(direct))
        return LineString(direct)

    lines = lines_for_element(element)
    if not lines:
        return GeometryCollection()
    merged = unary_union(lines)
    polygons = list(polygonize(merged))
    return make_valid(unary_union(polygons)) if polygons else merged


def bbox_string(bounds: tuple[float, float, float, float]) -> str:
    min_lon, min_lat, max_lon, max_lat = bounds
    south = min_lat - QUERY_MARGIN_DEG
    west = min_lon - QUERY_MARGIN_DEG
    north = max_lat + QUERY_MARGIN_DEG
    east = max_lon + QUERY_MARGIN_DEG
    return f"({south:.8f},{west:.8f},{north:.8f},{east:.8f})"


def bbox_queries(bounds: tuple[float, float, float, float], timeout: int) -> dict[str, str]:
    bbox = bbox_string(bounds)
    return {
        "golf": f'[out:json][timeout:{timeout}];wr{bbox}["golf"];out geom;',
        "natural": f'[out:json][timeout:{timeout}];wr{bbox}["natural"~"^(wood|scrub|water|grassland|heath|sand|beach)$"];out geom;',
        "landuse": f'[out:json][timeout:{timeout}];wr{bbox}["landuse"~"^(forest|grass|meadow|reservoir)$"];out geom;',
    }


def merge_payloads(parts: list[tuple[str, dict[str, Any], str]]) -> tuple[dict[str, Any], dict[str, str]]:
    elements: dict[tuple[str, int], dict[str, Any]] = {}
    endpoints: dict[str, str] = {}
    osm3s: dict[str, Any] = {}
    version: Any = 0.6
    generator = "Overpass API"
    for label, payload, endpoint in parts:
        endpoints[label] = endpoint
        version = payload.get("version", version)
        generator = payload.get("generator", generator)
        if payload.get("osm3s"):
            osm3s = payload["osm3s"]
        for element in payload.get("elements", []):
            element_id = element.get("id")
            if isinstance(element_id, int):
                elements[(str(element.get("type")), element_id)] = element
    return {
        "version": version,
        "generator": generator,
        "osm3s": osm3s,
        "elements": list(elements.values()),
    }, endpoints


def fetch_bbox_features(bounds: tuple[float, float, float, float], timeout: int):
    queries = bbox_queries(bounds, timeout)
    parts: list[tuple[str, dict[str, Any], str]] = []
    for label in ("golf", "natural", "landuse"):
        payload, endpoint = fetch_json(queries[label], timeout)
        parts.append((label, payload, endpoint))
    merged, endpoints = merge_payloads(parts)
    return merged, endpoints, queries


def filter_to_boundary(payload: dict[str, Any], boundary) -> dict[str, Any]:
    envelope = boundary.buffer(BOUNDARY_TOLERANCE_DEG)
    kept = []
    for element in payload.get("elements", []):
        shape = feature_shape(element)
        if not shape.is_empty and shape.intersects(envelope):
            kept.append(element)
    return {
        "version": payload.get("version", 0.6),
        "generator": payload.get("generator", "Overpass API"),
        "osm3s": payload.get("osm3s") or {},
        "elements": kept,
    }


DUPLICATE_HOLE_MATCH_M = 40.0


def _route_ends(element: dict[str, Any]):
    points = [(p.get("lat"), p.get("lon")) for p in element.get("geometry") or []]
    points = [(float(a), float(b)) for a, b in points if isinstance(a, (int, float)) and isinstance(b, (int, float))]
    return (points[0], points[-1]) if len(points) >= 2 else None


def _metres(a, b) -> float:
    mean_lat = math.radians((a[0] + b[0]) / 2)
    return math.hypot((a[0] - b[0]) * 111_320.0, (a[1] - b[1]) * 111_320.0 * math.cos(mean_lat))


def _same_route(elements: list[dict[str, Any]]) -> bool:
    ends = [_route_ends(e) for e in elements]
    if any(end is None for end in ends):
        return False
    first = ends[0]

    def close(a, b) -> bool:
        return _metres(a[0], b[0]) <= DUPLICATE_HOLE_MATCH_M and _metres(a[1], b[1]) <= DUPLICATE_HOLE_MATCH_M

    # Either drawing direction: one mapper may have drawn green-to-tee.
    return all(close(first, e) or close(first, (e[1], e[0])) for e in ends[1:])


def _centroids(payload: dict[str, Any], golf_tag: str) -> list[tuple[float, float]]:
    out = []
    for element in payload.get("elements", []):
        if (element.get("tags") or {}).get("golf") != golf_tag:
            continue
        pts = [(p.get("lat"), p.get("lon")) for p in element.get("geometry") or []]
        pts = [(float(a), float(b)) for a, b in pts if isinstance(a, (int, float)) and isinstance(b, (int, float))]
        if pts:
            out.append((sum(a for a, _ in pts) / len(pts), sum(b for _, b in pts) / len(pts)))
    return out


def _route_fit(element: dict[str, Any], tees, greens) -> float | None:
    """Metres from the route's ends to the nearest mapped tee and green (in
    either drawing direction); None without ends or greens."""
    ends = _route_ends(element)
    if ends is None or not greens:
        return None

    def near(point, places):
        return min((_metres(point, place) for place in places), default=DUPLICATE_HOLE_MATCH_M)

    forward = near(ends[1], greens) + (near(ends[0], tees) if tees else 0.0)
    backward = near(ends[0], greens) + (near(ends[1], tees) if tees else 0.0)
    return min(forward, backward)


# A copy kept by fit must end at a mapped green and fit clearly better.
FIT_GREEN_MAX_M = 40.0
FIT_MARGIN_M = 25.0


def validate_holes(payload: dict[str, Any], course_part: str | None = None) -> dict[int, tuple[str, int]]:
    """Exactly one golf=hole route per ref 1-18. A hole mapped twice along the
    same line (Payne's Valley: every hole drawn by two mappers) keeps the more
    detailed / newer copy and drops the other. Copies in different places keep
    the one that runs from a mapped tee to a mapped green when it clearly fits
    better; otherwise the course is rejected."""
    # Two courses in one outline (Antelope Hills, 14 Dec): the load names the one it wants
    # ("north"), and the other course's hole lines are dropped before anything else.
    if course_part:
        sys.path.insert(0, str(Path(__file__).resolve().parent / "course_model"))
        import split_courses
        kept = split_courses.keep_one_course(payload, course_part)
        print(f"Two courses in this outline: kept the {course_part} one, holes {kept}." if kept
              else f"Asked for the {course_part} course, but the outline doesn't hold two courses with one there.", flush=True)
    by_ref: dict[int, list[dict[str, Any]]] = {}
    for element in payload.get("elements", []):
        tags = element.get("tags") or {}
        if tags.get("golf") != "hole":
            continue
        raw_ref = str(tags.get("ref", "")).strip()
        if not raw_ref.isdigit():
            continue
        hole = int(raw_ref)
        if 1 <= hole <= 18:
            by_ref.setdefault(hole, []).append(element)
    dropped: set[tuple[str, int]] = set()
    for hole, elements in by_ref.items():
        if len(elements) > 1 and _same_route(elements):
            keep = max(elements, key=lambda e: (len(e.get("tags") or {}), len(e.get("geometry") or []), int(e.get("id"))))
            dropped.update((str(e.get("type")), int(e.get("id"))) for e in elements if e is not keep)
            by_ref[hole] = [keep]
            print(f"Hole {hole}: {len(elements)} OSM routes along the same line; kept way {keep.get('id')}.", flush=True)
    # Copies in different places (Payne's Valley, 11/3: holes 1-13 drawn twice,
    # one set not matching the other): keep the copy that actually runs from a
    # mapped tee to a mapped green, when it clearly fits better.
    tees, greens = _centroids(payload, "tee"), _centroids(payload, "green")
    for hole, elements in by_ref.items():
        if len(elements) < 2:
            continue
        fits = sorted(((_route_fit(e, tees, greens), e) for e in elements),
                      key=lambda pair: float("inf") if pair[0] is None else pair[0])
        (best_fit, best), (next_fit, _) = fits[0], fits[1]
        summary = ", ".join(f"way {e.get('id')} {'?' if f is None else f'{f:.0f} m'}" for f, e in fits)
        if best_fit is None or best_fit > 2 * FIT_GREEN_MAX_M:
            print(f"Hole {hole}: {len(elements)} OSM routes, none ends at a mapped green ({summary}).", flush=True)
            continue
        if next_fit is not None and next_fit - best_fit < FIT_MARGIN_M:
            print(f"Hole {hole}: {len(elements)} OSM routes fit tees/greens equally ({summary}).", flush=True)
            continue
        dropped.update((str(e.get("type")), int(e.get("id"))) for e in elements if e is not best)
        by_ref[hole] = [best]
        print(f"Hole {hole}: kept way {best.get('id')}, the copy that runs tee to green ({summary}).", flush=True)
    if dropped:
        payload["elements"] = [e for e in payload.get("elements", [])
                               if (str(e.get("type")), int(e.get("id") or 0)) not in dropped]
    # A nine-hole course (29 Nov): holes 1-9 each drawn and nothing numbered 10-18.
    expected = 9 if by_ref and all(h in by_ref for h in range(1, 10)) and not any(h in by_ref for h in range(10, 19)) else 18
    missing = [hole for hole in range(1, expected + 1) if hole not in by_ref]
    duplicates = {hole: [(str(e.get("type")), int(e.get("id"))) for e in values]
                  for hole, values in by_ref.items() if len(values) != 1}
    if missing or duplicates:
        raise ValueError(
            f"OpenStreetMap doesn't have exactly one route per hole 1-{expected} inside the course boundary"
            + (f"; holes missing: {missing}" if missing else "")
            + (f"; holes mapped twice in different places: {sorted(duplicates)}" if duplicates else "")
            + f". (missing={missing}; duplicates={duplicates})"
        )
    return {hole: (str(values[0].get("type")), int(values[0].get("id"))) for hole, values in by_ref.items()}


def main() -> int:
    args = parse_args()
    config = json.loads(args.config.read_text(encoding="utf-8"))
    source_element, source_endpoint = fetch_source_element(config, args.timeout)
    boundary = boundary_shape(source_element)

    raw_payload, feature_endpoints, feature_queries = fetch_bbox_features(boundary.bounds, args.timeout)
    payload = filter_to_boundary(raw_payload, boundary)
    holes = validate_holes(payload, config.get("coursePart"))

    osm_clause, source_type, osm_id = source_clause(config)
    payload["looperSnapshot"] = {
        "courseId": config.get("courseId"),
        "courseName": config.get("courseName"),
        "courseElement": {"type": source_type, "id": osm_id},
        "sourceEndpoint": source_endpoint,
        "featureOverpassEndpoints": feature_endpoints,
        "sourceQuery": source_query(config, args.timeout) if source_type == "relation" else None,
        "featureQueries": feature_queries,
        "boundaryBoundsLonLat": [round(value, 8) for value in boundary.bounds],
        "rawFeatureElementCount": len(raw_payload.get("elements", [])),
        "filteredFeatureElementCount": len(payload.get("elements", [])),
        "validatedHoleRoutes": {
            str(hole): {"type": element[0], "id": element[1]}
            for hole, element in sorted(holes.items())
        },
        "sourceClause": osm_clause,
    }

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps({
        "course": config.get("courseName"),
        "sourceEndpoint": source_endpoint,
        "featureEndpoints": feature_endpoints,
        "rawElements": len(raw_payload.get("elements", [])),
        "filteredElements": len(payload.get("elements", [])),
        "holeRefs": sorted(holes),
        "osmBase": (payload.get("osm3s") or {}).get("timestamp_osm_base"),
        "output": str(args.output),
    }, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
