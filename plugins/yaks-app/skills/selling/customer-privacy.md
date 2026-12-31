## Customer privacy

Orders, quotes and receipt mail are private to the seller's editors and owners,
including when the app's catalog is public. A visitor's graph queries cannot
read those rows. The platform records the verified buyer or guest browser at
checkout; an email address or a payment session id grants no access.

`GET ./api/pay/orders/<order-eid>` returns the buyer's own receipt: its title,
items, total and payment status, with document quote details when applicable. It
also accepts the quote eid returned by checkout. A guest uses the browser that
started checkout; a signed-in buyer can use another signed-in browser. Another
customer or a visitor without that authority receives `404`. Provider account
and payment identifiers remain on the seller's graph.

### Private artifacts

A worker that has checked its customer's authority can store private print files
through `env.APP`:

    await env.APP.fetch('/pay/artifacts?buyer=' + person + '&via=' + via, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf', 'x-yak-name': 'interior.pdf' },
      body: pdfBytes,
    })

The response includes `{eid, attachment, url, mime, bytes}`. `person` and `via`
come from the platform's authenticated request headers, never browser input. At
least one is required; omit `buyer` for a guest. The upload endpoint requires
seller editor authority, which `env.APP` supplies. It stores the artifact and
its customer entitlement together, without publishing an ordinary blob URL.
Identical files can belong to several customers independently.

`GET ./api/pay/artifacts/<eid>` reads the file for its customer or the seller.

Scheduled work handling a customer's supplied file restricts its seller
authority explicitly:

    let subject = new URLSearchParams({subject: 'customer'})
    if (customer.person) subject.set('buyer', customer.person)
    if (customer.via) subject.set('via', customer.via)
    await env.APP.fetch('/pay/artifacts/' + sha + '?' + subject)

The subject comes from the original verified customer, retained with the work.
This read uses the existing artifact entitlement check even though `env.APP`
holds seller authority. A person-bound file needs that person; a guest file
needs its browser instrument. At least `buyer` or `via` is required. Only the
seller app or a seller editor may select a restricted subject; ordinary clients
continue using their own inferred identity. The same restriction works on
`/link`. Trusted seller configuration, such as a licensed font, uses the
ordinary seller read without a subject.

`POST ./api/pay/artifacts/<eid>/link` returns `{url, expires}`: a signed URL
allowing a provider to fetch that exact artifact in that app for fifteen
minutes. Renewing a link checks the current customer entitlement again. Receipt
and artifact responses use `Cache-Control: private, no-store`.

`POST ./api/pay/artifacts/links` accepts `{artifacts: [eid, ...]}` and returns
`{links: [{artifact, url, expires}, ...], expires}`. It signs up to 800 selected
artifacts in one app request, removing duplicate ids while preserving their
order. Every artifact must be available to the caller or the whole request
returns 404. It supports the same restricted customer subject and fifteen-minute
expiry as `/link`; repeat the request to renew the links.
