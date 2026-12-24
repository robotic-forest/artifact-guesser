// Adds messages to a list in time order, skipping any that are already there.
export const mergeMessages = (list, incoming) => {
  const seen = new Set(list.map(m => m.id).filter(Boolean))
  const fresh = incoming.filter(m => !m.id || !seen.has(m.id))
  if (!fresh.length) return list
  return [...list, ...fresh].sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0))
}
