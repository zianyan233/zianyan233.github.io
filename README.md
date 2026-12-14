# Yuanhongde Wang’s academic website

Astro static site for [wangyuanhongde.com](https://wangyuanhongde.com/). GitHub Actions syncs the research archive every six hours, on pushes to `main`, or on manual dispatch. A build reads public repositories by commit and requires no stored personal token. After 30 days without a commit, a successful scheduled deployment records one empty maintenance commit to keep GitHub’s public-repository inactivity timer from disabling the schedule.

## Build locally

Install Node.js 24, curl, and Poppler's `pdftotext`, then run

```sh
npm ci
npm run sync
npm run build
npm run check
npm run preview
```

Use `npm run check -- --external` to check the external links from the generated site. A confirmed 404 or 410 fails the check. Rate limits and connection errors are reported as inconclusive so a temporarily unavailable external service does not take the archive offline.

## Research metadata

The sync skips forks and private repositories. It reads `CITATION.cff`, `.zenodo.json`, README files, manuscript source and PDFs, and verification artifacts. It recognizes collection reports at `<slug>/report.md`. A record uses its own publication evidence to classify it as a preprint, published paper, research note, or partial result. A collection DOI is attributed to the collection on each report page.

For conventional repositories, `paper/main.tex` and `paper/main.pdf` can be discovered automatically. An optional `paper.json` or `academic-paper.json` can supply `title`, `authors` (each with `name` or CFF-style name fields), `date` (ISO format), `status` (`preprint`, `published`, `note`, or `partial`), `venue`, `abstract` (complete author-written text), `tex`, `pdf`, `doi`, `zenodoDoi`, `license`, `version`, `aiDisclosure`, and `verification`. Manuscript pages receive Google Scholar citation tags when the title, author, date, complete abstract, and an eligible searchable PDF are present. Status and verification annotations describe evidence in the source repositories. Reviewed AI and verification summaries are pinned to the source commit, so a changed manuscript uses its current source disclosure and artifacts.

## Production domain

In the repository’s Pages settings, select **GitHub Actions** as the source and set the custom domain to `wangyuanhongde.com`. Then point the DNS-only apex A records to GitHub Pages and the DNS-only `www` CNAME to `zianyan233.github.io`. Enable **Enforce HTTPS** once GitHub issues the certificate. The domain verification TXT record, when configured, is maintained separately from these traffic records.

### Problem sources

The homepage, archive and detail pages link to the work that posed the problem or supplied the benchmark. These labels never set publication status or Scholar venue metadata. Reviewed sources in `src/origins.json` are keyed by full record slug. For a new repository the sync also accepts a `problemSources` array of objects with `label` and HTTPS `url` in paper.json or academic-paper.json, or a separate README line per source such as `Problem source: [Conference year · Question 2](https://example.org/paper)`. Entries without explicit provenance are reported in the build log and left unlabeled.

### Reported solutions by source

The list counts distinct questions for which a manuscript reports a resolution, including counterexamples. It does not assess proof correctness, novelty or publication status. Count independently stated questions separately, split parameterizations only when the source explicitly requests distinct cases, and choose one primary source when a problem appears in multiple venues. Every work appears once. Use a scope note instead of a question for benchmarks, partial progress and conditional research directions.

The reviewed mapping in `src/resolutions.json` takes precedence per slug. New paper manifests can supply `problemSources` and `resolvedProblems`. Each resolved entry requires `status` set to `solved`, a stable cross-repository `id` (use the exact existing question text for legacy entries without an ID), `category` (Conferences, Journals, Seminars or Other sources), `venue` and a short `question`. Reuse the same ID for follow-ups. A claim requires a problem source and non-partial status. Without explicit metadata new records still appear in Works, with an unclassified status.
