import { initDB } from "@/lib/apiUtils/mongodb"
import { requirePost, verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"
import { toId } from "@/lib/apiUtils/validate"

async function deleteAccount(req, res) {
  if (!requirePost(req, res)) return
  if (!verifyAuth(req, res, ['Admin'])) return

  const _id = toId(req.body?._id)
  if (!_id) return res.status(400).send({ success: false, message: 'Invalid account.' })

  const db = await initDB()
  const userId = _id.toString()
  await db.collection('games').deleteMany({ userId })
  await db.collection('favorites').deleteMany({ userId: { $in: [userId, _id] } })
  await db.collection('accounts').deleteOne({ _id })

  res.send({ success: true })
}

export default withSessionRoute(deleteAccount)
