# XpertPPC Marketing Toolkit
## Complete Product Requirements, Technical Architecture & Development Roadmap

**Project:** XpertPPC Marketing Toolkit  
**Product Reference:** WordStream  
**Brand:** XpertPPC  
**Frontend:** Next.js + TypeScript  
**Backend:** Node.js + Express.js + TypeScript  
**Database:** MongoDB + Mongoose  
**SEO Engine:** OpenSEO (self-hosted)  
**AI Integrations:** Gemini, Groq, Ollama (optional)  
**Development Approach:** Existing frontend + custom backend + selected open-source integrations  
**Business Model:** Free marketing tools + potential agency lead generation

---

# 1. PROJECT OVERVIEW

## 1.1 What Are We Building?

We are transforming the existing WordStream-inspired `xpertppc-ai` project into a fully functional digital marketing tools platform under the XpertPPC brand.

The platform will provide free marketing tools that help businesses, advertisers, agencies, SEO professionals and website owners analyze their online presence, improve advertising performance, discover keyword opportunities and make better marketing decisions.

WordStream is our product reference, not something we intend to copy directly.

We want to develop our own product with:

- Original XpertPPC branding.
- Original user interface.
- Functional marketing tools.
- Custom analysis engines.
- Real calculations.
- Real data integrations.
- AI-assisted marketing features.
- Professional downloadable reports.
- Marketing recommendations.
- Lead generation for XpertPPC services.

The platform should deliver genuine value without requiring users to purchase subscriptions or connect paid APIs.

## 1.2 Main Objectives

1. Transform the existing static frontend into a functional product.
2. Preserve the existing Next.js application and reusable components.
3. Replace simulated functionality and fabricated results.
4. Build a new Express.js backend using TypeScript.
5. Use MongoDB for future persistent data storage.
6. Integrate selected open-source repositories where they provide substantial value.
7. Build custom functionality where external repositories are unnecessary.
8. Provide useful marketing reports and downloadable results.
9. Generate qualified leads for XpertPPC's agency services.
10. Keep development and initial operating costs as close to zero as reasonably possible.
11. Build a modular architecture that can support additional tools later.

## 1.3 Core Product Philosophy

The platform must follow these principles:

- Functionality over appearance.
- Real data over fabricated metrics.
- Free-first development.
- Guest access by default.
- Optional AI integrations.
- Reusable components and modular code.
- Security from the beginning.
- No unnecessary backend or database complexity.
- Build a smaller working product before expanding.

---

# 2. EXISTING PROJECT ANALYSIS

## 2.1 Current Project

The existing `xpertppc-ai` project is a standalone Next.js frontend inspired by WordStream.

It is not currently integrated with the main XpertPPC website.

The existing application contains:

- Homepage.
- Header and navigation.
- Mega menus.
- Footer.
- Google Ads Grader page.
- Facebook Ads Grader page.
- Website Grader page.
- Keyword research page.
- Tools directory.
- Blog.
- Article pages.
- PPC learning resources.
- Marketing solutions pages.
- Existing shared components.
- Captured reference content and assets.

## 2.2 Existing Technical Limitations

The application currently does not have:

- A dedicated backend API.
- Database integration.
- User authentication.
- Real advertising integrations.
- Actual keyword data integrations.
- A genuine SEO auditing engine.
- Real campaign analysis.
- AI generation.
- Persistent report storage.
- Functional lead capture.
- Real newsletter subscription.

Most tool actions currently open a shared modal.

Some functionality returns hardcoded scores or fabricated keyword results.

## 2.3 Existing Functions That Must Be Replaced

| Existing functionality | Required implementation |
|---|---|
| `grade(email)` | Real audit and campaign analysis workflows |
| `keywordLookup(seed)` | Real keyword discovery and transparent data sources |
| `demo()` | Real lead submission |
| `newsletter()` | Actual newsletter provider integration or removal of false subscription claims |
| Header search | Functional tool and article search |
| Blog category links | Functional filtering |
| Tool cards | Correct links to individual working tools |
| Article routing | Correct article identification and fallback handling |

All existing simulated results must be removed.

## 2.4 Preservation Requirements

Before making modifications:

1. Inspect the complete repository.
2. Understand the current routing structure.
3. Inspect all reusable components.
4. Review the existing design system.
5. Identify duplicated code.
6. Identify broken links.
7. Identify existing reusable assets.
8. Identify WordStream and LocaliQ branding.
9. Create a Git branch or backup.

Do not rebuild the application.

Do not replace it with another GitHub template.

Preserve existing working components wherever possible.

## 2.5 Rebranding

The new platform must use original XpertPPC branding.

Remove:

- WordStream logos.
- LocaliQ logos.
- WordStream-specific badges.
- Copied proprietary marketing copy.
- Proprietary imagery.
- Claims of affiliation with WordStream or LocaliQ.

Replace them with:

- XpertPPC branding.
- Original descriptions.
- Original tool illustrations.
- Original marketing copy.
- XpertPPC-specific service CTAs.

---

# 3. PRODUCT STRUCTURE

The platform will have three major sections.

## 3.1 Free Marketing Tools

Publicly accessible tools that users can access without registration.

## 3.2 Marketing Analysis & Reports

Advanced functionality for analyzing campaigns, websites and marketing performance.

Features include:

- Campaign analysis.
- Website SEO reports.
- Keyword research.
- Marketing recommendations.
- Downloadable PDF reports.
- CSV exports.
- Optional saved report history.

## 3.3 XpertPPC Marketing Services

The platform should create opportunities for XpertPPC to acquire potential agency clients.

Examples:

- Request a free PPC audit.
- Request an SEO consultation.
- Book a marketing strategy call.
- Request campaign management.
- Submit a business inquiry.

Basic tool functionality must never be locked behind a contact form.

Users should receive their results first, followed by a relevant service CTA.

---

# 4. FEATURE REQUIREMENTS

