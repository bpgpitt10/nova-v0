#!/usr/bin/env python3
"""Fetch one exact course snapshot from the core OpenStreetMap map API.

This is the deterministic course-sized fallback/pilot provider for cases where
Overpass is unavailable. It fetches the configured exact course boundary, reads
one tight bbox from the core OSM /map endpoint, reconstructs way/relation
geometry, keeps only the same feature classes used by the course compiler, and
then locally intersects them with the configured course boundary.

No broad-radius or neighboring-course fallback is allowed. The snapshot is
rejected unless exactly one golf=hole route exists for refs 1 through 18.
"""

from __future__ import annotations

import argparse
import json
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path
from typing import Any

import fetch_osm_course_snapshot as fetcher

MAP_MARGIN_DEG = 0.0006
NATURAL_VALUES = {"wood", "scrub", "water", "grassland", "heath", "sand", "beach"}
LANDUSE_VALUES = {"forest", "grass", "meadow", "reservoir"}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--timeout", type=int, default=45)
    return parser.parse_args()


def tags_for(element) -> dict[str, str]:
    return {
        tag.attrib.get("k", ""): tag.attrib.get("v", "")
        for tag in element.findall("tag")
        if tag.attrib.get("k")
    }


def include_tags(tags: dict[str, str]) -> bool:
    if "golf" in tags:
        return True
    if tags.get("natural") in NATURAL_VALUES:
        return True
    if tags.get("landuse") in LANDUSE_VALUES:
        return True
    return False


def feature_tag_counts(payload: dict[str, Any]) -> dict[str, int]:
    """Return compact source diagnostics for feature classes the importer consumes."""
    counts: Counter[str] = Counter()
    for element in payload.get("elements", []):
        tags = element.get("tags") or {}
        golf = tags.get("golf")
        natural = tags.get("natural")
        landuse = tags.get("landuse")
        if golf:
            counts[f"golf={golf}"] += 1
        if natural in NATURAL_VALUES:
            counts[f"natural={natural}"] += 1
        if landuse in LANDUSE_VALUES:
            counts[f"landuse={landuse}"] += 1
    return dict(sorted(counts.items()))


def fetch_core_map_features(
    bounds: tuple[float, float, float, float],
    timeout: int,
) -> tuple[dict[str, Any], str, int]:
    min_lon, min_lat, max_lon, max_lat = bounds
    west = min_lon - MAP_MARGIN_DEG
    south = min_lat - MAP_MARGIN_DEG
    east = max_lon + MAP_MARGIN_DEG
    north = max_lat + MAP_MARGIN_DEG
    url = (
        f"{fetcher.OSM_API_BASE}/map?bbox="
        f"{west:.8f},{south:.8f},{east:.8f},{north:.8f}"
    )
    request = urllib.request.Request(
        url,
        headers={"User-Agent": fetcher.USER_AGENT},
        method="GET",
    )
    with urllib.request.urlopen(request, timeout=timeout + 20) as response:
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

    all_ways: dict[int, dict[str, Any]] = {}
    for way in root.findall("way"):
        try:
            way_id = int(way.attrib["id"])
        except (KeyError, TypeError, ValueError):
            continue
        geometry = []
        for nd in way.findall("nd"):
            try:
                ref = int(nd.attrib["ref"])
            except (KeyError, TypeError, ValueError):
                continue
            point = nodes.get(ref)
            if point is not None:
                geometry.append({"lat": point[0], "lon": point[1]})
        all_ways[way_id] = {
            "type": "way",
            "id": way_id,
            "tags": tags_for(way),
            "geometry": geometry,
        }

    feature_elements: list[dict[str, Any]] = [
        way for way in all_ways.values()
        if include_tags(way.get("tags") or {}) and len(way.get("geometry") or []) >= 2
    ]

    for relation in root.findall("relation"):
        relation_tags = tags_for(relation)
        if not include_tags(relation_tags):
            continue
        try:
            relation_id = int(relation.attrib["id"])
        except (KeyError, TypeError, ValueError):
            continue
        members = []
        for member in relation.findall("member"):
            if member.attrib.get("type") != "way":
                continue
            try:
                ref = int(member.attrib["ref"])
            except (KeyError, TypeError, ValueError):
                continue
            member_way = all_ways.get(ref)
            if member_way is None or len(member_way.get("geometry") or []) < 2:
                continue
            members.append({
                "type": "way",
                "ref": ref,
                "role": member.attrib.get("role", ""),
                "geometry": member_way["geometry"],
            })
        if members:
            feature_elements.append({
                "type": "relation",
                "id": relation_id,
                "tags": relation_tags,
                "members": members,
            })

    payload = {
        "version": 0.6,
        "generator": "OpenStreetMap core map API",
        "osm3s": {},
        "elements": feature_elements,
    }
    raw_element_count = (
        len(root.findall("node"))
        + len(root.findall("way"))
        + len(root.findall("relation"))
    )
    return payload, url, raw_element_count


