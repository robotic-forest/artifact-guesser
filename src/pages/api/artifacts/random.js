import { rateLimit } from "@/lib/apiUtils/rateLimit"
import { getRandomArtifact } from "@/lib/apiUtils/artifacts"

const randomArtifact = async (req, res) => {
  if (!rateLimit(req, res, 'random', 120, 60 * 1000)) return
  const artifact = await getRandomArtifact(String(req.query.mode || 'Balanced'))
  if (!artifact) return res.status(404).send({ error: 'No artifact found' })
  res.send(artifact)
}

export default randomArtifact