## FEATURE 1: GOOGLE ADS PERFORMANCE GRADER

**Priority:** P0  
**Development:** Phase 1  
**Implementation:** Custom Express.js + TypeScript analysis engine

### 4.1 Purpose

Analyze Google Ads campaign performance and identify opportunities for optimization.

### 4.2 Initial Implementation

Users upload CSV reports exported from Google Ads.

Google Ads account authorization is not required for the first version.

### 4.3 User Workflow

1. Open Google Ads Grader.
2. Read instructions for exporting a Google Ads report.
3. Upload CSV.
4. Parse the CSV file.
5. Detect available columns.
6. Map recognized columns to internal fields.
7. Validate the uploaded information.
8. Calculate performance metrics.
9. Analyze campaigns.
10. Generate recommendations.
11. Display the report.
12. Allow PDF and CSV downloads.

### 4.4 Supported Metrics

- Impressions.
- Clicks.
- Cost.
- Conversions.
- Conversion value.
- Click-through rate.
- Average CPC.
- Conversion rate.
- Cost per conversion.
- Return on ad spend.

### 4.5 Calculation Formulas

CTR:

`(Clicks / Impressions) × 100`

Average CPC:

`Cost / Clicks`

Conversion Rate:

`(Conversions / Clicks) × 100`

CPA:

`Cost / Conversions`

ROAS:

`Conversion Value / Cost`

Calculations must handle missing columns and zero values correctly.

A missing field must not automatically be interpreted as zero.

### 4.6 Analysis Categories

1. Traffic performance.
2. Click efficiency.
3. Conversion performance.
4. Advertising expenditure.
5. Return on advertising spend.
6. Campaign-level comparison.
7. Optimization opportunities.

### 4.7 Recommendation Examples

- Campaigns generating clicks but no recorded conversions.
- High CPA relative to the account's other campaigns.
- Low CTR compared with historical account performance.
- Campaigns consuming a disproportionate advertising budget.
- Campaigns with insufficient conversion data.
- Opportunities to redistribute spending.

Recommendations must be supported by uploaded data.

Do not invent Quality Scores, impression share, auction insights or other unavailable metrics.

### 4.8 Results Interface

Display:

- Overall performance summary.
- Campaign statistics.
- KPI cards.
- Charts.
- Campaign comparison table.
- Identified problems.
- Recommendations.
- Severity levels.
- Downloadable reports.

### 4.9 Future Enhancement

Integrate the official Google Ads API through OAuth.

This must remain a later-phase enhancement and must not block CSV analysis.

---

## FEATURE 2: WEBSITE SEO CHECKER

**Priority:** P0  
**Development:** Phase 2  
**Implementation:** OpenSEO integration

### 4.10 Purpose

Analyze public websites and provide actionable technical SEO recommendations.

### 4.11 Recommended Repository

OpenSEO:

https://github.com/alexsilver8/open-seo

The repository is an MIT-licensed self-hosted SEO auditing project.

Its functionality includes website crawling, SEO checks, scoring, prioritized recommendations, reporting and API capabilities.

### 4.12 Integration Approach

Do not embed the entire OpenSEO frontend inside an iframe.

Run OpenSEO as an independent Docker-based service.

Our Express.js backend will communicate with its API.

The XpertPPC frontend will display results using our own interface.

Before integration, inspect:

- Current repository status.
- License.
- API documentation.
- Docker configuration.
- Dependencies.
- Authentication requirements.
- Resource usage.
- Security implementation.

Do not assume that every feature works exactly as described in its README.

### 4.13 User Workflow

1. User enters a website URL.
2. Validate the URL.
3. Send an audit request to Express.js.
4. Validate and secure the requested destination.
5. Express.js communicates with OpenSEO.
6. OpenSEO performs the audit.
7. Express.js receives the results.
8. Transform results into the XpertPPC report format.
9. Display the report.
10. Provide PDF export.
11. Offer relevant XpertPPC SEO services.

### 4.14 Audit Categories

- On-page SEO.
- Technical SEO.
- Website performance.
- Mobile usability.
- Accessibility.
- Security.
- Broken links.
- Social metadata.
- Structured data.
- AI search readiness.

### 4.15 Specific Checks

- Missing page title.
- Duplicate title.
- Missing meta description.
- Missing H1.
- Heading hierarchy.
- Missing image alt text.
- Canonical tags.
- Robots directives.
- XML sitemap.
- Robots.txt.
- Broken links.
- Redirect chains.
- HTTPS.
- Open Graph metadata.
- Mobile viewport.
- Page performance.
- Core Web Vitals where genuinely measurable.

### 4.16 Report Requirements

Display:

- Overall SEO score.
- Grade.
- Category scores.
- Critical issues.
- Warnings.
- Passed checks.
- Evidence.
- Explanation.
- Recommended fix.
- Priority level.

Every finding must be traceable to an actual audit result.

### 4.17 Mandatory SSRF Protection

Website auditing creates security risks because users can submit arbitrary URLs.

Implement:

- HTTPS-only URL validation.
- Reject localhost.
- Reject private IP addresses.
- Reject loopback addresses.
- Reject link-local addresses.
- Block cloud metadata endpoints.
- Validate DNS resolution.
- Revalidate every redirect.
- Restrict outbound network access.
- Apply request timeouts.
- Limit response sizes.
- Limit crawl depth.
- Limit the number of crawled pages.
- Prevent access to internal services.

These protections are mandatory before public deployment.

---

## FEATURE 3: ROAS & MARKETING ROI CALCULATOR

**Priority:** P0  
**Development:** Phase 1  
**Implementation:** Custom frontend functionality

### 4.18 Purpose

Allow marketers and business owners to calculate advertising returns and marketing investment profitability.

No external API or backend is required.

### 4.19 Inputs

- Advertising spend.
- Revenue generated.
- Number of conversions.
- Average order value.
- Optional additional marketing costs.

### 4.20 Calculations

ROAS:

