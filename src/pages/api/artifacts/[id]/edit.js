import { initDB } from "@/lib/apiUtils/mongodb"
import { requirePost, verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"
import { pick, toId } from "@/lib/apiUtils/validate"

// Moderation flags only. Corpus content belongs to the ag-data pipeline.
const FIELDS = ['problematic', 'problem', 'isHighlight', 'quality_score']

const editArtifact = async (req, res) => {
  if (!requirePost(req, res)) return
  if (!verifyAuth(req, res, ['Admin'])) return

  const _id = toId(req.query.id)
  const data = pick(req.body, FIELDS)
  if (!_id || !Object.keys(data).length || Object.values(data).some(v => v !== null && typeof v === 'object')) {
    return res.status(400).send({ success: false, message: 'Nothing valid to update.' })
  }

  const db = await initDB()
  await db.collection('artifacts').updateOne({ _id }, { $set: data })
  res.send({ success: true })
}

export default withSessionRoute(editArtifact)
