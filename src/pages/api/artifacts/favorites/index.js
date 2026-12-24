import { initDB } from "@/lib/apiUtils/mongodb"
import { verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"
import { cleanMDB } from "@/lib/apiUtils/misc"
import { buildCustomCriteria } from "@/lib/apiUtils/paginationAggregation"
import { parseSafeQuery, withSafeQuery } from "@/lib/apiUtils/safeQuery"
import { toId } from "@/lib/apiUtils/validate"
import { buildArtifactCriteria } from ".."

const favorites = async (req, res) => {
  const user = verifyAuth(req, res); if (!user) return
  const db = await initDB()

  const dbFavorites = await db.collection('favorites').find({ userId: user._id }).toArray()

  const { criteria: filter, page, perPage, sort } = parseSafeQuery(req.query)
  const criteria = {
    ...buildCustomCriteria(filter, buildArtifactCriteria),
    _id: { $in: dbFavorites.map(f => toId(f.artifactId)).filter(Boolean) },
  }

  const dbArtifacts = await db
    .collection('artifacts')
    .find(criteria)
    .collation({ locale: "en" }) // sort case insensitive
    .sort(sort)
    .skip((page - 1) * perPage) // pagination
    .limit(perPage)
    .toArray()

  res.send({
    data: cleanMDB(dbArtifacts),
    total: await db.collection('artifacts').countDocuments(criteria)
  })
}

export default withSessionRoute(withSafeQuery(favorites))