`Revenue / Advertising Spend`

ROI:

`((Revenue - Total Investment) / Total Investment) × 100`

Cost per Conversion:

`Advertising Spend / Conversions`

Cost per Acquisition:

`Total Marketing Investment / Acquired Customers`

Revenue per Conversion:

`Revenue / Conversions`

### 4.21 Interface

- Input fields.
- Real-time calculations.
- KPI cards.
- ROAS indicator.
- ROI percentage.
- Cost analysis.
- Charts where useful.
- Reset button.
- Exportable summary.

Important:

ROAS measures revenue relative to advertising spend. It must not be described as profit.

ROI must account for the investment fields actually supplied by the user.

Handle zero and invalid values safely.

---

## FEATURE 4: UTM LINK BUILDER

**Priority:** P0  
**Development:** Phase 1  
**Implementation:** Custom frontend functionality

### 4.22 Purpose

Allow marketers to create tracking URLs for advertising and marketing campaigns.

### 4.23 Inputs

- Website URL.
- Campaign source.
- Campaign medium.
- Campaign name.
- Campaign term.
- Campaign content.

### 4.24 Functionality

- URL validation.
- UTM parameter generation.
- Preserve existing query parameters.
- Correct URL encoding.
- Display generated URL.
- Copy to clipboard.
- Reset form.
- Optional QR code generation.
- Optional multiple link generation.
- CSV export for multiple links.

Example:

`https://example.com/?utm_source=facebook&utm_medium=paid_social&utm_campaign=summer_sale`

No backend or database required.

---

## FEATURE 5: AI AD COPY GENERATOR

**Priority:** P1  
**Development:** Phase 3  
**Implementation:** Custom generator with optional AI provider integrations

### 4.25 Recommended Repository

OpenAdKit:

https://github.com/IamRamgarhia/OpenAdKit-Open-Source-AI-Marketing-Tool

License: MIT.

Use it as a reference for:

- Platform-specific generation.
- Prompt structures.
- Marketing frameworks.
- Copy validation.
- Content generation workflows.

Do not replace the XpertPPC application with its complete interface.

Inspect its dependencies and any additional attribution requirements before adapting code.

### 4.26 Supported Platforms

- Google Ads.
- Facebook Ads.
- Instagram Ads.
- LinkedIn Ads.
- TikTok Ads.

### 4.27 User Inputs

- Business name.
- Product or service.
- Target audience.
- Industry.
- Advertising platform.
- Campaign objective.
- Tone of voice.
- Main selling points.
- Optional landing page URL.

### 4.28 Generated Outputs

Google Ads:

- Headlines.
- Descriptions.
- Multiple variations.
- CTA suggestions.

Meta Ads:

- Primary text.
- Headlines.
- Descriptions.
- CTA suggestions.

TikTok:

- Video hooks.
- Short video scripts.
- Captions.
- CTA suggestions.

LinkedIn:

- Professional ad copy.
- Headlines.
- Lead generation copy.

### 4.29 AI Architecture

Create an AI provider abstraction.

Supported optional providers:

- Gemini API.
- Groq API.
- Ollama.
- Other compatible LLM providers.

The provider must be configurable without rewriting the entire application.

If no AI provider is configured, clearly explain that generation is unavailable.

Never expose API keys in frontend code.

AI-generated content is a suggestion, not a guarantee of advertising performance.

Implement platform-specific character count validation.

---

## FEATURE 6: KEYWORD RESEARCH TOOL

**Priority:** P1  
**Development:** Phase 4

### 4.30 Purpose

Help users discover keyword opportunities for SEO and PPC campaigns.

### 4.31 Possible Data Sources

- Google Trends.
- Google Ads Keyword Planning API, subject to access.
- Permitted search suggestions.
- User-uploaded keyword lists.
- User-provided keyword datasets.
- Optional external keyword data providers.

### 4.32 Inputs

- Seed keyword.
- Country.
- Language.
- Industry/category.
- Search type.

### 4.33 Functionality

- Related keyword suggestions.
- Long-tail keyword suggestions.
- Question-based keywords.
- Keyword grouping.
- Keyword filtering.
- CSV export.
- Search intent classification where supported.

### 4.34 Display Columns

- Keyword.
- Keyword group.
- Search intent.
- Data source.
- Search volume, when available.
- CPC, when available.
- Competition, when available.

### 4.35 Data Accuracy Rules

Never fabricate:

- Monthly search volume.
- CPC.
- Competition.
- Keyword difficulty.

If a provider only supplies keyword suggestions, display suggestions without inventing metrics.

Clearly identify the source and distinguish estimates from directly supplied values.

---

## FEATURE 7: META ADS PERFORMANCE ANALYZER

**Priority:** P2 in the initial feature classification, but included in Phase 1 delivery.

### 4.36 Purpose

Analyze Meta advertising campaigns using uploaded CSV reports.

### 4.37 Initial Implementation

Users upload reports exported from Meta Ads Manager.

No Meta account connection is required.

### 4.38 Supported Metrics

- Impressions.
- Reach.
- Frequency.
- Clicks.
- Link clicks.
- Spend.
- CPM.
- CPC.
- CTR.
- Conversions.
- CPA.
- Conversion value.
- ROAS.

### 4.39 Analysis Categories

- Campaign performance.
- Audience efficiency.
- Ad creative performance.
- Click performance.
- Conversion efficiency.
- Advertising expenditure.

### 4.40 Report Interface

- Campaign summary.
- Ad set comparison.
- Creative comparison.
- Performance charts.
- Recommendations.
- Downloadable reports.

The application must support column mapping.

Do not assume every uploaded CSV contains all metrics.

### 4.41 Future Enhancement

Integrate the official Meta Marketing API with appropriate user authorization and permissions.

---

# 5. ADDITIONAL TOOLS FOR FUTURE DEVELOPMENT

These features are not part of the initial MVP.

