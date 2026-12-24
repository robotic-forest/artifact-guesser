import jwt from 'jsonwebtoken'
import bcrypt from 'bcryptjs'
import { initDB } from "@/lib/apiUtils/mongodb"
import { getUser } from '@/lib/utils'
import { serverError } from '@/lib/apiUtils/misc'
import { isBlockedStatus, requirePost, withSessionRoute } from '@/lib/apiUtils/session'
import { clientIp, hit, rateLimit } from '@/lib/apiUtils/rateLimit'
import { isStr } from '@/lib/apiUtils/validate'

async function loginRoute(req, res) {
  if (!requirePost(req, res)) return
  if (!rateLimit(req, res, 'login', 30, 15 * 60 * 1000, { form: true })) return
  if (!isStr(req.body?.identifier) || typeof req.body?.password !== 'string' && req.session.user?.role !== 'Admin') {
    return res.status(400).send({ success: false, message: 'Please enter your email/username and password.' })
  }
  const db = await initDB()
  const existingSession = await getUser(req)
  
  try {
    const { identifier, password: formPassword } = req.body
    const escaped = identifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    let user = await db.collection('accounts').findOne({
      $or: [
        { email: { $regex: new RegExp(`^${escaped}$`, 'i') } },
        { username: { $regex: new RegExp(`^${escaped}$`, 'i') } }
      ]
     })
    
    if (!user) {
      return res.send({
        success: false,
        message: 'The email/username or password you entered is incorrect. Please try again.'
      })
    }

    if (!existingSession || existingSession?.role !== 'Admin') {
      if (user && !user.password) {
        res.send({
          success: false,
          message: 'You have not yet set up a password.'
        })
        return
      }

      // Ten tries per account from one address. The cap across all addresses is
      // much higher, so a stranger can't easily lock someone out.
      const window = 15 * 60 * 1000
      if (!hit(`login:${user._id}:${clientIp(req)}`, 10, window) || !hit(`login:${user._id}`, 300, window)) {
        return res.send({ success: false, message: 'Too many attempts. Give it a few minutes and try again.' })
      }

      // If user exists, then check password
      if (!await bcrypt.compare(formPassword, user.password)) {
        res.send({
          success: false,
          message: 'The email/username or password you entered is incorrect. Please try again.'
        })
        return
      }
  
      if (isBlockedStatus(user.status)) {
        res.send({
          success: false,
          message: 'Your account has been deactivated.'
        })
        return
      }
    }
    
    const { password, ...userData } = user
    
    req.session.user = {
      ...userData,
      loggedInAt: Date.now(),
      token: jwt.sign({ _id: userData._id, role: userData.role }, process.env.SECRET),
    }
    
    await req.session.save()
    
    res.send({
      success: true,
      role: userData.role
    })
  } catch(error) { serverError(error, res) }
}

export default withSessionRoute(loginRoute)
