// Small in-memory limiter. Production is a single Node process, so this needs
// no shared store. Caddy sets x-forwarded-for from Cloudflare's client IP.
const buckets = new Map()
const MAX_KEYS = 20000

export const clientIp = req =>
  String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown'

export const hit = (key, max, windowMs) => {
  const now = Date.now()
  let b = buckets.get(key)
  if (!b || b.resetAt <= now) {
    if (buckets.size >= MAX_KEYS) {
      for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k)
      if (buckets.size >= MAX_KEYS) buckets.delete(buckets.keys().next().value)
    }
    b = { n: 0, resetAt: now + windowMs }
    buckets.set(key, b)
  }
  b.n += 1
  return b.n <= max
}

// Returns true when the request may continue; otherwise answers 429.
export const rateLimit = (req, res, name, max, windowMs) => {
  if (hit(`${name}:${clientIp(req)}`, max, windowMs)) return true
  res.status(429).json({ success: false, message: 'Too many attempts. Give it a few minutes and try again.' })
  return false
}
