#!/usr/bin/env python3
"""Fail-closed research catalog admission; additive to the existing Pages checker.

Default release evidence comes from a read-only GitHub API GET. --receipt-dir
is for explicitly offline tests only, never a CI substitute for that evidence.
No website, repository, reference file or build artifact is modified.
"""
import argparse
from collections import Counter
from datetime import datetime, date
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

SITE = "https://wangyuanhongde.com/"
OWNER = "zianyan233"
GROUPS = {"published": "published", "preprint": "preprints",
          "partial": "partial-results", "note": "research-notes"}
BY_GROUP = {group: status for status, group in GROUPS.items()}
SEG = r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}"
SLUG = re.compile(SEG + r"(?:/" + SEG + r")?")
PAPER_PATH = re.compile(r"/papers/(" + SEG + r"(?:/" + SEG + r")?)/")
SHA256 = re.compile(r"[a-f0-9]{64}\Z")
COMMIT = re.compile(r"[a-f0-9]{40}\Z")
UTC = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ\Z")
VOID = frozenset("area base br col embed hr img input link meta param source track wbr".split())
TAG = re.compile(r"v[0-9]+\.[0-9]+\.[0-9]+(?:[-.][A-Za-z0-9][A-Za-z0-9.-]*)?\Z")


class GateError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise GateError(message)


def unique_pairs(pairs):
    out = {}
    for key, value in pairs:
        require(key not in out, f"duplicate JSON key: {key}")
        out[key] = value
    return out


def from_json(data, label):
    try:
        return json.loads(data, object_pairs_hook=unique_pairs,
                          parse_constant=lambda s: (_ for _ in ()).throw(ValueError(s)))
    except (UnicodeError, ValueError, GateError) as e:
        raise GateError(f"invalid JSON in {label}: {e}") from e


def json_file(path):
    return from_json(Path(path).read_bytes(), str(path))


def utc(value, what):
    require(isinstance(value, str) and UTC.fullmatch(value),
            f"{what}: require UTC in YYYY-MM-DDTHH:MM:SSZ")
    try:
        datetime.fromisoformat(value[:-1] + "+00:00")
    except ValueError as e:
        raise GateError(f"{what}: impossible timestamp: {value}") from e
    return value


def slug(value, what):
    require(isinstance(value, str) and SLUG.fullmatch(value), f"{what}: invalid slug {value!r}")
    return value


def status(value, what):
    require(isinstance(value, str) and value in GROUPS, f"{what}: unknown status {value!r}")
    return value


def clean_text(value):
    return " ".join(value.split())


def safe_source(url):
    try:
        u = urllib.parse.urlsplit(url)
        return u.scheme == "https" and bool(u.hostname) and not u.username and not u.password \
            and not any(c.isspace() or ord(c) < 32 for c in url)
    except (TypeError, ValueError):
        return False


