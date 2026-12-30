# @yaks/egress

Calls going out with a credential the caller never holds: each sentinel swapped
for its connection's key, for an allowed caller and a host its integration
names. A [sentinel](../secrets) is the stand-in string an app is given for a
credential, and [integration and connection](../connections/README.md) are
@yaks/connections' terms.

An app is handed a sentinel for each connection it uses, and puts it wherever
the service wants its key or token: a header, either half of a Basic credential
(`curl -u`), the query, the body. The **egress**, this package, sends the
request on with the credential in the sentinel's place, verbatim. A credential
kept as several fields (an access key ID and a secret key) has a sentinel for
each, and each is swapped for its own field alone.

It serves no route. A host authenticates the caller and hands each call to
`forward`, in-process or from an outbound Worker.

## A call

```ts
import {
  connect,
  connectionsDoc,
  install,
  need,
  resolve,
} from '@yaks/connections'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { provisionalDoc } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { ramVault, secrets, secretsDoc } from '@yaks/secrets'
import { equal, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { counting, egressDoc, forward, type Host } from '@yaks/egress'

// A graph in memory holding connections, with a vault for their credentials.
let kinds = { $defs: { app: { component: true }, space: { component: true } } }
let vocab = loadVocab(
  [kinds, edgeDoc, secretsDoc, provisionalDoc, connectionsDoc, egressDoc],
  [edgeKeywords],
)
let vault = ramVault()
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [
    secrets(vault, (b) => g.apply(b, { trusted: true }), vocab),
    edges(vocab),
    counting(),
  ],
})
let sent: Request[] = []
let host: Host = {
  graph: { read: g.read, apply: (b) => g.apply(b, { trusted: true }) },
  vault,
  fetch: (input, init) => {
    sent.push(new Request(input, init))
    return Promise.resolve(new Response('ok'))
  },
  defer: (work) => void work(),
}

// The app asks for a connection, and the space's owner pastes a key.
await g.apply(
  await install(g.read, [{ name: 'texts', hosts: ['api.example'] }]),
  { trusted: true },
)
await g.apply([
  { entity: { eid: 'space' }, space: {} },
  { entity: { eid: 'app' }, app: {} },
])
let asked = await g.apply(
  await need(g.read, { owner: 'space', app: 'app', integration: 'texts' }),
)
let connection = asked.find((b) => b.connection)!.entity.eid
await connect(host, connection, { key: 'sk-live' })

// The app's code holds only the sentinel.
let key = (await resolve(host, 'app', 'texts'))!.sentinels.key
let caller = { app: 'app', level: 'viewer' as const, person: null }
let call = (url: string) =>
  forward(
    host,
    caller,
    new Request(url, { headers: { authorization: `Bearer ${key}` } }),
  )

await call('https://api.example/send')
equal(sent[0].headers.get('authorization'), 'Bearer sk-live')
await throws(() => call('https://evil.example/send'), 'is sent only to')
equal(sent.length, 1)
```

## Forwarding a request: `forward`

`forward(host, {app, level, person}, request)` returns the service's response.
`host` is @yaks/connections' `Ctx` (the graph, which holds every integration,
and its vault, which holds each OAuth client and credential) with `defer`: how
the host puts off work the answer must not wait on, counting the call (below).
It runs that work once the call is answered (a Worker hands it to `waitUntil`)
and reports its failure. `level` is what the host vouches the caller holds on
the app ([@yaks/member](../member)), or `null` for nothing, and `person` is who
the host vouches they are, or `null` for nobody signed in.

Before a sentinel is swapped:

- It must stand for a connected connection the app uses, so one app never spends
  another's. Where the app asks each person to connect their own (`each`), a
  person's connection counts only when that person is calling, so one person
  never spends another's.
- The caller must be allowed to call out through it: @yaks/member's
  `callsOut(anyone, level)`, which holds for a caller with any level on the app,
  or for anyone at all where the app's `uses` link opened the connection to
  `anyone`, as a public widget's key is. A person's own connection is theirs to
  spend whatever they hold on the app. A sentinel points at a credential and is
  not one, so one that leaks into a page is useless to a stranger.
- The request must go over https to a host the connection's integration names,
  and to another port only where the integration names it with one. Its URL must
  have no username or password; Basic credentials go in the header.
- It must be one of the calls the connection is limited to, where its owner
  limited it (@yaks/connections `limited{calls}`), and never one that answers
  with a credential. Both are checked again once the credential is in place.
- For a caller marked `reads` (a draft running a recorded call), a request to a
  host of any connection the app uses must be a GET, a HEAD or one of the
  integration's `api.reads`, whether or not it carries a sentinel.
- The app's `uses` link must not have made the calls its `cap` allows this month
  (below).

Anything else throws `Refused` (`Capped`, for a link at its cap), and nothing is
sent. A request carrying no sentinel goes out as it came.

`sentinelsIn(url, headers, body?)` lists the sentinels a request carries, found
as the egress finds them, so a host can tell whether a call uses a connection.

