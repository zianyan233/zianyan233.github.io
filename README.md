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

For conventional repositories, `paper/main.tex` and `paper/main.pdf` can be discovered automatically. An optional `paper.json` or `academic-paper.json` can supply `title`, `authors` (each with `name` or CFF-style name fields), `date` (ISO format), `status` (`preprint`, `published`, `note`, or `partial`), `venue`, `abstract` (complete author-written text), `tex`, `pdf`, `doi`, `zenodoDoi`, `license`, `version`, `aiDisclosure`, and `verification`. A revised manuscript may set `previousVersionDoi` to its earlier archive: that link appears only as a labeled previous-version archive on the detail page, never as the current DOI. For a revision with this field, use structured DOI fields for any new current-version DOI; ambiguous README DOI links are not used. Manuscript pages receive Google Scholar citation tags when the title, author, date, complete abstract, and an eligible searchable PDF are present. Status and verification annotations describe evidence in the source repositories. Reviewed AI and verification summaries are pinned to the source commit, so a changed manuscript uses its current source disclosure and artifacts.

### Admit a new release

After publishing the GitHub release, add one entry to `scripts/catalog-admissions.json` with the slug, status, exact GitHub `published_at`, release ID and tag. Do not add a second entry to `src/publication-times.json`: that file preserves legacy timestamps. The site and validation share the admission timestamp for sorting, and CI still verifies the exact public release with GitHub before deploying. A conflict with any existing legacy timestamp fails the build. Use `snapshot --admit` with the deployed admission file when advancing the baseline.

## Production domain

In the repository’s Pages settings, select **GitHub Actions** as the source and set the custom domain to `wangyuanhongde.com`. Then point the DNS-only apex A records to GitHub Pages and the DNS-only `www` CNAME to `zianyan233.github.io`. Enable **Enforce HTTPS** once GitHub issues the certificate. The domain verification TXT record, when configured, is maintained separately from these traffic records.

### Problem sources

Homepage and archive cards show one primary problem source, while detail pages retain all references in separate Primary/Additional groups. These labels never set publication status or Scholar venue metadata. Reviewed sources in `src/origins.json` are keyed by full record slug. For a new repository the sync also accepts a `problemSources` array of objects with `label` and HTTPS `url` in paper.json or academic-paper.json, or a separate README line per source such as `Problem source: [Conference year · Question 2](https://example.org/paper)`. Entries without explicit provenance are reported in the build log and left unlabeled.

The Research summary counts each record once under its primary problem source. The mapping in `src/primary-sources.json` disambiguates multiple references. Reviewed list links and compact labels are separately keyed by slug and exact source URL in `src/primary-origin-links.json`. Choose the link to the actual question where the source metadata supplies one; absent an exact reviewed match, the first stated source is shown unchanged. An optional `relatedWork` array uses the same label/HTTPS URL format and appears only among additional references on the detail page; it cannot supply a primary problem source or change the venue tally. Existing problem-source references remain on the detail page. The full primary source label is also available to assistive technology and as a link title on lists.
