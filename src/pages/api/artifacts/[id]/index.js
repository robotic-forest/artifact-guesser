import { initDB } from "@/lib/apiUtils/mongodb"
import { toId } from "@/lib/apiUtils/validate"

const artifact = async (req, res) => {
  if (req.query.id === 'undefined') return res.send()
  const _id = toId(req.query.id)
  if (!_id) return res.status(404).send({ error: 'Not found' })
  const db = await initDB()
  const artifact = await db.collection('artifacts').findOne({ _id })
  res.send(artifact)
}

export default artifact
