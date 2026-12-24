const userAgent = () => process.env.REDDIT_USER_AGENT || 'ag-reddit/0.1'

let token = { value: null, expiresAt: 0 }

const getToken = async () => {
  if (Date.now() < token.expiresAt) return token.value
  const { REDDIT_CLIENT_ID, REDDIT_CLIENT_SECRET, REDDIT_REFRESH_TOKEN } = process.env
  if (!REDDIT_CLIENT_ID || !REDDIT_REFRESH_TOKEN) throw new Error('Reddit credentials are not configured')
  const res = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${REDDIT_CLIENT_ID}:${REDDIT_CLIENT_SECRET}`).toString('base64')}`,
      'User-Agent': userAgent(),
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: REDDIT_REFRESH_TOKEN }),
    signal: AbortSignal.timeout(10000),
  })
  const body = await res.json().catch(() => ({}))
  if (!body.access_token) throw new Error(`Reddit login failed (${res.status})`)
  token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in - 60) * 1000 }
  return token.value
}

// Current numbers for up to 100 posts, keyed by id
export const fetchRedditPosts = async ids => {
  const names = ids.map(id => `t3_${id}`).join(',')
  const res = await fetch(`https://oauth.reddit.com/api/info?id=${encodeURIComponent(names)}&raw_json=1`, {
    headers: { Authorization: `Bearer ${await getToken()}`, 'User-Agent': userAgent() },
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) throw new Error(`Reddit answered ${res.status}`)
  const body = await res.json()
  return new Map(body.data.children.map(({ data }) => [data.id, {
    score: data.score,
    numComments: data.num_comments,
    upvoteRatio: data.upvote_ratio,
  }]))
}
