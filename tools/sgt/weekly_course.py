"""Which course is the Simulator Golf Tour playing this week?

SGT's two main tours (WEB+ and SGT) play one course a week and don't post it ahead.
This reads the public "active events" list for both and prints one JSON document, so
The Looper can have the week's course loaded before players get to it.

Runs on GitHub Actions (SGT is reachable from there). No login, no player data: only
the event name, the course name and the end date. Method from Brian's working
proof of concept (bpgpitt10/sgt-recap-engine-lab, 2 Dec 2026).

Tour ids are per season (Winter 2026: WEB+ 3446, SGT 3458) and will need refreshing.
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone
from http.cookiejar import CookieJar

from bs4 import BeautifulSoup

BASE = "https://simulatorgolftour.com"
TOURS = [(3446, "WEB+"), (3458, "SGT")]
AGENT = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
         "Chrome/149.0.0.0 Safari/537.36")


def fetch_events_html(tour_id: int) -> str:
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
    page = f"{BASE}/tour/{tour_id}"
    base_headers = {"User-Agent": AGENT, "Accept-Language": "en-US,en;q=0.9"}
    opener.open(urllib.request.Request(page, headers=base_headers), timeout=30).read()
    request = urllib.request.Request(
        f"{BASE}/sgt-api/tour/{tour_id}/events?_={int(time.time() * 1000)}",
        headers={**base_headers, "Referer": page, "Accept": "text/html, */*; q=0.01",
                 "X-Requested-With": "XMLHttpRequest"})
    return opener.open(request, timeout=30).read().decode("utf-8", "replace")


def text_of(card, selector: str) -> str | None:
    node = card.select_one(selector)
    return " ".join(node.get_text(" ", strip=True).split()) if node else None


def active_events(html: str) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    heading = next((h for h in soup.find_all(["h2", "h3"]) if "ACTIVE EVENTS" in h.get_text().upper()), None)
    container = heading.find_next_sibling("div") if heading else None
    cards = container.select("div.event-card") if container else []
    events = []
    for card in cards:
        link = card.find("a", href=re.compile(r"^/tournament/\d+$"))
        course = text_of(card, ".event-card-course")
        if not link or not course:
            continue
        events.append({
            "tournamentId": int(link["href"].rsplit("/", 1)[1]),
            "tournamentName": text_of(card, ".event-card-name"),
            "courseName": course,
            "date": text_of(card, ".event-date"),
            "tournamentUrl": BASE + link["href"],
        })
    return events


def main() -> int:
    tours = []
    for tour_id, name in TOURS:
        try:
            tours.append({"tour": name, "tourId": tour_id, "ok": True, "active": active_events(fetch_events_html(tour_id))})
        except Exception as error:  # noqa: BLE001 - one tour failing must not hide the other
            tours.append({"tour": name, "tourId": tour_id, "ok": False, "error": f"{type(error).__name__}: {error}"[:200], "active": []})
    courses = {event["courseName"] for tour in tours for event in tour["active"]}
    result = {
        "source": "SGT",
        "fetchedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "tours": tours,
        "courses": sorted(courses),
        "crossVerified": len(courses) == 1 and all(tour["active"] for tour in tours),
    }
    # One line, easy to pull out of the job log.
    print("SGT_WEEKLY_COURSE " + json.dumps(result))
    return 0 if courses else 1


if __name__ == "__main__":
    sys.exit(main())