```ts
import { SENTINEL } from '@yaks/secrets'
import { equal } from '@yaks/testing'
import { sentinelsIn } from '@yaks/egress'

let key = SENTINEL + 'A'.repeat(43)
let headers: [string, string][] = [
  ['authorization', 'Basic ' + btoa(`user:${key}`)],
]
equal(sentinelsIn('https://api.example/', headers), [key])
```

A host that sends through a connection itself, as a pool of tools runs a
connection's `request` or a built-in integration's tool for an app's code, asks
the same of the call with `admit(host, caller, connection)`: it throws `Refused`
or `Capped` by these rules, and counts the call on the link once admitted.
`usable(ctx, caller)` lists the connections the app uses that the caller may
call out through, each with its link and sentinels.

A pasted key goes in as it is kept. An access token is refreshed first when it
is about to expire, and when the service refuses it (401) the call is made once
more with a refreshed one. A grant the service refuses marks the connection
`broken` (@yaks/connections `refresh`).

The credential goes only to the host that was checked: a request carrying one
does not follow redirects, so a redirect comes back to the caller, whose next
request is checked again. The body is sent whole, byte for byte, apart from the
swap.

## A linked machine

A machine linked to a space calls out for itself, with no app between:
`forward(host, {machine}, request)`, where `machine` is the entity that is its
link. The host checks that the link still stands before each call. The
connections the machine is given are those its link `uses`, and every rule above
holds. Three things differ from an app's call:

- A request carrying no sentinel is refused, so the door is no open proxy.
- Each request sent leaves a row, `sent{link, connection, method, url, status}`,
  written through the host's `defer`. `url` has no query, and `status` is absent
  where the service never answered. A call asked again after a refresh is two
  rows. A refused call sends nothing and leaves none.
- A credential the service echoes, in a header or the body, comes back as its
  sentinel. It is found as it was sent: one the service re-encodes, in base64
  for instance, is not.

## When a service fails

A request goes out once, since the egress cannot know whether it is a write; a
service that fails (a 5xx) is answered as it came, and the app decides whether
to ask again. The one repeat is after a refused access token is renewed. The
host's `observed` ([@yaks/outside](../outside/README.md)) hears how the services
@yaks/connections ships an integration for answer, by host alone. An address an
app chose is never observed.

## Counting calls

Every call that goes out with a credential is counted on the `uses` link it went
out through, by the UTC month: `calls{month, count}`, which this package
declares. Once a call is answered the egress writes a `called{month}` event on
each link it used, through the host's `defer`, and the `./graph` facet folds the
event into the link's `calls` inside that write's own transaction, so two calls
at once both count and nobody sends a sum back. A new month starts the count
over, and a count for a month already over arrives too late to count. A call
refused is not counted, and one asked again after a refresh is counted once. An
app that retries a call sends another call, so each of its tries counts, while
`observed` hears of every request sent, the one after a refresh too.
`spent(link, month)` reads a month's count, `capOf(link)` the link's cap, and
`monthOf(time)` the month a time falls in.

A link's `cap` (@yaks/connections `uses`) is the most calls a month it may make.
At it, the egress throws `Capped`, naming the connection's owner, its
integration and the cap, so a host can say whose limit it is and where to
connect a key of one's own. The count is written after the answer, so calls at
once near the cap may pass it by a few.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
import { calling, counting, egressDoc, spent } from '@yaks/egress'

let vocab = loadVocab([egressDoc])
let g = graph({ storage: ram(vocab), vocab, plugins: [counting()] })
for (let month of ['2026-10', '2026-10', '2026-11']) {
  await g.apply(calling(['link'], month), { trusted: true })
}
let [link] = await g.get(['link'])
equal([spent(link, '2026-10'), spent(link, '2026-11')], [0, 1])
```

## Grants

A **grant** is a credential and the destinations a trusted host authorized for
one call: `{sentinel, value, hosts, withheld, calls}`, `withheld` being the
calls never sent because they answer with a credential, and `calls` the only
ones sent where its connection is limited to some.
`grants(ctx, caller, sentinels)` authorizes the requested sentinels through the
caller's app, level and person, and reads their current credentials, refreshing
access tokens when needed. A grant is lent for one call, so each is counted on
its link as it is lent, and a link at its cap lends none.
`granted(grants, request, send?)` forwards using those grants without reading a
graph or vault. A separate executor can obtain grants from its host at I/O and
send a long response directly, keeping the host outside the response stream. It
keeps the grant only while sending; durable requests carry sentinels, never
credential values.

```ts
import { granted } from '@yaks/egress'
import { equal } from '@yaks/testing'

let sentinel = 'yak_sentinel_' + 'A'.repeat(43)
let grants = [{ sentinel, value: 'service-key', hosts: ['api.example'] }]
let sent = ''
await granted(
  grants,
  new Request('https://api.example/', {
    headers: { authorization: `Bearer ${sentinel}` },
  }),
  async (request) => {
    sent = new Request(request).headers.get('authorization')!
    return new Response(null)
  },
)
equal(sent, 'Bearer service-key')
```

Every sentinel found in the request must have a grant allowing its HTTPS
destination, including the port. An ungranted sentinel or refused destination
throws `Refused` before sending. Substitution, body preservation and redirect
handling are the same as `forward`; obtaining and refreshing the grants is the
host's responsibility.
