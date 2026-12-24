// Museum text (names, descriptions, references) carries simple formatting
// markup, so it's rendered as HTML. Rebuild it from scratch: formatting tags
// come back bare, links keep only an http(s) address, all else is plain text.
const FORMATTING = new Set(['br', 'p', 'i', 'em', 'b', 'strong', 'u', 'sub', 'sup', 'span'])

const escape = s => s.replace(/[<>"']/g, c => ({ '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const cleanTag = tag => {
  const [, slash, rawName, attrs] = tag.match(/^<(\/?)([a-z]+)([^]*)>$/i) || []
  const name = rawName?.toLowerCase()
  if (FORMATTING.has(name)) return `<${slash}${name}>`
  if (name === 'a') {
    if (slash) return '</a>'
    const href = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
    const url = (href?.[1] ?? href?.[2] ?? '').trim()
    if (/^https?:\/\//i.test(url)) return `<a href="${escape(url)}" target="_blank" rel="noopener noreferrer nofollow">`
    return '<a>'
  }
  return escape(tag)
}

export const safeHtml = html => {
  if (html === null || html === undefined) return ''
  return String(html)
    .split(/(<[^<>]*>)/)
    .map((part, i) => i % 2 ? cleanTag(part) : escape(part))
    .join('')
}
