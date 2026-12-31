# @yaks/cloudflare

Cloudflare's account API, its registrar, analytics, Workers Builds deploy hooks
and the pinned Wrangler, shared by yaks.app's kernel Worker, the deploy doors of
every Worker in this repository, and yak.sh's admin
([@yaks/admin](../admin/README.md)). Each caller brings its own token, paths and
queries; this package owns how a call is sent, how an answer is read, which
Wrangler runs, how a deploy goes live and what a deployment says serves. No
graph, server or wrangler.toml lives here.

Unpublished: it pins the `wrangler` npm package, and its callers are this
repository's.

The terms this README uses:

- An **account** is `{ CF_ACCOUNT, WORKERS_API? }`: the Cloudflare account a
  call is made on, and an address to use in place of
  `https://api.cloudflare.com/client/v4` (`Account`).
- A **deploy door** is a script that deploys a Worker.
- A **sibling** is a Worker deployed with another from the same commit.
- An **object host** is a Worker that holds another's Durable Objects, so that
  their code goes live on a schedule of its own.
- A **zone** is a domain name Cloudflare holds DNS for.
- A **custom hostname** is another person's domain name served by one of our
  zones.
- A **deployment** is Cloudflare's record of which versions of a Worker take
  what share of its traffic.

## Sending a call

`./api`: `accountUrl({CF_ACCOUNT, WORKERS_API?}, path)` names a path under the
account; `resent(url, init, {idempotent?, timeout?, patient?}, wait?)` is
`fetch` that sends an idempotent call again when Cloudflare fails it on its own
side (a 5xx, a 429 whose Retry-After a resend rides out, or a dropped
connection, which a send unanswered within `timeout` counts as), with up to 14.5
seconds of waiting for a 5xx or dropped connection and up to three resends for
a 429. A `patient` caller (a deploy door) waits out the five minutes Cloudflare
blocks a token that went over the rate limit: a 429 is sent again after its
Retry-After, or after 30 s, 1, 2 and 3 minutes. `failure(answer, message)` makes
an `Unavailable` of Cloudflare's own failure and an `Error` of a refusal;
`passing(status)` tells the two apart. An `Unavailable` is an outage, not a
broken call. Each failed send is told to `observe`, by default the Worker
invocation's observer (`@yaks/workerd/defects` `observer`), and an `Unavailable`
whose sends were all told is `counted`, so reporting it adds nothing.

```ts
import {
  accountUrl,
  answered,
  failure,
  passing,
  resent,
  Unavailable,
} from '@yaks/cloudflare/api'
import { equal, match, throws } from '@yaks/testing'

let url = accountUrl({ CF_ACCOUNT: 'a' }, '/workers/scripts')
equal(url, 'https://api.cloudflare.com/client/v4/accounts/a/workers/scripts')

// Cloudflare fails once on its own side; the read is sent again.
let sent = 0
let go = async () =>
  ++sent == 1
    ? new Response('', { status: 503 })
    : Response.json({ success: true, result: ['api'] })
let response = await resent(url, {}, { fetch: go }, async () => {})
equal(await answered(response), ['api'])
equal(sent, 2)

equal([passing(503), passing(403)], [true, false])
match(failure({ status: 503 }, 'down'), Unavailable)
await throws(
  () =>
    answered(Response.json(
      { success: false, errors: [{ message: 'no such script' }] },
      { status: 404 },
    )),
  'cloudflare: no such script',
)
```

## App account

`./app-account`: `appAccount` sends script and managed-resource requests locally
or through a private service binding. `relayAppAccount` supplies the credential
for its dispatch namespace and the D1, R2 and Vectorize endpoints. The relay's
callers receive the API response, with reflected credentials removed from
failures.

```ts
import { appAccount, relayAppAccount } from '@yaks/cloudflare/app-account'
import { equal } from '@yaks/testing'

let account = { CF_ACCOUNT: 'a' }
let seen: string[] = []
let cloudflare = async (input: RequestInfo | URL) => {
  let request = input as Request
  seen.push(`${request.url} ${request.headers.get('authorization')}`)
  return Response.json({ success: true, result: [] })
}

// The caller holds no token; the service it is bound to does.
let relay = {
  appAccount: (request: Request) =>
    relayAppAccount(account, 'secret', 'apps', request, cloudflare),
}
let response = await appAccount(account, undefined, relay, '/d1/database', {})
equal(response.status, 200)
equal(seen, [
  'https://api.cloudflare.com/client/v4/accounts/a/d1/database Bearer secret',
])

let refused = await appAccount(
  account,
  undefined,
  relay,
  '/workers/scripts',
  {},
)
equal(refused.status, 403)
```

