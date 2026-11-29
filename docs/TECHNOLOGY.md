# The technology behind TeamDrop

TeamDrop was built for the Wildcard track of the hackathon and for the Best Use of Gemini challenge. This page says what each
technology does in the product, where it lives in the code, and why we picked it. Where we measured something, the numbers are here.

If you only have a minute: **Google DeepMind** (Gemini and Antigravity) is the brain, **Tavily** is how a company gets read,
and **Gradium** is the voice. Everything else is plain Node, React and Phaser.

```mermaid
flowchart LR
    A[A link] --> B[Open the page<br/>text, colors, logo]
    B --> C[Tavily<br/>map, read, market]
    C --> D[Gemini<br/>profile and team]
    D --> E[The office<br/>graded to the brand]
    E --> F[You, the CEO]
    F -- hold Space --> G[Gradium<br/>speech to text]
    G --> H[Gemini Decision 1<br/>who is this for?]
    H --> I[A teammate<br/>Antigravity, Claude Code, Codex...]
    I --> J[Gradium<br/>their own voice]
    J --> F
```

## Google DeepMind

### Gemini reads the company and designs the team

`engine/server/designer.mjs`

When you drop a link, the server reads the page and sends Gemini the text, the headings, the colors from the site's own
stylesheets, and the logo and share image as pictures. Gemini answers in a fixed JSON schema: the company's profile (what it does,
slogan, mission, brand voice), a written business brief, and a team that fits the business, each person with a job, a personality,
a concrete mission and two to four measurable objectives. It also decides each person's gender from their first name and the
company's language, so every teammate gets a fitting face and voice.

Gemini is looking at the logo as an image too. A page's CSS is noisy (a YouTube page has green in its stylesheet), so the colors
that the logo and share image actually show are passed along as a second opinion, and a guard throws out colors that are only
near-copies of the logo's own.

By default we use `gemini-flash-latest`, or any model you put in `GEMINI_MODEL`.

### Gemini Decision 1 decides who you are talking to

`engine/server/mediator.mjs`, `docs/VOICE.md`

