## Selling copies of an app

`app_publish(app, price: 40)` puts a price on a published app, paid once or,
with `interval: 'month'` or `'year'`, each month or year. Setting one needs a
paid plan and a connected Stripe account that is ready. `app_published` lists
the price (<https://yaks.app/docs/sharing.md#publishing-and-installing>).

The app's page and its gallery card show the price, and their button reads **Buy
for $40**, or **Subscribe for $5 per month**. The buyer signs in, picks the
space the copy goes to and pays on Stripe's page, on the maker's own Stripe
account. Coming back installs the copy. An agent that calls `app_install` for a
space that has not bought the app gets a link for the person to buy it.

- One purchase covers one space. That space can install the app again without
  paying while the purchase is current: for good when paid once, and through the
  paid period for a subscription. The space that sells the app, and its owners,
  never pay.
- A buyer who has paid gets their copy when they come back, even if the maker
  has renamed or unpublished the app since: then it is the release they bought.
  If that release is gone, the buyer is told the maker owes them a refund, and
  the maker's Operator is told, so it can ask its owners to refund them.
- A copy keeps running, with its data, after a subscription ends.
- `app_update` does not check the purchase yet, so a copy whose subscription
  ended still takes updates.
- A buyer cannot cancel from yaks.app yet. The maker cancels the subscription in
  their Stripe dashboard.
- Refunds are the maker's to make, in Stripe. A refund does not yet end the
  purchase.
- A buyer has one open checkout per app and space. If a space is paid for twice
  anyway, such as by two of its people, the second payment buys nothing, and the
  maker's Operator is told which payment to refund, so it can tell its owners.

The checkout endpoint above does not sell copies. It pays the account of the
space the app runs in, and an installed copy runs in the installer's space, so
checkout in a copy pays the installer.