## D1 over HTTP

`./d1`: `d1Over({account, database, token, fetch?})` is a D1 database for a
program with no Worker binding to it, in the shape @yaks/d1 takes (`D1Like`).
Each statement or batch is one request to D1's query endpoint. Values are sent
as strings, as that endpoint documents them, and bytes are refused.

```ts
import { d1Over } from '@yaks/cloudflare/d1'
import { equal } from '@yaks/testing'

let sent: unknown
let db = d1Over({
  account: 'a',
  database: 'b',
  token: 't',
  fetch: async (_url, init) => {
    sent = JSON.parse(String(init?.body))
    return Response.json({ success: true, result: [{ results: [{ n: 1 }] }] })
  },
})
let { results } = await db.prepare('select ? as n').bind(1).all()
equal(results, [{ n: 1 }])
equal(sent, { sql: 'select ? as n', params: ['1'] })
```

## Domains

`./registrar`: Cloudflare Registrar on the account, as @yaks/domains asks for a
registry (`registry({CF_ACCOUNT, WORKERS_API?, token})`): `search`, `check`
(price and whether a name can be registered now, in cents), `register` (sent
once, charged to the account's default payment method), `registration` (its
workflow, null where never asked), `renewing` (the domain's `auto_renew`, which
is how renewal happens) and `zone` (from `./zones`). `answered(response)` in
`./api` reads the `{success, errors, result}` envelope every call answers, and
`replied(response)` keeps a paged list's `result_info` beside it.

`./zones`: zones and their records, on any account. With
`{account, token, api?, fetch?}`: `zone(a, name)` is the id of the account's
zone for a name, made `full` where there is none; `standing(a, name)` reads it
as
`{id, status, name_servers, original_name_servers, original_registrar,
created_on, activated_on}`,
or null. By a zone's id, with any token allowed on it: `removed(a, id)` deletes
it, answering whether there was one; `scanned(a, id)` asks for Cloudflare's
quick scan, waits while it finds more and adds what it found to the zone
(`accepted(a, id)` adds what a scan has found so far); `listed(a, id)` is every
record; `dnssec(a, id)` is `{status, ds?}`. With `{zone, token, api?, fetch?}`:
`written(z, records)` writes each record not already there and
`unwritten(z, records)` removes each that is, a record named by its type, name
and content and never by a stored id. The scan looks only at common names (the
apex, `www`, `mail` and the like), so its caller compares the zone with live DNS
afterwards. Cloudflare's limits: 25 zones added per 10 minutes; past 50 zones,
an account with more pending zones than active ones is blocked from adding more,
and a third party's testing finds an API token refused well before 50; on the
Free plan a pending zone is deleted after 28 days and a moved one 7 days after
it is marked moved; 200 records in a Free zone; 1,200 API requests per 5
minutes. `provider(a)` fills @yaks/domains' `Zones` port with these; its `make`
throws that port's `Full` when Cloudflare says the account may add no more
zones.

`./subdomains`: mail records for subdomains of a zone the host holds.
`subdomains(() => ({zone, token, api?}))` has `publish(name, records)` and
`withdraw(name, records)`, and `waiting()` says what is not set yet. Each
subdomain gets its own proxied AAAA beside its mail records, since a wildcard
web record stops answering a name that has records of its own. A record outside
the subdomain is refused. It is the `dns` that @yaks/mail/domains takes.

