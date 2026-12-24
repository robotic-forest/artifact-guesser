// Small in-memory limiter. Production is a single Node process, so this needs
// no shared store. Caddy sets x-forwarded-for from Cloudflare's client IP.
const buckets = new Map()
const MAX_KEYS = 20000

export const clientIp = req => {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || 'unknown'
  if (!ip.includes(':') || ip.includes('.')) return ip
  // One IPv6 customer owns a whole /64, so count that as a single address
  const [head, tail] = ip.split('::')
  const left = head.split(':').filter(Boolean)
  const right = tail ? tail.split(':') : []
  return [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right].slice(0, 4).join(':')
}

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

// Returns true when the request may continue. Otherwise answers for you:
// 429, or a plain { success: false } for forms that show `message`.
export const rateLimit = (req, res, name, max, windowMs, { form } = {}) => {
  if (hit(`${name}:${clientIp(req)}`, max, windowMs)) return true
  res.status(form ? 200 : 429).json({ success: false, message: 'Too many attempts. Give it a few minutes and try again.' })
  return false
}
