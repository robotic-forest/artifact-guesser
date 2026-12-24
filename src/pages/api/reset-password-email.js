import { createHash, randomBytes } from 'crypto'
import { initDB } from '@/lib/apiUtils/mongodb'
import { sendEmail } from '@/lib/apiUtils/email'
import { rateLimit, hit } from '@/lib/apiUtils/rateLimit'
import { requirePost } from '@/lib/apiUtils/session'
import { isStr } from '@/lib/apiUtils/validate'

const HOUR = 60 * 60 * 1000
let indexed

export default async function resetPasswordEmailRoute(req, res) {
  if (!requirePost(req, res)) return
  if (!rateLimit(req, res, 'reset', 10, HOUR, { form: true })) return

  const email = req.body?.email
  if (!isStr(email)) return res.status(400).send({ success: false, message: 'Please enter your email.' })

  const db = await initDB()
  const escaped = email.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const user = await db.collection('accounts').findOne({ email: { $regex: new RegExp(`^${escaped}$`, 'i') } })

  if (!user) {
    return res.send({ success: false, message: 'The email you entered does not exist in this system.' })
  }

  // Cap emails per account too, so nobody can be spammed from many IPs.
  if (hit(`reset-account:${user._id}`, 4, HOUR)) {
    const tokens = db.collection('passwordResetTokens')
    indexed ??= tokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => { indexed = undefined })

    const token = randomBytes(32).toString('hex')
    await tokens.insertOne({
      _id: createHash('sha256').update(token).digest('hex'),
      userId: user._id,
      expiresAt: new Date(Date.now() + HOUR),
    })
    const url = `${process.env.DOMAIN}/auth?user=${user._id}&token=${token}`

    sendEmail({
      email: user.email,
      subject: 'Set new password',
      noBcc: true,
      html: `Click the link to set a new password, or copy and paste it into your browser:

<a href='${url}'>${url}</a>

This link works once and expires in an hour.

If you did not click 'Forgot password?', then ignore this message.

The Artifact Guesser System`
    }).catch(err => console.error('[reset-password] email failed:', err?.message))
  }

  res.send({ success: true })
}