`./hostnames`: Cloudflare for SaaS custom hostnames on one zone
(`{zone, token, api?}`), the way a person's own domain is served: `custom` looks
one up by its name (never a stored id), `provision` asks for one with an
HTTP-validated certificate, and `release` gives one back, answering whether
there was one. `revive(zone, host, found)` sets up again one Cloudflare dropped,
and answers any other as it was found. `steps(custom, owned, live)` reads how
far it has come (ownership, DNS, validation, certificate), each step `done`,
`waiting` or `error`, and `stageOf` sums them as `active`, `pending` or `error`.
One that is `live` stays done while its certificate is replaced. The words a
person reads about a step are the host's. `stuck(custom)` is what Cloudflare
says of a hostname it cannot bring up, for the host's tracker. An authority
whose lookup of the name got no answer (SERVFAIL, say) has refused nothing: the
certificate waits, and `stuck` says nothing of it until Cloudflare's retries run
out (`validation_timed_out`).

`renewalQuote(registrar, name)` in `./registrar` is the standard yearly renewal
price of the name's extension, in cents, read from a check of two names nobody
holds.

```ts
import { cents, check } from '@yaks/cloudflare/registrar'
import { custom, release, stageOf, steps } from '@yaks/cloudflare/hostnames'
import { equal } from '@yaks/testing'

equal(cents('10.11'), 1011)

let was = globalThis.fetch
globalThis.fetch = async (input) =>
  Response.json({
    success: true,
    result: String(input).includes('custom_hostnames') ? [] : {
      domains: [{
        name: 'ada.dev',
        registrable: true,
        pricing: {
          currency: 'USD',
          registration_cost: '10.11',
          renewal_cost: '12',
        },
      }],
    },
  })
try {
  let registrar = { CF_ACCOUNT: 'a', token: 't' }
  equal(await check(registrar, ['ada.dev']), [{
    name: 'ada.dev',
    registrable: true,
    cents: 1011,
    renews: 1200,
    currency: 'USD',
  }])

  let zone = { zone: 'z', token: 't' }
  equal(await custom(zone, 'ada.example.com'), null)
  equal(await release(zone, 'ada.example.com'), false)
} finally {
  globalThis.fetch = was
}

let live = {
  id: 'h',
  hostname: 'ada.example.com',
  status: 'active',
  ssl: { status: 'active' },
}
equal(stageOf(steps(live, true)), 'active')
equal(stageOf(steps(null)), 'pending')
```

```ts
import { standing, zone } from '@yaks/cloudflare/zones'
import { equal, match } from '@yaks/testing'

let account = {
  account: 'a',
  token: 't',
  fetch: async () =>
    Response.json({
      success: true,
      result: [{ id: 'z1', name: 'ada.dev', status: 'active' }],
    }),
}
equal(await zone(account, 'ada.dev'), 'z1')
match(await standing(account, 'ada.dev'), { status: 'active' })
```

## Secrets, R2 and Workers

`./scripts`: `putSecret({CF_ACCOUNT, token}, script, name, value)` puts a secret
on a Worker script, which deploys its current version again with it. Cloudflare
never answers a secret's value back.

`./r2`: `bucket({CF_ACCOUNT, WORKERS_API?}, name, headers, {patient?})` is one
R2 bucket for code with no binding to it: `keys(prefix)` lists every key under a
prefix, a thousand to a call, `get(key)` reads one object's bytes (undefined
where there is none), and `put(key, body)` writes one object.

`./staged-worker` uploads prepared JavaScript modules to the Workers API and
reads the account's Durable Object namespace inventory.

`./durable-transfer` builds the migration for the Worker receiving an existing
namespace. It reads ownership by namespace ID, so returning the namespace or
resuming a partial transfer uses the same operation. It also rewrites bindings
to name the script that owns the class.

