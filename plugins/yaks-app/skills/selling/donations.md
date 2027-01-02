## Donations

A space that sells can also take gifts, through the same connected Stripe
account. yaks.app takes no fee on a gift: the donor's money goes to the space's
own Stripe balance less Stripe's processing fee, which the donor may choose to
cover.

In **Selling**, choose an app under **What you can sell** and select **Manage
funds**. Save the fund's name, legal recipient and suggested amounts, then open
its giving page. The **Donation funds** section shows test and live totals
separately and can send statements for a completed calendar year.

Choose **Test** to use a Stripe sandbox account for the fund. A live deployment
can use its configured sandbox account for test funds. The staging deployment
uses the space's connected test account. Choose **Live** to take payments
through the space's live Stripe account or its shared donation account.

An owner of a connected account can share it for donations from **Shared
donation accounts** on the Selling page, or with `space_donation_account`. The
borrowing space's name is the default designation. The grant applies to new
donations until an owner withdraws it or the borrowing space connects its own
ready account. Existing monthly gifts keep their account and designation. An
automatic fund starts in test mode and takes live gifts once its shared account
is ready and the borrowing space has a paid plan.

A connected account and a shared grant belong to the space, not to one app, so a
fund in any of the space's apps takes gifts through them. To move giving to
another app, write the fund's `doc`, `fund` and `fund_receipt` into that app on
the fund's own eid, naming the app with `"$app"` (an eid names one entity in
every app's store; see [Entities](/docs/entities)), and point the giving page at
it. The fund keeps its eid and its shared account, so nothing is set up again.
Gifts are written only by the platform and are never copied: those already
received stay in the app that took them. A monthly gift keeps recording each
month there, and its receipts' cancel link opens through that app. Keep that app
out of the trash until its monthly gifts have ended or been cancelled: a renewal
for a trashed app is not recorded, its donor gets no receipt, and the cancel
link stops working.

For a custom giving page, write the platform's `fund` and `fund_receipt`
components:

    fund { amounts_cents, test, auto_live }
    fund_receipt { holder, statement }

    { "entity": { "eid": "$roof" },
      "alias": { "name": "fund:roof" },
      "doc": { "title": "The Roof Fund" },
      "fund": { "amounts_cents": "2500, 5000, 10000, 25000", "test": true },
      "fund_receipt": { "holder": "Grace Hall Inc." } }

`doc.title` is the fund name. `amounts_cents` lists suggested amounts in cents.
Set `auto_live` to `true` for a fund that should use the shared account as soon
as it can take live gifts. Only editors and owners can read `fund_receipt`. Its
`holder` is the legal recipient named in the receipt. Its `statement` can
replace the default acknowledgement that no goods or services were provided.

A page posts the donor's choice:

    POST ./api/pay/give
    { "fund": "<fund eid>", "cents": 5000, "monthly": true, "cover": true,
      "email": "ana@example.com", "success": "?thanks=1", "cancel": "" }

    → 200 { "url": "https://checkout.stripe.com/c/pay/cs_test_…" }

`cents` is the gift itself. With `cover: true` Checkout adds an amount based on
the published domestic card fee, plus the published Billing rate for monthly
gifts. The page displays the exact amount it will add. For a one-time $50.00
gift, the addition is $1.80:

    GET ./api/pay/give?cents=5000  →  { "cents": 5000, "covered": 180, "total": 5180 }

Pass `monthly=true` in the quote request for a monthly gift.

`monthly: true` charges the same amount every month until the donor cancels.
`success`, `cancel` and `email` work as they do for a cart. A gift below
Stripe's minimum (50¢) or above $10,000 is refused. Stripe's page offers Apple
Pay and Google Pay on devices that have them.

To put the payment form on the giving page, follow
[In-page payments](the-checkout-endpoint.md#in-page-payments).
`GET ./api/pay/give?status=1&fund=<eid>` returns the fund's name, test mode, and
whether in-page payments are available. Omit `fund` to ask about the first fund.

Every payment writes one `gift` row into the app's store: a one-time gift when
its checkout completes, and a monthly gift once for each month's paid invoice.

    gift { fund, total_cents, covered_cents, email, name, per, at,
           session, invoice, subscription, payer, account }

Like orders, gifts are private to the app's editors and owners, and only the
platform writes them. `total_cents` is what was paid, of which `covered_cents`
the donor added for the fee. `per` is `month` for a monthly gift. Owners can
also read the records with `.gift`.

Each gift sends the donor a receipt from the app's address: the holder's name,
the amount, the date, and the statement. A monthly gift's receipt carries a link
to Stripe's customer portal on the space's account, where the donor can cancel
that subscription. The link stays good for as long as the gift does, and
afterwards says the gift has ended.

Year-end statements go out when the seller asks for them, from a page an editor
uses (`pay('statements', { year: 2026 })`) or the app's worker through
`env.APP`:

    POST /pay/statements  { "year": 2026 }  →  { "year": 2026, "letters": 12 }

Each donor gets one letter per fund listing that year's gifts and their total.
Asking again sends nobody a second letter.
