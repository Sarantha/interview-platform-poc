// Interview questions from the Authentz platform.
//
// Same source the live interview uses (Flask getQuestions): the question set of an
// interview -> set_question_mapping -> questions, ordered by the summary point's
// sequence. Only 'speaking' questions (no reading/writing/document-scan tasks),
// first 5. The DB session is READ ONLY; nothing is written.
//
// Without DB settings (or if the DB is unreachable) it falls back to
// questions.json so the POC still runs.

import fs from 'node:fs'
import pg from 'pg'

const LIMIT = 5

function fallback(reason) {
  const file = new URL('../questions.json', import.meta.url)
  const list = JSON.parse(fs.readFileSync(file, 'utf8'))
  return { questions: list.slice(0, LIMIT), source: `questions.json (${reason})` }
}

export async function loadQuestions(env = process.env) {
  if (!env.AUTHENTZ_DB_HOST) return fallback('AUTHENTZ_DB_HOST not set')
  const client = new pg.Client({
    host: env.AUTHENTZ_DB_HOST,
    port: Number(env.AUTHENTZ_DB_PORT || 5432),
    user: env.AUTHENTZ_DB_USER,
    password: env.AUTHENTZ_DB_PASSWORD,
    database: env.AUTHENTZ_DB_NAME || 'authentz',
    ssl: env.AUTHENTZ_DB_SSL === 'false' ? false : { rejectUnauthorized: false },
    options: '-c default_transaction_read_only=on',
    connectionTimeoutMillis: 10_000,
  })
  try {
    await client.connect()
    const interviewId = env.AUTHENTZ_INTERVIEW_ID ? Number(env.AUTHENTZ_INTERVIEW_ID) : null
    const customerId = Number(env.AUTHENTZ_CUSTOMER_ID || 92)
    const { rows: [iv] } = interviewId
      ? await client.query('SELECT id, customer_id, question_set FROM interviews WHERE id = $1', [interviewId])
      : await client.query(
        'SELECT id, customer_id, question_set FROM interviews WHERE customer_id = $1 AND question_set IS NOT NULL ORDER BY id DESC LIMIT 1',
        [customerId])
    if (!iv?.question_set) return fallback(interviewId ? `interview ${interviewId} has no question set` : `no interview with a question set for customer ${customerId}`)
    const { rows } = await client.query(
      `SELECT q.id, q.text, isp.name AS topic
         FROM questions q
         JOIN set_question_mapping qsm ON q.id = qsm.question_id
         LEFT JOIN interview_summary_points isp ON isp.id = qsm.interview_summary_points_id
        WHERE qsm.set_id = $1 AND isp.customer_id = $2
          AND COALESCE(q.question_type, 'speaking') = 'speaking'
          AND COALESCE(q.is_document_scan, false) = false
          AND COALESCE(TRIM(q.text), '') <> ''
        ORDER BY isp.sequence, qsm.id
        LIMIT ${LIMIT}`,
      [iv.question_set, iv.customer_id])
    if (rows.length === 0) return fallback(`question set ${iv.question_set} has no speaking questions`)
    return {
      questions: rows.map((r) => ({ id: r.id, text: r.text.trim(), topic: r.topic ?? '' })),
      source: `Authentz dev DB · customer ${iv.customer_id} · interview ${iv.id} · question set ${iv.question_set}`,
    }
  } catch (err) {
    return fallback(`DB unavailable: ${err.code || err.message}`)
  } finally {
    await client.end().catch(() => {})
  }
}
