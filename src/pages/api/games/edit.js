import { initDB } from "@/lib/apiUtils/mongodb"
import { requirePost, verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"
import { cleanRounds, cleanTimer, totalScore } from "@/lib/apiUtils/gameInput"
import { isStr, toId } from "@/lib/apiUtils/validate"

async function editGame(req, res) {
  if (!requirePost(req, res)) return
  const user = verifyAuth(req, res); if (!user) return

  const body = req.body || {}
  const _id = toId(body._id)
  if (!_id) return res.status(400).send({ success: false, error: 'Invalid game' })

  const db = await initDB()
  const game = await db.collection('games').findOne({ _id })
  if (!game || game.gameType === 'multiplayer' || game.userId !== String(user._id)) {
    return res.send({ success: false, error: 'You do not have permission to update this game' })
  }

  const roundData = cleanRounds(body.roundData, game.rounds || 5)
  if (!roundData) return res.status(400).send({ success: false, error: 'Invalid rounds' })

  // Settings chosen for the next game live on the account
  const accountUpdates = {}
  if (isStr(body.newMode, 60)) accountUpdates.currentMode = body.newMode
  if (body.selectedTimer !== undefined) accountUpdates.currentTimer = cleanTimer(body.selectedTimer)
  if (Object.keys(accountUpdates).length) {
    await db.collection('accounts').updateOne({ _id: toId(String(user._id)) }, { $set: accountUpdates })
  }

  await db.collection('games').updateOne({ _id }, { $set: {
    roundData,
    round: roundData.length,
    score: totalScore(roundData),
    ...(typeof body.ongoing === 'boolean' && { ongoing: body.ongoing }),
    ...(typeof body.isViewingSummary === 'boolean' && { isViewingSummary: body.isViewingSummary }),
  } })
  res.send({ success: true })
}

export default withSessionRoute(editGame)
