"""One-off: how is PakGolf Studios' GSPro course list delivered? Prints structure only."""
import re, urllib.request
AGENT = "Mozilla/5.0 (compatible; TheLooperCourseList/1.0; +https://thelooper.golf)"
def get(url, n=None):
    req = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "text/html,*/*"})
    with urllib.request.urlopen(req, timeout=40) as r:
        body = r.read()
        print("GET", url, r.status, r.headers.get("content-type"), len(body))
        return body.decode("utf-8", "replace")
for path in ("/robots.txt",):
    try: print(get("https://pakgolfstudios.com" + path)[:1500])
    except Exception as e: print("ERR", path, e)
try:
    html = get("https://pakgolfstudios.com/gspro-course-list/")
    print("TITLE", re.findall(r"<title>(.*?)</title>", html, re.S)[:1])
    print("tables", html.count("<table"), "rows", html.count("<tr"), "iframes", re.findall(r"<iframe[^>]+src=[\"']([^\"']+)", html)[:5])
    print("scripts", [s for s in re.findall(r"<script[^>]+src=[\"']([^\"']+)", html) if "wp-includes" not in s][:25])
    print("links", sorted(set(re.findall(r"https?://[^\"'\s<>]+\.(?:csv|xlsx|json)[^\"'\s<>]*", html)))[:20])
    print("ajax", sorted(set(re.findall(r"[\"']([^\"']*(?:admin-ajax|wp-json|api)[^\"']*)[\"']", html)))[:20])
    for word in ("Farmlinks", "terms", "copyright", "scrap", "license", "Fantasy", "TourStop"):
        i = html.find(word); print("FIND", word, i, repr(html[max(0, i-200):i+300]) if i >= 0 else "")
    i = html.find("<table"); print("TABLEHEAD", repr(html[i:i+2500]) if i >= 0 else "none")
    m = re.search(r"<tbody.*?</tr>\s*<tr.*?</tr>", html, re.S); print("FIRSTROWS", repr(m.group(0)[:2500]) if m else "none")
except Exception as e:
    print("ERR page", e)