```ts
import { putSecret } from '@yaks/cloudflare/scripts'
import { bucket } from '@yaks/cloudflare/r2'
import { workers } from '@yaks/cloudflare/staged-worker'
import { rebind, transfer } from '@yaks/cloudflare/durable-transfer'
import { equal } from '@yaks/testing'

let was = globalThis.fetch
let sent: string[] = []
globalThis.fetch = async (input, init) => {
  let { pathname } = new URL(String(input))
  sent.push(`${init?.method ?? 'GET'} ${pathname.split('/a/')[1]}`)
  return Response.json({
    success: true,
    result: pathname.endsWith('/objects')
      ? [{ key: 'maps/1' }]
      : { subdomain: 'ada' },
  })
}
try {
  let account = { CF_ACCOUNT: 'a', token: 't' }
  await putSecret(account, 'api', 'KEY', 'value')
  let files = bucket(account, 'releases', { authorization: 'Bearer t' })
  equal(await files.keys('maps/'), new Set(['maps/1']))
  equal(await workers('a', {}).subdomain(), 'ada')
  equal(sent, [
    'PUT workers/scripts/api/secrets',
    'GET r2/buckets/releases/objects',
    'GET workers/subdomain',
  ])
} finally {
  globalThis.fetch = was
}

equal(
  transfer([{ id: 'n1', class: 'Store', script: 'old' }], ['n1'], 'new', {
    next: 'v2',
  }),
  {
    new_tag: 'v2',
    steps: [{
      transferred_classes: [{ from: 'Store', from_script: 'old', to: 'Store' }],
    }],
  },
)
let binding = {
  type: 'durable_object_namespace' as const,
  name: 'STORE',
  class_name: 'Store',
}
equal(rebind([{ ...binding, script_name: 'old' }], { Store: 'new' }, 'new'), [
  binding,
])
```

## Analytics and Workers Logs

`./analytics`: `ask(env, query, variables)` posts a GraphQL query with the
analytics token (`CF_ANALYTICS_TOKEN`, aimed at `ANALYTICS_API` when a probe
sets it), and `said(answer)` reads its data or throws its errors, as
`Unavailable` when every one is Cloudflare's internal failure. `api(env)` is
where analytics reads go, the Analytics Engine SQL API's base as well.

`./durable-usage`: `usage(env, windows)` queries Durable Objects and Workers
usage. `read` returns object counters, `daysOfAnswer` returns requests by object
and day, and `accountOf` and `settled` return account-wide counters for the
billing month and latest settled hour. The caller owns billing and alert policy.

`./analytics-engine`: `write(dataset, point, caught)` writes a data point to an
optional dataset binding; `ran(env, query)` sends a SQL AST to the account's
Analytics Engine endpoint. `./view-point` defines the shared positional column
layout. `./view-queries` and `./funnel-queries` build the reads for visits and
funnel steps. Without an Analytics Engine binding, writes do nothing.

`./edge`:
`edge(env, {zone, since, until, limit, ray?, host?, path?, errors?},
now, fetch?)`
reads a zone's `requests` and `firewall` events, newest first, with a token
holding Analytics Read on the zone. It sees a request answered before any Worker
ran, and a custom hostname's requests are rows of the zone that serves them. A
dataset that no longer reaches the window (`SETS` says how far each does) is
left out. The data is sampled, so a missing row proves nothing.

```ts
import { edge } from '@yaks/cloudflare/edge'
import { equal } from '@yaks/testing'

let row = { datetime: '2026-12-22T22:35:29Z', edgeResponseStatus: 403 }
let zone = async () =>
  Response.json({ data: { viewer: { zones: [{ rows: [row, row] }] } } })
let got = await edge(
  { CF_ANALYTICS_TOKEN: 't' },
  { zone: 'z', since: 0, until: 1000, limit: 1 },
  1000,
  zone,
)
equal(got.requests, { since: 0, rows: [row], more: true })
```

`./observability`: `telemetry(query, fetch?)` reads Workers Logs' events that
`filter(key, value, operation?)`s pick in a window, with a token holding Workers
Observability read. It answers the events and how many matched in all, which the
answer's series counts, so a caller can tell a cut answer. `./alarm-logs` reads
the alarm marks with it, and @yaks/admin's `logs` a request's trace.

