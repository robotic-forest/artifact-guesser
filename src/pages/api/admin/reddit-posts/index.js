import { initDB } from '@/lib/apiUtils/mongodb'
import { fetchRedditPosts } from '@/lib/apiUtils/reddit'
import { verifyAuth, withSessionRoute } from '@/lib/apiUtils/session'

const REFRESH_TTL_MS = 60 * 1000

const handler = async (req, res) => {
  const user = verifyAuth(req, res, ['Admin'])
  if (!user) return

  const db = await initDB()
  const posts = await db.collection('redditPosts')
    .find({})
    .sort({ postedAt: -1 })
    .limit(100)
    .toArray()

  const now = Date.now()
  const stale = posts.filter(p => !p.lastFetched || (now - new Date(p.lastFetched).getTime()) > REFRESH_TTL_MS)

  if (stale.length) {
    try {
      const fresh = await fetchRedditPosts(stale.map(p => p.redditId))
      await Promise.all(stale.map(async p => {
        const post = fresh.get(p.redditId)
        if (!post) return console.error(`refresh ${p.redditId} failed: not found`)
        Object.assign(p, { ...post, lastFetched: new Date() })
        await db.collection('redditPosts').updateOne(
          { redditId: p.redditId },
          { $set: { ...post, lastFetched: p.lastFetched } }
        )
      }))
    } catch (e) {
      console.error('reddit client error:', e.message)
    }
  }

  res.send({ success: true, posts })
}

export default withSessionRoute(handler)
