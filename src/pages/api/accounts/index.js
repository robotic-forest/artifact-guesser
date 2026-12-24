import { initDB } from "@/lib/apiUtils/mongodb"
import { paginationAggregation } from "@/lib/apiUtils/paginationAggregation";
import { withSafeQuery } from "@/lib/apiUtils/safeQuery"
import { verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"

async function accounts(req, res) {
  if (!verifyAuth(req, res, ['Admin'])) return
  const db = await initDB()

  const result = await paginationAggregation({ db, collection: 'accounts', query: req.query })
  res.send({ ...result, data: result.data?.map(({ password, ...account }) => account) })
}

export default withSessionRoute(withSafeQuery(accounts))