def main() -> int:
    args = parse_args()
    config = json.loads(args.config.read_text(encoding="utf-8"))
    source_element, source_endpoint = fetcher.fetch_source_element(config, args.timeout)
    boundary = fetcher.boundary_shape(source_element)

    try:
        raw_payload, map_endpoint, raw_element_count = fetch_core_map_features(
            boundary.bounds,
            args.timeout,
        )
    except urllib.error.HTTPError as error:
        # The core /map call refuses large areas ("too many nodes", 50k limit,
        # or bbox over 0.25 deg^2): big resorts like Payne's Valley. Say why,
        # then use Overpass for the same bbox.
        body = error.read().decode("utf-8", "replace")[:200].strip()
        print(f"OSM core map refused the course bbox (HTTP {error.code}: {body}); trying Overpass.", flush=True)
        raw_payload, endpoints, _ = fetcher.fetch_bbox_features(boundary.bounds, args.timeout)
        map_endpoint = f"overpass:{','.join(sorted(set(endpoints.values())))}"
        raw_element_count = len(raw_payload.get("elements", []))
    raw_feature_tag_counts = feature_tag_counts(raw_payload)
    payload = fetcher.filter_to_boundary(raw_payload, boundary)
    filtered_feature_tag_counts = feature_tag_counts(payload)
    source_key = (str(source_element.get("type")), int(source_element.get("id")))
    existing_keys = {
        (str(element.get("type")), int(element.get("id")))
        for element in payload.get("elements", [])
        if isinstance(element.get("id"), int)
    }
    if source_key not in existing_keys:
        payload.setdefault("elements", []).append(source_element)
    holes = fetcher.validate_holes(payload, config.get("coursePart"))

    osm_clause, source_type, osm_id = fetcher.source_clause(config)
    payload["looperSnapshot"] = {
        "courseId": config.get("courseId"),
        "courseName": config.get("courseName"),
        "courseElement": {"type": source_type, "id": osm_id},
        "featureProvider": "openstreetmap-core-map",
        "sourceEndpoint": source_endpoint,
        "mapEndpoint": map_endpoint,
        "boundaryBoundsLonLat": [round(value, 8) for value in boundary.bounds],
        "rawMapElementCount": raw_element_count,
        "rawIncludedFeatureElementCount": len(raw_payload.get("elements", [])),
        "rawIncludedFeatureTagCounts": raw_feature_tag_counts,
        "filteredFeatureElementCount": len(payload.get("elements", [])),
        "filteredFeatureTagCounts": filtered_feature_tag_counts,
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
        "featureProvider": "openstreetmap-core-map",
        "sourceEndpoint": source_endpoint,
        "mapEndpoint": map_endpoint,
        "rawMapElements": raw_element_count,
        "rawIncludedFeatures": len(raw_payload.get("elements", [])),
        "rawIncludedFeatureTagCounts": raw_feature_tag_counts,
        "filteredElements": len(payload.get("elements", [])),
        "filteredFeatureTagCounts": filtered_feature_tag_counts,
        "holeRefs": sorted(holes),
        "output": str(args.output),
    }, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
