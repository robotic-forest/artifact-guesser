import { getIronSession } from "iron-session"
import { ObjectId } from "mongodb"
import { initDB } from "./mongodb"

const sessionOptions = {
  cookieName: "monolith_auth",
  password: process.env.SESSION_PASSWORD,
  cookieOptions: {
    secure: process.env.NODE_ENV === "production",
  },
}

export const isBlockedStatus = status => ['banned', 'deactivated'].includes(String(status || '').toLowerCase())

// The cookie lives for two weeks, so its role and status can be stale. Re-read
// them from the account on every request: demotions, bans, deletions and
// password resets take effect immediately.
const refreshUser = async session => {
  const user = session.user
  if (!user) return
  if (!ObjectId.isValid(String(user._id))) {
    session.user = undefined
    return
  }
  const db = await initDB()
  const account = await db.collection('accounts').findOne(
    { _id: new ObjectId(String(user._id)) },
    { projection: { role: 1, status: 1, username: 1, email: 1, currentMode: 1, sessionsValidFrom: 1 } }
  )
  const revoked = account?.sessionsValidFrom && !(user.loggedInAt >= account.sessionsValidFrom)
  if (!account || isBlockedStatus(account.status) || revoked) {
    session.user = undefined
    return
  }
  const { _id, sessionsValidFrom, ...fresh } = account
  session.user = { ...user, ...fresh }
}

// What goes in the cookie. iron-session only accepts plain JSON values, and
// accounts contain dates and ObjectIds.
export const toSessionUser = (account, token) =>
  JSON.parse(JSON.stringify({ ...account, password: undefined, loggedInAt: Date.now(), token }))

export function withSessionRoute(handler) {
  return async function sessionRoute(req, res) {
    req.session = await getIronSession(req, res, sessionOptions)
    await refreshUser(req.session)
    return handler(req, res)
  }
}

export function withSessionSsr(handler) {
  return async function sessionSsr(context) {
    context.req.session = await getIronSession(context.req, context.res, sessionOptions)
    await refreshUser(context.req.session)
    return handler(context)
  }
}

export const verifyAuth = (req, res, roles) => {
  if (!req.session.user) {
    if (res) res.status(401).send({ error: 'Unauthorised' })
    return false
  }

  if (roles) {
    if (!roles.includes(req.session.user.role)) {
      if (res) res.status(403).send({ error: 'Forbidden' })
      return false
    }
  }

  return req.session.user
}

export const requirePost = (req, res) => {
  if (req.method === 'POST') return true
  res.status(405).json({ error: 'Method not allowed' })
  return false
}
