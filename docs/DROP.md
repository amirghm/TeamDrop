# Drop a link: the API

How a website becomes a company. The UI calls two routes. Every call needs the per-launch token, like the rest of the API
(the client's `api()` helper adds it).

## 0. The one-box flow (what the UI uses): `POST /api/drop/start`

```json
{ "website": "lanterntea.com" }
```

Answer `{ "id": "<job>" }` at once; the server then works through the steps below and **founds the company itself**.
Poll `GET /api/drop/<job>` (about twice a second): `{ id, done, error, steps: [{ id, label, state, detail }], brand, team, company }`.
`state` is `wait`, `run`, `done`, `skip` or `fail`; when `done` is true, `company` is the new company's id (or `error` says why not).

| Step | What happens |
| --- | --- |
| `open` | The home page is read: text, colors, logo. |
| `map` | **Tavily Map** lists the site's pages. |
| `read` | **Tavily Extract** reads the ones that explain the business (about, products, pricing…). |
| `market` | **Tavily Search** looks at who else is in the space. |
| `design` | Gemini writes the profile, the team (each with a concrete mission for this company) and starter projects. |
| `build` | The company is founded and its office art is graded to the brand colors. |

Without `TAVILY_API_KEY` the three Tavily steps are skipped and the company comes from the home page alone. The key never leaves the server.

## 1. Read the site: `POST /api/drop`

```json
{ "website": "lanterntea.com" }
```

The server reads the home page (text, headings, meta tags, its own stylesheets' colors, logo and share image), then
Gemini drafts the company. It takes about 5–20 seconds. Nothing is saved yet.

Answer:

```json
{
  "site": { "url": "https://lanterntea.com/", "host": "lanterntea.com", "title": "…", "logo": "https://…/icon.png", "image": "https://…/og.png" },
  "draft": {
    "website": "https://lanterntea.com/",
    "name": "Lantern Tea",
    "about": "Loose-leaf tea by mail for …",
    "slogan": "Tea worth slowing down for.",
    "mission": "…",
    "brand": { "colors": ["#3fb5a8", "#e8b04a"], "voice": "warm, calm", "logo": "https://…" },
    "team": [ { "name": "Mira", "job": "Support Lead", "function": "…", "personality": "…" } ],
    "projects": [ { "name": "Welcome series", "goal": "…", "members": [0, 2] } ],
    "model": "gemini-…",
    "looked_at_image": true
  }
}
```

`projects[].members` are indexes into `team`; the first one leads.

Errors come back as `{ "error": "…" }` with a status:

| Status | When |
| --- | --- |
| 400 | Not a website, a local or private address, the site answered with an error, or it took too long. |
| 401 | The Gemini key is not valid. |
| 502 | Gemini failed or answered something unusable. Trying again usually works. |
| 503 | `GEMINI_API_KEY` is missing from `.env`. |

## 2. Found the company: `POST /api/companies`

Send the draft back, with the model the team thinks with:

```json
{
  "name": "Lantern Tea", "website": "…", "about": "…", "slogan": "…", "mission": "…", "brand": { … },
  "crew": [ …draft.team ],
  "projects": [ …draft.projects ],
  "template": "blank",
  "brain": { "provider": "antigravity" }
}
```

Answer: `{ "id": "lantern-tea" }`. Open it like any company. `GET /api/companies/:id/company` returns the profile in
`company` (`name`, `about`, `slogan`, `mission`, `website`, `brand`), the team in `crew` and the projects in `parties`.

`brain.provider` is one of `boot.detected[].id` (`GET /api/boot`): `antigravity`, `claude-code`, `codex`, … or `none`.

## Setup

`.env` in the repository root:

```
GEMINI_API_KEY=…
GEMINI_MODEL=          # optional; by default the newest Flash model the key can use
TAVILY_API_KEY=…       # maps, reads and searches around the site
```

## What every teammate knows, and the research tool

- The draft carries a **`brief`**: a markdown business brief (what it offers, who it is for, what makes it different, the market and rivals, key facts, priorities, how to talk). It is saved with the company (`company.yaml > brief`, editable in Settings) and put in the system prompt of every teammate, the secretary included, on every turn.
- Each teammate also has **`objectives`** (2 to 4 measurable goals for this company), shown to that teammate only.
- Every teammate can call **`web_research`** (needs `TAVILY_API_KEY`): `depth: "quick"` is a Tavily search with the best passages, `depth: "deep"` is a cited Tavily Research report (up to about two minutes), or `urls` reads pages in full. The key stays on the server; each call is written to the company's audit log, and each teammate has an hourly allowance (30 quick, 6 deep).
