# Content, linking, server logs, trust signals and AI search

Methods and limits of the analyses added in 2.0 (assignment sections 16 to
19). They have one rule in common: an observation is labelled with where
it comes from and how sure it is, and nothing that was not measured counts
against the site.

## 1. Content intelligence (crawl report › Content and AI)

Computed in the browser (or in the background worker) once a crawl stops,
from the pages already fetched. Nothing is sent to a third party.

**Page signals** taken from each HTML page: main-content words, headings,
question headings with the length of the answer that follows, publication
and update dates (structured data, meta tags, `<time>`), author and author
URL, reviewer, credentials and first-hand experience wording, organisation
details from structured data, element ids and links with fragments. Text
is read word by word across elements, so words in neighbouring tags are not
glued together.

**Page kind** (home, article, product, category, service, about, contact,
utility) from the URL and structured data. **Search intent** (informational,
commercial, transactional, navigational, local) from wording, URL and
markup. Both are hypotheses and are labelled as such.

| Report | How it works | Limits |
|---|---|---|
| Content by page kind | Median words and thin pages per kind. Thresholds: home 150, article 300, product 100, category 60, service 200, about 100 words; contact and utility pages are not checked. | Rules of thumb, not search engine limits. A short page that answers its question is fine. |
| Main content versus template | Share of the page's words that are main content; pages under 20 % with at least 200 words are listed. Paragraphs repeated in the main content of at least 20 % of pages (minimum 3) are listed as template text. | Main-content detection is structural (`main`, `article`, role, density). |
| Freshness | Dated and undated pages, age buckets, stale articles (over two years, or a past year in the title). | Age alone is not a problem. |
| Topic clusters | TF-IDF terms (title and H1 weighted 3, headings 2, text 1) per language, top 40 per page; cosine similarity through an inverted index; leader clustering at similarity 0.3, at least three pages. The hub is the page the members link to most. | Term overlap is evidence of a related topic, not of semantic equivalence. |
| Internal link suggestions | Pairs with similarity 0.3 or more that do not link yet, at most three per target and 500 in all, with shared terms, a suggested anchor (H1 or title) and the reason. | Every suggestion needs a human check. |
| Link distribution | Per kind: linking pages, links from content, outlinks, link score, pages linked only from navigation; pages with 250+ internal links; important pages (hub, top 10 % link score, products, categories, services in the sitemap) four or more clicks deep; anchor distribution per target with five or more links. | Link score is this tool's PageRank-style estimate over the crawled graph. |
| Broken fragment links | `#fragment` links whose target page was fetched and has no element with that id or name. | Only verifiable when the target was fetched completely; others are counted as not verifiable. |
| Translations | Pages in different languages, and hreflang alternates, are never compared with each other, so translations are not reported as duplicates or cannibalisation. | Language comes from `lang`, hreflang and the path. |

Near-duplicates (earlier versions) keep their exact URL pairs, similarity
values, shared passages and side-by-side comparison.

## 2. Joined opportunities (project › Content and linking opportunities)

Needs a saved crawl; each list says which sources it used.

| List | Rule | Evidence kind |
|---|---|---|
| Query cannibalisation | Per query with 20+ impressions: two or more pages in the same language each with at least 5 impressions and 10 % of the query's impressions, hreflang alternates removed. | Search engine reported (Search Console query × page). A hypothesis until confirmed by intent. |
| Content gaps | Queries where the best page has 50+ impressions, position over 10 and misses half the query words in title and H1 (word forms matched); tracked keywords where the site is not in the top 20 but a competitor is in the top 10. | Search engine and third-party reported. |
| Content decay | Pages with 20+ clicks in the previous 28 days that lost 30 % or more in the last 28 days (needs 55 days of data). | Search engine reported. |
| Weak internal links for strong pages | Pages with 100+ impressions, 20+ sessions or backlinks from 2+ domains but at most two links from content or depth 4+; suggested linking pages from the same topic. | Joined. |
| Orphans | URLs on the site's domain with clicks, sessions or backlinks that the crawl did not find or found without internal links. | Joined. |

Search Console data for this comes from an extra query × page import
(up to 50,000 rows) stored in `search_query_pages`.

## 3. Server log analysis (project › Server log analysis)

**Formats:** Apache and Nginx common and combined (optional trailing
response time in seconds, milliseconds or microseconds), Cloudflare Logpush
JSON lines (`ClientIP`, `ClientRequestURI`, `EdgeResponseStatus`,
`EdgeStartTimestamp` in any unit or RFC 3339, `OriginResponseDurationMs` …),
W3C extended (IIS). Plain or gzip.

**Processing happens in the browser.** The file is streamed twice and never
held in memory as a whole:

1. Collect the IP addresses of requests whose user agent claims to be
   Googlebot (any Google crawler) or bingbot.
2. Send those addresses, without anything else from the log, to the server
   for verification. The server checks them against the published ranges
   (`developers.google.com/static/crawling/ipranges/*.json`,
   `www.bing.com/toolbox/bingbot.json`, cached for 24 hours), then by
   reverse DNS (`googlebot.com`, `google.com`, `googleusercontent.com`,
   `search.msn.com`) and a forward lookup that must return the same address
   (at most 300 lookups per request). Addresses are not stored or logged.
