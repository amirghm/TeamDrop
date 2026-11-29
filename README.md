# TeamDrop

**Drop a link. Get your team.**

Paste your company's website. TeamDrop reads it, understands what you make and who you make it for, and hires a team of
real AI agents that fit the business: a store gets marketing and support, a developer tool gets an engineer and a docs
writer. The team moves into an office in your brand's colors and starts working. You are the CEO: you set the
direction, start projects and sign off on anything risky.

## Who it is for

Solo founders and small teams who launch with one person and need a whole team on day one.

## How it works

1. **Drop a link.** TeamDrop reads the site: what the company does, its slogan, its mission, its colors and its voice.
2. **Meet your team.** Teammates with names, roles and personalities that fit the company, each with a desk in the office.
3. **Start a project.** Give a group of teammates a goal. They talk in one room, hand work to each other with `@mentions`
   and walk over to whoever they need.
4. **Sign off.** Teammates ask before they use a folder, run a command or open a site. Risky actions, like publishing or
   emailing customers, need your sign-off.

Everything runs on your computer. Your files stay real files.

## Run it

```bash
npm install
npm run dev
```

Copy `.env.example` to `.env` and add your keys first.

## Built with

| | |
| --- | --- |
| **Google DeepMind** | Gemini reads the brand's site and designs the team; Decision 1 routes what you say; Antigravity is the default brain for teammates (Neon for the CTO and the secretary, Hydrogen for the rest). |
| **Tavily** | Maps and reads the brand's website, looks at the market, and gives teammates web search and research. |
| **Gradium** | A voice for every teammate, and speech-to-text for you: talk to the team, or hold Space to talk. |

Words used in the app: [docs/GLOSSARY.md](docs/GLOSSARY.md).

## License

MIT
