// Vercel entry: every /api/* request (see vercel.json) is handled by server.js.
// The page itself (public/) is served by Vercel as static files.
import { handle, onError } from '../server.js'

export default function handler(req, res) {
  return handle(req, res).catch((err) => onError(req, res, err))
}