class Pages(HTMLParser):
    """Parse the observed Astro tree rather than accepting an href anywhere."""
    def __init__(self, text, kind):
        super().__init__(convert_charrefs=True)
        self.kind = kind
        self.stack = []
        self.rows = []
        self.groups = []
        self.row = None
        self.detail_origins = []
        self.markers = 0
        self.feed(text)
        self.close()
        require(not self.stack, f"{kind}: unclosed HTML elements: {[x['tag'] for x in self.stack[-4:]]}")
        if kind == "home":
            require(self.markers == 1, "homepage: expected a single research section")

    def active(self, key):
        return next((f[key] for f in reversed(self.stack) if key in f), None)

    def handle_starttag(self, tag, raw, closed=False):
        attrs = dict(raw)
        require(len(attrs) == len(raw), f"{self.kind}: duplicate HTML attributes on {tag}")
        classes = set((attrs.get("class") or "").split())
        frame = {"tag": tag}
        if tag == "section":
            if "home-research" in classes:
                require(self.kind == "home", "wrong page for homepage paper section")
                self.markers += 1
                frame["at_home"] = True
            if "archive-section" in classes:
                group = attrs.get("id")
                require(self.kind == "research" and group in BY_GROUP, f"unknown archive category: {group}")
                require(group not in self.groups, f"duplicate archive category: {group}")
                self.groups.append(group)
                frame["category"] = group
        if tag == "li" and "paper-row" in classes:
            require(self.row is None, f"{self.kind}: paper row may not nest")
            require(self.kind in {"home", "research"},
                    "paper rows are not expected in a single paper page")
            category = self.active("category")
            require((self.kind == "home" and self.active("at_home") and category is None)
                    or (self.kind == "research" and category is not None),
                    f"{self.kind}: paper row is outside its required section")
            require(self.active("paper_list"), f"{self.kind}: paper row outside paper-list")
            self.row = {"links": [], "status": [], "origins": [], "date": [], "category": category}
            frame["end_row"] = True
        if tag == "ul" and "paper-list" in classes:
            frame["paper_list"] = True
        if tag == "h3" and self.row is not None:
            frame["title_h"] = True
        if tag == "time" and self.row is not None:
            self.row["date"].append(attrs.get("datetime"))
        if tag == "span" and "status" in classes and self.row is not None:
            self.row["status"].append(attrs.get("data-status"))
        if tag == "p" and "origins" in classes:
            if self.row is not None or self.kind == "detail":
                origins = {"classes": classes, "labels": [], "links": []}
                (self.row["origins"] if self.row is not None else self.detail_origins).append(origins)
                frame["origins"] = origins
        if tag == "span" and self.active("origins") is not None:
            chunks = []
            self.active("origins")["labels"].append(chunks)
            frame["origin_label"] = chunks
        if tag == "a":
            href = attrs.get("href")
            origins = self.active("origins")
            if origins is not None:
                target = {"url": href, "text": [], "title": attrs.get("title"),
                          "aria_label": attrs.get("aria-label")}
                origins["links"].append(target)
                frame["origin_anchor"] = target
            if self.row is not None and self.active("title_h"):
                match = PAPER_PATH.fullmatch(href or "")
                require(match, f"{self.kind}: malformed paper-row link {href!r}")
                self.row["links"].append(match[1])
        if tag not in VOID and not closed:
            self.stack.append(frame)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs, closed=True)

    def handle_data(self, data):
        target = self.active("origin_anchor")
        if target is not None:
            target["text"].append(data)
        label = self.active("origin_label")
        if label is not None:
            label.append(data)

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        require(self.stack and self.stack[-1]["tag"] == tag,
                f"{self.kind}: unexpected closing </{tag}>")
        frame = self.stack.pop()
        if frame.get("end_row"):
            row = self.row
            require(len(row["links"]) == 1, f"{self.kind}: paper row needs one title link")
            row["slug"] = row.pop("links")[0]
            if self.kind == "home":
                require(len(row["status"]) == 1, f"homepage missing unique status: {row['slug']}")
                row["status"] = status(row["status"][0], row["slug"])
            else:
                require(not row["status"], f"archive unexpectedly labels row status: {row['slug']}")
                row["status"] = BY_GROUP[row.pop("category")]
            self.rows.append(row)
            self.row = None

    def by_slug(self):
        result = {}
        for row in self.rows:
            name = row["slug"]
            require(name not in result, f"{self.kind}: duplicate row {name}")
            result[name] = row
        return result


def pairs(records, kind):
    require(isinstance(records, list), f"{kind}: expected array")
    out = {}
    for i, item in enumerate(records):
        require(isinstance(item, dict), f"{kind}[{i}]: expected record")
        name = slug(item.get("slug"), f"{kind}[{i}]")
        require(name not in out, f"{kind}: duplicate slug {name}")
        status(item.get("status"), f"{kind}/{name}")
        out[name] = item
    return out


def timestamps(raw, what):
    require(isinstance(raw, dict), f"{what}: expected object")
    return {slug(k, what): utc(v, f"{what}/{k}") for k, v in raw.items()}


def effective_publication_times(legacy_path, admitted, what):
    out = timestamps(json_file(legacy_path), what)
    for name, item in admitted.items():
        stamp = utc(item.get("publishedAt"), f"{name} admission publishedAt")
        require(name not in out or out[name] == stamp,
                f"{name}: legacy and admission release timestamps conflict")
        out[name] = stamp
    return out


