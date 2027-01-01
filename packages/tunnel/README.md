# @yaks/tunnel

`@yaks/tunnel` gives a hosted space a tunnel to a machine without opening a port
on it. The space's apps reach the paths the machine opens to them, on its own
server, and nothing else on that machine or its network.

## Terms

A **machine** is a computer running a server of its own, outside the hosting
platform. The **platform** is the program that hosts spaces, such as yaks.app. A
[space](../member/README.md#terms) has at most one tunnel.

Three Cloudflare resources make the path to the machine:

- a **Cloudflare Tunnel**, the machine's own outbound connection. The
  **connector**, `cloudflared`, runs on the machine with the tunnel's **token**
  and dials Cloudflare, so the machine needs no public address and no open port.
- a **VPC Service** (Cloudflare's Workers VPC Service), one host and port behind
  that tunnel: the machine's server. A Worker bound to it reaches exactly that
  service, whatever URL it fetches.
- a **gateway**, the one Worker bound to that service. It lives in the
  platform's dispatch namespace, so only the platform calls it, and it marks
  every request it passes on with `x-yak-tunnel`, over whatever the request
  said. An app never holds the binding: it asks the platform, and the platform
  decides.

A **pair** is one tunnel and its VPC Service. A **marked request** is one the
gateway marked. On the machine, the server's **filter** answers a marked request
only at the paths the machine opened, and refuses the rest (403) before any
route sees them. A marked request is also never one of the machine's own
callers: it writes as the [persona](../persona/README.md) the machine names for
the tunnel, and is offered only the tools the machine lists. The dedicated VPC
listener sets the mark at ingress; the ordinary listener continues serving local
requests.

A **caller** is the kind of requester, in the platform's word for it. The
platform sends that word in `x-yak-caller`, set on every request it hands the
gateway and taken off whatever a sender put there. The machine opens a path, a
tool or a persona to every request through the tunnel, or only to the callers it
names ([Callers](#callers)).

```sh
deno add jsr:@yaks/tunnel
```

Entry points:

- `@yaks/tunnel`: the account calls (`connect`, `disconnect`, `tunnels`,
  `services`, `gateways`), the tunnel's two ends (`GATEWAY`, `HEADER`, `CALLER`,
  `filter`, `opens`, `offered`, `named`) and the vocabulary.
- `@yaks/tunnel/hosted`: the hosting platform's end: the door its spaces' owners
  make and change a tunnel at, who may reach a machine through one, and the
  request as it goes on to the gateway ([Hosting tunnels](#hosting-tunnels)).
- `@yaks/tunnel/routes`: what a machine's server puts in front of its routes:
  the filter over the paths its config opens, who a request through the tunnel
  writes as, and the tools it is offered.
- `@yaks/tunnel/service`: the connector, which keeps `cloudflared` running for
  as long as its role runs.
- `@yaks/tunnel/vocab`: `tunnel{id, service, adopted}` and its
  `tunnel_trashed{at}` mark.

## Making a tunnel

`connect` makes a pair and answers its ids and token; `disconnect` removes it.
`api.fetch` replaces `resent` (`@yaks/cloudflare/api`), so this account is a
stand-in:

```ts
import { equal } from '@yaks/testing'
import { connect, disconnect } from '@yaks/tunnel'

let calls: string[] = []
let api = {
  account: 'acct',
  token: 'api-token',
  fetch: async (url: string, init: RequestInit) => {
    calls.push(`${init.method} ${url.split('/accounts/acct')[1]}`)
    return Response.json({
      success: true,
      result: { id: 't1', token: 'run-token', service_id: 's1' },
    })
  },
}

equal(await connect(api, 'my-box', { port: 5173 }), {
  tunnel: 't1',
  service: 's1',
  token: 'run-token',
})
await disconnect(api, { tunnel: 't1', service: 's1' })
equal(calls, [
  'POST /cfd_tunnel',
  'POST /connectivity/directory/services',
  'DELETE /connectivity/directory/services/s1',
  'DELETE /cfd_tunnel/t1',
])
```

`connect` makes the tunnel, then the service behind it on `127.0.0.1` at the
port given (the machine's server), or at `host` when the server listens
elsewhere on the machine's network. If the service cannot be made, the tunnel is
removed again, so a failure leaves nothing in the account. `disconnect` removes
both; a resource that is already gone is not an error.

`gateways(api, namespace).put(name, service)` uploads the gateway in front of
the service into a Workers for Platforms dispatch namespace; putting it again
replaces it. The platform reaches it with its dispatch binding
(`env.DISPATCH.get(name)`) once it has decided an app may reach the machine.

`tunnels(api).rotate(id)` gives the tunnel a new secret and answers its new
token. A connector already running keeps its connection until it restarts; a
connector holding the old token cannot open a new one.

The API token the tunnel and service calls are made with needs **Cloudflare
Tunnel Write** and the **Connectivity Directory Admin** role. The one a gateway
is uploaded with needs **Workers Scripts Edit** and **Connectivity Directory
Bind**. An account holds at most 1,000 VPC Services.

## Hosting tunnels

`@yaks/tunnel/hosted` is what a platform that hosts spaces answers about their
tunnels, whatever it runs on. The platform lends it what only it knows: who is
asking and where they stand, the account and the gateways' namespace, where the
record is written, and the one call that hands a request to a space's gateway (a
`Relay`, which answers null for a tunnel with no gateway and throws for a
machine that did not answer). yaks.app's is a Workers for Platforms dispatch
binding.

A request an app's own worker makes under `/tunneled/` goes on to the machine,
marked with its caller:

```ts
import { equal } from '@yaks/testing'
import { machine, reach, type Relay } from '@yaks/tunnel/hosted'

let space = {
  slug: 'ada',
  tunnel: { id: 't1', service: 's1', adopted: false },
}
// The gateway's end: the path asked for, and who is asking.
let relay: Relay = async (out) =>
  new Response(
    `${new URL(out.url).pathname} ${out.headers.get('x-yak-caller')}`,
  )

let fromApp = await reach(
  new Request('https://example.org/tunneled/mail/inbound'),
  '/tunneled/mail/inbound',
  { space, app: { slug: 'mail' }, itself: true },
  relay,
)
equal(await fromApp?.text(), '/mail/inbound app')

let box = machine(space, 'person-1', { caller: 'connector' }, relay)
equal(await (await box('http://machine/mcp')).text(), '/mcp connector')

let none = { slug: 'bo', tunnel: null }
let off = machine(none, 'person-2', { caller: 'connector' }, relay)
equal((await off('http://machine/mcp')).status, 404)
```

`door` needs the platform's storage and account (`Keeping`), so it has no
example here.

- `door` is the platform's door onto a space's tunnel (`/api/tunnel` on
  yaks.app). A GET answers the space's tunnel to its owner. A POST changes it:
  `connect` with the machine's `port` makes the pair and its gateway and answers
  the token once, `rotate` puts the gateway again with a new token for a pair
  the platform made, and with a `port` sends that pair to it. `disconnect` puts
  the pair in the trash with its names held, removing only the generated
  gateway. `restore` reconnects that pair, and `purge` asks its owner to
  permanently remove it through the shared confirmation page. `adopt` records a
  pair made elsewhere. The space’s owner changes it; adopting names the
  platform's own resources, so only the platform's owner does it. `tell` is the
  machine telling its owner what changed there (`@yaks/tunnel/effects`, the
  `tunnel_tell` effect), by their own connection to the platform: it names the
  conversation it is news for and the knock that says it, and the platform takes
  it in (yaks.app's Operator hears it on its `machine` channel).
- `reach` is an app's own worker asking for its space's machine, at a path under
  `TUNNELED`. Only the app itself does, never its visitor, and only an app built
  in the space (`barred`): an installed copy's code was written elsewhere.
- `machine` is the space's owner asking with no app between, as their connector
  or their Operator, which reaches only its own space's machine (`owners`).
- Either way the request goes on (`onward`) with the platform's own headers
  taken off and `x-yak-caller` put on, and `x-via`, `x-yak-with` and `x-yak-by`
  where the owner's Operator says them. Every way a request fails to arrive is
  an answer: `no_tunnel` (404), `no_gateway` (503) and `unreached` (502).

## Tokens

Whoever holds a tunnel's token can run the tunnel. `connect` and `rotate` hand
it to their caller and never log or keep it; the caller puts it in a vault. On
the machine, the connector passes it to `cloudflared` in the environment
(`TUNNEL_TOKEN`), never on the command line, so no process listing shows it.

## Machine configuration

A config names the paths the tunnel opens, and the tunnel's token as a secret
read from the vault:

```json
{
  "plugins": [
    {
      "use": "@yaks/api",
      "with": {
        "listeners": [{
          "port": 5174,
          "hostname": "127.0.0.1",
          "headers": { "x-yak-tunnel": "1" }
        }]
      }
    },
    {
      "use": "@yaks/tunnel",
      "with": {
        "token": { "secret": "TUNNEL_TOKEN" },
        "routes": ["/mail/inbound"]
      }
    }
  ]
}
```

Point the VPC service at this dedicated port, rather than the ordinary local
listener. Every request arriving there receives the tunnel mark before any route
or policy sees it, even if it bypassed the gateway or supplied a different mark.
Both listeners stop and restart together.

`routes` are URLPattern pathnames (`/mail/inbound`, `/hooks/*`), and none opens
nothing: `/apply` and `/query` stay closed to the tunnel unless the machine's
owner lists them. The filter is the `web` role's, so it stands in front of every
route of the process that serves HTTP.

```ts
import { equal, throws } from '@yaks/testing'
import { filter, offered } from '@yaks/tunnel'

let callers = { operator: { routes: ['/mcp'], tools: ['task_list'] } }
let check = filter(['/mail/inbound'], callers)
let ask = (path: string, headers: Record<string, string>) =>
  new Request(`http://machine${path}`, { headers })
let through = { 'x-yak-tunnel': '1' }
let operator = { ...through, 'x-yak-caller': 'operator' }

check(ask('/mail/inbound', through))
check(ask('/mcp', operator))
await throws(() => check(ask('/mcp', through)), 'does not answer /mcp')
// An unmarked request is local, and passes.
check(ask('/apply', {}))

let tools = offered(['graph_query'], callers)
equal(tools(ask('/mcp', operator)), ['graph_query', 'task_list'])
equal(tools(ask('/mcp', {})), undefined)
```

### Callers

`routes`, `tools` and `persona` at the top of the config are what every request
through the tunnel gets, and any app built in the space can send one. What only
one kind of caller gets goes under `callers`, by the platform's word for it:

```json
{
  "use": "@yaks/tunnel",
  "with": {
    "routes": ["/mail/inbound"],
    "callers": {
      "operator": {
        "routes": ["/mcp", "/model/step", "/model/account"],
        "tools": ["task_list", "task_update", "graph_query"],
        "persona": "Desk"
      }
    }
  }
}
```

yaks.app says one of three words:

| `x-yak-caller` | who is asking                                                            |
| -------------- | ------------------------------------------------------------------------ |
| `app`          | an app's own worker, built in the tunnel's space                         |
| `operator`     | the Operator of the space's owner, in a conversation or a run of its own |
| `connector`    | the owner's own assistant, signed in to yaks.app, calling `command`      |

A caller named under `callers` is answered at its paths and everyone's, is
offered its tools and everyone's, and writes as its own persona, or everyone's
where it names none. A request saying no word, or one the config names nothing
for, gets what everyone does. So a path that reads the machine's graph or spends
its owner's subscription belongs under `callers`, never at the top.

### Tools through the tunnel

A hosted assistant uses the machine's tools by opening `/mcp` (@yaks/mcp) and
saying which tools the tunnel offers and who its callers are:

```json
{
  "use": "@yaks/tunnel",
  "with": {
    "callers": {
      "operator": {
        "routes": ["/mcp"],
        "tools": ["task_list", "task_update", "graph_query"],
        "persona": "Desk"
      }
    }
  }
}
```

- `tools` are the only tools a request through the tunnel is listed or may call,
  by name, and none offers nothing. A call to any other is answered as a call to
  a tool that does not exist. The hosted side can narrow this list and cannot
  widen it. A hosted model reads mail and web pages that strangers wrote, so
  leave off any tool that starts an agent or runs a command.
- `persona` is the persona every request through the tunnel writes as (`by`),
  named by eid, number or name. Without one such a request writes as nobody.
  Where an opened path instructs its callers (`/mcp` at `initialize`), such a
  request is told that persona's text first, composed as `yak persona read`
  composes it (`told`), so a hosted Operator knows what the persona holds.
- The request names the conversation it comes from in `x-via`. The machine keeps
  one session standing for each (`session{persona, source}`, its eid derived
  from the conversation's id; @yaks/session `standIn`), and what the request
  writes is stamped `via` that session. `source` is the conversation's id where
  that is an eid. A request naming none speaks through one session kept for the
  tunnel.

Whatever a request through the tunnel names in `x-via`, it never speaks as one
of the machine's own sessions, and never as the machine's person. Nor does an
argument it sends: a tool's `by` (`decision_answer`, `design_decide`), which
asks for a mark recorded as somebody else's, is dropped from a write through the
tunnel's session (@yaks/session `attributing`), and the answer is `decided.by`
the caller's persona. Only [the owner's own words](#the-owners-own-words) are
recorded as the owner's.

### The owner's own words

One kind of request is the machine's person's own: a hosted assistant passing on
what its person wrote, word for word, where the platform read the words and who
wrote them itself. The platform then names that person in `x-yak-by`, by its own
id for them, and the machine's config says which of the platform's people is its
own:

```json
{
  "use": "@yaks/tunnel",
  "with": {
    "callers": {
      "operator": {
        "routes": ["/mcp"],
        "tools": ["comment_new", "decision_answer"],
        "persona": "Desk",
        "owner": "<the platform's id for the person>"
      }
    }
  }
}
```

- `owner` is the platform's id for the person the machine's config names as its
  `person`. A request naming them in `x-yak-by` writes `by` that `person` and
  `via` the machine's own process, as what they type at the machine's own page
  does, and through no session. So a comment it writes reads as the person's
  everywhere a graph tells a person's comment from an agent's.
- A request naming anybody else, or any at all where the config names no `owner`
  or no `person`, is refused (403) and writes nothing.
- It is offered the same tools as its caller. Only the platform sets the header,
  and takes it off whatever an app or a model sends.

### Model steps through the tunnel

A hosted space runs model steps on the machine's own providers by opening
`/model/step` (@yaks/model/step) to the caller that may spend them, which
[@yaks/harness](../harness/README.md#answering-another-hosts-model-steps)
answers from the providers its `serve` option names. Open `/model/account` with
it, where the machine says which of its accounts a step is asked on. The gateway
hands back the machine's answer as it arrives, so the reply streams to the
platform piece by piece.

With a token, the service runs `cloudflared` and starts it again whenever it
exits, after a pause that grows to a minute while it keeps failing. The machine
needs `cloudflared` on its `PATH`, or `cloudflared` in the options names the one
to run. A machine whose tunnel something else already runs leaves the token out,
and no connector runs. Ending the role stops the connector.

```ts
import { equal } from '@yaks/testing'
import { service, type Spawn } from '@yaks/tunnel/service'

let env: Record<string, string>[] = []
let spawn: Spawn = (_cmd, _args, given) => {
  env.push(given)
  let end = (_: { code: number }) => {}
  return {
    status: new Promise((done) => end = done),
    kill: () => end({ code: 143 }),
  }
}

let stop = new AbortController()
let running = service(null, { token: 'run-token', spawn }, stop.signal)
equal(env, [{ TUNNEL_TOKEN: 'run-token' }])
stop.abort()
await running
```

## The record

`tunnel{id, service, adopted}` on an entity says which tunnel it reaches a
machine by and which VPC Service its gateway is bound to. `adopted` marks a pair
made elsewhere and only recorded here: purging it forgets the ids and leaves the
resources alone. `tunnel_trashed{at}` keeps the pair and its shared names while
disabling reach. It stays recoverable until restored or its owner confirms a
permanent purge. All three are written by the server, never by a client
(`stamped`, `wire: false`). A hosting platform keeps one on each space that has
a tunnel, and puts that space's gateway in front of its service.

`machine_link{space, tunnel, key}` lets the machine at the end of a space's
tunnel call out through the connections that entity `uses` (@yaks/connections).
It stands only while `tunnel` is the space's tunnel, and `key` names the one
token that works. Deleting it stops the machine. The door that takes the token
is the platform's (@yaks/serving/machine-link on yaks.app).

## Linking a machine

The `./cli` facet declares the owner's commands for that door. `link` puts the
token it is answered straight into the machine's vault, as `YAK_LINK` unless
`--name` says another, and never prints it. The rest act on the space this
machine is linked to, or the one `--space` names.

```sh
yak machine link ada
yak machine give github
yak machine show
yak machine take github
yak machine unlink
```

## The nightly copy of the space's keys

While a machine is linked, `./service` keeps the space's export as `vault.age`
beside the machine's database, readable by its user alone. It asks the platform
once a day with the link's token. An export is an age file that only the
recovery keys the space's owners keep can open
([@yaks/secrets](../secrets/README.md), "Exports of a vault"), so neither the
machine nor its token can read it. A space with no recovery key has no export,
and the machine looks again each hour. A fetch that fails is reported and tried
again in an hour, and the last copy stays.

The `link` option names the secret the token is kept as, where it was linked
with `--name`. `yak vault check vault.age` opens the copy
([@yaks/connections](../connections/README.md), "Exports").

## Limits

- An account holds at most 1,000 VPC Services.
- A VPC Service here carries HTTP to one host and port of one machine.
- The package holds no token. `connect` and `rotate` return it, and the caller
  keeps it.

## A space's tunnel on a hosted platform

`@yaks/tunnel/space-tunnel` keeps one tunnel per space: `spaceTunnels(host)`
serves its door, passes an app's or the owner's calls to the machine, hands what
the machine says to the space's Operator, and purges a trashed tunnel once its
owner confirms. The host lends its directory, its app runner, its letters and
its Operators.
