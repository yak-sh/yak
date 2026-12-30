# Print fulfillment

The app declares `prepare`, `document_status`, `document_file`, `quote`,
`purchase`, `order_status` and `cancel` commands. Each worker call uses the
platform's verified person and instrument. Customers receive their own document,
quote or order; the app uses its own private graph and Lulu connection.

Preparation returns a private document UUID immediately and advances durable
checkpoints through bounded scheduled commands. `document_status` returns a
manifest only after all pages and PDFs pass inspection. Failed source reads
retain completed checkpoints; resuming can renew tickets for the same immutable
artwork. Quotes bind that UUID, document revision, quantity, full destination
with shipping phone, shipping level, subtotal, tax and total. The subtotal is
priced from Lulu's charge with its tax, which is part of printing; `tax` is only
the sales tax the seller collects, in a state it is registered in
([tax.ts](tax.ts)). The platform issues the immutable quote and creates the
app's own checkout; a caller cannot replace its price or destination. Expired
unpaid quotes stop scheduling work. A verified platform payment restarts its
order even if the callback arrives after expiry.

A quote asking one shipping level answers that level's quote. A quote asking
none answers `levels`: a quote for each level Lulu ships the book at to that
address, slowest first, each with its own `id`, `shipping`, `subtotal`, `tax`
and `total`, beside what they share (the book's `subtotal`, destination and
expiry). The buyer chooses one and `purchase` buys it by that level's `id`; the
request's own id buys nothing until a level is chosen. Every level carries
Lulu's `arrival{earliest, latest}`, read from `/shipping-options/`, and answers
it with `estimated_by: 'Lulu'`: the dates are Lulu's estimate, never the
seller's promise. Its `shipping.estimate{minimum, maximum}` counts them as days
from the quote, which the platform hands Stripe as the rate's delivery estimate.
A level Lulu doesn't offer is refused with the levels it does. A buyer holds no
role on the space, so the platform will not let their request call out through
the Lulu connection: every quote is asked for by recording `print_quoting`, once
their document and destination check out, and the scheduled `print_quote_step`
prices it as the app. `quote` does that and waits for the price, up to 4 seconds
by the clock, inside the shortest time the platform gives an app's worker to
answer a caller. An assistant gets the quote in one call when it is ready in
time; otherwise the command answers `{id, pending: true}` while the scheduled
pricing step continues. The studio asks with `quote_request` and polls.
`quote_status` reads the quote, or the reason it could not be priced.

A shared checkout link (`shared-checkout.ts`) sells one copy of an edition an
editor shared, at a book price fixed from their quotes. The buyer gives their US
address on the link's page; it is priced the same way, at every level, for that
price (`print_quoting.args.checkout`), and the level they choose opens the
platform's checkout with the address already on it, so Stripe does not ask for
it again. Sharing a newer edition of the same book moves every unpaid link to
its preview onto that edition.

A paid order waits for the seller before it reaches the printer. The first step
after payment writes one decision, assigned to `print_service.reviewer` (or,
when the seller names none, asked of the space's owner), with the order's
destination, shipping, total and both PDFs; the order reads `awaiting_review`
until it is answered. "Send it to Lulu" records `print_approved` and the order
is submitted; "Cancel and refund" cancels it with no print job. Preview spaces
approve their own simulated orders.

A paid order stores a durable `print_submission{at,reference,attempt}` before
its first supplier submission. Exactly matching provider receipts are recovered
through Lulu's paginated search API. A failed or incomplete lookup is never
absence. A lost submit response keeps the intent until lookup finds the job;
search absence alone never triggers another POST because `external_id` is a
reference, not a documented idempotency promise. The internal owner command
`print_reconcile` authorizes one retry after the operator investigates and
confirms provider absence.

`print_step` is a bounded scheduled command backed by graph `call` and `wake`
rows. It checks platform payment facts before the first print submission, renews
private artifact URLs immediately before submission, records provider receipts,
and continues after process interruption without depending on a page being open.
An external refund or dispute blocks a new print submission. Already accepted
print jobs remain observable, cancellable and refundable as merchant
obligations.

The write that first records a job as `SHIPPED` also writes two letters
(`shipment.ts`), both from `print_service.contact`. The buyer's, in the shop's
name, has the tracking link. It goes to the order's `print.address.email` when
the quote was given one, else to the email the buyer paid with. When you order a
book for someone else, give their email in the quote's `address`, or the
tracking link goes to you. The seller's copy goes to `print_service.contact` as
a record, with a no-reply address so it opens no task; when the order has no
email at all, that copy asks for someone to tell the buyer. The estimated
arrival (the job's, else the quote's) is left out once it has passed or ends by
the next day. A sandbox or preview seller keeps the letters without sending
them.

The job's `estimated_shipping_dates` are kept on `print_receipt` as Lulu gives
them: `dispatch{earliest, latest}`, when it leaves the printer, and
`arrival{earliest, latest}`. The hourly look records a changed estimate even
when nothing else changed. Every page an order is followed on shows both through
`expected`, as estimates.

Provider status is preserved verbatim: `CREATED` and `UNPAID` do not mean that a
book entered production. Cancellation is confirmed by the provider before
requesting a refund. Rejected files remain in the receipt while their buyer is
refunded. Refund requests use one stable UUID and the platform's durable
merchant refund API; a pending refund keeps its work without being reported as a
failed payment. Unexpected provider failures are reported through the platform's
report endpoint and remain recoverable.

The seller can offer a full refund on an order the printer has, shipped or not:
the `refund_offer` command (`refund-offer.ts`) keeps `print_refund_offer{key}`
on the order and answers a private link to `your-refund`. Opening it changes
nothing. Its button records `print_refund_taken` once, writes the seller a
record and restarts `print_step`, which refunds under the order's one stable
reference and then records `print_refunded`. The buyer keeps the book: the print
job and its receipt are left alone, and one still printing is followed until it
ships. If the provider can't send the refund, or hasn't accepted it within an
hour, `print_refund_failed` is recorded, the page says so and the seller gets a
letter that opens a task. Run the command with `withdraw: true` to end an offer
nobody has taken.

A new preview space is configured with
`print_service{preview:true,font:<private licensed font SHA>,product:"text",margin:0,contact:<merchant email>}`.
Preview purchases and printer receipts are simulated and clearly identified in
the storefront. They use no Lulu account, payment provider, mail or domain
change. The persistent fixture printer advances through unpaid, delayed
production, production and shipment observations. Live operation separately
requires authorized merchant and Lulu accounts, credential connections, account
funding and a physical proof. No generated PDF, image or font is stored in Git.

The adapter follows Lulu's
[official API contract](https://api.lulu.com/api-docs/openapi-specs/openapi_public.yml),
including exact-reference reconciliation, shipping quantities, cost totals and
`PUT /print-jobs/{id}/status/` cancellation.