def page_file(path, kind):
    return Pages(Path(path).read_text(encoding="utf-8"), kind)


def observed(home_path, research_path):
    home = page_file(home_path, "home")
    research = page_file(research_path, "research")
    h, r = home.by_slug(), research.by_slug()
    require(h.keys() == r.keys(), "deployed home and Research slug sets differ")
    require({k: v["status"] for k, v in h.items()} == {k: v["status"] for k, v in r.items()},
            "deployed home and Research statuses differ")
    statuses = {v["status"] for v in h.values()}
    require(research.groups == [v for k, v in GROUPS.items() if k in statuses],
            "unexpected Research category order")
    return home, research


def snapshot(args):
    home, research = observed(args.home, args.research)
    h = home.by_slug()
    require(h, "refuse to snapshot an empty deployment")
    admitted = pairs(json_file(args.admit), "snapshot admissions") if args.admit else {}
    release = effective_publication_times(args.publication_times, admitted, "baseline release timestamps")
    require(release.keys() <= h.keys(),
            "prior publication-times names a record not visible in deployed pages")
    require(COMMIT.fullmatch(args.deployed_commit), "expected full verified site commit")
    require(args.workflow_run > 0, "expected verified successful deployment run ID")
    captured = utc(args.captured_at, "snapshot capture time")
    baseline = {
        "schema": 1,
        "site": SITE,
        "deployedCommit": args.deployed_commit,
        "workflowRun": args.workflow_run,
        "capturedAt": captured,
        "homeSHA256": hashlib.sha256(Path(args.home).read_bytes()).hexdigest(),
        "researchSHA256": hashlib.sha256(Path(args.research).read_bytes()).hexdigest(),
        "entries": [{"slug": row["slug"], "status": row["status"]} for row in home.rows],
        "publicationTimes": release,
    }
    print(json.dumps(baseline, indent=2, ensure_ascii=False))


def read_baseline(path, expected):
    require(SHA256.fullmatch(expected), "pin the reference file with an explicit lowercase SHA256")
    data = Path(path).read_bytes()
    require(hashlib.sha256(data).hexdigest() == expected, "baseline SHA256 does not match explicit pin")
    spec = from_json(data, path)
    require(isinstance(spec, dict) and type(spec.get("schema")) is int and spec["schema"] == 1
            and spec.get("site") == SITE, "unknown baseline schema or site")
    require(isinstance(spec.get("deployedCommit"), str) and COMMIT.fullmatch(spec["deployedCommit"]),
            "baseline has no full site commit")
    require(type(spec.get("workflowRun")) is int and spec["workflowRun"] > 0,
            "baseline needs the verified successful Pages run id")
    utc(spec.get("capturedAt"), "baseline capture time")
    for key in ("homeSHA256", "researchSHA256"):
        require(isinstance(spec.get(key), str) and SHA256.fullmatch(spec[key]),
                f"bad baseline {key}")
    entries = pairs(spec.get("entries"), "deployed baseline")
    require(entries, "empty deployed baseline is not an admission control")
    current = timestamps(spec.get("publicationTimes"), "deployed release timestamps")
    require(current.keys() <= entries.keys(), "baseline release timestamp without old record")
    return spec, entries, current


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        return None


def get_release(repo, rid, offline):
    path = f"/repos/{OWNER}/{repo}/releases/{rid}"
    if offline:
        return json_file(Path(offline) / f"{repo}-{rid}.json")
    url = "https://api.github.com" + path
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "Research-Pages-Admission/1",
               "X-GitHub-Api-Version": "2022-11-28"}
    token = os.environ.get("GITHUB_TOKEN")
    if token:
        headers["Authorization"] = "Bearer " + token
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(urllib.request.Request(url, headers=headers), timeout=12) as response:
            require(response.status == 200 and response.geturl() == url, "unexpected release API reply")
            body = response.read(2_000_001)
            require(len(body) <= 2_000_000, "oversized release evidence reply")
            return from_json(body, f"GitHub release {repo}#{rid}")
    except (OSError, urllib.error.URLError) as e:
        raise GateError(f"cannot verify GitHub release {repo}#{rid}: {type(e).__name__}") from e


