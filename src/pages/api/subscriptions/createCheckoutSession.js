import Stripe from 'stripe'
import { verifyAuth, withSessionRoute } from "@/lib/apiUtils/session"
const stripe = new Stripe(process.env.STRIPE_LIVE_SECRET_KEY) // STRIPE_TEST_SECRET_KEY

const createStripeSession = async (req, res) => {
  const user = verifyAuth(req, res); if (!user) return

  const { priceId, plan } = req.body

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    line_items: [
      {
        price: priceId,
        quantity: 1,
      }
    ],
    metadata: { plan },
    customer_email: user.email,
    success_url: `${process.env.DOMAIN}/moloch`,
    cancel_url: `${process.env.DOMAIN}/moloch`,
  })

  res.send({ success: true, sessionUrl: session.url })
}

export default withSessionRoute(createStripeSession)