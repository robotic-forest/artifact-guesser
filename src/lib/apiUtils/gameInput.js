import moment from "moment"
import { isStr, pick, toId } from "./validate"

const ROUND_FIELDS = ['selectedCountry', 'selectedDate', 'distanceToDate', 'dateIsCorrect', 'loading', 'timedOut', 'guessed']
const isScalar = v => v === null || ['number', 'boolean'].includes(typeof v) || isStr(v, 200)
const clampPoints = v => Math.min(100, Math.max(0, Math.round(Number(v)) || 0))

// Rounds come from the browser. Keep known fields only and rebuild the totals,
// so a saved score always equals the sum of its rounds and can't exceed the
// maximum. Returns null when the shape is wrong.
export const cleanRounds = (roundData, maxRounds) => {
  if (!Array.isArray(roundData) || !roundData.length || roundData.length > maxRounds) return null
  const rounds = roundData.map((r, i) => {
    if (!r || typeof r !== 'object' || r.round !== i + 1 || !toId(String(r.artifactId))) return null
    const round = { round: r.round, artifactId: String(r.artifactId), ...pick(r, ROUND_FIELDS) }
    if (!Object.values(round).every(isScalar)) return null
    if (r.points !== undefined || r.datePoints !== undefined || r.countryPoints !== undefined) {
      round.datePoints = clampPoints(r.datePoints)
      round.countryPoints = clampPoints(r.countryPoints)
      round.points = round.datePoints + round.countryPoints
    }
    return round
  })
  return rounds.includes(null) ? null : rounds
}

export const totalScore = rounds => rounds.reduce((sum, r) => sum + (r.points || 0), 0)

export const cleanDate = v => {
  const date = moment(v)
  return date.isValid() && date.valueOf() <= Date.now() + 60000 ? date.toDate() : new Date()
}

export const cleanTimer = v => (Number.isInteger(v) && v >= 1 && v <= 600) ? v : null
