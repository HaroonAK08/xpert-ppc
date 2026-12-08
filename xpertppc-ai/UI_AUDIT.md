# XpertPPC Tools — UI/UX Audit

Read-only inspection of the frontend at `xpertppc-ai/` prior to the visual redesign.
Next.js 15.5.29 · App Router · React 19.2.8 · TypeScript strict · hand-written CSS ·
Tailwind installed with `preflight: false` and **zero utilities in use**.

Backends (not modified, contracts frozen):
- **:4000** Tools API — `NEXT_PUBLIC_TOOLS_API_URL`
- **:4100** Lead Engine — `NEXT_PUBLIC_LEAD_ENGINE_URL`

---

## 1. Route inventory

27 routes. Every one follows `page.tsx` (server, exports `metadata`) → `page-content.tsx` (client).
`/` is the only route whose content file sits beside it as `home-content.tsx`.

### Marketing / directory

| Route | Content | Main components | Interactions |
|---|---|---|---|
| `/` | `app/home-content.tsx` | — (static JSX) | none; links only |
| `/tools` | `app/tools/page-content.tsx` | inline `ToolIcon`, `pageData` | chip filter + scroll-to-section |

### Graders (form → API → long report)

| Route | Content | Main components | Interactions |
|---|---|---|---|
| `/grader` | `app/grader/page-content.tsx` | `ReportUpload`, `LeadForm`, `FaqAccordion` | file upload, 5 selects/inputs, report, PDF download |
| `/facebook-advertising` | `app/facebook-advertising/page-content.tsx` | `ReportUpload`, `LeadForm`, `FaqAccordion` | same |
| `/website-grader` | `app/website-grader/page-content.tsx` | `SeoAudit`, `LeadForm`, `FaqAccordion` | URL input → score + issues |
| `/reports/[id]` | `app/reports/[id]/page-content.tsx` | `AuditSections`, `ConfigurationSummary`, `LegacyFindings` | read-only saved report |

### Research / generation (API-backed)

| Route | Content | Main components | Interactions |
|---|---|---|---|
| `/keywords` | `app/keywords/page-content.tsx` | `FormField`, `FaqAccordion` | seed → table + CSV download |
| `/ad-generator` | `app/ad-generator/page-content.tsx` | `FormField` | platform + 5 fields → variations |
| `/content-effort` | `components/page-tool-forms.tsx` → `ContentEffort` | `Tool`/`Out`/`Stat` | URL → signal list |
| `/title-grader` | `page-tool-forms.tsx` → `TitleGrader` | `Tool`/`Out`/`Stat` | URL + keyword → checks |
| `/fanout` | `page-tool-forms.tsx` → `Fanout` | `Tool`/`Out`/`Stat` | URL + keyword → covered/missing |
| `/email-dns` | `page-tool-forms.tsx` → `EmailDns` | `Tool`/`Out`/`Stat` | domain → SPF/DKIM/DMARC |

### Client-only calculators and generators (no API)

| Route | Logic | Shape |
|---|---|---|
| `/roas-calculator` | `lib/calculations.roasMetrics` | **the only two-column `calc-layout`**; live recompute |
| `/utm-builder` | `lib/calculations.buildUtm` | submit → result + copy button |
| `/ads-viability` | `lib/page-tools.maxCostPerClick` | `Tool` + live `Out` |
| `/citation-coverage` | `extra-calculators.citationCoverage` | `Tool` + live `Out` |
| `/email-roi` | `extra-calculators.emailRoi` | `Tool` + live `Out`, seeded defaults |
| `/referral-roi` | `extra-calculators.referralRoi` | `Tool` + live `Out`, seeded defaults |
| `/promotion-roi` | `extra-calculators.rankTactics` | `Tool` + **repeatable rows** + ranked `Out` |
| `/frequency-cap` | `extra-calculators.frequencyCap` | `Tool` + live `Out` |
| `/follower-growth` | `extra-calculators.followerGrowth` | `Tool` + sampled 12-month `Out` |
| `/subject-line` | `extra-calculators.testSubject` | `Tool` + live `Out` + prose |
| `/swot` | `extra-calculators.towsMatrix` | `Tool`, gated on all 4 fields |
| `/cta-generator` | `extra-calculators.callToActions` | `Tool` + button-triggered `Out` |
| `/platform-picker` | `extra-calculators.pickPlatforms` | `Tool` + button-triggered `Out` |
| `/posting-cadence` | `extra-calculators.postingCadence` | `Tool` + button-triggered `Out` |
| `/schema-generator` | `lib/page-tools.localBusinessSchema` | `Tool` + live `<pre>` JSON-LD |

**Missing routes:** no `not-found.tsx`, `error.tsx`, `loading.tsx`, `sitemap.ts`, `robots.ts`,
and no privacy/terms pages — although `LeadForm` collects name, email, company and an explicit
marketing-consent checkbox. A consent checkbox whose policy link does not exist is a real gap.

---

## 2. Component architecture

11 components. The split is sound; the problem is that four of them have grown presentation
logic that belongs in CSS.

