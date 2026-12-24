import { initDB } from "@/lib/apiUtils/mongodb"
import { requirePost, withSessionRoute } from "@/lib/apiUtils/session"
import { cleanRounds, totalScore } from "@/lib/apiUtils/gameInput"
import { isStr, toId } from "@/lib/apiUtils/validate"
import { postSystemChat } from "@/lib/apiUtils/systemChat"

const DAILY_BROADCAST_FLOOR = 300

/**
 * POST /api/daily/edit
 *
 * Updates a daily game (round guesses, score, completion).
 * Owner is either the session user OR an anonymous client identified
 * by `anonymousId` in the body — the same id that created the doc via
 * /api/daily/current. Mismatched ownership 403s.
 */
const editDailyGame = async (req, res) => {
  if (!requirePost(req, res)) return
  const user = req.session?.user
  const db = await initDB()
  const { _id, anonymousId: bodyAnonId, ...data } = req.body || {}

  const gameId = toId(_id)
  if (!gameId) return res.status(400).json({ error: 'Missing _id' })
  if (!user && !isStr(bodyAnonId, 100)) {
    return res.status(401).json({ error: 'Auth or anonymousId required' })
  }

  const dailyGame = await db.collection('dailyGames').findOne({ _id: gameId })
  if (!dailyGame) return res.status(404).json({ error: 'Daily game not found' })

  if (user) {
    if (dailyGame.userId !== user._id) {
      return res.status(403).json({ error: 'Not your game' })
    }
  } else {
    if (!dailyGame.anonymousId || dailyGame.anonymousId !== bodyAnonId) {
      return res.status(403).json({ error: 'Not your game' })
    }
  }

  // A finished run is final
  if (dailyGame.completed) return res.json({ success: true })

  const roundData = cleanRounds(data.roundData, dailyGame.rounds)
  const daily = await db.collection('dailyChallenges').findOne({ dateKey: dailyGame.dateKey })
  if (!roundData || (daily && roundData.some((r, i) => r.artifactId !== daily.artifactIds[i]))) {
    return res.status(400).json({ error: 'Invalid rounds' })
  }

  // Guesses are final too: a round that was already saved can't be replayed
  for (const saved of dailyGame.roundData || []) {
    if (saved.guessed || saved.timedOut) roundData[saved.round - 1] = saved
  }

  data.score = totalScore(roundData)
  data.completed = data.completed === true
    && roundData.length === dailyGame.rounds
    && roundData.every(r => r.guessed || r.timedOut)

  await db.collection('dailyGames').updateOne(
    { _id: gameId, completed: { $ne: true } },
    { $set: {
      roundData,
      round: roundData.length,
      score: data.score,
      completed: data.completed,
      ...(typeof data.isViewingSummary === 'boolean' && { isViewingSummary: data.isViewingSummary }),
      ...(data.completed && { completedAt: new Date().toISOString() }),
    } }
  )

  // Broadcast on the first time this game flips to completed — only for
  // logged-in users (anon completions don't get announced; they may still
  // claim and get a separate broadcast post-signup if we want — TODO).
  const justCompleted = data.completed === true && !dailyGame.completed
  if (justCompleted && user && typeof data.score === 'number') {
    const username = user.username || 'A player'
    if (username !== 'protocodex') {
      if (data.score === 600) {
        postSystemChat(`🎯 ${username} got a PERFECT 600/600 on today's run!`)
      } else if (data.score >= DAILY_BROADCAST_FLOOR) {
        postSystemChat(`${username} scored ${data.score}/600 on today's run — beat it at /daily`)
      }
    }
  }

  res.json({ success: true })
}

export default withSessionRoute(editDailyGame)
