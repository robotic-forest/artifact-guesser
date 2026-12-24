import crypto from 'crypto'
import { initDB } from '@/lib/apiUtils/mongodb'
import { requirePost, verifyAuth, withSessionRoute } from '@/lib/apiUtils/session'
import { rateLimit } from '@/lib/apiUtils/rateLimit'

// Gives a logged-in player a one-time pass for the multiplayer server, which
// runs on another domain and can't read our session cookie. The server looks
// the token up in the same database, so only its hash is stored.
const LIFETIME_MS = 2 * 60 * 1000

const socketToken = async (req, res) => {
  if (!requirePost(req, res)) return
  const user = verifyAuth(req, res)
  if (!user) return
  if (!rateLimit(req, res, `socket-token:${user._id}`, 60, 60 * 1000)) return

  const token = crypto.randomBytes(32).toString('hex')
  const db = await initDB()
  await db.collection('socketTokens').insertOne({
    _id: crypto.createHash('sha256').update(token).digest('hex'),
    userId: String(user._id),
    expiresAt: new Date(Date.now() + LIFETIME_MS),
  })
  res.setHeader('Cache-Control', 'no-store')
  res.json({ token })
}

export default withSessionRoute(socketToken)
