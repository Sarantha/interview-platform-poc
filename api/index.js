// Vercel entry for /api/* (see vercel.json); server.js does the routing, including
// undoing the rewrite. Vercel may also use server.js's default export directly.
import { handle, onError } from '../server.js'

export default function handler(req, res) {
  return handle(req, res).catch((err) => onError(req, res, err))
}
