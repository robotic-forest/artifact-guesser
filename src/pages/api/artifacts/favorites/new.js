import { initDB } from "@/lib/apiUtils/mongodb"
import { toId } from "@/lib/apiUtils/validate"
import { requirePost, verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"

const newFavorite = async (req, res) => {
  const user = verifyAuth(req, res); if (!user) return
  if (!requirePost(req, res)) return
  const db = await initDB()
  const id = req.body?.id
  if (!toId(id)) return res.status(400).send({ success: false })

  // Upsert, so a double click doesn't save it twice
  await db.collection('favorites').updateOne(
    { artifactId: id, userId: user._id },
    { $setOnInsert: { createdAt: new Date() } },
    { upsert: true }
  )

  res.send({ success: true })
}

export default withSessionRoute(newFavorite)