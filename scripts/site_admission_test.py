#!/usr/bin/env python3
"""Independent source-layout guard regressions, without network or site writes."""
import importlib.util
from pathlib import Path
from html import escape
from tempfile import TemporaryDirectory
import unittest

spec = importlib.util.spec_from_file_location("site_admission", Path(__file__).with_name("site_admission.py"))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)

SLUG = "sample"
OTHER = {"url": "https://doi.org/10.1234/example", "label": "Conference 2024 bibliography"}
QUESTION = {"url": "https://example.org/paper.pdf#page=16",
            "label": "Author manuscript §4.3, p. 16, original question"}
RELATED = {"url": "https://example.org/related", "label": "Related work"}
NEW_RELATED = {"url": "https://example.org/new-literature", "label": "New related literature"}
SHORT = "EC 2024 · §4.3, p.16"
REFS = [OTHER, QUESTION, RELATED]
REVIEWED = {SLUG: {"url": QUESTION["url"], "label": SHORT}}


def anchor(ref):
    return f'<a href="{escape(ref["url"], quote=True)}">{escape(ref["label"])}</a>'


def compact(ref, short):
    return (f'<p class="origins origins--compact"><span>Problem source</span>'
            f'<a href="{escape(ref["url"], quote=True)}" title="{escape(ref["label"], quote=True)}" '
            f'aria-label="{escape(short + ": " + ref["label"], quote=True)}">{escape(short)}</a></p>')


def detail(primary, others):
    return (f'<p class="origins origins--primary"><span>Problem source</span>{anchor(primary)}</p>'
            + ('<p class="origins origins--additional"><span>Additional references</span>'
               + ''.join(map(anchor, others)) + '</p>' if others else ''))


def row(body, home):
    section = 'class="home-research"' if home else 'class="archive-section" id="preprints"'
    status = '<span class="status" data-status="preprint">Preprint</span>' if home else ''
    return gate.Pages(f'<section {section}><ul class="paper-list"><li class="paper-row">{status}'
                      f'<h3><a href="/papers/{SLUG}/">Title</a></h3>{body}'
                      '</li></ul></section>', "home" if home else "research").rows[0]


class CompactSourceTests(unittest.TestCase):
    def verify(self, home, research, record, refs=REFS, reviewed=REVIEWED, required=True, related_work=None):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "papers" / SLUG / "index.html"
            path.parent.mkdir(parents=True)
            path.write_text(record, encoding="utf-8")
            gate.check_sources(SLUG, {SLUG: {"origins": refs, "relatedWork": related_work or []}}, {}, reviewed,
                               row(home, True), row(research, False), tmp, required=required)

    def test_exact_second_origin_and_all_original_references(self):
        card = compact(QUESTION, SHORT)
        self.verify(card, card, detail(QUESTION, [OTHER, RELATED]))

    def test_unreviewed_uses_first_without_truncating_full_metadata(self):
        card = compact(OTHER, OTHER["label"])
        self.verify(card, card, detail(OTHER, [QUESTION, RELATED]), reviewed={})

    def test_missing_additional_source_or_changed_url_fails(self):
        card = compact(QUESTION, SHORT)
        for doc in [detail(QUESTION, [OTHER]), detail(QUESTION, [OTHER, {**RELATED, "url": "https://example.org/wrong"}]),
                    detail(QUESTION, [RELATED, OTHER])]:
            with self.subTest(doc=doc), self.assertRaises(gate.GateError):
                self.verify(card, card, doc)

    def test_list_rejects_bibliography_duplicate_wrong_short_and_missing_full_title(self):
        card = compact(QUESTION, SHORT)
        doc = detail(QUESTION, [OTHER, RELATED])
        for malformed in [
            compact(OTHER, SHORT), compact(QUESTION, "Wrong short"),
            card + '<p class="origins">' + anchor(RELATED) + '</p>',
            card.replace('title="' + escape(QUESTION["label"], quote=True) + '"', ''),
            card.replace('aria-label=', 'data-label='),
            card.replace('origins--compact', 'origins--primary'),
            card.replace('Problem source', 'Other source'),
        ]:
            with self.subTest(malformed=malformed), self.assertRaises(gate.GateError):
                self.verify(malformed, card, doc)
            with self.subTest(archive=malformed), self.assertRaises(gate.GateError):
                self.verify(card, malformed, doc)

    def test_stale_review_and_duplicate_source_fails(self):
        card = compact(QUESTION, SHORT)
        doc = detail(QUESTION, [OTHER, RELATED])
        with self.assertRaises(gate.GateError):
            self.verify(card, card, doc, reviewed={SLUG: {"url": "https://example.org/stale", "label": SHORT}})
        with self.assertRaises(gate.GateError):
            self.verify(card, card, doc, refs=REFS + [QUESTION])

    def test_only_historical_unsourced_record_may_have_no_origin(self):
        self.verify("", "", "", refs=[], reviewed={}, required=False)
        with self.assertRaises(gate.GateError):
            self.verify("", "", "", refs=[], reviewed={}, required=True)
        with self.assertRaises(gate.GateError):
            self.verify(compact(OTHER, OTHER["label"]), "", "", refs=[], reviewed={}, required=False)

    def test_related_literature_only_in_detail_and_deduplicated(self):
        card = compact(QUESTION, SHORT)
        doc = detail(QUESTION, [OTHER, RELATED, NEW_RELATED])
        work = [NEW_RELATED, QUESTION, RELATED, NEW_RELATED]
        self.verify(card, card, doc, related_work=work)
        for wrong in [detail(QUESTION, [OTHER, RELATED]), detail(NEW_RELATED, [OTHER, QUESTION, RELATED])]:
            with self.assertRaises(gate.GateError):
                self.verify(card, card, wrong, related_work=work)
        with self.assertRaises(gate.GateError):
            self.verify(compact(NEW_RELATED, SHORT), card, doc, related_work=work)

    def test_related_only_historical_record_has_no_problem_source(self):
        doc = ('<p class="origins origins--additional"><span>Additional references</span>'
               + anchor(NEW_RELATED) + '</p>')
        self.verify("", "", doc, refs=[], reviewed={}, required=False, related_work=[NEW_RELATED])
        with self.assertRaises(gate.GateError):
            self.verify("", "", doc, refs=[], reviewed={}, required=True, related_work=[NEW_RELATED])

    def test_related_work_malformed_url_is_rejected(self):
        card = compact(QUESTION, SHORT)
        with self.assertRaises(gate.GateError):
            self.verify(card, card, detail(QUESTION, [OTHER, RELATED]),
                        related_work=[{"url":"https://user:pass@example.org", "label":"bad"}])

    def test_historical_snapshot_parser_accepts_previous_markup(self):
        old_html = '<p class="origins"><span>Problem sources</span>' + anchor(OTHER) + anchor(QUESTION) + '</p>'
        self.assertEqual(row(old_html, True)["slug"], SLUG)


if __name__ == "__main__":
    unittest.main()