### Keep as-is (structure is right)
- `site-shell.tsx` (17 lines) — reads `usePathname`, wraps header/footer. Correct.
- `form-field.tsx` (22) — label + control + hint + optional marker. Used by every form. The one
  genuinely shared primitive in the codebase.
- `faq-accordion.tsx` (14) — `<details>`/`<summary>`. Native, accessible, correct.

### Redesign (markup fine, styling is WordStream's)
- `site-header.tsx` (41) — sticky, 92px, four links + orange CTA + hamburger.
- `site-footer.tsx` (56) — pure-black panel, three link columns, 10 of 24 tools linked.
- `tool.tsx` (18) — `Tool` / `Out` / `Stat`. Carries **17 of 27 routes**. The highest-leverage
  file in the app: one change here re-skins every calculator.

### Split
- `audit-sections.tsx` (537) — five sections (`GradeSection`, `FindingsSection`,
  `BenchmarkSection`, `RecommendationSection`, `DataQualitySection`) plus the exported
  `ConfigurationSummary` and `LegacyFindings`. **53 inline `style` objects.** The sections are
  worth keeping as one module; the inline styles are not.
- `report-upload.tsx` (501) — registry fetch + 5-field configuration form + run state machine +
  results + PDF download, in one component. **23 inline styles.** The form and the results are two
  separable concerns bound by one `Run` object.
- `page-tool-forms.tsx` (111) — four unrelated tools in one file, each duplicating the same
  fetch-and-set-state block four times.

