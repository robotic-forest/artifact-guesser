import axios from "axios"
import { verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"

const ALLOWED_PATHS = ['stats/total']

const goatCounter = async (req, res) => {
  if (!verifyAuth(req, res, ['Admin'])) return
  try {
    const { path, params } = JSON.parse(req.query.args)
    if (!ALLOWED_PATHS.includes(path)) return res.status(400).send({ success: false })
    if (!process.env.GOATCOUNTER_TOKEN) return res.send({ total: 0 })

    const { data } = await axios.get(`https://artifactguesser.goatcounter.com/api/v0/${path}`, {
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${process.env.GOATCOUNTER_TOKEN}` },
      params,
      timeout: 3000,
      family: 4, // avoids IPv6 route issues in some environments
    })
    res.send(data)
  } catch {
    res.send({ total: 0 })
  }
}

export default withSessionRoute(goatCounter)
