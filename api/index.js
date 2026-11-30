// Vercel entry: every /api/* request (see vercel.json) is handled by server.js.
// The page itself (public/) is served by Vercel as static files.
//
// The rewrite hands this function its own path, so vercel.json passes the original
// one as ?__path=<rest>; rebuild req.url from it before routing.
import { handle, onError } from '../server.js'

export default function handler(req, res) {
  const url = new URL(req.url, 'http://localhost')
  const rest = url.searchParams.get('__path')
  if (rest !== null) {
    url.searchParams.delete('__path')
    const query = url.searchParams.toString()
    req.url = `/api/${rest}${query ? `?${query}` : ''}`
  }
  req.entry = 'api/index.js'
  return handle(req, res).catch((err) => onError(req, res, err))
}