3. Aggregate per day, crawler, verification result, path and status code.

**A user-agent string alone proves nothing.** Requests that claim to be
Googlebot or bingbot but fail verification are reported as fake and left
out of every other view. Other crawlers (AI crawlers, SEO tools) cannot be
verified this way and are shown as "not verified".

**What is stored:** daily totals per crawler, path, status code and
verification state, with bytes and response time. Not stored: IP addresses,
user agents, query values (parameter names are kept, values removed, so
`/search?q=jane&page=2` becomes `/search?page=&q=`), fragments, and requests
from visitors (only their count). The server refuses rows with query
values or unknown crawler ids.

**Retention:** chosen per upload (7, 30, 90 default, 180 or 365 days) and
changeable later; expired uploads are deleted on the next access. Uploads
can be deleted at any time. At most 100,000 aggregated rows per upload; rare
paths beyond that are folded into "(other paths)" and the count is shown.

**Report:** crawlers with verified, failed and unverified requests; daily
requests per crawler; change between the first and second half of the
period; status codes; most requested URLs and folders with their state in
the latest crawl; redirects and errors crawled; parameter URLs; slowest
responses; crawl waste (3xx, 4xx, 5xx, parameters, non-indexable pages,
pages not in the crawl); indexable pages verified Googlebot never requested.
A date range can be applied when reading the file and when viewing.

## 4. Trust signals (crawl report › Trust signals)

Observable signals only, per site profile (general, legal, healthcare,
travel, professional services, e-commerce; detected from structured data
and wording, changeable): about, contact, imprint, privacy, editorial, team
and terms pages; organisation identity and its consistency across pages
(name, telephone, address, sameAs); named authors and author pages; dates;
reviewers; credentials; source references to authoritative domains;
first-hand experience wording. Each profile adds its own expectations (for
example a responsible lawyer and chamber for legal sites, medical reviewer
for healthcare, licences and booking terms for travel, returns and shipping
for shops).

**This is not Google's E-E-A-T and there is no score.** Google does not
publish an E-E-A-T measure; quality raters and ranking systems consider far
more than markup and wording.

## 5. AI search readiness (crawl report › AI search readiness)

Three groups, kept apart:

1. **Established technical requirements** (documented by the search and
   answer engines): main content in the HTML without JavaScript, indexable
   self-canonical pages, robots.txt access for Googlebot, bingbot,
   OAI-SearchBot, Claude-SearchBot and PerplexityBot, snippets allowed,
   valid structured data, and (on request) the same answer to each crawler
   user agent as to a browser.
2. **Content signals** answer engines can quote: questions followed by a
   direct answer of 15–120 words, subheadings on long pages, citations,
   one organisation name, dates.
3. **Experimental** (never counted): llms.txt, training-crawler rules,
   FAQ markup.

The user-agent check fetches the start page once per agent from this server
and reads `/llms.txt`. Real crawlers come from their operators' networks,
which firewalls and CDNs may treat differently; use log analysis to see
what they actually received.

## 6. AI search visibility (project › AI search visibility)

For prompts you enter (up to 100 per project):

- **Google AI Overviews** through SerpApi or DataForSEO with your own
  account: the AI Overview of one result page for the prompt, country,
  language and device. SerpApi overviews that Google loads later are
  fetched with the page token (one more search). Stored per observation:
  prompt, provider, surface, language, location, date, whether an answer
  was shown, whether the site is mentioned (domain or branded term as a
  whole word) and cited (reference on the site's domain), cited URLs,
  competitor mentions and citations, the answer text and references as
  evidence, and the limitations.
- **ChatGPT Search, Perplexity, Microsoft Copilot, Gemini, Google AI Mode**:
  observations entered by hand, because no authorised API returns what
  these products show their users. Cited links must be on the site's
  domain; competitors are recorded separately.

Answers from a general language-model API are **not** used: they are not
observations of a search product. Each surface shows the change between the
last two observations of a prompt with the same language and location.

## 7. Ranking signals and search opportunities (project, top)

One row per input, each labelled **measured** (this tool or your logs),
**search engine reported**, **third party**, **heuristic**, **estimated** or
**unavailable**, with source, observation date, confidence (lowered as the
evidence ages) and coverage: site health, indexable pages, index status,
crawl activity from logs, internal link authority, content uniqueness,
content depth and freshness, trust signals, AI search readiness and
visibility, Core Web Vitals, Google and Bing search performance, keyword
visibility, branded demand, backlinks and referring domains, local
visibility. Unavailable rows say what would provide the data.

**No combined ranking score is calculated.** Google's and Bing's ranking
systems are not public; a weighted sum of these inputs would only look like
one. Missing connections are never counted against the site.

Opportunities listed: link suggestions, thin pages, buried pages,
competing pages per query, query and page pairs at positions 11–20 with
50+ impressions, and top-5 results with under 2 % click-through.
