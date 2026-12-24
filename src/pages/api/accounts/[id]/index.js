import { cleanMDB } from "@/lib/apiUtils/misc"
import { initDB } from "@/lib/apiUtils/mongodb"
import { verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"
import { pick, toId } from "@/lib/apiUtils/validate"

const PUBLIC_FIELDS = ['_id', 'username', 'createdAt', 'status', 'role']

async function account(req, res) {
  const user = verifyAuth(req, res)
  if (!user) return

  const _id = toId(req.query.id)
  if (!_id) return res.send()

  const db = await initDB()
  const account = await db.collection('accounts').findOne({ _id }, { projection: { password: 0, sessionsValidFrom: 0 } })
  if (!account) return res.send()

  const full = user.role === 'Admin' || String(user._id) === _id.toString()
  res.send(cleanMDB(full ? account : pick(account, PUBLIC_FIELDS)))
}

export default withSessionRoute(account)
