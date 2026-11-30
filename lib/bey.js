// Minimal Beyond Presence REST client (https://docs.bey.dev, base https://api.bey.dev).
// Auth: x-api-key header. The key stays on the server; the browser only ever
// sees the agent id and the bey.chat embed URL.

const BASE = 'https://api.bey.dev'

export class BeyClient {
  constructor(apiKey) {
    if (!apiKey) throw new Error('BEY_API_KEY is not set (put it in .env)')
    this.apiKey = apiKey
  }

  async #call(method, path, body) {
    const res = await fetch(BASE + path, {
      method,
      headers: { 'x-api-key': this.apiKey, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let json
    try { json = text ? JSON.parse(text) : undefined } catch { json = undefined }
    if (!res.ok) {
      const detail = typeof json?.detail === 'string' ? json.detail : JSON.stringify(json?.detail ?? text).slice(0, 400)
      const hint = {
        401: 'the API key was refused',
        402: 'usage limit reached or the plan does not include this feature',
        429: 'concurrent session limit reached (the Free plan allows 1 call at a time)',
      }[res.status]
      throw new Error(`Beyond Presence ${method} ${path} -> ${res.status}${hint ? ` (${hint})` : ''}: ${detail}`)
    }
    return json
  }

  async verify() { await this.#call('GET', '/v1/auth/verify') }
  avatar(id) { return this.#call('GET', `/v1/avatars/${encodeURIComponent(id)}`) }
  getAgent(id) { return this.#call('GET', `/v1/agents/${encodeURIComponent(id)}`) }
  createAgent(body) { return this.#call('POST', '/v1/agents', body) }
  updateAgent(id, body) { return this.#call('PATCH', `/v1/agents/${encodeURIComponent(id)}`, body) }
  conversation(id) { return this.#call('GET', `/v1/conversations/${encodeURIComponent(id)}`) }
  messages(id) { return this.#call('GET', `/v1/conversations/${encodeURIComponent(id)}/messages`) }

  /** Newest conversations first; walks pages until `stop(conv)` says enough. */
  async conversations({ max = 50, stop } = {}) {
    const out = []
    let cursor
    while (out.length < max) {
      const qs = new URLSearchParams({ limit: '50', ...(cursor ? { cursor } : {}) })
      const page = await this.#call('GET', `/v1/conversations?${qs}`)
      for (const c of page?.data ?? []) {
        out.push(c)
        if (stop?.(c)) return out
      }
      if (!page?.has_more || !page.next_cursor) break
      cursor = page.next_cursor
    }
    return out
  }
}

export const embedUrl = (agentId) => `https://bey.chat/${agentId}`
