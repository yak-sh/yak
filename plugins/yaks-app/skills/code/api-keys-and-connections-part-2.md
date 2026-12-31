### Using a key from a page

The app receives a **sentinel**: a string that stands for the key and is useless
anywhere else, so a sentinel in a page's source reveals nothing. A page requests
`./api/env` for the sentinels this visitor may use, by binding, puts one
wherever the service expects its key (a header, the query string, the body), and
sends the request to `./api/fetch?url=` followed by the service's address.
yaks.app forwards it with the key in place of the sentinel, only to the hosts
the connection names and only over https, and returns the service's response.
The ESV API takes its key as `Authorization: Token <key>`:

    let env = await (await fetch('./api/env')).json()
    let esv = (path) =>
      fetch('./api/fetch?url=' + encodeURIComponent(
        'https://api.esv.org/v3/passage/' + path,
      ), { headers: { authorization: 'Token ' + env.ESV } })
        .then((r) => r.json())

    let { passages } = await esv('text/?q=' + encodeURIComponent('John 3:16'))
    let { results } = await esv('search/?q=' + encodeURIComponent('living water'))
    // results: [{ reference, content }, ...]

`./api/fetch` keeps the method, the body and every header except the page's own
(cookies, origin, referer), so a POST with a JSON body works the same way. It
forwards only a request that carries a sentinel; the page makes any other
request itself.

Until the key is connected, `./api/env` has no `ESV`. Instead of failing, tell
the person where they will see it, and how to fix it:

    if (!env.ESV) {
      document.querySelector('#status').textContent =
        'The ESV key is not connected to this app yet: add it at ' +
        'yaks.app/manage/connections.'
    }

Only someone with a role on the app may make calls through its connection. For a
page that serves everybody (a public page showing the weather), the connection
must be opened to anyone, with `connection_attach` and `anyone: true`, which its
owner approves; until then a signed-out visitor's call returns `403` from
yaks.app, with a message saying so. `store_connection_list` says how many calls
each app made through a connection this month, and when a connection has a
monthly cap, a call over it also returns `403`, saying whose limit it is and
where to connect their own key.

The same connection is also a source of tools for the app's code,
`connection:<connection>`, whose `request` command sends the key as a bearer
token, beside a built-in integration's own tools (App Commands, Tools of what a
person or a space connected).

### Using a key from a worker

A worker reads the same sentinel as `env.ESV`, and every fetch it makes goes out
through yaks.app, which replaces the sentinel the same way:

    let got = await fetch('https://api.esv.org/v3/passage/text/?q=John+3:16', {
      headers: { authorization: 'Token ' + env.ESV },
    })

A draft preview's worker has the same connection bindings as the released app's.
Its calls reach the real service, with the preview link's permissions.

Use a worker for what a page cannot do (When an app needs a worker, above), not
to hold the key: the call is the same either way. A sentinel inside Basic auth
(`Authorization: Basic` of `user:sentinel`, as `curl -u` sends it) is replaced
inside the pair. A key the service needs transformed before it is sent, for a
request signature or AWS SigV4, never appears verbatim in the request, so it
cannot be replaced. `direct: true` gives the worker the key itself instead. Use
it only for that case; a direct key never reaches a page.

### Per-person connections (`each: true`)

An app that reads each person's own account, such as their calendar or their
inbox, requests the connection with `each: true`. Link each person to the app's
`./api/connections/<integration>`, where yaks.app shows the Connect button;
`./api/env` then returns that person's own sentinel, and only they can make
calls with it.

### Connections in installed copies

Installing an app carries each connection request, with the same binding, the
same `direct` setting, and per person where the app requests one per person. The
installer's connections page lists unmet requests with instructions for getting
the key, and `env.ESV` is set once they connect their own. Opening a connection
to anyone is not copied; the installer opens their own. `app_update` adds any
connection request the new version gained and keeps the connections the copy
already uses.

The publisher can instead lend a shared connection to installed copies:

    connection_lend(app, integration: 'ESV', cap: 100)

Only an owner of the app’s space can lend a connection their space owns. A copy
installed afterwards borrows it under a cap of 100 calls per month, using the
same binding and the same page or worker code. The key stays in the vault and is
swapped for the sentinel only at egress; the borrower never receives it.
`direct` keys, per-person connections (`each: true`) and borrowed connections
cannot be lent. The copy has its own store and data; borrowing gives neither
space access to the other's app data.

`connection_list` reports who lends a borrowed connection and each copy's
monthly count and cap. Changing the lending cap changes every borrowing copy's
cap. `cap: null` stops lending and leaves every borrowing copy asking for its
own connection. A copy's owner can connect a key in their own space and use
`connection_attach` to replace its borrowed connection; the lender's connection
stays as it was. See
[Lending a connection to installed
copies](../sharing/lending-a-connection-to-installed-copies.md#lending-a-connection-to-installed-copies)
for the install and revoke calls.
