# Drop a link: the API

How a website becomes a company. The UI calls two routes. Every call needs the per-launch token, like the rest of the API
(the client's `api()` helper adds it).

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
```