def check_release(name, claim, candidate, stamp, offline):
    require(set(claim) == {"slug", "status", "publishedAt", "githubReleaseId", "tag"},
            f"{name}: admission must specify status, timestamp, exact release id and tag")
    rid, tag = claim["githubReleaseId"], claim["tag"]
    require(type(rid) is int and rid > 0, f"{name}: positive GitHub release id required")
    require(isinstance(tag, str) and TAG.fullmatch(tag), f"{name}: invalid release tag")
    repo = name.partition("/")[0]
    require(candidate.get("repo") == repo, f"{name}: scan repo disagrees with slug")
    claim_time = utc(claim["publishedAt"], f"{name} admission publishedAt")
    require(claim_time == stamp, f"{name}: effective timestamp does not match admission timestamp")
    evidence = get_release(repo, rid, offline)
    api = f"https://api.github.com/repos/{OWNER}/{repo}/releases/{rid}"
    web = f"https://github.com/{OWNER}/{repo}/releases/tag/{tag}"
    require(isinstance(evidence, dict) and type(evidence.get("id")) is int and evidence["id"] == rid and evidence.get("tag_name") == tag
            and evidence.get("url") == api and evidence.get("html_url") == web,
            f"{name}: release evidence id/repo/tag is not the one admitted")
    require(evidence.get("draft") is False and evidence.get("prerelease") is False,
            f"{name}: verified release must be a public, non-prerelease record")
    require(utc(evidence.get("published_at"), f"{name} GitHub published_at") == stamp,
            f"{name}: verified GitHub published_at differs from effective release timestamp")


SORT = r"""
import { readFileSync } from 'node:fs';
const {papers, publications} = JSON.parse(readFileSync(0, 'utf8'));
const date = p => Object.hasOwn(publications,p.slug) ? publications[p.slug] :
  (p.repoCreatedAt?.startsWith(p.date + 'T') ? p.repoCreatedAt : p.date);
const sorted = papers.sort((a,b) =>
  date(b).localeCompare(date(a)) ||
  b.date.localeCompare(a.date) ||
  (b.repoCreatedAt ?? '').localeCompare(a.repoCreatedAt ?? '') ||
  a.title.localeCompare(b.title, 'en'));
process.stdout.write(JSON.stringify(sorted.map(p => p.slug)));
"""


def check_catalog_dates(catalog):
    for name, paper in catalog.items():
        d = paper.get("date")
        require(isinstance(d, str), f"{name}: legacy display date must be a string")
        if d:
            require(re.fullmatch(r"\d{4}(?:-\d\d(?:-\d\d)?)?", d),
                    f"{name}: invalid citation-date precision")
            try:
                date.fromisoformat(d + {4: "-01-01", 7: "-01", 10: ""}[len(d)])
            except ValueError as e:
                raise GateError(f"{name}: illegal date {d!r}") from e
        if paper.get("repoCreatedAt") is not None:
            utc(paper["repoCreatedAt"], f"{name} repoCreatedAt")
        require(isinstance(paper.get("title"), str) and paper["title"].strip(),
                f"{name}: empty display title")


def origin_block(classes, label, refs):
    """An exact structural block independent of the rendering implementation."""
    return {
        "classes": {"origins", f"origins--{classes}"},
        "labels": [label],
        "links": refs,
    }


def text_origins(raw):
    return [{
        "classes": block["classes"],
        "labels": [clean_text("".join(parts)) for parts in block["labels"]],
        "links": [(a["url"], clean_text("".join(a["text"])),
                   clean_text(a["title"]) if a["title"] is not None else None,
                   clean_text(a["aria_label"]) if a["aria_label"] is not None else None)
                  for a in block["links"]],
    } for block in raw]