### Duplicated UI, no abstraction
1. **Metric tile — four implementations.**
   `report-upload.tsx` (`.grid-3` → `.note` + inline `fontSize: 28`),
   `reports/[id]` (identical copy),
   `seo-audit.tsx` (`.note` + inline `fontSize: 32` and `24`),
   `tool.tsx` `Stat` (`.calc-card` + inline `fontSize: 22` overriding `.calc-value`'s 28),
   `roas-calculator` `Result` (`.calc-card`, the only one with a note line).
2. **Campaign results table — two byte-identical copies**, `report-upload.tsx` and
   `reports/[id]/page-content.tsx`: same 7 headers, same 7 `formatNumber` cells.
3. **Evidence table** — `ConfigurationSummary`, `FindingsSection` and the recommendation blocks
   each hand-roll a `<th>`/`<td>` label-value table.
4. **Fetch-and-set-error block** — repeated 4× in `page-tool-forms.tsx`, plus again in
   `seo-audit.tsx`, `keywords`, `ad-generator`, `lead-form`. Six copies. (`lib/reports.ts` has the
   good version — `request()` + `readJson()` + `ApiError` — and nothing outside it uses it.)
5. **Hero block** — `.hero`, `.pg-hero`, `.gr-hero`, `.kw-hero` are four hero variants with four
   heading classes (`h1`, `.pg-hero h1`, `.gr-h1`, `.kw-hero h1`) at four sizes (58/50/50/54px).

### Worth extracting (and nothing more)
`MetricTile`, `DataTable` (with real `<thead>`), `Callout` (with a severity), `PageHero`,
`ResultPanel`. Five primitives covering every duplicated surface above. **No deeper abstraction is
warranted** — the calculators are genuinely small and `Tool`/`Out`/`Stat` already serves them.

### Verified reference counts (nothing here is unused)
`FormField` 20 files · `Tool`/`Out`/`Stat` 14 · `LeadForm` 3 · `FaqAccordion` 4 ·
`ReportUpload` 2 · `AuditSections` 2 · `SeoAudit` 1 · `page-tool-forms` 4 (one per route).

---

## 3. CSS architecture

Four files, 573 lines, all imported into `globals.css` after the three Tailwind directives.
All four are **ported WordStream CSS**, kept verbatim — which the Tailwind config states outright
as the reason preflight is disabled.

```
globals.css → @tailwind base/components/utilities   (emits ~nothing)
            → legacy/styles.css    305 lines   tokens, reset, header, hero, sections, footer
            → legacy/pages.css      92 lines   pg-*, calc-*, tool-*, res-*, track-*
            → legacy/grader.css    127 lines   gr-*, fb-*, wg-*  + body[data-page] overrides
            → legacy/keywords.css   49 lines   kw-*             + body[data-page] overrides
```

### Existing design tokens (`:root` in styles.css)
```
--bg #ffffff   --text #16161d   --muted #5c6170   --line #e4e2ee
--blue #000090 --blue-2 #0047ff --logo #0040f8    --orange #ff551d
--purple #22075b --lavender #e9e3f4 --lavender-2 #f4f1fa
--cream #f9f5ea  --ink #070b18   --teal #1aa6b8
--radius 18px  --shadow 0 16px 40px rgba(20,16,60,.08)  --max 1160px
--font "Unify Sans", Helvetica, Arial, sans-serif
```
This is WordStream's palette and WordStream's licensed brand font, self-hosted from
`public/assets/fonts/UnifySans_W_{Rg,SBd,Bd}.woff2`. It is also incomplete: **no spacing scale, no
type scale, no state colors (success/warning/danger), no focus token, no z-index scale.** Every
size in the app is therefore a literal — and the tokens that do exist are bypassed constantly
(`#2457e6`, `#3b1e8f`, `#e3e6ee`, `#4a5160`, `#b3261e`, `#9d1c1c`, `#f6f3fb`, `#eef3ff` all appear
hard-coded rather than as variables).

### Dead CSS — roughly 55–60% of the total

**(a) Every `body[data-page="…"]` rule is dead.** `grader.css` and `keywords.css` contain ~45
such rules keyed to the scraped source filenames (`facebook-advertising.html`,
`website-grader.html`, `keywords.html`). `layout.tsx` renders a bare `<body>` with no attributes,
so **not one of them can ever match** — including six `!important` declarations written to win
specificity fights that never happen.

**(b) Styles for routes that do not exist.** Blog, resources, careers, courses, article and
mega-menu styling, all carried over from the scrape:
`.mega .mega-inner .mega-footer .solution-menu .resource-menu .promo .campaign-bar .post .posts
.blog-layout .blog-home .blog-head .feature-post .featured .featured-inner .featured-list .rail
.pager .meta .media-card .photo .res-card .res-grid .res-layout .res-aside .res-cta .res-tag
.res-more .track .track-grid .track-tag .course-columns .course-column .prose .article-title
.article-grid .article-row .mini-posts .mini-thumb .guide-grid .guide-title .jobs .values
.value-grid .value .closing .banner .figures .figure .stat .stats .news .ad .chart .quote
.quote-grid .talk .dark .steps .feature .card .chips .laptop .screen .score .bars .gauge .promise
.report .report-art .modal .dialog .close .search-btn .section-head .keyword-band .keyword-art
.resource-band .resource-card .tools-cta .page-hero .banner-form .banner-checks .inline .center
.center-stack .btn-white .btn-blue .btn-blue-outline .btn-block`

**(c) Grader/keyword long-form marketing styles with no markup left:**
`.gr-final .gr-trust .gr-trust-grid .gr-stats .gr-quote .gr-partner .gr-partner-grid .gr-reports
.gr-intro .gr-hero-grid .fb-row .wg-three .wg-social .kw-about-grid .kw-benefits .kw-google
.kw-google-grid .kw-reviews .kw-cta .kw-result .badge .q-open .q-close`

### Duplicate declarations inside `styles.css`
`.lede` ×2 (28px/500 then 28px/600) · `.stack` ×2 (`width:499px` then `max-width:520px`) ·
`.site-header` ×2 (z-index 20 then 40) · `.post` ×3 · `.posts` ×2 · `.blog-layout` ×2 ·
`.featured-inner` ×2 · `.legal` ×2 (**different colors: `#fff` then `#9aa0b5`**) ·
`.site-footer a` ×2 · `.media-card img` ×2 · `.media-card h3` ×2 · `.foot-grid` and `.foot`
are the same grid under two names.

### Style conflicts
- **`.chip` is defined twice with opposite palettes** — `styles.css` (`#c9c4dc` border, lavender
  active) vs `pages.css` (`#3b1e8f` border, solid-purple active). Import order silently decides;
  `/tools` renders the purple one.
- `.card` is bundled into `.chip.active, .card { background: var(--lavender) }` — two unrelated
  components sharing one rule.
- `.figure`/`.stat` share a dark-panel rule, then `.figure` is immediately overridden to
  transparent.

### Class used but never defined
`.icon-btn` — applied to the mobile menu button in `site-header.tsx`. Nothing styles it. The
hamburger renders as a bare `☰` glyph with no size, padding, border or tap target.

### Inline styles that must migrate to classes
| File | Count | What they encode |
|---|---|---|
| `audit-sections.tsx` | 53 | font sizes 44/32/28/26/22/18/15/13/12, colors `#e3e6ee` `#2457e6`, the coverage progress bar, table column widths, every margin |
| `report-upload.tsx` | 23 | section padding, `marginTop` rhythm, `fontSize: 28` tiles, the `#b3261e` error color |
| `reports/[id]` | 9 | same tiles, same rhythm |
| `seo-audit.tsx` | 8 | `fontSize: 32` / `24` score displays |
| `tool.tsx` | 2 | `paddingBottom: 64`, `fontSize: 22` overriding `.calc-value` |
| `ad-generator`, `utm-builder`, `schema-generator`, `lead-form`, `website-grader`, `facebook-advertising`, `roas-calculator` | 1–3 each | `paddingBottom: 64`; `facebook-advertising` inlines `fontSize: 42, color: '#fff'` to re-style a heading class |

**98 inline style objects.** Collectively they are a second, undocumented design system that no
token can reach.

### Tailwind
`tailwind.config.ts` scans `./src/**/*.{ts,tsx}`, `preflight: false`, empty theme, no plugins.
**No file in `src/` uses a single Tailwind utility.** It costs a PostCSS pass on every build and
emits almost nothing. Per the brief it stays installed and unused — but it should not be the
reason the reset is missing.

---

## 4. Forms and input inventory

19 of 27 routes carry a form. Grouped by the pattern they actually are:

### Pattern A — Single input → API (4 routes + 1 component)
`/website-grader` (url), `/keywords` (text), `/content-effort` (url), `/email-dns` (domain).
`<input type="url">` or text, one submit, one error paragraph.
**State:** `/website-grader` and `/keywords` have a `pending` flag with button label swap.
`/content-effort` and `/email-dns` **have no pending state at all** — the button is inert-looking
during the request.

### Pattern B — Two inputs → API (2 routes)
`/title-grader` (url + keyword), `/fanout` (url + keyword). Same gaps as A.

### Pattern C — Numeric calculator, live recompute (9 routes)
`/ads-viability`, `/citation-coverage`, `/email-roi`, `/referral-roi`, `/frequency-cap`,
`/follower-growth`, `/subject-line`, `/roas-calculator`, plus `/schema-generator` (text).
`<input type="number">` with `min`, occasionally `step`. `useMemo` recompute, no submit.
`/roas-calculator` is the only one with `inputMode="decimal"` and a Reset button.

### Pattern D — Select-driven, button-triggered (3 routes)
`/cta-generator`, `/platform-picker`, `/posting-cadence`. `<select>` + `type="button"` onClick.

### Pattern E — Repeatable rows (1 route)
`/promotion-roi`. Two seeded rows, "Add a tactic". Each row is wrapped in **`.calc-layout`** —
a class meaning "form column + results column" — so four fields render as two columns.

### Pattern F — Multi-field composer (3 routes)
`/utm-builder` (6 text, 3 optional, submit + reset + copy), `/ad-generator` (select + 5 required
text → API), `/swot` (4 text, output gated on all four).

### Pattern G — Configuration + file upload (2 routes, 1 component)
`ReportUpload`: 1 required select (market), 3 optional selects (industry, currency, conditional
subcategory), 1 text (reporting period), 1 `<input type="file" accept=".csv,text/csv">`.
The most sophisticated form in the app — per-field server issues, a pre-submit configuration
summary, result invalidation on any change, a retry affordance that only appears when retrying is
honest. **This logic must survive the redesign unchanged.**

### Pattern H — Lead capture (1 component, 3 routes)
`LeadForm`: name, email, company, service `<select>`, message `<textarea>`, unticked marketing
consent checkbox. Posts to the **lead engine**, not the tools API.

### Cross-cutting form problems
1. **Enter does not submit on 17 routes.** `Tool` renders `<form onSubmit={e => e.preventDefault()}>`
   and every action inside is `type="button"` + `onClick`. Keyboard submission is dead.
2. **Validation is browser-native only** — `required`, `type`, `min`, `minLength`. No inline
   validation messaging anywhere except `ReportUpload`'s server-issue rendering.
3. **Error presentation is `.note`** — a neutral beige box — on every route except
   `/roas-calculator` and the `Tool` routes, which use `.calc-error` (`#9d1c1c`, no box).
   `ReportUpload` is the only place that colors a field-level error, via an inline `#b3261e`.
   **An API failure and a help hint are visually identical.**
4. **`.btn:disabled` has no styling.** Disabled submit buttons look fully enabled.
5. **No focus-visible style on buttons or links** — only `.form-control` has one. Keyboard
   navigation across pill-shaped colored buttons falls back to the UA ring.
6. **`page-tool-forms.tsx` swallows failures** — `run()` has no `try`/`catch`, so a network error
   is an unhandled rejection and the button simply does nothing; and `setError(payload.error)`
   renders empty when the API returns a body without an `error` key.
7. **Generic `id`s** — `/swot` and `/schema-generator` derive ids from field keys (`name`, `type`,
   `url`, `city`), and `page-tool-forms` reuses `id="url"` / `id="keyword"` across its four tools.
8. **`<select>` has no custom chevron** — three different native renderings across browsers,
   sitting next to custom-styled inputs.

---

## 5. Results and reporting inventory

### Metric cards
Four implementations (see §2). The two report pages use `.grid-3` of `.note` — a generic beige
callout — as a metric tile, with the number sized by an inline `fontSize: 28`. `.grid-3` is
`repeat(3, 1fr)` and collapses to a single column at 980px, so nine metrics become nine stacked
beige boxes on a phone.

### Score displays
Three unrelated treatments:
- `GradeSection` — a 44px letter grade, a 22px `score/100`, and a hand-built 6px coverage bar
  (`#e3e6ee` track, `#2457e6` fill), entirely inline.
- `seo-audit` — `{grade} · {score}/100` at inline `fontSize: 32`, categories at `24`.
- `subject-line` — `{score}/100` as a plain `Stat`.

### Charts
**There are none.** The only data visual in the application is the inline coverage bar above.
A nine-metric report, a per-category score breakdown, a benchmark comparison with signed
differences and a campaign spend distribution are all rendered as prose and tables.

### Findings, recommendations, data quality
`audit-sections.tsx` renders each finding and recommendation as an `<article className="note">`
with a small-caps severity label, explanation, an evidence table, affected campaigns, and a
"What this cannot tell you" list. The content model is genuinely good — severity, evidence,
limitations and benchmark match-precision are all surfaced honestly. **The presentation does not
reflect any of it:** every severity renders in the same beige box, so "Serious" and "For
information" are visually indistinguishable, and the reader has no scan path through a report
that runs to several screens.

### Tables
Five tables: campaign results (×2, duplicated), benchmark comparison (6 cols, two carrying
sentence-length prose), category scores (4 cols), configuration/evidence (2 cols), keyword
suggestions (3 cols). **None uses `<thead>`** — every one puts `<th>` in the first `<tr>` of
`<tbody>`. Consequences: no sticky header is possible, screen-reader association is weaker, and
`.table-wrap { overflow-x: auto }` is the only responsive mechanism.

### Report layout
`reports/[id]` and the live report in `ReportUpload` render the same sequence — configuration,
metric tiles, campaign table, limitations, audit sections — with no sections, no navigation, no
summary-first ordering, and no visual hierarchy beyond `<h2>`. The benchmark table is the widest
element on the site.

### Export and download
- **PDF** — `downloadReportPdf` prefers `GET /reports/{id}/pdf`, falls back to re-posting the file
  with the same options. Correct, and the only download with an error surface (`pdfError`).
- **Keyword CSV** — `/keywords` `downloadCsv()` **silently returns on a non-OK response**. No
  pending state, no error.
- Nothing else exports. No copy-to-clipboard outside `/utm-builder`. No print stylesheet.

### Unified reporting opportunity
Every tool produces the same shape: *a headline figure, a set of supporting metrics, a list of
findings with severity, and a statement of limits.* One `ResultPanel` + `MetricTile` +
`DataTable` + severity-aware `Callout` would serve `/grader`, `/facebook-advertising`,
`/website-grader`, `/reports/[id]` and all 17 `Tool` routes.

---

## 6. Responsive design issues

Breakpoints in use: **1000px** (pages/grader/keywords), **980px** (styles), **800px** (calc),
**760px** (campaign bar). Four values, three files, no shared scale.

1. **Dead zone at 1001–1200px.** Fixed second tracks — `.gr-hero-grid 1fr 490px`,
   `.kw-hero-grid 1fr 560px`, `.grader-banner 1fr 425px`, `.fb-row 604px 1fr`,
   `.res-layout minmax(0,1fr) 300px` — do not collapse until 1000px, but `.pg-shell` is
   `min(1220px, 100% - 64px)`. Between those, the fixed column eats the flexible one.
2. **Fixed pixel widths on content.** `.hero h1 { width: 665px }`, `.stack { width: 499px }`,
   `.hero .btn-lg { width: 499px }`, `.rail { width: 300px }`, `.res-aside { width: 300px }`,
   `.res-card { height: 607px }`, `.kw-reviews blockquote { min-height: 690px }`,
   `.kw-about-grid { min-height: 830px }`. Most are on dead markup, but the hero ones are live.
3. **`html, body { max-width: 100%; overflow-x: hidden }`** — a global clamp that hides every
   overflow bug rather than fixing one, and is a known cause of broken `position: sticky`.
4. **Mobile nav is misaligned.** `.nav` is 92px tall; `.nav-links.open` opens at `top: 78px` —
   14px *under* the header. `.menu-btn` is `display: none` above 980px and `inline-flex` below,
   but `.icon-btn` is undefined, so the control has no size, padding or tap target (well under
   the 44px minimum) and carries no `aria-expanded`.
5. **Tables.** The 6-column benchmark table contains two prose columns
   ("What was matched", "Source" with methodology and sample size). Inside `overflow-x: auto`
   on a 390px screen this is a very wide horizontal scroll with no pinned header and no
   indication that scrolling is possible.
6. **`.grid-3` → 1 column at 980px.** Nine metric tiles become nine full-width stacked boxes;
   a two-column intermediate step is missing.
7. **`.calc-layout` → 1 column at 800px**, but `/promotion-roi` misuses it for input rows, so
   its four fields sit in two columns on tablet and one on phone for no reason.
8. **`.checks` and `.banner-checks` are hardcoded `1fr 1fr`** and only collapse at 980px.
9. **Typography does not scale fluidly.** `58px → 42px` at 980 (hero), `50 → 34` (pg-hero),
   `50/60 → 34` (grader). One jump, no `clamp()`, nothing between.
10. **Images have no intrinsic dimensions.** `.hero-art`, `.kw-hero-grid img`,
    `.grader-banner img` are plain `<img>` with no `width`/`height` and no `next/image` →
    layout shift on every page that has one.
11. **`scroll-margin-top: 110px`** on `.tool-section` is a magic number tied to the 92px header.
12. **`html { scroll-behavior: smooth }`** is unconditional — no `prefers-reduced-motion` guard
    anywhere in the codebase.

---

## 7. API integration map — **functionality to preserve exactly**

### Tools API (`NEXT_PUBLIC_TOOLS_API_URL`, default `http://localhost:4000`)

| Endpoint | Method / body | Called from | Response |
|---|---|---|---|
| `/api/v1/config` | GET | `lib/reports.ts:fetchRegistry` → `ReportUpload` | `{markets, industries, currencies}` |
| `/api/v1/google-ads/analyze` | POST FormData `file, market, industry, subcategory, currency, reportingPeriod` | `analyzeReport` | `Analysis` (+`audit`, `reportId`) |
| `/api/v1/meta-ads/analyze` | POST, same | `analyzeReport` | `Analysis` |
| `/api/v1/{platform}/analyze?format=pdf` | POST, same | `downloadReportPdf` fallback | `Blob` |
| `/api/v1/reports/{id}` | GET | `fetchReport` → `/reports/[id]` | `StoredReport` |
| `/api/v1/reports/{id}/pdf` | GET | `downloadReportPdf` preferred | `Blob`; 404/405/501 → fallback |
| `/api/v1/keywords/research` | POST `{keyword, country:'US', language:'en'}` | `/keywords` | `{note, suggestions[]}` |
| `/api/v1/keywords/research?format=csv` | POST, same | `/keywords` | `Blob` |
| `/api/v1/seo/audit` | POST `{url}` | `seo-audit.tsx` | `{url, score, grade, categories[], issues[], passed}` |
| `/api/v1/ai/generate-ad-copy` | POST `{platform, business, product, audience, objective, tone}` | `/ad-generator` | `{provider, variations[]}` |
| `/api/v1/content-effort` | POST `{url}` | `page-tool-forms` | `{signals[]}` |
| `/api/v1/title-grade` | POST `{url, keyword}` | `page-tool-forms` | `{title, checks[]}` |
| `/api/v1/fanout` | POST `{url, keyword}` | `page-tool-forms` | `{covered[], missing[]}` |
| `/api/v1/email-dns` | POST `{domain}` | `page-tool-forms` | `DnsRow[]` |

### Lead Engine (`NEXT_PUBLIC_LEAD_ENGINE_URL`, default `http://localhost:4100`)

| Endpoint | Body | Called from |
|---|---|---|
| `/api/v1/capture` | `{name, email, company, service, message, sourceTool, consentMarketing}` | `LeadForm` on `/grader`, `/facebook-advertising`, `/website-grader` |

### Error and loading handling
- **`lib/reports.ts` is the good layer** and must not be weakened: `request()` converts raw
  `fetch` rejections into a readable `ApiError`; `readJson()` reads text first so an HTML 502 or
  an empty 413 does not surface as `SyntaxError`; `failure()` maps per-field `issues` to a
  `validation` kind; `ApiError.retryable` is what gates every "Try again" button.
- **Everywhere else parses `response.json()` directly** and will throw `SyntaxError` on any
  non-JSON error body. Six call sites.
- Loading is a boolean + a button label swap, where it exists at all.

### Business logic that must not change
- Result invalidation in `ReportUpload`: any form or file change discards the run, records why,
  and links to the saved report. The result can never be labelled with a configuration that did
  not produce it.
- Registry has **no local fallback** by design — a stale industry list would match the wrong
  benchmarks, so the tool refuses to run instead.
- `consentMarketing` is never pre-ticked and only sent when true.
- Benchmark match-precision and the "no benchmark for this market" refusal must stay visible.
- PDF prefers the stored report so a download does not write a second 30-day record.
- Every "cannot tell you" / limitations list stays. The product's whole claim is that it never
  invents a number.

**No API contract, request shape, calculation in `lib/`, or copy about limitations changes in the
redesign.**

---

## 8. Reusable component opportunities

Ranked by routes served. Nothing below is speculative — each replaces existing duplication.

| # | Primitive | Replaces | Routes |
|---|---|---|---|
| 1 | **`MetricTile`** (label, value, unit, note, optional delta) | 4 implementations, ~10 inline font sizes | 22 |
| 2 | **`Callout`** with `tone: info\|success\|warning\|danger` | `.note` doing 5 different jobs; `.calc-error`; inline `#b3261e` | 27 |
| 3 | **`DataTable`** with real `<thead>`, sticky header, responsive card fallback | 5 hand-rolled tables, 2 of them duplicated | 6 |
| 4 | **`PageHero`** with `tone: marketing\|tool\|report` | `.hero` / `.pg-hero` / `.gr-hero` / `.kw-hero` and 4 heading classes | 27 |
| 5 | **`ResultPanel`** (heading, summary row, body, actions) | ad-hoc `<div style={{marginTop:32}}>` blocks | 19 |
| 6 | **`ScoreDisplay`** (grade, score, coverage ring/bar) | `GradeSection` inline bar, `seo-audit` inline sizes | 3 |
| 7 | **`SeverityBadge`** | small-caps `<span>` with inline `fontSize: 12` | 2 |
| 8 | **`FieldError`** | inline-styled `FieldIssue`, `.calc-error` | 19 |
| 9 | **`CopyButton`** | `/utm-builder`'s one-off copy state | 3+ (schema, ad copy, UTM) |
| 10 | **`useToolRequest()`** — pending / error / result for one fetch | 6 duplicated fetch blocks | 8 |

**Deliberately not abstracting:** the calculators (`Tool`/`Out`/`Stat` is already the right size),
`FormField` (correct as-is), `FaqAccordion` (native `<details>` needs nothing),
and the audit sections (they are one cohesive document, not five reusable parts).

---

## 9. Technical risks during redesign

| Risk | Why it matters | Mitigation |
|---|---|---|
| **Concurrent edits** — `lib/reports.ts` and `report-upload.tsx` are being changed in another terminal right now (`formatMoney`, `conversionValue` tile) | Direct conflict on the two highest-value files | Redesign re-skins them **through CSS class names that already exist**; no TSX edits to either until that work lands |
| **`ReportUpload` state machine** | Invalidation, per-field issues, retry gating and the registry refusal are correctness features, not styling | Treat as frozen logic; change classes only |
| **Dropping legacy CSS wholesale** | `audit-sections` and `report-upload` depend on `.note`, `.grid-3`, `.table-wrap`, `.btn*`, `.form-control` via ~98 inline styles plus class names | New stylesheet **redefines every class currently in use** before anything is deleted |
| **98 inline styles outrank CSS** | A redesigned `.note` still renders `fontSize: 28` and `#2457e6` wherever inline styles sit | Inline-style removal is a tracked, file-by-file pass — not a side effect |
| **Removing `overflow-x: hidden`** | Will expose real overflow currently being masked | Remove only after fixed-width tracks are converted to `minmax`/`clamp` |
| **Unify Sans** | WordStream's licensed brand font, self-hosted | Replace with a licensed-for-web family; delete the three `.woff2` files |
| **No tests on the frontend** | Backend has 20 vitest suites; `src/` has none | `npm run typecheck` + `next build` + manual pass over all 27 routes per phase |
| **`metadata` lives in `page.tsx`** | Easy to lose while editing `page-content.tsx` | Never touch `page.tsx` except to add description/OG |
| **Static assets are WordStream's** | `hero-laptop.webp`, `google_ad_grader_banner_wasted_spend.webp`, `free_keyword_tool_banner_image.webp` | Replace or drop; they are the most literal copy in the app |
| **`package.json` says `wordstream-clone`** | Ships in builds; the description says "clone of wordstream.com" | Rename as part of the identity work |

---

## 10. Recommended implementation order

**Phase 1 — Design-system foundation (no TSX changes).**
New token layer and component layer that redefine every class currently in use. Because
`.note`, `.btn`, `.form-control`, `.grid-3`, `.table-wrap`, `.calc-*`, `.tool-*`, `.pg-*` keep
their names, the entire app — *including the two files under concurrent edit* — re-skins with
zero merge risk. Delete the dead `body[data-page]` and dead-route CSS in the same pass.

**Phase 2 — Shell.** Header, footer, mobile navigation (fix `top: 78px`, give `.icon-btn` a real
44px target, add `aria-expanded`), focus-visible rings, disabled states, reduced-motion.

**Phase 3 — Marketing surfaces.** `/` and `/tools`: editorial layout, the new hero system,
replace the four hero variants with one, replace the `data-group` pastel card tinting.

**Phase 4 — Tool chrome.** `tool.tsx` — one change re-skins 17 routes into the
analytics-dashboard treatment. Fix Enter-to-submit while in the file. Then `/roas-calculator`
and `/utm-builder` as the reference two-column tool layout.

**Phase 5 — Shared primitives.** `MetricTile`, `Callout`, `DataTable`, `ScoreDisplay`,
`SeverityBadge`. Adopt in `seo-audit.tsx`, `page-tool-forms.tsx`, `keywords`, `ad-generator`
first — the files not under concurrent edit.

**Phase 6 — Report experience.** `audit-sections.tsx`, `report-upload.tsx`, `reports/[id]`:
strip the 85 inline styles, adopt the primitives, give severity real visual weight, make the
benchmark table readable on a phone. **Scheduled last, after the backend-side edits land.**

**Phase 7 — Identity and hygiene.** Replace Unify Sans and the three WordStream images, rename
the package, add `not-found.tsx` / `error.tsx`, per-route `description` + OpenGraph,
privacy/terms pages for the consent checkbox.

---

## Prioritized UI problems

### P0 — Blocks the brief

**1. The entire visual identity is WordStream's.**
*Where:* `styles.css:1-24` (Unify Sans `@font-face` ×3, `--blue #000090`, `--orange #ff551d`,
`--lavender`, `--cream`), `grader.css:1` (`#00008a` hero), `public/assets/fonts/UnifySans_*.woff2`,
`public/assets/pages/*.webp`, `package.json` name `wordstream-clone`.
*Why:* The brief requires an identity that is not a copy of WordStream or LocaliQ. Right now it is
the same font, the same palette and the same scraped imagery. It is also a licensing exposure.
*Replace with:* a tokenized navy/orange system of our own — deep navy primary, orange reserved for
primary actions only, restrained lavender and warm-neutral accents, a licensed web font, and new
or no imagery.

**2. No design tokens beyond colors — every size is a literal, and 98 inline styles outrank CSS.**
*Where:* `:root` has no spacing, type, state-color or focus tokens; `audit-sections.tsx` (53),
`report-upload.tsx` (23), `reports/[id]` (9), `seo-audit.tsx` (8).
*Why:* Nothing can be restyled centrally. A redesigned `.note` still renders `fontSize: 28` and
`#2457e6` wherever an inline style sits, so a token-based redesign silently fails on the report
pages — the most important screens in the product.
*Replace with:* full token scale (space, type, radius, shadow, state, focus, z-index) and a
file-by-file inline-style removal pass.

**3. Severity is invisible in the reports.**
*Where:* `audit-sections.tsx` — `FindingsSection`, `RecommendationSection`,
`DataQualitySection`, `BenchmarkSection` all render `<article className="note">`.
*Why:* The backend distinguishes `high / medium / low / info` and the copy says "Serious" vs
"For information" — but a serious finding and a footnote are the same beige box. Across a
multi-screen report the reader has no scan path, which defeats the product's core value.
*Replace with:* a `Callout`/`SeverityBadge` pair with real tone (danger/warning/info), a severity
summary strip at the top of the findings section, and findings ordered and visually weighted.

### P1 — Broken behavior

**4. Enter does not submit on 17 routes.**
*Where:* `components/tool.tsx:8` — `<form onSubmit={e => e.preventDefault()}>` with every action
as `type="button"`.
*Why:* Keyboard and assistive-technology users cannot submit any calculator or page tool.
*Replace with:* a real `onSubmit` handler and `type="submit"` actions; keep live-recompute tools
submit-free but let Enter be a no-op rather than a dead key.

**5. Mobile navigation is misaligned and has no tap target.**
*Where:* `styles.css:131` (`.nav-links.open { top: 78px }` against a 92px `.nav`);
`site-header.tsx:33` uses `.icon-btn`, **which no stylesheet defines**; no `aria-expanded`.
*Why:* The menu panel overlaps the header by 14px and the trigger is an unstyled `☰` glyph far
under the 44px minimum. This is the primary navigation on every phone visit.
*Replace with:* header height as a token the panel offsets from, a 44px icon button, `aria-expanded`
+ `aria-controls`, and close-on-route-change.

**6. Four page tools fail silently.**
*Where:* `page-tool-forms.tsx` — `ContentEffort`, `TitleGrader`, `Fanout`, `EmailDns`.
*Why:* `run()` has no `try`/`catch`, so a network failure is an unhandled rejection and the button
appears dead; `setError(payload.error)` renders nothing when the body has no `error` key; and there
is no pending state, so a slow request looks like a broken button.
*Replace with:* the shared `useToolRequest()` hook routed through `lib/reports.ts`'s `request()`
and `ApiError`, with pending, error and retry states.

**7. Errors look like hints.**
*Where:* `.note` is used for metric tiles, help text, success messages, API errors and `<pre>`
blocks; `.btn:disabled` is unstyled; no `:focus-visible` on buttons or links.
*Why:* A failed analysis and an informational footnote are the same beige box; a disabled submit
looks clickable; keyboard focus is invisible on colored pill buttons.
*Replace with:* `Callout` with tones, a real disabled treatment, and a tokenized focus ring on
every interactive element.

### P2 — Structural

**8. ~55–60% of the CSS is dead, including ~45 rules that can never match.**
*Where:* all `body[data-page="…"]` rules in `grader.css` / `keywords.css` (`<body>` has no such
attribute); blog/resources/careers/courses/mega-menu blocks for routes that do not exist;
duplicate `.lede`, `.stack`, `.post`, `.legal`, `.site-header`; `.chip` defined twice with
opposite palettes.
*Why:* Every change is made against a stylesheet where most rules are inert and two definitions
can contradict each other depending on import order.
*Replace with:* a clean token → base → components → marketing → app layering; delete the dead
blocks once the new layer covers every class in use.

**9. Tables are unreadable on a phone and semantically wrong.**
*Where:* 5 tables, none with `<thead>`; the 6-column benchmark table carries two prose columns;
`.table-wrap { overflow-x: auto }` is the only responsive mechanism.
*Why:* The benchmark comparison is the single most valuable screen in the product and it is a
wide horizontal scroll with no pinned header on mobile.
*Replace with:* `DataTable` with `<thead>`, a sticky header, and a card layout below the table
breakpoint, with the prose columns demoted to a disclosure.

**10. A nine-metric report with no visualization.**
*Where:* `report-upload.tsx`, `reports/[id]`, `seo-audit.tsx` — tiles in `.grid-3` and nothing
else; the only data visual in the app is one inline 6px coverage bar.
*Why:* The brief asks for an analytics-dashboard treatment, and benchmark comparison is inherently
comparative — signed differences against an industry figure are exactly what a chart is for.
*Replace with:* a metric grid that reads as a dashboard, a proper score display, and restrained
comparison bars on the benchmark rows.

**11. No `not-found`, `error`, or per-route metadata; privacy/terms do not exist.**
*Where:* `src/app/` has none of the special files; every `page.tsx` exports `title` only;
`LeadForm` has a marketing-consent checkbox with no policy to link.
*Why:* An unexpected route is a blank screen, a thrown client error is an unhandled crash, 27
routes share one meta description, and consent is collected against a policy nobody can read.
*Replace with:* `not-found.tsx`, `error.tsx`, per-route `description` + OpenGraph, and the two
legal pages.

---

*Audit complete. No source file was modified in producing it.*
