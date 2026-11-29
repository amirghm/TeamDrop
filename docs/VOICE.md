# Talking with the team out loud

Everything runs on Gradium; the API key stays on the server (`GRADIUM_API_KEY` in `.env`).

- **Voices.** Every teammate (and the assistant) has a `gender` and one `voice` ({ id, name, language }) from Gradium's catalog, different from
  everybody else's. A drop asks Gemini for each first name's gender and the company language (`en fr de es pt`), picks avatars of that
  gender (`gender` in `packs/core/default-art.yaml`), then picks the voices (`engine/server/voices.mjs`, from `engine/server/voice-catalog.json`,
  made by `node tools/voices-snapshot.mjs`). Companies made before this get theirs the first time they open, from the first names.
- **Intro.** The drop also writes a two-sentence `intro` for each teammate; after a drop the assistant welcomes you and each teammate says theirs.
- **The loop** (`engine/client/src/voice.ts`): the microphone streams to Gradium speech-to-text; when you stop speaking the text is sent;
  the answer is read out by the teammate's voice. The browser opens the speech sockets itself with a single-use token from
  `GET /api/voice/token`.
- **The mediator** (`engine/server/mediator.mjs`, `POST /api/companies/:id/voice/say`): every spoken sentence goes through it. Rules answer
  first (a name, "everyone", goodbye, a move: a few ms); the rest goes to `GEMINI_ROUTER_MODEL` in `.env`: **Gemini Decision 1**
  (`gemini-decision-1`, the Decisions API: typed questions in, probabilities out, no text; about 0.26 s, 22 of 24 on our routing set) or any
  generateContent model (`gemini-3.1-flash-lite` about 0.56 s and leaned to "person"; `gemini-3.8-flash` about 4.7 s; `gemini-4-hydrogen` 1.7 to 5 s). The same model picks who answers the team. It decides:
  **a person** (their answer goes into a NEW chat "Voice chat · time" in their conversations; follow-ups stay with them; goodbye, turning to the
  team, or 2.5 minutes of quiet resets it), **the team** (the all-hands room; the right teammate answers; nobody gathers anywhere), or **a move**
  ("come to me", "go to the meeting room", "go to the sofa", "back to your desks": only then does the team move, and the assistant says so).
- **All hands.** The big microphone button. `POST /api/companies/:id/allhands/say` routes what you said (a name you say wins, "everyone" means
  up to three, else a quick Gemini call picks the teammate whose job fits) into the permanent "All hands" project room, so everything said
  out loud is in that room's chat. `GET /api/companies/:id/allhands` makes/returns the room.
- **Calls.** The phone button in a teammate's panel starts the same loop with the first sentence pinned to them. Every open panel shows what is being said and a Hang up button at its end.
- **Voice turns** tell the teammate (`VOICE_RULES` in `agents/runner.mjs`) to answer in one to three short spoken sentences; talking over a
  teammate cuts them off.
- **Credits.** 1 credit per spoken character, 2 per second of listening.
- **Streaming.** A voice reply skips the teammate's own (slow) harness: a small fast model (`VOICE_MODEL`, default `gemini-3.1-flash-lite`, first word in about
  0.5 s) writes it with the same company brief, role, objectives, memory and chat history, and streams it. The browser opens the speech socket as soon as
  it knows who answers and speaks each sentence the moment it is complete, so the first sound comes well under two seconds after you stop talking.
  Work that needs tools is done in a normal chat, not out loud.
