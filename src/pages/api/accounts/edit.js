import { initDB } from "@/lib/apiUtils/mongodb"
import { requirePost, verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"
import { isStr, pick, toId } from "@/lib/apiUtils/validate"

const OWN_FIELDS = ['firstName', 'lastName', 'email', 'phone']
const ADMIN_FIELDS = [...OWN_FIELDS, 'role', 'status']
const ALLOWED = { role: ['Player', 'Admin'], status: ['Active', 'Banned', 'Deactivated'] }

// Players may edit their own contact details; Admins may also set role and
// status. The form posts the whole account object, so other fields are
// ignored rather than rejected.
async function editAccount(req, res) {
  if (!requirePost(req, res)) return
  const user = verifyAuth(req, res); if (!user) return

  const _id = toId(req.body?._id)
  if (!_id) return res.status(400).send({ success: false, message: 'Invalid account.' })

  const isAdmin = user.role === 'Admin'
  if (!isAdmin && String(user._id) !== _id.toString()) {
    return res.status(403).send({ success: false, message: 'You can only edit your own account.' })
  }

  const data = pick(req.body, isAdmin ? ADMIN_FIELDS : OWN_FIELDS)
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === '') {
      if (key === 'email' || ALLOWED[key]) delete data[key]
      continue
    }
    if (!isStr(value) || (ALLOWED[key] && !ALLOWED[key].includes(value))) {
      return res.status(400).send({ success: false, message: `Invalid ${key}.` })
    }
  }

  const db = await initDB()
  if (data.email) {
    const escaped = data.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const taken = await db.collection('accounts').findOne({ _id: { $ne: _id }, email: { $regex: new RegExp(`^${escaped}$`, 'i') } })
    if (taken) return res.send({ success: false, message: 'Account with that email already exists.' })
  }

  if (Object.keys(data).length) await db.collection('accounts').updateOne({ _id }, { $set: data })
  res.send({ success: true, _id })
}

export default withSessionRoute(editAccount)
