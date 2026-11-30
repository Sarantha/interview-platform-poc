const $ = (id) => document.getElementById(id)
const show = (id) => ['setup', 'interview', 'results'].forEach((s) => { $(s).hidden = s !== id })

let setup = null
let current = null
let timer = null

async function api(path, opts) {
  const res = await fetch(path, opts)
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`)
  return body
}

// ---- 1. setup -----------------------------------------------------------------
async function loadSetup() {
  try {
    setup = await api('/api/setup')
    $('setup-meta').textContent = `${setup.questions.length} questions · ${setup.minutes} minutes · avatar: ${setup.avatar.name}`
    $('question-list').replaceChildren(...setup.questions.map((q) => {
      const li = document.createElement('li')
      li.textContent = q.text
      return li
    }))
    $('source').textContent = `Questions from ${setup.source}`
    $('start').disabled = false
  } catch (err) {
    $('setup-meta').textContent = ''
    showError(`Could not load the interview: ${err.message}`)
  }
}

function showError(msg) {
  $('setup-error').textContent = msg
  $('setup-error').hidden = false
}

$('start').addEventListener('click', async () => {
  $('start').disabled = true
  $('setup-error').hidden = true
  try {
    current = await api('/api/interviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidate: $('candidate').value }),
    })
    startInterview()
  } catch (err) {
    showError(`Could not start the interview: ${err.message}`)
    $('start').disabled = false
  }
})

// ---- 2. interview -----------------------------------------------------------------
function fmt(sec) {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function startInterview() {
  show('interview')
  $('who').textContent = current.candidate || 'Candidate'
  const total = current.minutes * 60
  $('timer').textContent = fmt(total)
  $('timer').className = 'timer'
  $('call').src = current.embedUrl
  // The clock starts when the call page has loaded; the avatar's own session
  // limit (max_session_length_minutes) is the hard stop.
  $('call').onload = () => {
    if (timer) return
    const ends = Date.now() + total * 1000
    timer = setInterval(() => {
      const left = (ends - Date.now()) / 1000
      $('timer').textContent = fmt(left)
      $('timer').className = `timer${left <= 0 ? ' over' : left <= 20 ? ' low' : ''}`
      // A few seconds' grace so the avatar can finish its closing sentence.
      if (left <= -5) finishInterview()
    }, 250)
  }
}

function finishInterview() {
  clearInterval(timer)
  timer = null
  $('call').onload = null
  $('call').src = 'about:blank' // leaving the call page hangs up
  show('results')
  pollTranscript()
}

$('end').addEventListener('click', finishInterview)

// ---- 3. results -----------------------------------------------------------------
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()

// Did the avatar actually ask each question? Matches on the question's first words.
function coverage(questions, messages) {
  const said = norm(messages.filter((m) => m.sender !== 'user').map((m) => m.message).join(' '))
  return questions.map((q) => {
    const words = norm(q.text).split(' ').filter((w) => w.length > 3 && w !== 'country')
    const hits = words.filter((w) => said.includes(w)).length
    return { q, asked: words.length === 0 || hits / words.length >= 0.6 }
  })
}

function render(t) {
  const msgs = t.messages ?? []
  const secs = t.startedAt && t.endedAt ? Math.round((Date.parse(t.endedAt) - Date.parse(t.startedAt)) / 1000) : null
  $('result-meta').textContent = t.status === 'not_found'
    ? 'No conversation found yet. If the call never connected there is no transcript.'
    : `Call ${t.status}${secs !== null ? ` · ${fmt(secs)} long` : ''} · ${msgs.length} messages`
  const cov = coverage(current.questions, msgs)
  $('coverage').replaceChildren(...cov.map(({ q, asked }) => {
    const li = document.createElement('li')
    li.className = asked ? 'yes' : 'no'
    li.textContent = q.text
    return li
  }))
  $('transcript').replaceChildren(...msgs.map((m) => {
    const div = document.createElement('div')
    const ai = m.sender !== 'user'
    div.className = `msg ${ai ? 'ai' : 'user'}`
    const who = document.createElement('div')
    who.className = 'who'
    who.textContent = `${ai ? 'Avatar' : current.candidate || 'Candidate'} · ${new Date(m.sent_at).toLocaleTimeString()}`
    const text = document.createElement('div')
    text.textContent = m.message
    div.append(who, text)
    return div
  }))
}

async function pollTranscript() {
  // The conversation can take a little while to be marked completed after hang-up.
  for (let i = 0; i < 20; i++) {
    try {
      const t = await api(`/api/interviews/${current.id}/transcript?` + new URLSearchParams({ agentId: current.agentId, startedAt: current.startedAt }))
      render(t)
      if (t.status === 'completed') return
    } catch (err) {
      $('result-meta').textContent = `Could not fetch the transcript: ${err.message}`
    }
    await new Promise((r) => setTimeout(r, 3000))
  }
}

$('refresh').addEventListener('click', pollTranscript)
$('again').addEventListener('click', () => {
  current = null
  $('start').disabled = false
  show('setup')
})

loadSetup()
