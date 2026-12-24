// Every museum image host in the corpus. Server-side fetches (image proxy,
// social cards) must never leave this list: production runs on a machine with
// other private services on localhost.
export const ALLOWED_IMAGE_HOSTS = [
  'images.metmuseum.org',
  'media.britishmuseum.org',
  'art.thewalters.org',
  'openaccess-cdn.clevelandart.org',
  'www.artic.edu',
  'ids.si.edu',
  'media.getty.edu',
  'isac-idb-static.uchicago.edu',
  'coleccion.museolarco.org',
  'colecciones.precolombino.cl',
]

// Returns the normalized URL when it's an allowed museum image, else ''.
export const allowedImageUrl = raw => {
  try {
    const url = new URL(raw)
    if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) return ''
    return ALLOWED_IMAGE_HOSTS.includes(url.hostname) ? url.href : ''
  } catch { return '' }
}