def check_sources(name, catalog, origin_overrides, reviewed, home, research, dist, *, required=True):
    raw = origin_overrides.get(name, catalog[name].get("origins"))
    if raw is None and not required:
        raw = []
    require(isinstance(raw, list) and (raw or not required),
            f"{name}: new rows require an explicit Problem Source")
    sources = []
    for ref in raw:
        require(isinstance(ref, dict) and isinstance(ref.get("url"), str)
                and safe_source(ref["url"]) and isinstance(ref.get("label"), str)
                and clean_text(ref["label"]), f"{name}: malformed Problem Source")
        sources.append((ref["url"], clean_text(ref["label"])))
    require(len(sources) == len(set(sources)), f"{name}: duplicate Problem Source metadata")

    choice = reviewed.get(name)
    primary_idx = 0
    if name in reviewed:
        require(isinstance(choice, dict) and set(choice) == {"url", "label"}
                and isinstance(choice["url"], str) and safe_source(choice["url"])
                and isinstance(choice["label"], str) and clean_text(choice["label"])
                and len(choice["label"]) <= 60,
                f"{name}: malformed reviewed primary source")
        positions = [i for i, (url, _) in enumerate(sources) if url == choice["url"]]
        require(positions, f"{name}: reviewed primary source URL is stale")
        primary_idx = positions[0]

    expected_list, expected_detail = [], []
    if sources:
        primary = sources[primary_idx]
        short = clean_text(choice["label"]) if choice else primary[1]
        expected_list = [origin_block("compact", "Problem source", [
            (primary[0], short, primary[1], f"{short}: {primary[1]}"),
        ])]
        expected_detail = [origin_block("primary", "Problem source", [
            (*primary, None, None),
        ])]
    additional = sources[:primary_idx] + sources[primary_idx+1:] if sources else []
    related = catalog[name].get("relatedWork", [])
    require(isinstance(related, list), f"{name}: malformed related literature")
    seen_urls = {url for url, _ in sources}
    for ref in related:
        require(isinstance(ref, dict) and isinstance(ref.get("url"), str)
                and safe_source(ref["url"]) and isinstance(ref.get("label"), str)
                and clean_text(ref["label"]), f"{name}: malformed related literature")
        if ref["url"] not in seen_urls:
            additional.append((ref["url"], clean_text(ref["label"])))
            seen_urls.add(ref["url"])
    if additional:
        expected_detail.append(origin_block("additional", "Additional references",
                                            [(*ref, None, None) for ref in additional]))
    detail = page_file(Path(dist) / "papers" / name / "index.html", "detail")
    for where, seen, expected in (
        ("home row", home["origins"], expected_list),
        ("Research row", research["origins"], expected_list),
        ("detail", detail.detail_origins, expected_detail),
    ):
        require(text_origins(seen) == expected, f"{name}: exact Problem Source mismatch in {where}")


def mismatch(label, actual, expected):
    missing = list(set(expected) - set(actual))
    extra = list(set(actual) - set(expected))
    if missing or extra:
        raise GateError(f"{label}: missing={sorted(missing)} unexpected={sorted(extra)}")
    if actual != expected:
        i = next(i for i, (a,b) in enumerate(zip(actual, expected), 1) if a != b)
        raise GateError(f"{label}: position {i} has {actual[i-1]!r}, expected {expected[i-1]!r}")