| Tool | Purpose | Priority |
|---|---|---|
| Website Performance Checker | Analyze Lighthouse performance | P1 |
| Email Subject Line Tester | Evaluate email subject lines | P2 |
| CTA Generator | Generate marketing CTAs | P2 |
| Social Media Caption Generator | Generate captions | P2 |
| Marketing Budget Calculator | Estimate budget distribution | P2 |
| Landing Page SEO Checker | Analyze landing page structure | P2 |
| Competitor Website Comparison | Compare public SEO indicators | P3 |
| Local SEO Checker | Analyze local business SEO | P3 |

Do not implement these until the initial tools are stable.

---

# 6. GITHUB REPOSITORIES & OPEN-SOURCE INTEGRATIONS

The goal is to reuse proven functionality instead of reinventing everything.

However, no repository should be integrated without reviewing its actual code, license, dependencies and current maintenance status.

## 6.1 OpenSEO

Repository:

https://github.com/alexsilver8/open-seo

License: MIT.

Recommended usage:

- Website SEO auditing.
- Site crawling.
- Technical SEO checks.
- Broken links.
- SEO scoring.
- Prioritized recommendations.
- PDF reporting.
- Audit history.
- API integration.

Decision:

Run as an independent Docker service and integrate through the Express.js backend.

## 6.2 OpenAdKit

Repository:

https://github.com/IamRamgarhia/OpenAdKit-Open-Source-AI-Marketing-Tool

License: MIT.

Recommended usage:

- Advertising copy generation.
- Platform-specific prompts.
- Marketing frameworks.
- Copy validation.
- AI generation workflow references.

Decision:

Reuse or adapt selected useful logic. Maintain applicable attribution.

## 6.3 Keyword Research Reference

Repository:

https://github.com/quantumproxies/keyword-research-tool

Recommended usage:

- Keyword expansion.
- Search suggestions.
- Long-tail keyword discovery.

Decision:

Optional research reference only.

Its documented workflow uses an external data service with a limited free allowance. Do not assume it is entirely self-hosted or permanently free.

## 6.4 CrawlScope

Repository:

https://github.com/code2ahm/crawlscope

Recommended usage:

- Lighthouse integration.
- Performance checks.
- Accessibility analysis.
- Technical website auditing.

Decision:

Optional alternative or supplementary reference.

Evaluate its license, dependencies and overlap with OpenSEO before integration.

## 6.5 Repository Integration Rules

Before integrating any repository:

1. Clone into a temporary development directory.
2. Inspect README.
3. Inspect LICENSE.
4. Inspect dependencies.
5. Inspect API documentation.
6. Check maintenance activity.
7. Run independently.
8. Test its core functionality.
9. Review security.
10. Decide whether to integrate, adapt or reject.

Maintain a `THIRD_PARTY_NOTICES.md` file.

---

# 7. FINAL TECHNICAL STACK

The entire primary application will use JavaScript/TypeScript.

There is no requirement to introduce a Python backend for the initial product.

## 7.1 Frontend

- Next.js – existing application.
- React.
- TypeScript.
- Tailwind CSS – existing styling system.
- Reusable existing components.
- Recharts – charts and analytics.
- Lucide – icons.
- React Hook Form – complex forms where useful.
- Zod – input validation.

## 7.2 Backend

- Node.js.
- Express.js.
- TypeScript.
- REST APIs.
- Modular service architecture.

Responsibilities:

- CSV processing.
- Campaign analysis.
- SEO service orchestration.
- AI integrations.
- Keyword processing.
- Report generation.
- Lead submissions.
- Input validation.
- Security.
- API rate limiting.

## 7.3 Database

MongoDB + Mongoose.

MongoDB will be introduced when persistent data becomes necessary.

Initial guest tools should work without requiring database access.

## 7.4 Recommended Backend Libraries

| Purpose | Library |
|---|---|
| Server | Express.js |
| Language | TypeScript |
| Database | MongoDB |
| ODM | Mongoose |
| Validation | Zod |
| CSV parsing | csv-parse |
| CSV generation | csv-stringify |
| HTML parsing | Cheerio |
| PDF generation | PDFKit |
| HTTP requests | Axios or native fetch |
| Security headers | Helmet |
| Rate limiting | express-rate-limit |
| Logging | Pino |
| API documentation | OpenAPI / Swagger |
| Authentication later | Secure session or JWT implementation |

Use native TypeScript calculations for the advertising metrics.

Do not introduce heavy data-processing libraries unnecessarily.

## 7.5 SEO Engine

Self-hosted OpenSEO.

## 7.6 AI Integrations

Optional:

- Gemini.
- Groq.
- Ollama.

## 7.7 Deployment

- Next.js frontend.
- Express.js backend.
- MongoDB when required.
- Docker for OpenSEO.
- Environment-based configuration.

---

# 8. SYSTEM ARCHITECTURE

## 8.1 High-Level Architecture

Browser:

XpertPPC user
    |
    v
Next.js frontend
    |
    v
Express.js + TypeScript API
    |
    |--- Google Ads CSV analysis
    |
    |--- Meta Ads CSV analysis
    |
    |--- Website SEO orchestration
    |
    |--- Keyword research
    |
    |--- AI provider adapter
    |
    |--- PDF report generation
    |
    |--- Lead submission
    |
    v
External services:
    |
    |--- OpenSEO
    |--- Optional AI providers
    |--- Optional keyword data providers

MongoDB:
    |
    |--- Users
    |--- Reports
    |--- Leads
    |--- Integrations

MongoDB is not required for initial calculations and guest CSV analysis.

## 8.2 Existing XpertPPC API Separation

There is already an Express API at:

`api.xpertppc.com`

The new toolkit must not automatically be merged into that existing backend.

Recommended structure:

- `xpertppc.com` – Main agency website.
- `tools.xpertppc.com` – Marketing toolkit frontend.
- `api-tools.xpertppc.com` – Marketing toolkit backend.
- `api.xpertppc.com` – Existing agency API.

