import { createHash } from 'crypto'
import bcrypt from 'bcryptjs'
import { initDB } from '@/lib/apiUtils/mongodb'
import { rateLimit } from '@/lib/apiUtils/rateLimit'
import { requirePost } from '@/lib/apiUtils/session'
import { isStr, toId } from '@/lib/apiUtils/validate'

export default async function setNewPasswordRoute(req, res) {
  if (!requirePost(req, res)) return
  if (!rateLimit(req, res, 'new-password', 20, 60 * 60 * 1000, { form: true })) return

  const { id, token, newPassword } = req.body || {}
  const userId = toId(id)
  if (!isStr(newPassword) || newPassword.length < 8) {
    return res.send({ success: false, message: 'Password must have at least 8 characters' })
  }

  const db = await initDB()
  const tokens = db.collection('passwordResetTokens')
  const used = userId && isStr(token) && await tokens.deleteOne({
    _id: createHash('sha256').update(token).digest('hex'),
    userId,
    expiresAt: { $gt: new Date() },
  })
  if (!used?.deletedCount) {
    return res.send({ success: false, message: 'Invalid or expired link. Try resetting the password again.' })
  }

  await db.collection('accounts').updateOne({ _id: userId }, { $set: {
    password: await bcrypt.hash(newPassword, 10),
    sessionsValidFrom: Date.now(), // signs out every existing session
  } })
  await tokens.deleteMany({ userId })

  res.send({ success: true })
}
