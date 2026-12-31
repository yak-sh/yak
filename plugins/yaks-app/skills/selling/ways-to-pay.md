## Ways to pay

The buyer pays on Stripe, so the ways to pay are the ones Stripe offers the
seller's account:

- **Cards**, always.
- **Apple Pay and Google Pay**, on devices that have them. Stripe's checkout
  page shows them with nothing to set up; an in-page form shows them once the
  payment account registers the app's domain.
- **What the seller turns on in their own Stripe Dashboard**, under payment
  methods, where Stripe offers it in the seller's country: Link, Cash App Pay or
  Klarna, for example. The platform names no list for an ordinary cart, so
  Stripe shows each buyer the methods the seller's account has turned on and
  that suit that buyer. A quote with shipping takes cards (and the wallets that
  pay by card) only.

**Not accepted: PayPal, Venmo**, Zelle, and Strike or any other cryptocurrency.
Stripe has no Venmo, and takes PayPal only for a business based in Europe that
sells on its own account, never through a platform like yaks.app whose sellers
each take their own payments.

Taking any payment needs a paid plan and a Stripe account connected to the space
([below](connecting-a-stripe-account.md#connecting-a-stripe-account)).

**When someone asks for a way to pay that is not here, tell them.** Say which of
the methods they named work, which do not, and that taking payments needs a paid
plan and a connected Stripe account. Then build checkout with what works. Never
draw a button or a line for a method that cannot work ("PayPal (not connected)",
"Venmo, coming soon"), and never send buyers to the seller's own PayPal.me,
Venmo or Cash App handle in place of checkout: a payment made that way writes no
order, sends no receipt, and leaves the app unable to tell who paid or for what.