```ts
import { said } from '@yaks/cloudflare/analytics'
import { filter, telemetry } from '@yaks/cloudflare/observability'
import { alarmKills, MARK, marked } from '@yaks/cloudflare/alarm-logs'
import { equal, throws } from '@yaks/testing'

equal(said({ data: { requests: 3 } }), { requests: 3 })
await throws(
  () => said({ errors: [{ message: 'unknown field' }] }),
  'analytics:',
)

let marks: string[] = []
await marked('sweep', () => 1, (mark) => marks.push(mark.phase))
equal(marks, ['start', 'end'])

let logs = (events: unknown[]) =>
  Response.json({ success: true, result: { events: { events } } })
let read = await telemetry({
  CF_ACCOUNT: 'a',
  token: 't',
  id: 'errors',
  since: 0,
  until: 1000,
  limit: 10,
  filters: [filter('$metadata.service', 'api')],
}, async () => logs([{ timestamp: 1 }]))
equal(read.count, 1)

// An alarm Cloudflare stopped, and the job it had started and not ended.
let pages = [
  [{
    timestamp: 120_005,
    $metadata: { requestId: 'r1', traceId: 't1' },
    $workers: { durableObjectId: 'o1', outcome: 'exceededCpu' },
  }],
  [{
    timestamp: 120_001,
    $metadata: { requestId: 'r1' },
    source: { message: MARK, job: 'sweep', mark: 'm1', phase: 'start' },
  }],
]
let kills = await alarmKills({
  account: 'a',
  token: 't',
  script: 'api',
  since: '2026-01-01T00:00:00Z',
  until: '2026-01-01T01:00:00Z',
}, async () => logs(pages.shift()!))
equal(kills, [{
  object: 'o1',
  minute: 120_000,
  version: undefined,
  status: 'exceededCpu',
  jobs: ['sweep'],
  trace: 't1',
}])
```

## Deployments and builds

`./deployed`: what serves a Worker. `reads(root, headers)` reads a config's
deployments and versions through the account API, with the headers
`credentials(WRANGLER, root)` gets from Wrangler's own login;
`script(toml,
env)` is the script and account a config names in an environment.
`serving(deployments)` says what serves now and the commit its message names
(`shaIn`); `sole(deployments)` is the newest deployment when one version has all
the traffic; `commits(reads, config, env)` is every commit live now. The last
three are `./serving`'s, which reads no file and starts no process, so a Worker
can import it.

`./hook`: `hooked(status, body)` reads Workers Builds' answer to a deploy hook
POST: whether it started a build, which, and in words. `PENDING` is what it says
when a build of the branch already waits, which started nothing.

`./builds`: a Workers Build's log, read by its UUID with a user-owned token
(Workers CI read; the Builds API refuses every account-owned one).
`buildLog({CF_ACCOUNT, token}, uuid, {fetch?, caught?})` reads every page and
answers the lines, or why they are unread; `failure(lines)` names the failing
step and its error, `commitOf(lines)` the commit checked out,
`deployed(failure)` what that step left deployed, and `scrub(line)` replaces
what is shaped like a credential. `logsOf` is the three together.
`./build-events` and yak.sh's `yak admin builds` both read through it.

`./build-events`: `builds(batch, env, {rows, started})` consumes the queue a
Workers Builds event subscription writes to. A failed build of main is reported
to the tracker with its failing step, whichever Worker the subscription names. A
commit's first failure of the host's own Worker (`WORKER_NAME`) is built again
through that Worker's deploy hook, `BUILD_HOOK`. The host lends the `rows` that
receipt is kept in, and `started`, which runs when a build uploaded the Worker
hearing of it.

```ts
import { environment, script, serving } from '@yaks/cloudflare/deployed'
import { hooked, PENDING } from '@yaks/cloudflare/hook'
import { commitOf, failure, scrub } from '@yaks/cloudflare/builds'
import { equal } from '@yaks/testing'

equal(environment(['--env=staging']), 'staging')
equal(script('name = "api"\naccount_id = "a"\n', 'staging'), {
  account: 'a',
  name: 'api-staging',
})

let sha = 'a'.repeat(40)
equal(
  serving([{
    created_on: '2026-01-01T00:00:00Z',
    versions: [{ version_id: 'v1', percentage: 100 }],
    annotations: { 'workers/message': `${sha} fix the sign-in page` },
  }]),
  {
    version: 'v1',
    versions: ['v1'],
    sha,
    at: '2026-01-01T00:00:00Z',
    rollback: false,
  },
)

equal(hooked(200, { success: true, result: { already_exists: true } }), {
  started: false,
  said: PENDING,
})

let lines = [
  `Build commit: ${sha}`,
  '--- deno task check',
  'error: TS2322: Type mismatch',
]
equal(failure(lines), {
  step: 'deno task check',
  reason: 'TS2322: Type mismatch',
})
equal(commitOf(lines), sha)
equal(scrub('API_TOKEN=abc123'), 'API_TOKEN=[redacted]')
```

