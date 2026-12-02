"""Look a course up in PakGolf Studios' GSPro Master Course List.

https://pakgolfstudios.com/gspro-course-list/ is a public page built from GSPro's own course
servers, and is more current than the Simulator Golf Tour list The Looper's crosswalk came
from (which stops at 4 Nov 2026). It lists every course's name, version, date, location and
designer, and flags made-up courses. It has no map position and no GSPro file name.

Used when SGT's weekly course isn't in the crosswalk (a new release, or a re-release such as
"Farmlinks Golf Club HD"): give the names in tools/pakgolf/query.txt, one per line, and this
prints the matching rows, the other versions of the same course, and where the map thinks the
course is. One page request a run, plus at most two map lookups a name. Credit: PakGolf Studios.
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from bs4 import BeautifulSoup

URL = "https://pakgolfstudios.com/gspro-course-list/"
AGENT = "TheLooperCourseList/1.0 (+https://thelooper.golf; thelooper.golf.admin@gmail.com)"
VARIANT_WORDS = {"gsp", "hd", "uhd", "4k", "sd", "unity", "unity6", "u6", "remaster", "remastered", "new", "beta",
                 "alpha", "prototype", "final", "update", "updated", "lidar", "version", "ver"}
FILLER = {"the", "golf", "club", "course", "courses", "country", "cc", "gc", "links", "resort", "at", "and", "of"}
KEEP = ("Name", "Server", "Version", "Updated", "Location", "Designer", "Elevation (ft)", "Fantasy", "TourStop",
        "Major Venue", "Training")


def get(url: str) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "text/html,application/json,*/*"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read().decode("utf-8", "replace")


def words(name: str, drop_filler: bool = True) -> list[str]:
    tokens = re.sub(r"[^a-z0-9]+", " ", re.sub(r"([a-z])([A-Z])", r"\1 \2", name).lower()).split()
    return [t for t in tokens if t not in VARIANT_WORDS and not re.fullmatch(r"v?\d+", t)
            and not (drop_filler and t in FILLER)]


def read_rows(html: str) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    table = soup.find("table")
    if table is None:
        raise RuntimeError("no table on the page")
    headers = [" ".join(th.get_text(" ", strip=True).split()) for th in table.find("thead").find_all("th")]
    rows = []
    for tr in table.find_all("tr", id=re.compile(r"_row_\d+$")):
        cells = [" ".join(td.get_text(" ", strip=True).split()) for td in tr.find_all("td")]
        if len(cells) >= 3 and cells[0]:
            rows.append(dict(zip(headers, cells)))
    return rows


def slim(row: dict) -> dict:
    return {key: row.get(key) for key in KEEP if row.get(key) not in (None, "")}


def find(rows: list[dict], query: str) -> dict:
    wanted = query.strip().lower()
    base = words(query)
    exact = [r for r in rows if r.get("Name", "").strip().lower() == wanted]
    # Other versions of the same course: the same course words, whatever the version words.
    related = [r for r in rows if r not in exact and base and words(r.get("Name", "")) == base]
    if not exact and not related and base:
        related = [r for r in rows if set(base) <= set(words(r.get("Name", "")))][:8]
    return {"query": query, "exact": [slim(r) for r in exact], "sameCourse": [slim(r) for r in related[:8]]}


def geocode(name: str, location: str) -> list[dict]:
    """Where the map thinks the course is: the full name first, then just its own words and the town."""
    plain = " ".join(t for t in re.sub(r"[^A-Za-z0-9&' ]+", " ", name).split() if t.lower() not in VARIANT_WORDS)
    town = location.split(",")[0].strip()
    asked = []
    for text in (f"{plain}, {location}", f"{' '.join(words(name))} golf, {town}"):
        if text in asked:
            continue
        asked.append(text)
        url = "https://nominatim.openstreetmap.org/search?" + urllib.parse.urlencode({"q": text, "format": "jsonv2", "limit": 5})
        try:
            found = json.loads(get(url))
        except Exception as error:  # noqa: BLE001
            return [{"error": f"{type(error).__name__}: {error}"[:160], "asked": text}]
        time.sleep(1.1)  # the map service asks for no more than one request a second
        if found:
            return [{"asked": text, "name": place.get("display_name", "")[:140], "lat": float(place["lat"]),
                     "lon": float(place["lon"]), "osmType": place.get("osm_type"), "osmId": place.get("osm_id"),
                     "kind": f"{place.get('category')}={place.get('type')}"} for place in found]
    return [{"asked": " | ".join(asked), "note": "the map found nothing by that name"}]


def main() -> int:
    queries = [line.strip() for line in Path(__file__).with_name("query.txt").read_text().splitlines()
               if line.strip() and not line.startswith("#")][:3]
    if not queries:
        print("PAKGOLF_COURSES " + json.dumps({"note": "no course names in query.txt"}))
        return 0
    rows = read_rows(get(URL))
    results = []
    for query in queries:
        result = find(rows, query)
        best = (result["exact"] or result["sameCourse"] or [None])[0]
        if best and best.get("Location"):
            result["map"] = geocode(best["Name"], best["Location"])
        results.append(result)
    print("PAKGOLF_COURSES " + json.dumps({
        "source": "PakGolf Studios GSPro Master Course List", "url": URL,
        "fetchedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"), "coursesListed": len(rows), "results": results,
    }))
    return 0


if __name__ == "__main__":
    sys.exit(main())