def run(args):
    offline = args.receipt_dir
    require(not offline or os.getenv("CI", "").lower() not in {"true", "1"},
            "CI must use live first-party release evidence, not offline receipts")
    base, old, before_times = read_baseline(args.baseline, args.baseline_sha256)
    admitted = pairs(json_file(args.admit), "explicit admissions")
    candidate = pairs(json_file(args.catalog), "candidate built catalog")
    current = effective_publication_times(args.publication_times, admitted, "legacy publication timestamps")
    require(current.keys() <= candidate.keys(), "timestamp provided for a record absent from candidate")
    reused = admitted.keys() & old.keys()
    require(not reused, f"already deployed slugs cannot be evidence for admissions: {sorted(reused)}")
    vanished = old.keys() - candidate.keys()
    require(not vanished, f"previously deployed entries disappeared: {sorted(vanished)}")
    unapproved = (candidate.keys() - old.keys()) - admitted.keys()
    absent = admitted.keys() - candidate.keys()
    require(not unapproved and not absent,
            f"catalog differs from explicit admissions: unapproved={sorted(unapproved)}, absent={sorted(absent)}")
    for name, old_item in old.items():
        require(candidate[name]["status"] == old_item["status"],
                f"{name}: existing status changed {old_item['status']} -> {candidate[name]['status']}")
        require(current.get(name) == before_times.get(name),
                f"{name}: old verified timestamp or its legacy fallback changed")
    for name, item in admitted.items():
        require(candidate[name]["status"] == item["status"], f"{name}: admitted status differs from built status")
        require(name in current, f"{name}: new records cannot fall back to repository/citation dates")
        check_release(name, item, candidate[name], current[name], offline)
    check_catalog_dates(candidate)
    order = from_json(subprocess.check_output(
        ["node", "--input-type=module", "-e", SORT],
        input=json.dumps({"papers": list(candidate.values()), "publications": current},
                         ensure_ascii=False).encode("utf-8"), timeout=15), "ordering adapter")
    home, research = observed(Path(args.dist) / "index.html", Path(args.dist) / "research/index.html")
    h, r = home.by_slug(), research.by_slug()
    mismatch("homepage slug order", list(h), order)
    for name in order:
        require(h[name]["status"] == candidate[name]["status"],
                f"{name}: homepage displays the wrong status")
        expected_date = [candidate[name]["date"]] if candidate[name]["date"] else []
        require(h[name]["date"] == expected_date,
                f"{name}: release sorting inadvertently changed the displayed citation date on homepage")
    mismatch("Research slug set", sorted(r), sorted(candidate))
    for category in GROUPS:
        expected = [s for s in order if candidate[s]["status"] == category]
        actual = [row["slug"] for row in research.rows if row["status"] == category]
        mismatch(f"Research {GROUPS[category]} order", actual, expected)
        for name in actual:
            d = candidate[name]["date"]
            require(r[name]["date"] == ([d] if d else []),
                    f"{name}: release sorting inadvertently changed the displayed citation date on Research")
    origins = json_file(args.origins)
    require(isinstance(origins, dict), "curated Problem Source overrides must be an object")
    reviewed = json_file(args.primary_origins)
    require(isinstance(reviewed, dict), "reviewed primary source overrides must be an object")
    for name in candidate:
        check_sources(name, candidate, origins, reviewed, h[name], r[name], args.dist,
                      required=name in admitted)
    print(f"PASS Pages admission: {len(old)} preserved + {len(admitted)} explicitly admitted;"
          f" exact homepage and all Research sections match; baseline run {base['workflowRun']}.")
    for name in (s for s in order if s in admitted):
        category = candidate[name]["status"]
        pos = sum(candidate[s]["status"] == category for s in order[:order.index(name)]) + 1
        print(f"  {current[name]} {name}: homepage #{order.index(name)+1}; "
              f"Research {GROUPS[category]} #{pos}; "
              f"{'offline receipt replay' if offline else 'verified GitHub release'}")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    cmd = p.add_subparsers(dest="command", required=True)
    make = cmd.add_parser("snapshot", help="freeze a human-verified previously deployed home/Research pair")
    make.add_argument("--home", required=True)
    make.add_argument("--research", required=True)
    make.add_argument("--publication-times", required=True)
    make.add_argument("--admit", help="optional admissions used by this deployed snapshot")
    make.add_argument("--captured-at", required=True)
    make.add_argument("--deployed-commit", required=True)
    make.add_argument("--workflow-run", required=True, type=int)
    verify = cmd.add_parser("check")
    verify.add_argument("--baseline", required=True)
    verify.add_argument("--baseline-sha256", required=True)
    verify.add_argument("--admit", required=True)
    verify.add_argument("--catalog", default=".generated/papers.json")
    verify.add_argument("--publication-times", default="src/publication-times.json")
    verify.add_argument("--origins", default="src/origins.json")
    verify.add_argument("--primary-origins", default="src/primary-origin-links.json")
    verify.add_argument("--dist", default="dist")
    verify.add_argument("--receipt-dir", help="offline independent-fixture replay only; blocked in CI")
    args = p.parse_args()
    try:
        (snapshot if args.command == "snapshot" else run)(args)
    except (GateError, OSError, ValueError, subprocess.SubprocessError) as e:
        print(f"FAIL Pages admission: {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