The new Express service should be independently deployable.

This protects existing production functionality.

## 8.3 Suggested Project Structure

Preserve the current repository and adapt its structure.

```text
xpertppc-ai/
│
├── src/
│   ├── app/
│   │   ├── page.tsx
│   │   ├── tools/
│   │   │   ├── page.tsx
│   │   │   ├── google-ads-grader/
│   │   │   ├── website-seo-checker/
│   │   │   ├── keyword-research/
│   │   │   ├── roas-calculator/
│   │   │   ├── roi-calculator/
│   │   │   ├── utm-builder/
│   │   │   ├── ai-ad-generator/
│   │   │   └── meta-ads-analyzer/
│   │   ├── reports/
│   │   ├── solutions/
│   │   └── resources/
│   │
│   ├── components/
│   │   ├── layout/
│   │   ├── tools/
│   │   ├── reports/
│   │   ├── charts/
│   │   └── shared/
│   │
│   ├── lib/
│   │   ├── api-client.ts
│   │   ├── validation/
│   │   ├── calculations/
│   │   └── tool-actions.ts
│   │
│   └── types/
│
├── backend/
│   ├── src/
│   │   ├── server.ts
│   │   ├── app.ts
│   │   ├── config/
│   │   ├── routes/
│   │   ├── controllers/
│   │   ├── services/
│   │   ├── engines/
│   │   ├── integrations/
│   │   ├── middleware/
│   │   ├── validators/
│   │   ├── utils/
│   │   ├── models/
│   │   └── types/
│   │
│   ├── tests/
│   ├── package.json
│   ├── tsconfig.json
│   └── .env.example
│
├── third_party/
│   └── README.md
│
├── docs/
│   ├── PRODUCT_REQUIREMENTS.md
│   ├── ARCHITECTURE.md
│   └── THIRD_PARTY_NOTICES.md
│
└── README.md
```

This is a proposed structure.

Do not move existing files unnecessarily.

---

# 9. API REQUIREMENTS

All toolkit API endpoints should use:

`/api/v1`

## 9.1 Google Ads

```http
POST /api/v1/google-ads/analyze
```

Accept multipart CSV upload.

Return:

- Account summary.
- KPI metrics.
- Campaign analysis.
- Issues.
- Recommendations.
- Report data.

## 9.2 Meta Ads

```http
POST /api/v1/meta-ads/analyze
```

Accept multipart CSV upload.

Return:

- Campaign summary.
- Ad set analysis.
- Creative analysis.
- Recommendations.

## 9.3 Website SEO

```http
POST /api/v1/seo/audit
```

Request:

```json
{
  "url": "https://example.com"
}
```

Return:

- Audit score.
- Category results.
- Issues.
- Recommendations.
- Evidence.
- Report reference.

Express.js orchestrates the OpenSEO service.

The browser must never communicate directly with OpenSEO.

## 9.4 Keyword Research

```http
POST /api/v1/keywords/research
```

Request:

```json
{
  "keyword": "digital marketing",
  "country": "US",
  "language": "en"
}
```

Return only information supported by the configured data sources.

## 9.5 AI Ad Generator

```http
POST /api/v1/ai/generate-ad-copy
```

Request:

```json
{
  "platform": "google",
  "business": "Example Business",
  "product": "Digital marketing services",
  "audience": "Small business owners",
  "objective": "Lead generation",
  "tone": "Professional"
}
```

Return structured advertising copy variations.

## 9.6 Reports

```http
POST /api/v1/reports/generate
GET /api/v1/reports/:reportId
```

Support PDF and CSV exports where appropriate.

## 9.7 Leads

```http
POST /api/v1/leads
```

Accept:

- Name.
- Email.
- Company.
- Service interest.
- Message.
- Source tool.

Store or forward leads through a genuine backend workflow.

---

# 10. FRONTEND & UX REQUIREMENTS

## 10.1 Main Navigation

Suggested navigation:

- Home.
- Free Tools.
- PPC Services.
- SEO Services.
- Resources.
- About.
- Contact.

The Free Tools menu should display categorized tools.

## 10.2 Tools Directory

Implement:

- Tool search.
- Category filters.
- Tool descriptions.
- Free/advanced labels.
- Individual tool pages.
- Correct navigation.
- Responsive layouts.

Categories:

1. PPC & Advertising.
2. SEO.
3. Keyword Research.
4. Marketing Calculators.
5. AI Marketing.
6. Social Media.

## 10.3 Individual Tool Pages

Every tool page should include:

1. Clear heading.
2. Short explanation.
3. Input form.
4. Usage instructions.
5. Loading state.
6. Error state.
7. Results.
8. Recommendations.
9. Export options where relevant.
10. FAQs.
11. Relevant XpertPPC service CTA.

## 10.4 Result Interface

Use:

- KPI cards.
- Charts.
- Tables.
- Score indicators.
- Severity labels.
- Recommendation sections.
- Evidence.
- Download buttons.

Never use filler numbers.

## 10.5 Responsive Requirements

Support:

- Desktop.
- Laptop.
- Tablet.
- Mobile.

Implement:

- Accessible form labels.
- Keyboard navigation.
- Readable error messages.
- Responsive charts.
- Mobile-friendly tables.
- Proper loading indicators.

---

# 11. MONGODB DATABASE REQUIREMENTS

MongoDB will be introduced in Phase 5 when persistent storage is required.

Use MongoDB with Mongoose.

Do not introduce authentication or database complexity into the first public release.

## 11.1 Users Collection

Potential fields:

- `_id`
- `name`
- `email`
- `passwordHash` or external authentication reference
- `role`
- `createdAt`
- `updatedAt`

Authentication must use secure password hashing if local passwords are supported.

## 11.2 Reports Collection

Potential fields:

- `_id`
- `userId` (nullable for guest reports)
- `toolType`
- `title`
- `score` (nullable)
- `resultData`
- `createdAt`
- `expiresAt`

