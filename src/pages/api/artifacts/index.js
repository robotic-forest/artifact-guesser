import { initDB } from "@/lib/apiUtils/mongodb"
import { paginationAggregation } from "@/lib/apiUtils/paginationAggregation"
import { withSafeQuery, BadQuery } from "@/lib/apiUtils/safeQuery"
import { rateLimit } from "@/lib/apiUtils/rateLimit"
import { toId } from "@/lib/apiUtils/validate"

const artifacts = async (req, res) => {
  if (!rateLimit(req, res, 'artifacts', 120, 60 * 1000)) return
  const db = await initDB()
  const data = await paginationAggregation({
    db, collection: 'artifacts', query: req.query,
    buildCriteria: buildArtifactCriteria
  })
  res.send(data)
}

export const buildArtifactCriteria = {
  // Time stuff!
  'startDateAfter': item => ({ 'time.start': { $gte: Number(item) } }),
  'startDateBefore': item => ({ 'time.start': { $lte: Number(item) } }),
  'endDateAfter': item => ({ 'time.end': { $gte: Number(item) } }),
  'endDateBefore': item => ({ 'time.end': { $lte: Number(item) } }),
   // Exclude self from relatedArtifacts in Artifact View
  'excludeId': item => {
    const id = toId(item)
    if (!id) throw new BadQuery('Bad excludeId')
    return { '_id': { $ne: id } }
  },
}

export default withSafeQuery(artifacts)