Every sentence you say out loud has to go to the right place: one person, the whole team, or a move ("come to me", "go to the
meeting room"). Plain rules handle the obvious cases in a few milliseconds (a name, "everyone", goodbye). Everything else goes to
**Gemini Decision 1** through the Decisions API: we send typed questions and get probabilities back, no text to parse. We asked two
questions in one call: "is this a follow-up to the person I'm already talking to?" and "whose job owns this?".

We compared it with the usual route, a small model that writes JSON, on a set of 24 spoken sentences:

| Router | Time | Result |
| --- | --- | --- |
| Gemini Decision 1 | about 0.26 s | 22 of 24 right |
| gemini-3.1-flash-lite | about 0.56 s | leaned toward "one person" too often |
| gemini-3.8-flash | about 4.7 s | too slow to talk over |
| gemini-4-hydrogen | 1.7 to 5 s | too slow to talk over |

Out loud, a second of silence feels like a mistake. That is why the router is Decision 1, and why you can swap it with
`GEMINI_ROUTER_MODEL`.

### Antigravity is the default harness for the team

`engine/server/agents/drivers/antigravity.mjs`, `packs/core/providers.yaml`

A teammate is not a prompt. It is a real agent that can read a folder, run a command, open a browser and write a file, and it
needs a harness to do that safely. Antigravity (`agy`) is the harness TeamDrop picks by default when it finds it on your computer.
TeamDrop runs it headless for each turn, streams its events into the chat and enforces the sign-offs around it.

Model tiers, so the whole team is fast and the people who carry the weight think harder:

| Tier | Model | Who gets it |
| --- | --- | --- |
| fast | `gemini-3.8-flash-medium` | quick helpers |
| balanced | `gemini-4-hydrogen-medium` | everyone by default |
| deep | `gemini-4-neon-medium` | the CTO and your secretary |

You can change any teammate's model in their settings. We moved off the slowest tier on purpose: a teammate that takes a minute
to answer is a teammate you stop asking.

### Parts of TeamDrop were built with Antigravity

Part of TeamDrop's development was done by Antigravity, provided by Google DeepMind, working beside us. It is also the brain that
runs inside the product, so we used the same tool we were building a home for.

## Tavily

`engine/server/tavily.mjs`, `engine/server/drop.mjs`, `engine/server/research.mjs`, `docs/DROP.md`

Tavily is the input to everything. Reading one home page tells you what a company says about itself. Tavily tells you what it
actually is.

| Step | Tavily call | What it gives the team |
| --- | --- | --- |
| Map | `map` | Which pages the site has. |
| Read | `extract` | The pages that explain the business (about, product, pricing), picked by a small ranking of URL patterns and cut to a size a model can take. |
| Market | `search` | A short answer and sources on who else is in the space, so teammates know the rivals on day one. |
| Research | `research` | Teammates can call a `web_research` tool: a quick search, or a deep, cited report that takes up to two minutes. |

If a Tavily call fails, only that step is skipped and the company is still built from what the page says. Without
`TAVILY_API_KEY` the whole drop still works from the home page alone, and the key never reaches the browser.

## Gradium

`engine/client/src/voice.ts`, `engine/server/voice.mjs`, `docs/VOICE.md`

Gradium gives every teammate a voice, and gives you one back. The server holds the API key and hands the browser a short-lived,
single-use token for each speech socket, so the key is never in the page.

- **Their voices.** Each teammate has one voice from Gradium's catalog, different from everybody else's, chosen to match their
  gender and the company's language (English, French, German, Spanish, Portuguese).
- **Your voice.** Hold Space and speak; when you let go, what you said is sent. There is also a big microphone button and a call
  button on every teammate's panel.
- **Streaming.** The first sentence is spoken while the answer is still being written. We send each sentence to the speech socket
  the moment it is complete, and play the audio as it arrives.
- **Long answers.** A Gradium session accepts about 1,200 characters of text before it ends. We measured it, so TeamDrop speaks a long
  answer over several sessions and schedules the audio back to back; you hear one voice.
- **Many speakers.** Gradium allows two speech sessions at once and the microphone needs one. Teammates therefore speak in turn, and
  a teammate's socket opens only when it is their turn.

## Aikido

We connected the repository to Aikido and scanned it on the last morning before the deadline. The first report had four open findings
(three High, one Low) plus two that Aikido ignored on its own. We fixed what could be fixed in code:

| Finding | What we changed |
| --- | --- |
| XSS risk in the file previews (`previews.ts`) | Untrusted HTML is now parsed with `DOMParser`, which is inert, instead of being written into a template. We checked in a browser that scripts, event handlers, `javascript:` links and iframes are dropped and nothing runs. The preview also stays inside a sandboxed iframe with a CSP that allows no scripts. |
| Command injection (`dev.mjs`) | The two commands the dev script starts are written out in full. Nothing from the outside decides what runs. |
| File inclusion in the art tools | Every file named on a command line is read through one checked helper: a regular file, the expected extension and a size limit. |
| Prototype pollution (`site.mjs`) | A page's meta name can never be `__proto__`, `constructor` or `prototype`. |
| A bearer token in a test | It was a made-up value in a redaction test. The test no longer looks like a real token to a scanner. |

After the fixes the rescan showed three findings, all Low: the same file-read warning in the offline art tools, `child_process` in
the dev script, and the preview parser. These are what is left, and why we think they are safe:

- the art tools are scripts you run by hand to redraw the office; they are not part of the running app, and their inputs are files you name yourself;
- `dev.mjs` starts only this Node and two scripts from this repository;
- the preview parser works on an inert document and its output goes into a sandboxed, scriptless iframe.

The file-read findings that remain on purpose, each with its reason, are listed in [SECURITY.md](../SECURITY.md#findings-we-reviewed-and-chose-to-keep).

## The rest of the stack

| | |
| --- | --- |
| **Node 20, plain ESM** | The whole server. No framework, no database: companies are folders of YAML and JSON Lines you can read. |
| **React 19 and Vite** | The interface around the office. |
| **Phaser 4** | The office itself: walking, desks, the meeting room, the sofa, teammates who stand up and come to you. |
| **Model Context Protocol** | A small bridge gives Claude Code and Codex the same browser and sign-off tools as every other brain. |
| **playwright-core** | The private browser a teammate uses. You can watch it, and every site needs your sign-off. |
| **Other brains** | Claude Code, Codex, OpenCode, and any OpenAI-compatible endpoint (Gemini's own, OpenRouter, Ollama, LM Studio). A teammate's brain is a setting, not a rewrite. |

## Security, in the open

The point of a harness is that you can trust what runs inside it. See `packs/core/permissions.yaml` and `engine/server/gate.mjs`.

- A new teammate starts with nothing: an empty desk and the ability to talk. Every folder, command or website is a sign-off you approve,
  with the exact scope and the reason, and you can revoke it at any time.
- Some things are on a never-list and cannot be granted.
- Every tool call is checked by the engine (allowed folders, exact command patterns, allowed domains) and written to an audit log.
- A teammate's private place (its locker) holds secrets by name. The teammate sees the name; the engine swaps in the value when
  the command runs and hides it in the output.
- The server listens on `127.0.0.1` only, and every call needs a per-launch token.
- Keys live in `.env` on your computer and are never committed. Dependencies are audited (`npm audit` reports none) and the code is scanned by Aikido, and the tests
  cover the sign-off rules, the router, the brand colors, the logo finder and more.

## Run it with your own keys

```
GEMINI_API_KEY=       # Google AI Studio
TAVILY_API_KEY=       # tavily.com
GRADIUM_API_KEY=      # gradium.ai
```

Copy `.env.example` to `.env`, then `npm install` and `npm run dev`. Antigravity, Claude Code or Codex are picked up from your
`PATH` if they are installed.