Avoid retaining large raw uploads unnecessarily.

Use an appropriate retention policy.

## 11.3 Leads Collection

Potential fields:

- `_id`
- `name`
- `email`
- `company`
- `serviceInterest`
- `message`
- `sourceTool`
- `createdAt`

Lead submissions must be validated and protected from spam.

## 11.4 Integrations Collection

Potential fields:

- `_id`
- `userId`
- `provider`
- `connectionStatus`
- `encryptedCredentialsReference`
- `createdAt`

Never store access tokens or client secrets in plaintext.

Use encryption and appropriate secrets management.

## 11.5 Future Subscriptions Collection

Potential fields:

- `_id`
- `userId`
- `plan`
- `status`
- `startedAt`
- `expiresAt`

This is an optional future enhancement.

Do not implement subscriptions in the initial release.

---

# 12. LEAD GENERATION

The platform should help XpertPPC acquire marketing clients.

## 12.1 Lead Conversion Workflow

A user:

1. Visits a marketing tool.
2. Provides the required inputs.
3. Receives useful results.
4. Reviews recommendations.
5. Sees a relevant XpertPPC CTA.
6. Optionally submits a lead form.

## 12.2 Example CTAs

Google Ads Grader:

"Want an expert to review your advertising campaigns?"

SEO Checker:

"Need help fixing your website's SEO issues?"

Keyword Research:

"Want a complete keyword strategy for your business?"

AI Ad Generator:

"Need a complete advertising campaign strategy?"

## 12.3 Lead Submission

The lead form must:

- Submit to a real API.
- Validate fields.
- Prevent spam.
- Store submissions securely or forward them through a genuine integration.
- Support email notifications or future CRM integration.
- Identify which tool generated the lead.

Never show a successful submission message if nothing was actually submitted.

---

# 13. SECURITY REQUIREMENTS

Security is mandatory, especially for publicly accessible auditing tools.

## 13.1 Website Audit Security

Implement SSRF protection:

- HTTPS-only URL validation.
- Block localhost.
- Block private IP ranges.
- Block loopback.
- Block link-local.
- Block cloud metadata endpoints.
- Validate DNS resolution.
- Revalidate redirects.
- Restrict outbound requests.
- Apply request timeouts.
- Restrict response sizes.
- Restrict crawl depth.
- Restrict the number of pages.

## 13.2 CSV Upload Security

- Restrict file types.
- Validate content.
- Restrict file size.
- Handle malformed CSV.
- Reject unexpected formats.
- Delete temporary files after processing.
- Never execute uploaded content.
- Prevent formula injection in CSV exports.

## 13.3 API Security

Use:

- Helmet.
- Rate limiting.
- Zod validation.
- CORS configuration.
- Request timeouts.
- Proper error handling.
- Structured logging.
- Environment variables.
- Secure secrets management.

## 13.4 Privacy

Explain which information is processed.

Do not retain uploaded campaign reports unnecessarily.

Provide report retention and deletion policies.

Do not expose sensitive uploaded data to other users.

---

# 14. FREE-FIRST OPERATING MODEL

The initial product must not require paid APIs.

## 14.1 Free Functionality

- ROAS calculator.
- ROI calculator.
- UTM builder.
- Google Ads CSV grader.
- Meta Ads CSV analyzer.
- Self-hosted SEO auditing.
- Basic keyword suggestions from available sources.
- Local AI development with Ollama.
- PDF generation.

## 14.2 Optional External Services

- Google Ads API.
- Meta Marketing API.
- Gemini API.
- Groq API.
- External keyword data services.
- Email/CRM services.

Every external service must be optional.

If a provider requires payment or credentials, clearly explain that requirement.

Never claim that an API integration is free without checking its current pricing and access restrictions.

## 14.3 Graceful Fallbacks

If an AI provider is unavailable:

Display an honest message.

If a keyword source does not provide search volume:

Hide the search-volume column.

If OpenSEO is unavailable:

Display an understandable service error.

If a CSV is missing required columns:

Explain which fields are needed.

Never replace real functionality with fake successful responses.

---

# 15. DEVELOPMENT ROADMAP

Development should happen incrementally.

Do not implement the complete product in one uncontrolled operation.

## PHASE 0 – PROJECT AUDIT & PREPARATION

**Goal:** Understand and prepare the existing application.

Tasks:

- Review all routes.
- Review shared components.
- Review tool actions.
- Identify hardcoded sample results.
- Identify fabricated metrics.
- Identify broken links.
- Identify duplicated code.
- Identify WordStream branding.
- Review existing dependencies.
- Create Git branch.
- Prepare architecture documentation.

Deliverable:

A clear audit and a safe implementation plan.

No major functionality should be added during this phase.

## PHASE 1 – FIRST FUNCTIONAL TOOL RELEASE

**Goal:** Build the first collection of genuinely functional tools.

Implement:

1. ROAS Calculator.
2. ROI Calculator.
3. UTM Builder.
4. Google Ads CSV Grader.
5. Meta Ads CSV Analyzer.

Backend:

- Express.js setup.
- TypeScript configuration.
- API structure.
- CSV parsing.
- Campaign calculation engines.
- Input validation.
- PDF report generation.
- Error handling.
- Rate limiting.
- Testing.

Frontend:

- Real forms.
- CSV upload interface.
- Results UI.
- Charts.
- Tables.
- Export functionality.
- Responsive design.

Deliverable:

Five working tools without mandatory paid services or user registration.

## PHASE 2 – WEBSITE SEO CHECKER

**Goal:** Introduce website auditing.

Tasks:

- Review OpenSEO.
- Verify its MIT license.
- Deploy using Docker.
- Configure API communication.
- Implement Express.js integration.
- Add URL validation.
- Implement SSRF protection.
- Transform audit results.
- Build XpertPPC-branded results.
- Add PDF export.
- Test with real public websites.

