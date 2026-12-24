import { createAccount } from "@/lib/apiUtils/createAccount"
import { initDB } from "@/lib/apiUtils/mongodb"
import { requirePost, withSessionRoute } from "@/lib/apiUtils/session"
import jwt from 'jsonwebtoken'
import { cleanDate, cleanRounds, cleanTimer, totalScore } from "@/lib/apiUtils/gameInput"
import { rateLimit } from "@/lib/apiUtils/rateLimit"
import { isStr } from "@/lib/apiUtils/validate"

const signupRoute = async (req, res) => {
  if (!requirePost(req, res)) return
  if (!rateLimit(req, res, 'signup', 40, 60 * 60 * 1000, { form: true })) return
  const db = await initDB()
  const { email, username, password, game } = req.body || {}
  const anonymousId = isStr(req.body?.anonymousId, 100) ? req.body.anonymousId : null

  if (!isStr(email) || !isStr(username, 40) || !isStr(password)) {
    return res.send({ success: false, message: 'Please fill in your email, username and password.' })
  }

  const newUser = {
    email,
    username,
    status: 'Active',
    role: 'Player',
    ...(anonymousId && { anonymousId }),
  }

  const [_id, error] = await createAccount({
    ...newUser,
    password
  }, { confirmEmail: false }) // set this to true if its needed. Debug first.

  if (error) return res.send({ success: false, message: error })

  // save game
  const roundData = game && cleanRounds(game.roundData, 5)
  if (roundData) {
    const newGame = {
      startedAt: cleanDate(game.startedAt),
      userId: _id.toString(),
      selectedTimer: cleanTimer(game.selectedTimer),
      ongoing: true,
      round: roundData.length,
      rounds: 5,
      score: totalScore(roundData),
      mode: isStr(game.mode, 60) ? game.mode : 'Balanced',
      roundData,
      ...(typeof game.isViewingSummary === 'boolean' && { isViewingSummary: game.isViewingSummary }),
    }

    await db.collection('games').insertOne(newGame)
  }

  req.session.user = {
    _id,
    ...newUser,
    loggedInAt: Date.now(),
    token: jwt.sign({ _id, role: newUser.role }, process.env.SECRET),
  }
  
  await req.session.save()

  // Link anonymous identity to the new account for journey tracking
  if (anonymousId) {
    await db.collection('analyticsEvents').insertOne({
      type: 'identity_linked',
      occurredAt: new Date(),
      source: 'internal',
      anonymousId,
      userId: _id.toString(),
      path: '/api/signup',
    })
  }

  res.send({ success: true })
}

export default withSessionRoute(signupRoute)