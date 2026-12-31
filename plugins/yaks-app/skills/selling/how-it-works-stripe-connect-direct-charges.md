## How it works: Stripe Connect direct charges

Payments are direct charges on a Stripe Connect connected account. The
platform's own key creates the Checkout Session, addressed to the seller's
account, with an application fee on it. The charge is on the seller's account,
so the seller's name is on the buyer's statement, the seller pays Stripe's
processing fee, and the seller handles the refund and the dispute. An app does
not need to know any of this and cannot change it; it is documented here for
reference.