Deliverable:

A functional SEO auditing tool.

At this point, the initial six-tool public MVP is complete.

## PHASE 3 – AI AD COPY GENERATOR

**Goal:** Introduce optional AI-powered advertising assistance.

Tasks:

- Create provider abstraction.
- Integrate Gemini.
- Integrate Groq as an alternative.
- Support Ollama for local development.
- Build platform-specific prompts.
- Generate multiple copy variations.
- Add character validation.
- Add copy export.
- Handle unavailable providers.

Deliverable:

Functional AI advertising copy generation.

## PHASE 4 – KEYWORD RESEARCH

**Goal:** Introduce keyword discovery.

Tasks:

- Implement keyword discovery.
- Integrate permitted data sources.
- Add country and language options.
- Generate related keyword suggestions.
- Generate question-based suggestions.
- Implement grouping.
- Add intent classification where supported.
- Add filtering.
- Add CSV export.
- Clearly label data sources.

Deliverable:

A keyword research tool with transparent and accurate data.

## PHASE 5 – DATABASE, ACCOUNTS & ADVANCED INTEGRATIONS

**Goal:** Introduce persistent user functionality.

Tasks:

- Configure MongoDB.
- Add Mongoose models.
- Implement user accounts.
- Implement authentication.
- Implement saved reports.
- Implement report history.
- Implement lead management.
- Integrate Google Ads OAuth.
- Integrate Meta Ads OAuth.
- Add email notifications.
- Introduce scheduled reports.
- Add optional premium functionality.

Deliverable:

A more complete marketing SaaS platform.

---

# 16. TESTING & ACCEPTANCE CRITERIA

A tool is not complete merely because its page renders.

## 16.1 General

- No fake results.
- No dead buttons.
- No simulated successful submissions.
- No fabricated metrics.
- No broken navigation.
- No console errors.
- Responsive layouts.
- Proper loading states.
- Proper error states.
- Accessible forms.

## 16.2 Google Ads Grader

- Valid CSV produces correct calculations.
- Missing columns are handled.
- Zero clicks do not cause division errors.
- Invalid CSV produces understandable errors.
- Recommendations match actual data.
- PDF report contains actual results.
- Currency and date ranges are handled correctly.

## 16.3 Meta Ads Analyzer

- Correct CSV parsing.
- Column mapping.
- Missing-data handling.
- Accurate campaign comparisons.
- Accurate metric calculations.
- Working report export.

## 16.4 SEO Checker

- Valid public URLs can be audited.
- Invalid URLs are rejected.
- Private IP addresses are blocked.
- Redirects are validated.
- Audit results reflect actual website data.
- Failed audits are handled properly.
- Evidence is displayed.
- Report generation works.

## 16.5 Calculators

- Correct calculations.
- Correct zero-value handling.
- Invalid inputs rejected.
- Real-time updates.
- Reset functionality.
- Correct ROAS and ROI distinction.

## 16.6 UTM Builder

- Correct parameter generation.
- Existing parameters preserved.
- Correct URL encoding.
- Copy button works.
- Invalid URLs rejected.
- CSV export works where implemented.

## 16.7 AI Generator

- Missing provider configuration handled.
- API keys remain server-side.
- Structured output.
- Character limits checked.
- Provider errors handled.
- Generated content can be copied.

## 16.8 Keyword Tool

- Results have identifiable sources.
- No invented search volume.
- No fabricated CPC.
- Missing data handled.
- CSV export works.

---

# 17. DEPLOYMENT & DOMAIN INTEGRATION

The toolkit must remain separate from the main agency application.

Recommended deployment:

Main agency website:

`https://xpertppc.com`

Marketing toolkit:

`https://tools.xpertppc.com`

Toolkit backend:

`https://api-tools.xpertppc.com`

Existing agency backend:

`https://api.xpertppc.com`

The main website should link to the toolkit through its navigation and relevant service pages.

The toolkit should link back to XpertPPC's main website.

Use HTTPS.

Configure separate environment variables for:

- Local development.
- Staging.
- Production.

The OpenSEO service must not be publicly accessible without the appropriate security controls.

Do not assume free hosting tiers can support unlimited crawling, concurrent audits or large file processing.

Check resource limits before choosing deployment providers.

---

# 18. WHAT WE MUST NOT DO

1. Do not rebuild the existing Next.js application from scratch.
2. Do not replace it with another generic GitHub template.
3. Do not migrate the entire backend to Python unnecessarily.
4. Do not introduce FastAPI or Pandas as mandatory dependencies.
5. Do not introduce MongoDB during the initial MVP without a concrete need.
6. Do not merge the new toolkit backend into the existing agency API without evaluating the impact.
7. Do not use fabricated advertising scores.
8. Do not invent keyword search volume or CPC.
9. Do not require users to connect advertising accounts for CSV analysis.
10. Do not require paid APIs.
11. Do not introduce authentication before it is required.
12. Do not introduce microservices unnecessarily.
13. Do not delete working frontend components.
14. Do not copy WordStream or LocaliQ proprietary branding.
15. Do not expose API credentials in the frontend.
16. Do not make contact details mandatory before showing results.
17. Do not claim an audit is complete when it uses sample data.
18. Do not report a successful integration when the external service has failed.
19. Do not introduce additional tools before the core release is stable.

---

# 19. FINAL MVP DEFINITION

The first major public release should contain six genuinely functional tools.

| Tool | Implementation |
|---|---|
| Google Ads Grader | Custom Express.js CSV engine |
| Meta Ads Analyzer | Custom Express.js CSV engine |
| Website SEO Checker | OpenSEO integration |
| ROAS Calculator | Custom frontend |
| ROI Calculator | Custom frontend |
| UTM Builder | Custom frontend |

The delivery order is:

- Phase 1: First five tools.
- Phase 2: Website SEO Checker.
- Combined result: Six-tool public MVP.

The following tools come later:

