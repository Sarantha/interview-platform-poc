// Beyond Presence interview POC.
//
//   npm start          -> http://localhost:3000
//   npm run check      -> verify the API key, avatar and questions, then exit
//
// Flow: load 5 questions from Authentz -> point one Beyond Presence agent at them
// (created once, then updated per interview) -> the browser embeds the agent's
// call (https://bey.chat/<agent id>) with a 2-minute timer -> after the call the
// server finds that call's conversation and returns its transcript.

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BeyClient, embedUrl } from './lib/bey.js'
import { loadQuestions } from './lib/questions.js'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
// Vercel's filesystem is read-only except /tmp, and /tmp does not survive between
// requests, so there the agent id comes from BEY_AGENT_ID and the transcript lookup
// gets the interview's agent and start time from the browser.
const DATA = process.env.VERCEL ? '/tmp/.data' : path.join(ROOT, '.data')
const STATE = path.join(DATA, 'state.json')

const PORT = Number(process.env.PORT || 3000)
const MINUTES = Number(process.env.INTERVIEW_MINUTES || 2)
// Stock avatar "Jerome - HR Interviewer"; any id from GET /v1/avatars works.
const AVATAR_ID = process.env.BEY_AVATAR_ID || '6a2c8805-d15d-4b57-b98d-699c05a4d624'
const AGENT_NAME = 'Authentz Interview POC'

const bey = new BeyClient(process.env.BEY_API_KEY)
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a)

// ---- state (agent id, interview history) ------------------------------------
function readState() {
  let s = { agentId: null, interviews: [] }
  try { s = JSON.parse(fs.readFileSync(STATE, 'utf8')) } catch { /* first run */ }
  return { ...s, agentId: s.agentId || process.env.BEY_AGENT_ID || null }
}
function writeState(s) {
  try {
    fs.mkdirSync(DATA, { recursive: true })
    fs.writeFileSync(STATE, JSON.stringify(s, null, 2))
  } catch (err) {
    log(`state not saved: ${err.message}`)
  }
}

// ---- interview script ---------------------------------------------------------
function buildAgent({ questions, candidate }) {
  const name = candidate || 'there'
  const list = questions.map((q, i) => `${i + 1}. ${q.text}`).join('\n')
  const perAnswer = Math.floor((MINUTES * 60 - 20) / questions.length)
  const systemPrompt = `You are a friendly, professional admissions interviewer for Authentz, conducting a short pre-admission interview with a student applicant.

The whole interview lasts ${MINUTES} minutes. Ask these ${questions.length} questions, in this exact order, one at a time:
${list}

Rules:
- Your greeting already asks question 1. After each answer, give at most a few words of acknowledgement (for example "Thank you."), then ask the next question.
- Ask each question as written. If a question mentions "the Country", say "the country you are going to study in".
- Do not ask follow-up questions, give feedback, evaluate, or answer for the applicant.
- Keep every turn short. Each answer has about ${perAnswer} seconds; if the applicant goes well past that, politely thank them and move to the next question.
- If the applicant asks you to repeat, repeat the current question once.
- If the applicant goes off topic or asks you questions, say briefly that you can't help with that in this interview and continue.
- After the answer to question ${questions.length}, thank the applicant, say the interview is complete, and stop asking questions.
- Speak English only.`
  const greeting = `Hi ${name}! Thanks for joining. This is a short ${MINUTES}-minute interview with ${questions.length} questions. Let's begin. ${questions[0].text}`
  return {
    name: AGENT_NAME,
    avatar_id: AVATAR_ID,
    system_prompt: systemPrompt,
    greeting: greeting.slice(0, 1000),
    language: 'en',
    max_session_length_minutes: MINUTES,
  }
}

async function upsertAgent(body) {
  const state = readState()
  if (state.agentId) {
    try {
      await bey.updateAgent(state.agentId, body)
      return state.agentId
    } catch (err) {
      if (!/-> 404/.test(err.message)) throw err
      log('stored agent no longer exists; creating a new one')
    }
  }
  const agent = await bey.createAgent(body)
  writeState({ ...state, agentId: agent.id })
  log(`created agent ${agent.id}`)
  return agent.id
}

// The bey.chat embed doesn't tell us its conversation id, so find the agent's
// conversation that started after the interview did.
async function findConversation(agentId, startedAt) {
  const since = Date.parse(startedAt) - 60_000
  const all = await bey.conversations({ max: 100 })
  const mine = all
    .filter((c) => c.agent_id === agentId)
    .map((c) => ({ c, t: Date.parse(c.status?.started_at ?? '') || 0 }))
    .filter(({ c, t }) => t >= since || (c.status?.type === 'to_start'))
    .sort((a, b) => b.t - a.t)
  return mine[0]?.c ?? null
}

