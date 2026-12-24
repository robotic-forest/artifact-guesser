import { ObjectId } from 'mongodb'

// Request bodies are JSON, so a "string" can arrive as { $ne: null } and turn
// into a Mongo operator. Check types before anything reaches a query.
export const isStr = (v, max = 200) => typeof v === 'string' && v.length > 0 && v.length <= max
export const toId = v => (typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v)) ? new ObjectId(v) : null
export const isDateKey = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
export const pick = (obj, keys) => Object.fromEntries(keys.filter(k => obj?.[k] !== undefined).map(k => [k, obj[k]]))
