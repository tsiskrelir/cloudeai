# Site health score

The site health score rates a whole crawl from 0 to 100. It is separate from
the single-page SEO score (`lib/audit/score.ts`) and from the internal link
score (internal PageRank, `linkScore` in the URL table). One engine
(`lib/crawl/scoring.ts`) produces the score for the report, the saved history
and every export (CSV "Site health score", JSON `siteHealth`).

Code: `scoringTypes.ts` (types), `scoringRules.ts` (versioned weights and
caps), `issueRegistry.ts` (which check, category, population, URL columns,
confidence and root cause each finding has), `scoring.ts` (the engine),
`issueStates.ts` (issue states between crawls).

## Categories and weights (weights-2026-12)

| Category | Weight |
|---|---|
| Crawlability and indexability | 22 |
| Canonicalisation and URL integrity | 12 |
| On-page SEO and metadata | 12 |
| Content quality and duplication | 12 |
| Internal linking and architecture | 12 |
| Performance and Core Web Vitals | 10 |
| Structured data | 6 |
| International SEO | 5 |
| Mobile usability and accessibility | 5 |
| Security and technical infrastructure | 4 |

Weights live in `DEFAULT_CONFIG` and are checked by `validateConfig` (they
must add up to 100). A change to the weights changes `weightsVersion`; a
change to the method changes `SCORING_VERSION`. Score changes are compared
only between crawls with the same versions, so a new formula is never shown
as an SEO improvement.

## Method

1. Every finding maps to one check of one category. Each check reports
   `passed`, `warning` (only low-severity issues), `failed`, `inconclusive`,
   `untested` or `not_applicable`. A check that did not run is never "passed".
2. Impact of a finding =
   `severity weight × (affected eligible URLs ÷ eligible URLs)^0.5 × page importance × detection confidence`.
   Severity weights: critical 1, high 0.6, medium 0.3, low 0.12, advice 0.
3. Eligible URLs depend on the finding: all answered URLs, HTML pages
   (2xx, not redirected), technically indexable pages, or (for Core Web
   Vitals, rendering, mobile and accessibility) the sampled pages that were
   actually measured. Intentionally
   noindex, canonicalised or redirected pages are not eligible for content
   and metadata findings, so they are not penalised.
4. Affected URLs are read from the finding's evidence table and counted once
   (30 broken links on one page are one affected page).
5. Page importance: internal PageRank relative to the average eligible page
   (start page counts double), clamped to 0.5–2.
6. Root causes: a URL affected by several findings with the same cause (for
   example an exact duplicate that also has a duplicate title) is counted
   once, under the most severe finding.
7. Category score = 100 × Π(1 − impact). Each deduction lists the points it
   took; the points add up to what the category lost.
8. Overall score = categories weighted by configured weight × share of their
   checks that ran. Untested and non-applicable categories are left out and
   their weight redistributed. Verification coverage (share of the score
   weight tested) is shown next to the score.
9. Caps for verified critical failures: start page not indexable or erroring
   (overall ≤ 40), most answered URLs failing (overall ≤ 40), URLs that cannot
   exist answer 200 (crawlability ≤ 50), most indexable pages exact duplicates
   (content ≤ 40). Inconclusive tests never cap.
10. A crawl that is not complete, or whose duplicate analysis has not
    finished, gives a provisional score.
11. Missing Search Console, Analytics, Bing or backlink access is never a
    deduction; checks that need such data are untested, not failed.

### Measured from 2.0 (scoring version site-health-1.1)

- **Structured data** and **image alt attributes** are recorded for every
  crawled HTML page. Crawls saved before 2.0 lack them; there the checks stay
  "Not tested".
- **Core Web Vitals, rendering, mobile and accessibility** are measured on a
  sample the user starts from the report ("Sampled checks"): the start page
  and the most-linked indexable page of each section, at most 10. Core Web
  Vitals come from PageSpeed Insights (CrUX field data decides; a lab score
  alone is only advice). Rendering compares the server HTML with the
  rendered page and the mobile with the desktop rendering; accessibility runs
  axe-core (WCAG 2.0/2.1 A and AA rules). Until a sample is measured, or when
  PageSpeed has no key or quota, the checks stay "Not tested" and cost nothing.
- New checks: `rendering` (crawlability, weight 0.10; the other crawlability
  checks were scaled to 0.28 / 0.22 / 0.22 / 0.18) and `image-alt` (mobile and
  accessibility, 0.25; mobile 0.45, accessibility 0.30).
- New findings: `schema-invalid`, `schema-warnings`, `schema-deprecated`,
  `schema-inconsistent`, `images-missing-alt`, `redirect-loops`,
  `temporary-redirects`, `redirect-downgrade`, `cwv-poor`,
  `cwv-needs-improvement`, `cwv-lab-slow`, `render-dependent`,
  `mobile-desktop-parity`, `mobile-usability`, `a11y-serious`, `a11y-minor`.

Because the method changed, scores of 1.0 and 1.1 are not compared with each
other.

## Issue states

Between two saved crawls an issue is `new`, `resolved`, `unchanged`,
`worsened`, `improved`, `reappeared`, `unverified`, `first_checked` or
`accepted_exception`.
It is resolved only when every page that had it was crawled again and the
check ran. A page missing from the later crawl leaves the issue unverified,
with the reason: not found again, left out by limits, blocked by robots.txt,
temporarily unavailable, outside the scope, check not run, or crawl
incomplete.

The same holds the other way round: a page with the issue that the earlier
crawl never observed (it stopped at its URL limit, for example) is listed as
"not crawled before" and does not make the issue new or worse. When those are
the only pages with a new issue, its state is `first_checked`. Only if the
earlier crawl was complete does such a page count as newly affected (a new
page).