// ---- HTTP ---------------------------------------------------------------------
const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' })
  res.end(type === 'application/json' ? JSON.stringify(body) : body)
}
const readBody = (req) => new Promise((resolve, reject) => {
  let s = ''
  req.on('data', (c) => { s += c; if (s.length > 1e5) req.destroy() })
  req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}) } catch (e) { reject(e) } })
  req.on('error', reject)
})

const STATIC = { '/': 'index.html', '/app.js': 'app.js', '/style.css': 'style.css' }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost')
  // On Vercel the vercel.json rewrite turns /api/<rest> into /api/index?__path=<rest>.
  const rest = url.searchParams.get('__path')
  if (rest !== null) {
    url.searchParams.delete('__path')
    url.pathname = `/api/${rest}`
  }

  if (req.method === 'GET' && STATIC[url.pathname]) {
    const file = path.join(ROOT, 'public', STATIC[url.pathname])
    return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)])
  }

  if (req.method === 'GET' && url.pathname === '/api/setup') {
    const { questions, source } = await loadQuestions()
    let avatar = { id: AVATAR_ID, name: AVATAR_ID }
    try { avatar = await bey.avatar(AVATAR_ID) } catch { /* keep the id */ }
    return send(res, 200, { questions, source, minutes: MINUTES, avatar: { id: avatar.id, name: avatar.name } })
  }

  if (req.method === 'POST' && url.pathname === '/api/interviews') {
    const body = await readBody(req)
    const candidate = String(body.candidate || '').trim().slice(0, 60)
    const { questions, source } = await loadQuestions()
    const agentId = await upsertAgent(buildAgent({ questions, candidate }))
    const interview = {
      id: `iv_${Date.now()}`,
      agentId,
      candidate,
      questions,
      source,
      startedAt: new Date().toISOString(),
    }
    const state = readState()
    writeState({ ...state, agentId, interviews: [interview, ...(state.interviews ?? [])].slice(0, 50) })
    log(`interview ${interview.id} started for "${candidate || 'anonymous'}" (agent ${agentId}, ${questions.length} questions)`)
    return send(res, 201, { ...interview, embedUrl: embedUrl(agentId), minutes: MINUTES })
  }

  const m = url.pathname.match(/^\/api\/interviews\/(iv_\d+)\/transcript$/)
  if (req.method === 'GET' && m) {
    let interview = (readState().interviews ?? []).find((i) => i.id === m[1])
    if (!interview) {
      // Not in this instance's state (always the case on Vercel): use what the browser sent.
      const agentId = url.searchParams.get('agentId') || ''
      const startedAt = url.searchParams.get('startedAt') || ''
      if (!UUID.test(agentId) || Number.isNaN(Date.parse(startedAt))) return send(res, 404, { error: 'unknown interview' })
      interview = { agentId, startedAt }
    }
    const conv = await findConversation(interview.agentId, interview.startedAt)
    if (!conv) return send(res, 200, { status: 'not_found', messages: [] })
    const messages = await bey.messages(conv.id)
    return send(res, 200, {
      conversationId: conv.id,
      status: conv.status?.type ?? 'unknown',
      startedAt: conv.status?.started_at ?? null,
      endedAt: conv.status?.ended_at ?? null,
      messages: Array.isArray(messages) ? messages : (messages?.data ?? []),
    })
  }

  send(res, 404, { error: 'not found', path: url.pathname, query: url.search })
}

// ---- entry --------------------------------------------------------------------
export function onError(req, res, err) {
  log(`ERROR ${req.method} ${req.url}: ${err.message}`)
  if (!res.headersSent) send(res, 502, { error: err.message })
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (!isMain) {
  // Imported by api/index.js (Vercel): no server, no check.
} else if (process.argv.includes('--check')) {
  try {
    await bey.verify()
    console.log('API key       : valid')
    const avatar = await bey.avatar(AVATAR_ID)
    console.log(`Avatar        : ${avatar.name} (${avatar.status})`)
    const { questions, source } = await loadQuestions()
    console.log(`Questions     : ${questions.length} from ${source}`)
    questions.forEach((q, i) => console.log(`  ${i + 1}. ${q.text}`))
    console.log(`Interview     : ${MINUTES} min`)
  } catch (err) {
    console.error(`Check failed: ${err.message}`)
    process.exitCode = 1
  }
} else {
  http.createServer((req, res) => {
    handle(req, res).catch((err) => onError(req, res, err))
  }).listen(PORT, () => log(`Beyond Presence interview POC on http://localhost:${PORT}`))
}

// Also usable as a plain (req, res) handler, should Vercel pick server.js as the entry.
export default function handler(req, res) {
  return handle(req, res).catch((err) => onError(req, res, err))
}
