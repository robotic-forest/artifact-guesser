import Stripe from 'stripe'
import { verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"
const stripe = new Stripe(process.env.STRIPE_LIVE_SECRET_KEY) // STRIPE_TEST_SECRET_KEY

const createStripeSession = async (req, res) => {
  const user = verifyAuth(req, res); if (!user) return

  if (!process.env.STRIPE_WEBHOOK_SECRET) return res.status(503).json({ error: 'Subscriptions are not available right now' })
  if (typeof req.body?.priceId !== 'string') return res.status(400).json({ error: 'Unknown price' })

  // The plan comes from the price being paid, not from the browser
  const price = await stripe.prices.retrieve(req.body.priceId, { expand: ['product'] }).catch(() => null)
  if (!price?.active || price.product?.metadata?.ag !== 'true') return res.status(400).json({ error: 'Unknown price' })

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: [
      {
        price: price.id,
        quantity: 1,
      }
    ],
    metadata: { plan: price.product.name },
    customer_email: user.email,
    success_url: `${process.env.DOMAIN}/moloch`,
    cancel_url: `${process.env.DOMAIN}/moloch`,
  })

  res.send({ success: true, sessionUrl: session.url })
}

export default withSessionRoute(createStripeSession)