## Wrangler

`./wrangler`: `WRANGLER` is the argv prefix that runs the pinned Wrangler,
`WRANGLER_VERSION` its version. `command(args)` is the subcommand past any
`--env`; `failure(args, result)` is what a failed run throws, one
`cloudflare api failed` fault whichever endpoint met Cloudflare's outage;
`retried(args, execute, {attempts?, observe?})` runs a step again with backoff
while that outage lasts, if `replayable(args)` says the command leaves the same
state however often it runs; any other command runs once.
`versionMessage(commit, began)` and `beganIn(message)` write and read the
`began:` line a deploy door leaves on a version, and `markIn(name, message)` any
such line, among them `prepared:` (its assets were ready) and `bundled:` (its
bundles were, so uploads could start); `noted(message, ...lines)` adds lines,
cutting the subject so that every line fits the 1,000 characters (`MESSAGE`)
Cloudflare keeps of a message.

```ts
import {
  beganIn,
  command,
  retried,
  versionMessage,
  withoutPins,
} from '@yaks/cloudflare/wrangler'
import { equal } from '@yaks/testing'

equal(command(['--env', 'staging', 'deploy']), 'deploy')
equal(withoutPins(['wrangler']), [
  'env',
  '-u',
  'WRANGLER_CI_OVERRIDE_NAME',
  '-u',
  'WRANGLER_CI_MATCH_TAG',
  'wrangler',
])

let runs = [
  { code: 1, output: '[ERROR] fetch failed' },
  { code: 0, output: 'deployed' },
]
let result = await retried(['deploy'], async () => runs.shift()!, {
  wait: async () => {},
})
equal(result.output, 'deployed')

let message = versionMessage('abc123', new Date(0))
equal(message, 'abc123\nbegan:1970-01-01T00:00:00.000Z')
equal(beganIn(message), 0)
```

## Deploying a Worker and its siblings

`./deploy`: `wrangle(door, args)` runs a Wrangler command for a Worker and
answers its exit code. A `deploy` puts live the siblings the Worker binds, its
object hosts, the Worker itself, then the siblings that bind it. Every other
command runs as Wrangler's own, and a `dev` runs the Workers the door names
together. A `Door` is the Worker's shape as data: its directory, its siblings
and which go last, the files it serves, an address that answers when it is well,
and the functions that bundle it and make what a bundle reads.
workers/yak/wrangler.ts is one.

- Everything is prepared at once: installs, bundles, reads of what serves. An
  upload waits for all of it (`./lanes`: `readiness` starts what a bundle reads,
  `timed` logs what making it took).
- A Worker whose serving version was made from the same inputs is not uploaded
  again. Its message carries their digest: the config, the modules, the assets,
  the files of its container images, the flags and the pinned Wrangler. The main
  Worker's serving version is deployed again under the new commit instead.
- A container image is named by its Dockerfile and the files that copies, and
  built only when the registry has none under that name (`./image` `imaged`). A
  Dockerfile's stage named `base` is an image of its own, named the same way
  (`./upload` `baseDigest`), so put large layers there: a change to the code
  copied over it neither builds nor pushes them again.
- A sibling whose image cannot be made keeps the version it serves while
  everything else goes live. The deploy then fails, naming it, so it is
  reported.
- Every Worker is uploaded serving nothing, and none goes live until Cloudflare
  has accepted them all, so a refused upload leaves everything as it was. Each
  is then put live in order and given its triggers (`./steps` `stagedDeploy`). A
  Worker with containers is uploaded as a check, then deployed whole at its
  turn. A new Worker, a pending Durable Object migration, or a binding to
  something new in the same deploy can't be checked ahead, and also deploys
  whole at its turn. When the door's probe gets no answer or a 5xx, Durable
  Objects take the new code at once rather than on their deferred schedule.
- Wrangler attaches the queue consumers a config names and never detaches one it
  stopped naming, and Cloudflare refuses an upload with no `queue` handler while
  one is attached. A Worker refused for that waits for its turn to go live, is
  then detached from the queues its config no longer names, and deploys again
  (`./consumers`). The queues and their messages stay.

