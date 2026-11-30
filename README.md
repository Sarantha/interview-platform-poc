# beyond-presence-poc

Experiment: run the Authentz pre-admission interview with a **Beyond Presence** avatar instead of Anam.
A 2-minute interview, 5 questions from the Authentz platform, transcript shown at the end.

## Run

```powershell
cd D:\Authentz\fe\beyond-presence-poc
copy .env.example .env     # first time only, then put your BEY_API_KEY in .env
npm install                # first time only
npm run check              # key, avatar and questions OK?
npm start                  # open http://localhost:3000
```

Use Chrome or Edge, allow the microphone and camera, and wear headphones.

## How it works

1. **Questions:** the first 5 *speaking* questions of the latest interview's question set for
   `AUTHENTZ_CUSTOMER_ID` (or `AUTHENTZ_INTERVIEW_ID`), read from the Authentz dev DB in a
   read-only session, using the same query as Flask `getQuestions`. Without DB settings it
   uses `questions.json` (the same 5 questions, copied from customer 92's question set).
2. **Agent:** on *Start interview* the server creates one Beyond Presence agent (first time),
   then updates it for each interview: avatar, interviewer instructions with the 5 questions,
   a greeting that names the candidate and asks question 1, and
   `max_session_length_minutes: 2`. Its id is kept in `.data/state.json`.
3. **Call:** the page embeds the agent's call (`https://bey.chat/<agent id>`) and shows a
   2-minute timer. At 0:00 (or *End interview*) it hangs up.
4. **Transcript:** the server finds that call's conversation
   (`GET /v1/conversations`, matched by agent id and start time) and returns
   `GET /v1/conversations/{id}/messages`. The page shows the transcript and ticks each
   question the avatar actually asked.

The API key never reaches the browser.

## How this differs from the Anam integration

| | Authentz today (Anam) | This POC (Beyond Presence) |
| --- | --- | --- |
| Who drives the conversation | Authentz frontend: Anam is in client mode (`CUSTOMER_CLIENT_V1`) and only speaks text sent to it | Beyond Presence's managed agent (an LLM), following instructions with the 5 questions |
| Speech-to-text | Authentz (Deepgram / ElevenLabs Scribe) | Beyond Presence |
| Exact wording | Guaranteed | Usually as written; the LLM may rephrase slightly |
| Integration effort | Custom UI + token endpoint | One agent + an iframe |

To get Anam-style exact control (Authentz decides every word), Beyond Presence offers
**speech-to-video** sessions on LiveKit (`POST /v1/sessions`, or the `@livekit/agents-plugin-bey`
plugin) where your own app supplies the voice audio. That is a bigger build; this POC tests
avatar quality, latency and question handling first.

## Limits (Beyond Presence plan)

- Free plan: 1 call at a time, each call at most 3 minutes, 40 minutes total.
  A second simultaneous interview gets HTTP 429.
- The custom-UI LiveKit room API (`POST /v1/livekit-rooms`) needs the Growth plan;
  this POC uses the iframe embed, which works on every plan.

## Files

| File | Purpose |
| --- | --- |
| `server.js` | HTTP server and API (`/api/setup`, `/api/interviews`, `/api/interviews/:id/transcript`) |
| `lib/bey.js` | Beyond Presence REST client |
| `lib/questions.js` | Loads the 5 questions (DB or `questions.json`) |
| `public/` | The interview page |
| `.env` | API key and settings (gitignored) |
