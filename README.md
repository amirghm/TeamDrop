<p align="center">
  <img src="docs/img/logo.png" width="128" alt="TeamDrop: a little leather briefcase with a teal drop on it">
</p>

<h1 align="center">TeamDrop</h1>

<p align="center"><b>Drop a link. Get your team.</b></p>

<p align="center">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-e8b04a?style=flat-square">
  <img alt="Node 20 or newer" src="https://img.shields.io/badge/node-%E2%89%A520-3fb5a8?style=flat-square">
  <img alt="Built with Gemini and Antigravity" src="https://img.shields.io/badge/built%20with-Gemini%20%C2%B7%20Antigravity-4285f4?style=flat-square">
  <img alt="Local first" src="https://img.shields.io/badge/runs-on%20your%20computer-1f2933?style=flat-square">
</p>

<p align="center">
  <img src="docs/img/office.jpg" alt="The Stripe office in TeamDrop: a pixel-art room in Stripe's purple with a reception desk, a meeting room, a lounge with a sleeping cat, and teammates at their desks" width="900">
</p>

Paste the address of a company's website. TeamDrop reads it, works out what the company does and who it is for, and hires a team of
real AI agents that fit: a shop gets support and marketing, a developer tool gets an engineer and a docs writer. They move into an
office painted in the brand's own colors, and you walk in as the CEO.

Then you do the thing that is still strange with AI agents: you talk to them like people. Walk over to a desk. Say a name out loud.
Call the whole team into the meeting room. They answer in their own voices, and when they need a folder or a website they ask you first.

## Why an office

Most agent tools give you a list of chats. After an hour you have ten tabs, three agents waiting on you, one that finished and one
that quietly got stuck, and you are scrolling to find out which is which.

A person doesn't work like that. If you want Maya, you look up and she is at her desk. If she is busy you see it. If someone needs
you, they walk over. TeamDrop puts the agents somewhere you can see them, so that "where is that agent and what is it doing?"
has an answer you get at a glance, not by searching.

<p align="center">
  <img src="docs/img/allhands.jpg" alt="The All hands chat beside the office: Amir asks for a stand-up and the CTO answers, says what he cannot see yet, and hands over to the CMO" width="900">
</p>

## What you can do

**Drop a link and get a company.** The site is opened and read, its colors and logo are found, its pages are mapped and the key ones
read, and the market around it is looked at. Gemini turns all of that into a profile, a business brief and a team of people with
names, jobs, personalities and missions of their own. About a minute, start to finish.

**Walk around your office.** It is a small pixel-art office in your brand's colors: reception, a meeting room, a lounge, a desk for
each teammate, and a secretary who waits for you at the door. Walk with WASD or click anywhere. Open a teammate to talk or call them.

<p align="center">
  <img src="docs/img/landing.png" alt="The TeamDrop start screen, with the companies already created and a Drop a link button" width="420">
  &nbsp;&nbsp;
  <img src="docs/img/build.png" alt="The build screen: the site is opened and mapped, the market is looked at, and the team is being designed" width="420">
</p>

**Talk out loud.** Hold Space and speak, then let go. Your words go to the right place: if you are standing next to someone it is for
them, if you are far from everyone it is for the whole team, and a name you say always wins. Teammates answer in their own voices,
and you can interrupt them by pressing Space again.

<p align="center">
  <img src="docs/img/voice.png" alt="Holding Space in the office: the dock at the bottom right says All hands, Listening, with a mute button and a stop button" width="640">
</p>

**Move the team.** Say "come here" and they walk over. Say "let's meet in the meeting room" and they go. Say "take a break" and they
head to the sofa and sit facing the room. Say "back to your desks" and the office goes back to work.

**Run projects.** A project is a group of teammates with one goal and one shared chat. They hand work to each other with `@mentions`,
and a teammate only answers when someone asks them, so a room never turns into a pile of agents talking over each other.

**Get honest answers.** Every teammate is told, in plain words, that this is real work and not role play. If they have no data, no
file or no access, they say so and tell you what they need. They don't make things up to sound useful.

**Stay in control.** A new teammate has an empty desk and can only talk. A folder, a command or a website is a sign-off: you see who is
asking, for exactly what, and why. You can revoke it later. Everything the engine runs is checked and logged.

**Let them remember.** Teammates keep notes between chats and a summary of each conversation. You can read, edit and delete all of
it.

**Bring your own brain.** Each teammate can think with a different model: Antigravity, Claude Code, Codex, OpenCode, or any
OpenAI-compatible endpoint, including your own Ollama. Pick faster models for quick helpers and a deeper one for the CTO.

## Who it is for

- **A solo founder on launch day** who needs marketing, support and an engineer in the room before lunch.
- **A small shop** that wants someone to draft replies to customers, read the numbers and plan the week.
- **A creator** who needs a researcher, a writer and an editor who all know the channel's voice.
- **A developer tool** that wants someone to look after docs, onboarding and support questions.
- **Anyone curious** about what a team of agents feels like when it has a place to live.

## Where this is going

Today, working with agents means typing into a box and reading a wall of text. We think that is an early stage, the same way
command lines were for computers. The next harnesses will feel more like working beside someone: you see who is available, you ask out
loud, they answer in a voice, they come to you when they need you, and they tell you plainly when they are stuck.

TeamDrop is our small bet on that. The office, the voices and the walking are not decoration. They are how you keep track of a team
without a dashboard, and they make it easy to notice when something is wrong. The harness underneath stays serious (sign-offs, logs,
real tools), and the surface on top gets friendlier.

## Built with

TeamDrop was built for the hackathon (Wildcard, and Best Use of Gemini). Part of its development was done by **Antigravity**,
provided by Google DeepMind.

| | What it does in TeamDrop |
| --- | --- |
| **Google DeepMind** | **Gemini** reads the brand's site (text and pictures) and designs the team. **Gemini Decision 1** routes what you say in about a quarter of a second. **Antigravity** is the default brain for teammates, on its Hydrogen and Neon models. |
| **Tavily** | Maps and reads the brand's website, looks at the market, and gives teammates web search and cited research. |
| **Gradium** | A voice for every teammate, and speech-to-text for you. |
| **Aikido** | Scans the repository for vulnerable code, dependencies and leaked secrets. Its first report led to real fixes, listed in the technology page. |

The full story, with the numbers we measured, is in [docs/TECHNOLOGY.md](docs/TECHNOLOGY.md).

## Run it

You need Node 20 or newer.

```bash
git clone https://github.com/amirghm/TeamDrop.git
cd TeamDrop
npm install
cp .env.example .env     # add your Gemini, Tavily and Gradium keys
npm run dev
```

Everything runs on your computer. Companies are plain folders (by default `../teamdrop-data`, or wherever `TEAMDROP_HOME` points), so
your files stay real files. If Antigravity, Claude Code or Codex are installed, TeamDrop finds them on its own.

## More

- [The technology behind TeamDrop](docs/TECHNOLOGY.md)
- [Security: what protects you and what does not](SECURITY.md)
- [Drop a link: the API](docs/DROP.md)
- [Talking with the team out loud](docs/VOICE.md)
- [Words used in the app](docs/GLOSSARY.md)

## License

MIT
