import { initDB } from "@/lib/apiUtils/mongodb"
import { withSessionRoute } from "@/lib/apiUtils/session"
import { clientIp, hit } from "@/lib/apiUtils/rateLimit"
import { detectBot } from "@/lib/apiUtils/botDetection"

/**
 * POST /api/analytics/event
 *
 * Records an analytics event. Accepts both authenticated and anonymous events.
 *
 * Body: {
 *   type: string (required) — event type
 *   path: string — current page path
 *   referrer: string — document.referrer
 *   utmSource: string
 *   utmMedium: string
 *   utmCampaign: string
 *   sessionId: string — client-generated session ID
 *   anonymousId: string — persistent anonymous ID
 *   // Gameplay-specific:
 *   gameId: string
 *   runType: string — 'personal' | 'daily' | 'challenge' | 'multiplayer'
 *   round: number
 *   score: number
 *   completed: boolean
 *   challengeId: string
 *   creatorTag: string
 * }
 */
const recordEvent = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' })
  }

  // This collection has filled the database once already, so cap what one
  // visitor can write and keep only short plain values.
  const ip = clientIp(req)
  if (!hit(`analytics:${ip}`, 60, 60 * 1000) || !hit(`analytics-day:${ip}`, 3000, 24 * 60 * 60 * 1000)) return res.status(429).json({ error: 'Too many events' })
  const body = Object.fromEntries(Object.entries(req.body || {})
    .filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v))
    .map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 300) : v]))

  const db = await initDB()
  const user = req.session?.user

  const {
    type,
    path,
    referrer,
    utmSource,
    utmMedium,
    utmCampaign,
    sessionId,
    anonymousId,
    // Gameplay fields
    gameId,
    runType,
    round,
    score,
    completed,
    challengeId,
    creatorTag,
    dateKey,
  } = body

  if (!type || !/^[a-z][a-z0-9_]{1,39}$/.test(type)) {
    return res.status(400).json({ error: 'Event type is required' })
  }

  const userAgent = req.headers['user-agent']?.slice(0, 500) || null
  let { isBot, reason: botReason } = detectBot(userAgent)

  // Dedup pageviews from the same anonymous ID + path within 30s — defense
  // against client bugs or replayed events.
  if (!isBot && type === 'pageview' && anonymousId && path) {
    const recent = await db.collection('analyticsEvents').findOne(
      {
        type: 'pageview',
        anonymousId,
        path,
        occurredAt: { $gte: new Date(Date.now() - 30 * 1000) },
      },
      { projection: { _id: 1 } },
    )
    if (recent) {
      isBot = true
      botReason = 'duplicate-pageview'
    }
  }

  // Cold-scrape detection: brand-new anon hitting a deep detail URL with
  // no referrer is almost always a UA-spoofing scraper. Real shared links
  // carry a referrer; real navigation has prior pageviews.
  if (!isBot && type === 'pageview' && anonymousId && path && !referrer) {
    const isDeepDetail = /^\/(artifacts|games|multiplayer|challenge)\/[a-f0-9]{8,}/i.test(path)
    if (isDeepDetail) {
      const prior = await db.collection('analyticsEvents').findOne(
        { anonymousId },
        { projection: { _id: 1 } },
      )
      if (!prior) {
        isBot = true
        botReason = 'cold-deep-hit'
      }
    }
  }

  // Bots are counted (above) but not stored. Crawler pageviews were over half
  // of analyticsEvents and filled the 512 MB Atlas free tier, which blocked
  // every write on the site. Dashboards that filter isBot:false are unaffected.
  // One small document per day keeps the tally for the dashboard.
  if (isBot) {
    if (type === 'pageview') {
      await db.collection('botCounts').updateOne(
        { _id: new Date().toISOString().slice(0, 10) },
        { $inc: { views: 1 } },
        { upsert: true },
      ).catch(err => console.error('Failed to count bot view:', err.message))
    }
    return res.json({ success: true, skipped: 'bot' })
  }

  const event = {
    type,
    occurredAt: new Date(),
    source: 'internal',
    path: path || null,
    referrer: referrer || null,
    anonymousId: anonymousId || null,
    sessionId: sessionId || null,
    userId: user?._id || null,
    ip: String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || null,
    userAgent,
    isBot,
    botReason: botReason || null,
    utmSource: utmSource || null,
    utmMedium: utmMedium || null,
    utmCampaign: utmCampaign || null,
  }

  // Add gameplay fields only if present
  if (gameId) event.gameId = gameId
  if (runType) event.runType = runType
  if (round !== undefined) event.round = round
  if (score !== undefined) event.score = score
  if (completed !== undefined) event.completed = completed
  if (challengeId) event.challengeId = challengeId
  if (creatorTag) event.creatorTag = creatorTag
  if (dateKey) event.dateKey = dateKey

  try {
    await db.collection('analyticsEvents').insertOne(event)
    res.json({ success: true })
  } catch (err) {
    console.error('Failed to record analytics event:', err)
    res.status(500).json({ error: 'Failed to record event' })
  }
}

export default withSessionRoute(recordEvent)
