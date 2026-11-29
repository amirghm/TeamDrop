# Security

TeamDrop gives AI agents real tools (files, commands, a browser), so the part that says "no" matters more than the part that says "yes".
This page is what protects you, what we know it does not, and how to tell us about a problem.

## Reporting a problem

Open a private security advisory on GitHub (Security tab, "Report a vulnerability") or open an issue that says "security" without the
details, and we will reach out. Please do not publish a working exploit before there is a fix.

## What protects you

| Risk | What we do |
| --- | --- |
| An agent does more than you agreed to | A new teammate has an empty desk and can only talk. Folders, commands, websites and secrets are **sign-offs** you approve with the exact scope and the reason. Every tool call is checked against them, and a never-list cannot be granted at all. Every call is written to an audit log. |
| A web page or search result tells an agent what to do | Untrusted content cannot grant itself anything: access always needs your sign-off, shown with who is asking and for what. Browsing needs a sign-off per domain. |
| A secret leaks | Secrets are kept per teammate, by name. The agent sees the name; the engine puts the value into the command when it runs and hides it in the output. Voice sockets get short-lived, single-use tokens, and API keys stay on the server. |
| The dropped link points inside your network | Every fetch (and every redirect) resolves the name and refuses loopback, private, link-local and reserved addresses in all their spellings (IPv4, IPv6, mapped, NAT64, 6to4). The connection is made to the address that was checked, so DNS cannot change in between. The private browser has the same rule. |
| A website or another page talks to your local server | It listens on `127.0.0.1` only, checks the Host header (DNS rebinding), needs a per-launch token on every call and on the WebSocket, and sets no CORS headers. The page cannot be framed (no clickjacking of the sign-off buttons), and a CSP lets it run only its own scripts and talk only to this server and the voice service. |
| An agent's HTML or file preview runs code | Previews are parsed in an inert document and shown in a sandboxed iframe with a CSP that allows no scripts. |
| A vulnerable dependency | `npm audit` is clean, CI fails on a high finding, Dependabot opens updates weekly, and the repository is scanned with Aikido. |

## What it does not protect against

We would rather say this than have you find it:

- **The launch token is in the page it protects.** Any program running as you (or a second user on the same computer who can reach
  `127.0.0.1`) can fetch the page and read it, and the token can approve sign-offs. TeamDrop is built for a computer you control.
- **Approving and asking use the same token.** There is no second factor between an agent asking for access and the approval.
- **Agent CLIs that have no sandbox of their own** rely on the sign-off gate alone. Use the sandboxed brain when you can.
- **A model can still be fooled** into asking for the wrong thing. The defence is that you see the exact request, so read it before you approve.
- **DNS in the agents' browser** is checked before Chrome connects, but Chrome resolves the name again itself.
- **The providers** (Gemini, Tavily, Gradium, and any model endpoint you add) receive what you send them.

## Scanning

The repository is scanned with Aikido (code, dependencies and secrets). What it found and what we changed is in
[docs/TECHNOLOGY.md](docs/TECHNOLOGY.md#aikido).

### Findings we reviewed and chose to keep

Aikido's "potential file inclusion via reading file" rule fires whenever a path reaches a file read. We looked at each one. They are
marked as ignored in Aikido with these reasons:

| Where | Why it is safe |
| --- | --- |
| `engine/server/index.mjs` (sending an attachment) | This is the feature where you attach a file from your computer to a chat. You pick the file, it is resolved to its real path, checked against the never-list when it is added and again when it is sent, and only the launch token can add one. |
| `engine/server/index.mjs` (serving the built client) | The request path is cleaned from the root (`/../../x` becomes `/x`) and null bytes are removed. We tried plain, encoded and null-byte traversal against a production build: every attempt got the app page and no other file. |
| `engine/server/parties.mjs` (listing projects) | It reads the JSON files in one company's own `parties` folder. The company id is checked by a strict pattern, and a project id can only be plain characters where it becomes a file name. |
| `engine/server/threads.mjs` (reading a chat) | The same: the company id is checked, and a chat id can only be plain characters where it becomes a file name. Routes do not decode `..%2f`, and a `/` can never be part of an id. |
| `engine/server/art.mjs` (three reads) | The paths come from the app's own art packs, not from a request. |
| `tools/character-row.mjs` | An offline art script run by hand. It writes a log next to its own work folder. |

Also, an old commit has a made-up value in a redaction test that looked like a bearer token. It is not a credential, the current
test builds its value at run time, and history is not rewritten on `main`.