`./guard` decides which commit may go live, since builds finish in any order:
`seen(root, live)` says whether each live commit is ahead of the checkout's, and
`superseded(seen)` says why this one must not deploy, or null.

```ts
import { superseded } from '@yaks/cloudflare/guard'
import { readiness } from '@yaks/cloudflare/lanes'
import { equal } from '@yaks/testing'

let head = 'a'.repeat(40), sha = 'b'.repeat(40)
equal(superseded({ head, live: [{ sha, ahead: false }] }), null)
equal(
  superseded({ head, live: [{ sha, ahead: true }] }),
  'bbbbbbbb is live and ahead of aaaaaaaa',
)

let made: string[] = []
let ready = readiness({
  packages: async () => made.push('packages'),
  assets: async () => made.push('assets'),
})
await ready.all
equal(made, ['packages', 'assets'])
```

## Releasing a Worker under names it keeps

`./release`: `release({root, tag, needs}, args)` runs Wrangler for a Worker
whose published code never changes, such as the model executor (workers/model).
Each release has its own Worker and Workflow name, so work one accepted finishes
on the code that accepted it. A `deploy` publishes a release that has none, does
nothing for an unchanged one, and refuses a changed bundle under a published
name. The bundle's hash rides in the version's message after `tag`, and `needs`
is the service binding a release must have before it is published.

## A container's toolchain image

`./toolchain`: `based({root, wrangler, dry})` builds and pushes `root`'s
base/Dockerfile under the `base-<hash>` tag its wrangler.toml pins, when the
registry has none. A Worker deploy only names the tag.

## Confirming a deploy

`./confirm`: `confirm({root, name, canary, failed})` deploys a Worker whose
bundle or wrangler.toml changed, unless a newer commit is live, then asks its
`canary` every thirty seconds until it arrives. One that failed, or is missing
after ten minutes, is reported and fails the build; the new version stays live.
workers/tracker deploys with it.

## Source maps

`./source-maps`: a Worker version's source maps after Cloudflare stops answering
them (it answers only the newest upload's).
`keepMaps(bucket,
script, sha, dir, root, like)` keeps a bundle's maps under its
Worker and commit, sources named from `root` and their text left out (Git has it
at the commit). Where the Worker named `like` kept maps at that commit, only
those that differ from its are kept. `keptMaps(account, bucket, headers)` reads
a version's back by its id, through the commit its message leads with, or says
why there are none. It asks `headers` again when Cloudflare answers 401, since a
Wrangler sign-in lasts about an hour. Given `{ shelf: shelf(dir) }`, it keeps
the 20 versions last read in `dir` and asks Cloudflare for none of them again.

```ts
import { keepMaps, mapsKey, unpacked } from '@yaks/cloudflare/source-maps'
import { equal } from '@yaks/testing'

let dir = await Deno.makeTempDir()
try {
  await Deno.writeTextFile(
    `${dir}/worker.js.map`,
    JSON.stringify({ version: 3, sources: ['worker.ts'], mappings: 'AAAA' }),
  )
  let kept = new Map<string, Blob>()
  let blobs = {
    put: async (key: string, body: BodyInit) =>
      void kept.set(key, body as Blob),
  }
  equal(await keepMaps(blobs, 'api', 'abc123', dir, dir), 1)
  let bytes = await kept.get(mapsKey('api', 'abc123'))!.bytes()
  equal((await unpacked(bytes))['worker.js'].sources, ['worker.ts'])
} finally {
  await Deno.remove(dir, { recursive: true })
}
```

## Limits

This package holds no token, keeps no state and decides nothing about what a
caller shows a person. Which names to buy, which records a zone holds and which
Workers a deploy puts live belong to its callers:
[@yaks/domains](../domains/README.md) asks `./registrar` for a registry, and
[@yaks/admin](../admin/README.md) runs yak.sh's commands.

## Application scripts and resources

`./app-scripts` reads, uploads and deletes scripts in a dispatch namespace and
sets, lists and deletes their secret bindings. The uploader packages the entry
module, application modules and metadata supplied by the platform.
`./app-resources` finds, creates, counts and deletes D1, R2 and Vectorize
resources by the stable name reserved for the app's binding. Both use the
account credential or the host's private account relay.
