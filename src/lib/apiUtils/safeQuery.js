import { processCriteria } from "./misc"

// Listing pages send Mongo filters from the browser. Allow plain comparisons
// only: no $where/$expr/$function, no expressions in sort or project, and
// always a page size.
const OPERATORS = new Set(['$and', '$or', '$in', '$nin', '$ne', '$eq', '$gt', '$gte', '$lt', '$lte', '$exists', '$regex', '$options'])
const MAX_DEPTH = 6
const MAX_PER_PAGE = 100

export class BadQuery extends Error {}

const check = (value, depth = 0) => {
  if (depth > MAX_DEPTH) throw new BadQuery('Filter too deep')
  if (Array.isArray(value)) {
    if (value.length > 200) throw new BadQuery('Filter too long')
    value.forEach(v => check(v, depth + 1))
  } else if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value)) {
      if (key.startsWith('$') && !OPERATORS.has(key)) throw new BadQuery(`Operator not allowed: ${key}`)
      if (key === '$regex' && (typeof v !== 'string' || v.length > 100)) throw new BadQuery('Bad search')
      check(v, depth + 1)
    }
  } else if (typeof value === 'string' && value.length > 500) throw new BadQuery('Filter too long')
}

const parse = raw => {
  if (!raw || raw === 'undefined') return undefined
  let value
  try { value = JSON.parse(raw) } catch { throw new BadQuery('Invalid JSON') }
  if (value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value)) throw new BadQuery('Invalid query')
  return value
}

const fieldMap = (raw, allowed) => {
  const value = parse(raw)
  if (!value || !Object.keys(value).length) return undefined
  for (const [key, v] of Object.entries(value)) {
    if (key.includes('$') || !allowed.includes(v)) throw new BadQuery('Invalid query')
  }
  return value
}

export const parseSafeQuery = q => {
  const filter = parse(q.filter) || {}
  check(filter)
  let criteria
  try { criteria = processCriteria(filter) } catch { throw new BadQuery('Invalid filter') }

  const int = (raw, fallback, max) => Math.min(Math.max(parseInt(raw, 10) || fallback, 1), max)
  return {
    criteria,
    page: int(q.page, 1, 100000),
    perPage: int(q.per_page, MAX_PER_PAGE, MAX_PER_PAGE),
    sort: fieldMap(q.sort, [1, -1]),
    project: fieldMap(q.project, [0, 1]),
  }
}

// Wraps a handler: a bad query answers 400 instead of crashing.
export const withSafeQuery = handler => async (req, res) => {
  try {
    return await handler(req, res)
  } catch (err) {
    // 2 = BadValue, 50 = MaxTimeMSExpired, 51091 = invalid regex
    if (err instanceof BadQuery || [2, 50, 51091].includes(err?.code)) {
      return res.status(400).send({ error: 'Invalid query' })
    }
    throw err
  }
}