- AI Ad Copy Generator.
- Keyword Research Tool.
- Advanced integrations.
- User accounts.
- Saved reports.

This keeps the first release realistic without sacrificing the long-term product vision.

---

# 20. MASTER IMPLEMENTATION INSTRUCTIONS FOR CURSOR / CLAUDE CODE

You are working on the existing `xpertppc-ai` project.

Your task is to transform this project from a static WordStream-inspired frontend into a genuine XpertPPC Marketing Toolkit.

Read this entire document before modifying the repository.

## STEP 1: INSPECT THE EXISTING CODEBASE

Before editing:

1. Inspect the complete project structure.
2. Inspect package.json.
3. Inspect all existing routes.
4. Inspect shared components.
5. Inspect tool forms.
6. Inspect modal actions.
7. Inspect data files.
8. Identify hardcoded sample results.
9. Identify broken links.
10. Identify reusable components.
11. Identify WordStream and LocaliQ branding.
12. Identify existing backend integrations, if any.

Prepare a detailed Phase 0 audit.

Do not modify files until the inspection and implementation plan have been reviewed.

## STEP 2: PRESERVE THE EXISTING APPLICATION

Keep the existing Next.js application.

Reuse:

- Header.
- Footer.
- Navigation.
- Mega menus.
- Layouts.
- Shared components.
- Existing styling.
- Tool page structures.
- Responsive design patterns.

Do not rebuild the frontend.

Remove WordStream and LocaliQ branding and replace it with original XpertPPC branding.

Do not delete useful content or working routes unnecessarily.

## STEP 3: USE THE APPROVED TECHNICAL STACK

Frontend:

- Next.js.
- React.
- TypeScript.
- Existing Tailwind CSS.
- Recharts.
- Lucide.
- React Hook Form where useful.
- Zod.

Backend:

- Node.js.
- Express.js.
- TypeScript.
- Zod.
- csv-parse.
- Cheerio.
- PDFKit.
- Pino.
- Helmet.
- express-rate-limit.

Database:

- MongoDB.
- Mongoose.
- Introduce during Phase 5.

SEO:

- OpenSEO.
- Docker.
- API integration through Express.js.

AI:

- Optional Gemini.
- Optional Groq.
- Optional Ollama.

Do not introduce FastAPI or a Python backend.

## STEP 4: KEEP THE BACKEND SEPARATE

The existing agency API at `api.xpertppc.com` must not be modified unnecessarily.

Build the toolkit API as an independently deployable Express.js service.

Target:

`api-tools.xpertppc.com`

Keep the Next.js frontend independently deployable.

Target:

`tools.xpertppc.com`

## STEP 5: IMPLEMENT ONE PHASE AT A TIME

Follow this exact order:

Phase 0:
Audit and preparation.

Phase 1:
ROAS Calculator, ROI Calculator, UTM Builder, Google Ads CSV Grader and Meta Ads CSV Analyzer.

Phase 2:
OpenSEO integration and Website SEO Checker.

Phase 3:
AI Ad Copy Generator.

Phase 4:
Keyword Research Tool.

Phase 5:
MongoDB, authentication, saved reports and advanced integrations.

Do not skip phases.

Do not implement all features in one large batch.

## STEP 6: OPEN-SOURCE INTEGRATION

For OpenSEO:

- Review the repository.
- Verify its license.
- Run it independently.
- Inspect its API.
- Deploy it separately.
- Connect through Express.js.
- Transform results into XpertPPC's frontend format.
- Apply XpertPPC branding where supported.

For OpenAdKit:

- Review the repository.
- Verify its license and notices.
- Study its architecture.
- Adapt appropriate prompt structures.
- Use its validation concepts.
- Do not replace the XpertPPC interface.

For all other repositories:

- Inspect actual code.
- Review licensing.
- Review dependencies.
- Test before integration.

## STEP 7: CODE QUALITY

Use:

- TypeScript.
- Modular routes.
- Controllers.
- Services.
- Reusable calculation functions.
- Zod schemas.
- Proper error handling.
- Centralized configuration.
- Environment variables.
- Unit tests.
- Integration tests.

Keep frontend components separate from backend processing logic.

Avoid unnecessary packages.

## STEP 8: SECURITY

Implement:

- SSRF protection.
- CSV upload validation.
- File size restrictions.
- CSV formula injection protection.
- API rate limits.
- Secure CORS.
- Request timeouts.
- Environment-based secrets.
- Secure logging.
- Safe error messages.

Never expose private credentials.

## STEP 9: DOCUMENTATION

Maintain:

- README.md.
- PRODUCT_REQUIREMENTS.md.
- ARCHITECTURE.md.
- THIRD_PARTY_NOTICES.md.
- .env.example.

Document setup instructions for:

- Frontend.
- Express.js backend.
- MongoDB when introduced.
- OpenSEO Docker service.
- Optional AI providers.

## STEP 10: DEVELOPMENT VALIDATION

After completing each phase:

1. Run the frontend.
2. Run the backend.
3. Execute unit tests.
4. Execute integration tests.
5. Check browser functionality.
6. Check API responses.
7. Check responsive layouts.
8. Check security-related behavior.
9. Fix errors.
10. Update documentation.
11. List completed features.
12. List remaining work.

Do not claim a feature is complete unless it has been tested.

If credentials or external approvals are unavailable, implement the appropriate integration structure and clearly document what remains.

## FINAL OBJECTIVE

Build a professional XpertPPC-branded marketing toolkit.

Users must be able to:

- Enter real information.
- Upload genuine advertising reports.
- Analyze actual campaign performance.
- Audit public websites.
- Calculate marketing returns.
- Generate tracking URLs.
- Receive meaningful recommendations.
- Download useful reports.
- Contact XpertPPC for professional services.

The platform must be functional, secure, maintainable and free-first.

**Prioritize real functionality, accurate data and a polished user experience over the number of tools. Build a smaller product that genuinely works, then expand it.**