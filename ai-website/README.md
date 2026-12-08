# XpertPPC.ai standalone website

This is a separate Next.js app for the supplied XpertPPC.ai HTML design. It is intentionally independent from the main website, CRM, backend, and MCP projects so it can be deployed on a separate domain. It uses the official XpertPPC brand mark at `public/brand/logo.png`.

## Run locally

```bash
npm install
npm run dev
```

Routes:

- `/`
- `/login/`
- `/signup/`
- `/sample-report/`
- `/privacy/`
- `/terms/`

## Build for deployment

```bash
npm run build
```

The static export is written to `out/`. Upload its contents to the separate domain's document root.

## Current scope

The homepage contact form submits to the existing backend `POST /api/leads` endpoint and includes `source: "contact-page"`, `sourcePath: "/"`, UTM parameters, and an `xpertppc-ai-home-contact` form identifier in the lead details. Configure the browser-facing backend base URL when building:

```bash
NEXT_PUBLIC_API_URL=https://api.example.com npm run build
```

The backend must allow this site origin through CORS and must have SMTP configured (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`). Lead notifications are sent by the backend to `LEAD_NOTIFY_TO` (currently defaulting to `umer@xpertppc.com`). If the API URL is not configured, the form posts to the same origin and will show an error if no `/api/leads` route exists. Login/signup remain visual mockups and do not submit credentials.

Review and complete the legal-page placeholders in `privacy.html` and `terms.html` before publishing.
