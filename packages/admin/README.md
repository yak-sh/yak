# @yaks/admin

Platform operations on yaks.app as a selected connection: sign-in links, fee,
stores, deploys, logs, rollback and revert, and the platform admin's reads of
every space. It is unpublished: a plugin of yak.sh's own `yak`, whose commands
are `yak admin …`. Sign-ins belong to
[@yaks/connections](../connections/README.md), not to admin.

## Terms

Space, app, directory, kernel and Operator are
[@yaks/platform's](../platform/README.md#terms), and
[tool](../graph/README.md#data-model) is @yaks/graph's.

- A **command** is one `yak admin` tool.
- The **selected account** is the saved yaks.app connection a command acts as:
  the one `--as` names, else the default.
- The **platform admin** is the account `admin@bot.yak.sh`.
- A **test account** is an `@bot.yak.sh` address other than the platform admin.
- The **forwarding service** is the separate process that holds the platform
  admin's sign-in and passes requests on.

The deploy catch-up, the usage watch, the credit watch and a push's base version
are defined in their own sections.

`@yaks/admin/store-rules` lists the migration rules the hosted store loads.
Their move functions belong to the packages that own the affected data.

## Commands

```sh
yak auth yaks.app
yak admin fee
yak admin query try/vale '.doc' --as admin@bot.yak.sh
yak admin errors --as admin
```

An app-store `.phone` query finds phone records in that app, such as contact
phones; it does not find the app’s assigned texting line. Use
`number_status(space)` to list the space’s held numbers and their assignments
([Phone Numbers](../../plugins/yaks-app/skills/numbers/SKILL.md)).

A command names a store as `<space>/<app>`, or a bare space for its front page.
`storeUrl` is the address that names:

```ts
import { apex, storeUrl } from '@yaks/admin'
import { equal } from '@yaks/testing'

equal(
  storeUrl('ada/recipes', '/query', 'yaks.app'),
  'https://ada.yaks.app/recipes/api/query',
)
equal(storeUrl('ada', '/query', 'yaks.app'), 'https://ada.yaks.app/api/query')
equal(new URL(apex('/api/fee')).pathname, '/api/fee')
```

## The admin's pages

`./admin-door` answers `/admin` on the platform's own host and the funnel's data
at `/api/funnel`, for an owner of the platform's space alone. `adminDoor` takes
what `./admin-host` names: the host's directory, sign-in, Operators, visitor
counts and support contracts. A look into a store or a person's connections only
reads, and is recorded before it is answered.

Every list takes a query in `q` and a named order in `sort`
([@yaks/ux `Refine`](../ux/README.md#refining-a-list)). People, Spaces and Apps
open newest first, and the directory answers their query, so a search covers
every page of the list.

## Publishing completed work on bot.yak.sh

Review the task and write a public title without customer names or contents. Use
the operator's handle from [team.js](../../apps/bot/team.js). For example, to
publish a book preview improvement, send this edit to `graph_apply` with the
task's ID in place of `T-…`.

```json
{
  "edits": [{
    "id": "T-…",
    "set": {
      "public_work.operator": "printbound",
      "public_work.title": "Zoom in on any page of a book preview"
    }
  }]
}
```

Remove the title with `"set": { "public_work": null }`. The machine's
`GET /bot/work` returns only `public_work{operator, title}` on the 60 most
recently completed listed tasks. Reopening or cancelling a task removes it from
the feed. The [app worker](../../apps/bot/worker.ts) serves the feed at
`/work.json` through the space's tunnel. The machine opens `/bot/work` in
`@yaks/tunnel` under `callers.app.routes`.

The route answers the operator and title, and nothing else of a task:

```ts
import { routes, WORK } from '@yaks/admin/routes'
import { equal } from '@yaks/testing'

let task = {
  entity: { eid: 'a' },
  doc: { title: 'A private name' },
  public_work: { operator: 'bookshop', title: 'Zoom into any page' },
}
let [feed] = routes({ graph: { read: () => Promise.resolve([task]) } })
equal([feed.method, feed.path], ['GET', WORK])
let res = await feed.handle(new Request(`https://a.test${WORK}`))
equal(await res.json(), [
  { operator: 'bookshop', title: 'Zoom into any page' },
])
```

## The account an operation uses

`yak auth yaks.app` signs in. Without `--as`, an operation uses the connection
whose account matches the configured person's email, else the oldest yaks.app
connection. The default is computed, never remembered; another sign-in does not
make a throwaway replace the person's account.

```sh
yak auth yaks.app
yak admin fee
yak admin query try/vale '.doc' --as admin@bot.yak.sh
yak admin upload probe/notes ./attachment.pdf --as probe
yak admin upload probe/notes ./invoice.pdf --private --buyer <customer-eid> --mime application/pdf --as probe
```

`--as` accepts the full account address or an unambiguous local part. Admin has
no account list, login, logout, use, whoami or generic tool verb, and no
`--owner` or `--admin` flags. Connector and app commands use the CLI's ordinary
command path with the same optional `--as`.

`yak app_list` without `--space` shows the spaces the selected account can open.
On the shared box, `yak app_list --space checks --as checks` uses the account
that holds a seat in `checks`.

## The Operator's model

`yak admin model` reads the model every yaks.app Operator runs on, and
`yak admin model <O- id or name> [--provider <name>]` sets it from the next
turn, with no deploy: this graph's row of the model is copied whole to the
directory, its price beside it, and the directory's base persona names it
(@yaks/operator/operator-model). A row here with no price takes its list price
first, so this graph's row stays the one source.

`yak admin calls [model]` reads or sets the model that answers every Operator's
calls, who takes a hard request it hands off (`--backend`) and the model that
says answers aloud (`--speaker`). It needs the platform role.

`yak admin speech-setup <provider> <model>` checks that a speech provider takes
the session a call sets up: yaks.app opens that model's stream with its own key,
sends the messages a call sends as it opens, no audio, and prints what was sent
and what came back (@yaks/speech `checkSetup`). Run it after changing what a
setup sends. It needs the platform role.

```sh
yak admin speech-setup openai gpt-realtime-2.1-mini --as admin@bot.yak.sh
```

## Selling as the house

`yak admin house <space> [on|off]` reads or sets whether a space sells as the
house, on the platform's own Stripe account (workers/yak/sell.ts `houses`).

## Inventory for file migrations

Use the platform directory to select released apps in active spaces. An app can
retain its files and release version after its space goes into the trash. Join
through `app.space` for the current space address.

```sh
yak admin query yak/platform \
  '.app.version>0&!trashed&.app.space.space&!app.space.trashed&.fields=app.slug,app.space.space.slug' \
  --as admin@bot.yak.sh
```

With `app_list`, take `apps` only from entries whose `trashed` field is null in
`value.spaces`. Keep each file call's errors. If a space goes into the trash
while a migration is running, skip its remaining apps.

## The platform admin's reads

What yaks.app's admin pages, sweeps and Operator read of every space. The kernel
imports each as `@yaks/admin/<name>`, and @yaks/platform imports none of them.

- `census`: the directory rows an admin page draws and what each person, space
  and app uses, read by key through whatever answers the directory's queries
- `admin-directory-view`, `admin-spending`, `admin-letters-view`,
  `admin-replays-view`: the People, Spaces and Apps lists, Spending, Letters and
  Replays pages
- `calls`: how every Operator's calls are answered, read and set by an owner of
  the platform at `/api/operator-calls`, over a host that lends its directory
  and which speech providers are on
- `graves`: a page of the directory's tombstones laid in a window, each with
  what still tells of it: its death's transaction, last journaled components and
  retained trash copy
- `sweep-stores`: the admin mover endpoint and fleet store inventory, including
  sample and visitor stores
- `sweep-doors`: `sweepDoor(req, host)`, the platform owner's doors onto every
  store, account and space: moving, relocating, copying and querying a store,
  trashing an account, and reading idle spaces, graves and an app's `uses`
- `mover`: what the store mover answers: a store a sweep asks, a rule's name,
  and where a rule stands in a store
- `hosted-vocab`: the words a yaks.app store keeps, `admin_budget`, `admin_fee`
  and `admin_action`, which `vocab` declares with the rest
- `rates`: `admin_budget` and `admin_fee`, over the `directory` a host lends,
  which only reads, or the `rates` it lends, which can also set. `./tools` lends
  them as a saved account (account-rates.ts). yaks.app's Worker takes this
  module as this package's tools, and its Operator offers the reads to the
  platform's admin alone

## Records of privileged requests

Privileged Operator reads, Operator store copies and move requests are recorded
in the directory as
`admin_action{person, operation, space, target, store,
rehearse}`, with the
actor, instrument and time in `created{by, via, at}`. They record the authorized
request before dispatch. Read them with
`yak admin query yak/platform '.admin_action ?created' --as admin@bot.yak.sh`.

## Permissions

Store queries, writes, uploads, fee, house, model, client, tunnel and migration
requests send the chosen connection's bearer. The platform checks that account's
existing permissions. Infrastructure operations (`deploys`, `errors`, `tail`,
`rollback`, `revert`) use yak.sh's credentials and require the selected account
to be the platform admin or the configured person's own email. The Cloudflare
ones (`tail`, `rollback`) run Wrangler with the person's own sign-in as that
person; as the admin they run it with the secret `CLOUDFLARE_ADMIN_TOKEN` from
yak.sh's vault, an account-owned token holding Workers Scripts read and write
and Workers Tail read, so Cloudflare's audit log names that token rather than
the person.

`deploys`, and the history `rollback` chooses from, ask Cloudflare's API
directly with that token, whoever asks. Finding the commits that moved data is
the slowest part of the read in a checkout with a long history; Git answers it
several times faster with changed-path filters:
`git config commitGraph.changedPaths true`, then
`git commit-graph write --reachable --changed-paths`.

## Errors and logs

`errors` reads through the signed tracker door configured by `@yaks/tracker` in
`tracker.json` beside this graph (or this config's own tracker plugin). The
remote URL and vault reference come from that config. It lists every unresolved
bug (not resolved or archived), however old, newest first, from every tracker on
yaks.app: the platform's and each space's it lists (@yaks/tracker
`./everywhere`), read in parallel. SPACE names the space whose tracker holds a
bug, the `--scope` that `bug show` and `bug resolve` take, or `platform`; a
tracker that could not be read is said on a `Not read` line. There is no time
window by default; `--since`, a duration such as `10m` or a time such as
`2026-12-22T17:22:08Z`, optionally narrows by last seen. The header counts the
matching bugs; counts and first seen cover each bug's lifetime. Each row says
whom the bug reached: people, test accounts only, or no person recorded. The
last lines time the fixes: the median and worst time to fix (first seen, or its
regression, to resolved) of the bugs resolved in the window, a week without
`--since`, and how long the oldest open bug has been open. `--resolved` includes
each resolved bug’s full explanation, for reviewing fixes. Then people's letters
in the same window: each letter a person wrote to the platform's addresses
(bot.yak.sh, yaks.app), how many have a reply in their thread with the median
and worst time to that reply, and every one still waiting, oldest last. A letter
that needs no answer is archived (`archived{}`) to leave the list; cancelling
the task the letter filed (@yaks/mail) archives it.

```sh
yak admin errors --as admin
yak admin errors --since 14d --resolved --as admin
yak admin errors --since 2026-12-22T17:22:08Z --as admin
```

`logs` reads what yaks.app's Workers did, as Workers Logs keeps it for a week,
with yak.sh's own read-only token: the secret `CLOUDFLARE_WORKERS_LOGS_TOKEN`
(Workers Observability read on the yaks account, nothing more). It needs no
yaks.app account, so the session fixing a bug reads its evidence itself
(`./observed`, over @yaks/cloudflare `./observability`). A ray answers the whole
of each trace its request belongs to, across Workers; a trace answers itself; a
window (`--since`, a duration such as `10m` or a time; `--until`, a time; an
hour by default) takes `--service`, `--match` and `--errors`. Each event is one
line, oldest first: its Worker, kind (invocation, span or console line),
outcome, status, wall and CPU time, message, a console line's own fields, and
the ray, request, trace, span, Durable Object and version ids.

A request refused in front of a Worker leaves no line there. So a ray,
`--hostname` or `--path` also lists what Cloudflare's edge answered in the same
window (@yaks/cloudflare `./edge`): each request's status, cache status,
security action and user agent, and each firewall event, under a line saying how
many of each. It reads the zone's analytics with the secret
`CLOUDFLARE_ZONE_ANALYTICS_TOKEN` (Analytics Read on the yaks.app zone, nothing
more). A custom domain's requests are rows of that zone too. Requests are kept
90 days and firewall events 31, and the data is sampled: a missing row proves
nothing.

Only those fields are shown, with the credentials an address carries hidden
(@yaks/tracker `redacted`): no addresses or places, and no header but the edge's
user agent.

```sh
yak admin logs --ray a6684244dac669cd
yak admin logs --since 2026-12-07T21:35:39Z --until 2026-12-07T21:35:51Z --service yak --match /mcp
yak admin logs --since 2026-12-22T22:35:29Z --until 2026-12-22T22:35:32Z --hostname printbound.net --path /send.ts
yak admin logs --since 2026-12-22T14:52:00Z --until 2026-12-22T14:56:00Z --match r2_ --slow 5000
yak admin logs --since 10m --match /api/ai/run --errors
```

## Letters and news to Operators

`yak admin letters @changelog.md --as admin` starts a trial of every Operator's
email between visits (@yaks/mail/outreach-trial): one directory row, which the
directory writes as one batch on the Operator's own model and reads back onto
the admin's Letters page, one letter a space beside what its Operator was told.
Nothing is sent.

`yak admin news <space> '<words>' --app <slug> --as admin` tells one space what
yaks.app changed that bears on its apps (@yaks/mail/platform-news): its Operator
is started on it, on the `platform` channel, and the words ride once on the next
write of the agent its person connected.

## Build logs

`builds` reads one Workers Build's log by its UUID (the last segment of the
build link a failed-build report carries): the commit, the failing step and its
error, what it left deployed, then the last lines (`--lines`, 200 by default),
each scrubbed of credential-shaped text. It reads with the key of yak.sh's
`cloudflare-build-logs` connection, a user-owned Workers CI read token, through
@yaks/cloudflare `./builds`, the reader yaks.app's consumer uses with
`BUILD_LOG_TOKEN` (`./built`).

```sh
yak admin builds 138a9d6e-1a6b-4354-9257-a06f361d7e3e
```

## Keys kept as Worker secrets

`@yaks/admin/graph` lends its host two keepers
([@yaks/host](../host/README.md)). `oauth-client` registers a pasted client ID
on yaks.app as the public OAuth client its place names (`x-ads`), as the
platform admin. `worker` keeps a Worker's secret: a key pasted for
`<script>/<NAME>` becomes a secret of that Worker on the configured Cloudflare
`account`, put with `CLOUDFLARE_ADMIN_TOKEN` from the vault.

```ts
import { keepers } from '@yaks/admin/graph'
import { equal } from '@yaks/testing'
import { ramVault } from '@yaks/secrets'

let host = { vault: ramVault() }
equal(keepers(host).worker.waiting?.(), 'waiting for an account')
let { worker } = keepers(host, { account: 'a1' })
let refused = await worker.keep('yak', 'value').catch((e) => e.message)
equal(refused, 'a Worker secret is <script>/<NAME>, not yak')
```

## Sending rows to a space

`@yaks/admin/graph` also lends its host the `yaks.app` remote
(`@yaks/host/remotes`), which `task_move` sends tasks through. It takes
`<space>/<app>` or a space, checks it against the platform directory, and reads
and writes that space's Operator store as the platform admin. Writes keep the
stamps the rows carry. A store running code older than this refuses the move.

## Keeping the platform admin private

On the shared box, `@yaks/admin` config names `forward` as
`http://127.0.0.1:5176`. Selecting `--as admin` or `--as admin@bot.yak.sh` then
passes requests through `bin/admin-forward.ts`; a CLI or MCP process receives
only this transport address. The admin's connection is removed from the shared
graph and vault after migration. Ordinary account selection, including the
owner's own connection, stays with @yaks/connections. On yak.sh, a `yak` command
in an agent session calls yaks.app as `checks@bot.yak.sh` by default. An MCP
server acts as the account its `--as` names: yak.sh's `yaks.app-agent` server
runs `yak mcp --host yaks.app --as admin`, which holds no seat in `checks`. A
local MCP client can set up checks with `yak mcp --host yaks.app --as checks`.
For an exact act the owner asked to have recorded as theirs, use `--as` with
their email. Their separate sign-in stays available.

`yak-admin-forward.service` runs a bundled copy of that entry under the separate
`yak-admin` Unix identity. Its root-owned code and runtime live in
`/usr/local/lib/yak-admin`. The bundled Homebrew runtime uses a root-owned copy
of its shared libraries under `lib/` there, invoked through the system ELF
loader; it loads nothing from an agent-writable home directory. Its private
`account.json` lives in `/var/lib/yak-admin`, directory 0700 and file 0600. The
record holds the existing OAuth provider/client description and tokens,
including the website session. The service refreshes through @yaks/oauth and
persists cookie renewal there. Credentials never enter its command line or
environment.

Neither `yak land` nor a yak.sh restart touches this service: its code is a
root-owned copy on purpose, so the agent's checkout can't change what holds the
admin's credentials. After landing a change to `forward.ts` (a new `/api/*` door
the admin tools call, say), or to anything it imports, rebuild and install it
from the landed checkout, or the old copy answers the new door with
`403 Choose a platform control door`:

```sh
deno bundle bin/admin-forward.ts -o .scratch/admin-forward.js
sudo cp /usr/local/lib/yak-admin/forward.js /usr/local/lib/yak-admin/forward.js.before-$(git rev-parse --short HEAD)
sudo install -o root -g root -m 0644 .scratch/admin-forward.js /usr/local/lib/yak-admin/forward.js
sudo systemctl restart yak-admin-forward.service
```

The forwarding door accepts only HTTPS platform control and built-in store
paths, including browser visits to `/admin` on the apex and looks at the
platform owner's pages (`yak admin browse --look`). The private service
authorizes those visits with its OAuth grant. The remote browser receives a
short-lived cookie scoped to `/admin`, or for a look, the owner's ten-minute
read-only sign-in that the kernel records (look.ts). The service never follows
redirects and strips credential headers and plaintext credential echoes from
responses.

The forwarder refuses a web page open in a browser on the box: a request for a
public hostname pointed at `127.0.0.1` (DNS rebinding), or a write from another
origin, gets a 403 before anything else is read (`foreign`, `@yaks/api/access`).
It does not check which program calls it. Any process on the box, a test run or
a package's install script included, can send a request through `127.0.0.1:5176`
and have it signed as the platform admin, within the paths `forward.ts` allows.
Unix ownership keeps the credentials out of agents' files, logs and environment,
but it is not a boundary against agents: they have unrestricted sudo, so they
can read the record or become any user a socket would admit. A credential that
agents must not be able to use belongs off the box.

## Space comps

`comp` grants a space the Plus or Pro plan without a subscription. Only the
platform role may grant or revoke it. A comp records its reason and the actor
who granted it; the higher of its tier and the subscription's tier applies.
Revoking the comp leaves the subscription and referral rewards intact.

```sh
yak admin comp ada --as admin@bot.yak.sh
yak admin comp ada plus 'partner site' --as admin@bot.yak.sh
yak admin comp ada revoke --as admin@bot.yak.sh
```

## Space plans

`plan` reads a space's plan: the tier it is on, its period, how it is paid and
whether a subscription stands behind it. With a tier and two days it gives the
space the Plus or Pro plan for that period with no subscription, for an
organization that pays a paper invoice by check. The plan ends on its own when
the period runs out, and giving the next period renews it. A plan a Stripe
subscription holds is not replaced. Only the platform role may give one.

`paid` records money that came outside Stripe, in dollars, as one
`plan_payment{space, cents, currency, at, method, reference, from, until, by}`
row against the plan's current period. `--method` is `check`, `transfer` or
`cash`; `--at` is the day it came, today when left out. The read lists the
period's payments and says whether the space is paying: its plan gives a paid
tier and either its subscription is paid up or a payment covers today
(@yaks/billing/plan-payment `paying`). A comp, a trial and a period given but
not yet paid are not paying.

```sh
yak admin plan ada --as admin@bot.yak.sh
yak admin plan ada pro 2026-12-21 2027-12-21 --as admin@bot.yak.sh
yak admin plan ada paid 4190 --method check --reference 1042 --at 2027-01-12 --as admin@bot.yak.sh
```

## Support conversations

`yak admin support <thread>` shows the conversation and the page trail shared
with the opening message. When the person included a screenshot, use
`yak admin support <thread> --screenshot .scratch/feedback.jpg` to save the
private JPEG to a new file in an existing directory. Reading the thread and
downloading its screenshot both require a platform owner. With `--fix <commit>`,
the answer and the person's thread show whether the commit is on main and in the
live kernel release. These facts are checked when the thread is read, including
immediately after posting. If either check is unavailable, the thread says so;
the reply is still posted as written.

A write first returns one review, without posting or closing the thread, when
the thread has a platform answer or its reader was sent something lately. It
holds the whole conversation, what that reader was sent, the draft and one
`seen` mark:

- The answer to a thread an agent opened, such as an Operator's report, goes to
  that agent. The review lists what support told the same space in other threads
  in the last week.
- For a person's own thread, it lists the last week of letters, texts and alerts
  they were sent (or their last 10), with their replies.

Each message is listed by date and title, and each other thread once, by its
latest answer. The few closest to the thread's subject are shown whole, and the
review says how to open the others. Revise or drop the draft if it repeats
something. To post, repeat the command with `--seen <mark>`. If an answer
arrived in the meantime, the command shows the updated conversation and returns
a new mark.

### The owner's copy

`support` with text, a fix or `--complete` reaches whoever filed the thread:
their Operator, which decides whether to tell them, or their connector agent.
With `copy` set, yak.sh sends the first address listed a copy of the
conversation as letters from `copyFrom`, the way @yaks/mail's `bcc` copies
letters and @yaks/phone's `copy` copies texts. A person's words are sent as
their feedback letter arrives, and an answer as it is given. Each conversation
is one mail thread, its subject the person and what they asked. Each letter
leads with the messages not yet sent, who wrote them, and the current outcome. A
reply quotes the preceding message below the new material, using email quotation
markup in HTML and `>` in plain text. It does not repeat the opening request in
every reply. No copy is sent for a thread the owner opened himself, one opened
by someone signed out, or one of a test account (@yaks/platform/bots `testIs`).

```json
{
  "use": "@yaks/admin",
  "with": { "copy": ["owner@example.com"], "copyFrom": "support@bot.example" }
}
```

## The funnel report

`funnel` leads with the customer goal's number: outside people who built a first
app, for each week from the one the window starts in, counted from the
platform's directory (@yaks/visits/firsts), an app a space's Operator made
credited to the person its session was for, read from that space's Operator
store, with where that week's people came from: the campaign, the app's badge,
the inviter, the assistant, the home page or the way they signed up (`arrived`
on their row; `unknown` for anyone who signed up before it was kept). Then it
reads yaks.app's own funnel through the query /admin/funnel shows
(@yaks/visits/admin-funnel): first how far strangers got, from a home page
visit, through a connector or a build begun in the home page's box, a first
sign-in and a first app, to coming back, and the stage most of them stop after;
then each step people took from a time or a duration back, with its share of the
step it follows, the sites and calls to action, and the home page's visits,
clicks, sign-ups and checkouts by campaign and by variant. The campaign split
also shows first apps and first deploys, and lists tagged test visits and
test-account activity by campaign separately. The report lists who signed up and
where they came from. Steps crawlers, agents' scripts, `@bot.yak.sh` test
accounts, people signed in (`signed_in`) and signed-out browsers on a network
the platform's owner was signed in on that day (`owner_network`) took are listed
apart and are in no other count. Home page visits from before 2026-12-24 07:00
UTC are a line of their own, since nothing kept tells the owner's signed-out
browsers from strangers' in them.

```sh
yak admin funnel 2026-11-07T00:00Z --as admin
yak admin funnel 24h --as admin
yak admin funnel 2026-09-14T00:00Z --as admin   # first apps for each week since Sep 14
```

## Throwaway test accounts

`throwaway` runs one shell command as a test account. It creates a random
`@bot.yak.sh` address, or uses the name supplied, signs in through the same
OAuth authorization as `yak auth`, runs the command with `YAK_AS` naming the
account, and removes the connection when the command ends. Its sign-in code
arrives in this graph's mail. It answers the command's exit code. Nothing
outside that command's process tree runs as the account. The account enters
recoverable trash on yaks.app when the command ends, retaining what it made.

```sh
yak admin throwaway 'yak about' --name reviewer
```

A name that already has a connection uses it and leaves it in place. A process
killed before it ends can leave its connection behind, which selects nothing
without `--as`. Its account and credentials stay available for recovery; no
sweep permanently erases either. Restore a trashed test account with
`yak admin erase <address> --restore --as admin@bot.yak.sh`. A test account to
keep across commands is an ordinary sign-in:

```sh
yak auth yaks.app --as reviewer@bot.yak.sh
yak admin query checks/notes '.doc' --as reviewer
```

## Relocating far stores

`relocate` says the colo each store's object stands in and marks one outside the
kernel's own colos (ORD, IAD) far, since the kernel makes every call a store
answers. `--move` moves each far app's store to a new object beside the kernel
(workers/yak/relocate.ts): the new object is first reached from the kernel, and
one that stands far anyway is passed over for another name before anything is
copied. It reads every entity the store held again through the new one.

```sh
yak admin relocate --as admin@bot.yak.sh
yak admin relocate ada --move --as admin@bot.yak.sh
```

## Erasing a test account

`erase` moves a test account and its owned test spaces to recoverable trash. Its
saved data, memberships, credentials and shared names remain held. Existing
credentials cannot be used while its account is trashed. `--restore` brings the
account back with those same credentials; restore its spaces separately.
`--check` previews the affected spaces. Only a person's separate confirmation
through the returned page permanently purges it. Personal accounts and protected
fixtures are refused.

```sh
yak admin erase t133860@bot.yak.sh --check --as admin@bot.yak.sh
yak admin erase t133860@bot.yak.sh --as admin@bot.yak.sh
yak admin erase t133860@bot.yak.sh --restore --as admin@bot.yak.sh
```

## Browser-only operations

The code sign-in retains `website_session` inside the connection's private OAuth
record. Normal browser OAuth returns no website session. `delete`, `accept` and
`link` require that retained session and explain its absence rather than trying
to turn an OAuth bearer into browser authority.

```sh
yak auth yaks.app --as reviewer@bot.yak.sh
yak admin accept E-123 --as reviewer
yak admin link --days 90 --as reviewer
yak admin delete reviewer --as reviewer
```

The website's renewed cookie is written back under the same OAuth record's vault
lock. A `@bot.yak.sh` account other than the admin, the demo account `yourname`
included, whose session is missing or has expired signs itself in again when a
browser-only act asks for it: it asks for a code, reads the letter from this
graph's mail, and keeps the new session in the same record
(@yaks/connections/yaks-app `botSession`). Neither the bearer nor the cookie is
included in graph text or tool answers. `delete` reads the website's list of
what would be destroyed before submitting the space's name back to its deletion
form.

## Browsing a page

`browse` opens a page of yaks.app in Cloudflare's browser (browse-door.ts,
through the yak-browser Worker), signed in with the selected test account's
website session, or with a cookie scoped to the admin directory. It takes the
steps a person would: tap, type, press a key, swipe, open a phone's keyboard,
clear a field, wait, take a screenshot. Each screenshot is written to `--to`
(default `.scratch/browse`), the last as `end.png`; the answer says the status,
the page's errors and its text. An error with a stack prints its frames under
its message. The window is a phone's, 390 × 844 with touch, unless named.
`browse` defaults to the `checks` space as `checks@bot.yak.sh`. Platform tests
use fixture apps with made-up data in `checks`. Invite a dedicated test account
to a fixture app to exercise a member role, accept its invitation and select the
account with `--as`. When working on an app, use its draft and `app_preview`.
Use `--as admin` for read-only investigation of production reports on `/admin`
pages. App store commands targeting `checks` also default to
`checks@bot.yak.sh`. `--html <file>` shows a page as a checkout draws it, before
it deploys: the browser answers the page's first load with the file
(@yaks/serving/still makes one), and everything else comes from yaks.app.

Use `--mockup <directory>` to open a mockup with its own stylesheets, scripts,
and images. The page path is relative to the directory and defaults to
`index.html`. The browser serves the directory on an isolated origin for the
visit. The upload includes up to 2,048 regular files and 32 MiB, with dotfiles,
hidden directories, and symlinks skipped.

```sh
yak admin browse /checks/updates --html .scratch/updates.html
yak admin browse 02-layout.html --mockup ~/shared/mockup --to .scratch/browse/mockup
yak admin browse /manage/checks/operator --as checks
yak admin browse /admin/spending --as admin
yak admin browse /manage/checks/operator --as checks --steps \
  '[{"tap":"textarea"},{"keyboard":336},{"shot":"keyboard"}]'
yak admin browse https://checks.yaks.app/ --width 1280 --height 800 --touch=false --as checks
```

To inspect a space's Connections page, open its entry under **Spaces** in
`/admin` and follow **View Connections as** for its owner. Pass the resulting
address to `yak admin browse --as admin` to inspect it in an isolated browser.
Catalog search and connection details use the selected owner's data. The view is
read-only and uses the admin's sign-in. It shows each MCP server by its origin
alone, and no text on it holds a server's path or query, where a hosted server's
URL may carry the account's secret. Each inspection is recorded as an
`admin_action` (`connections_inspect`, naming the space and the person) before
it is drawn, and one that cannot be recorded is refused.

To inspect a space's Operator store, open the space in `/admin` and follow
**Inspect … store**. `/admin/<space>/_web` is @yaks/browse with @yaks/inspect
and the views of every plugin the store composes, over every row, whoever's it
is. It only reads. Each query and socket is recorded as an `admin_action`
(`operator_inspect`, naming the space) before it is answered, and one that
cannot be recorded is refused.

For an agent, `/admin/_web` is the directory's own store in the same inspector,
and no page of the admin links to it. Each query and socket is recorded as an
`admin_action` (`directory_inspect`).

A visit's reply streams back across several hops, and now and then one of them
stops passing bytes partway. The browser beats every two seconds, so a reply
silent for eight seconds was lost on its way. The kernel reads every reply to
its end whatever the hops after it do, and keeps it under the visit's id for a
day (@yaks/browser/render `keptKey`). `browse` then asks for the kept reply by
that id if the original connection is interrupted or times out, even before
headers arrive. It gives the lookup a short window of its own when the original
deadline has passed. A visit whose steps already acted is answered without being
taken again. If the reply cannot be recovered, a read-only visit is sent again,
and one with actions reports that the page may already show its steps.

A visit's waits may add up to five minutes, enough to watch an Operator's turn
to its end. An `until` step waits for an element or words to show and goes on at
once, so the browser, billed while it is open, closes sooner than after a long
`wait`. A step with `in` acts inside the frame that selector names. This one
starts a real build as a stranger, which spends model time and counts against
the day's builds by our own checks:

```sh
yak admin browse / --stranger --steps \
  '[{"type":"A tip calculator","into":"[data-home-talk] [name=say]"},
    {"tap":"[data-home-talk] [type=submit]"},
    {"until":"text=Open it","in":".Home_TalkFrame","within":240000}]'
```

A `code` step signs a stranger in within one visit. It names the `@bot.yak.sh`
address the earlier steps asked a code for; `browse` reads the code from the
letter this graph's mail pull files (`codeFor`), sends it to the open visit by
its id (`PUT /api/browse`), and the browser types it once it arrives:

```sh
yak admin browse /login --stranger --steps \
  '[{"type":"t1@bot.yak.sh","into":"[name=address]"},{"press":"Enter"},
    {"code":"t1@bot.yak.sh","into":"[name=code]"},{"press":"Enter"},{"wait":2000}]'
```

The keyboard step shrinks the window by the keyboard's height, which is what a
phone does for a page that asks to be resized; a headless browser has no
on-screen keyboard of its own.

## Filming a page

`film` films a page of yaks.app at 60 frames a second with its sound, signed in
as a test account (@yaks/browser, Films). Chromium runs in a container on
another host (`--machine <ssh host>/<container id>`) as a low-priority unit that
ends with the command; `ffmpeg` encodes here. That container draws WebGL on the
CPU, so a film takes far longer to make than to watch: 2 seconds of Mossvale at
1080x1920 took 284 seconds. Run `--scout` first: it draws one frame a second
into a directory, to check the steps.

```sh
yak admin film https://try.yaks.app/vale/ --script packages/admin/films/mossvale.json --scout --to .scratch/scout
yak admin film https://try.yaks.app/vale/ --script packages/admin/films/mossvale.json --size 1080x1920 --seconds 20 --to ~/shared/film/short.mp4
```

## OAuth clients

`yak admin client` reads the supplied 1Password references in the terminal
process and writes the client through the selected account's bearer. It is a
terminal command, so no stored call can ask a background process to read
1Password. Runtime credentials come from yak.sh's vault.

```sh
yak admin client google 'op://vault/google/client id' 'op://vault/google/client secret' --as admin
```

## Pushing a directory

`push` makes an app hold exactly a directory's files and deploys them, keeping
the `package-lock.json` the compile wrote beside a pushed `package.json`. A push
that changes nothing deploys nothing. A `*_test.ts` that imports `@yaks/testing`
or a file outside the directory is a test of this repository's suite and is left
out, since an app could not load it (push.ts `repoTest`). So is the directory's
own `deno.json`, the repository's format and lint settings for it
(apps/README.md). Each source directory, account and target remembers its **base
version**: the live version first read, or the version its last successful push
deployed. The record lives under `push/` beside yak.sh's graph, separate from
the source files. A fresh file list leaves that base version intact.

A checkout missing changes to the app folder from `origin/main` cannot push,
even with `--confirm`. Update the checkout first. Local changes on top of main
can still be pushed. Use `app_rollback` to restore a retained release.

A base version behind the live version returns the live files the deploy would
remove or replace and leaves the live version alone. After reviewing that
answer, repeat the command with `--confirm` to deploy the staged files. If live
moves again during the confirmed push, the release is refused.

A base version ahead of the live version means live went back since this
checkout deployed (a rollback through another door). The push then writes
nothing; `--confirm` deploys the directory over what is live.

A file the app holds that matches no text git has of it, and none a push from
yak.sh sent to that path of that app, was changed on the platform. Every push
keeps the texts it sends in `~/.yak/push/sent`, and where it sent them, so bytes
pushed from an uncommitted or unlanded checkout are the app's own source to the
next push and to the deploy catch-up, whichever checkout or account sent them.
The push merges a platform change over the checkout's file, merging JSON key by
key and other files line by line. The platform's side wins where changes
overlap. The push commits merged Git paths and saves merged files ignored by Git
only on disk. Git keeps the previous version, including any local work the push
commits before the merge. An app lockfile both sides changed is regenerated by
the release compiler (apps/README.md).

A file added on the platform is carried into Git too. The deploy catch-up never
deletes a file whose path Git has never held: one it can't carry, such as a 3D
model, stays in the app.

Pictures, fonts and sounds other than `icon.png` are released like any file, so
an installed copy carries them, but a push leaves one the directory lacks as the
app holds it rather than deleting it. A checkout without their bytes
(apps/.gitignore keeps them out of git) pushes the rest, and the release keeps
them. The same holds for any other file git ignores.

```sh
yak admin push apps/mail --space reviewer --as reviewer --message "Send one reminder per appointment"
yak admin push apps/mail --space reviewer --as reviewer --message "Send one reminder per appointment" --confirm
```

## The deploy catch-up

Every push to main is meant to deploy yaks.app through Workers Builds, and
sometimes Builds starts no build for a push at all. The **deploy catch-up** is
this plugin's service: it notices main's head is not live and starts main's
build itself, and it times every deploy. Wrangler reads deployment and version
metadata with `CLOUDFLARE_ADMIN_TOKEN`.

Each minute it reads main's head from origin. Once origin first showed the head
(its push, to within a look) `LATE` (3 minutes; Builds queues a build within
seconds of a push) ago, it reads what `yak` serves with wrangler and compares
the two commits through the build's watch paths (watched.ts `WATCHED`), so a
push no build was meant for (a test, a README, an app) counts as live. A head
that is not live and that Builds is still building waits for its build: Builds
keeps a check run named `Workers Builds: yak` on the commit in GitHub, in
progress while the build runs, and the catch-up reads it with `gh`. A head that
changed no watched path has no build of its own, so the check run read is that
of the newest commit before it that did. A head whose build failed waits a
`BOUND` from the failure: Builds tells the kernel, which reports each failure
and builds main again through the deploy hook (@yaks/cloudflare/build-events).
No GitHub check run shows the hook build. Any other head that is not live, or a
failed one still not live a `BOUND` on, asks main's deploy hook for a build, and
the ask leaves a `rebuilt{at, by, via, attempts, said}` mark on the commit with
what Builds answered. The hook starts none while one is queued or initializing,
so a build waiting its turn is neither duplicated nor reported. A build it did
start is reported to the tracker, tagged with the commit, what is live and what
Builds said, only when the failure is ours: the head's own build passed and
something older went live over it, or Builds started no build for the head nor
for the Worker source change before it, so its trigger stopped building pushes.
One push with no build is Cloudflare dropping it, and the build the catch-up
started recovers it; a failed build is the kernel's to file. The hook would
start a second build beside a running one, which is why a running one is read
first. A refused hook is retried after one minute, then two. If the third ask is
refused, the catch-up reports the failure and deploys production directly after
four minutes. It uses `bin/build-yak production` with yak.sh's Wrangler login in
a clean worktree of main's commit. This runs the usual guarded deploy for the
kernel, siblings and public gateway. The catch-up keeps trying every four
minutes while the head is still eligible and missing. It checks the public
gateway's kernel version before counting a promotion as live.

A build accepted by the hook has `BOUND` (15 minutes) to go live. If it doesn't,
the commit gets `failed{reason}` and a tracker report. If the hook deferred to a
pending build that later failed, the catch-up can ask again after the kernel's
rebuild has had its turn. A rollback newer than the head is an operator's choice
and is left alone. Removing the marks asks for another start.

Every read of what `yak` serves also times each deploy wrangler's deployments
list shows. The service reads it when a head is late and when yaks.app answers
with a new version, so deploys are timed while main moves faster than `LATE`. A
commit went live at its first deployment (one version, naming its commit, not a
rollback), and its deploy began when that version's message says the deploy door
began it. A commit that changed nothing the kernel runs went live as the version
another commit made, whose message names that commit, and is not timed. Each is
kept once, on the commit's entity, as `deployed{began, live}`. The push is not
the start: Workers Builds can hold a build for minutes before it runs, and that
wait is Cloudflare's. When the median from start to live of the latest `WINDOW`
(10) is past `SLOW` (2 minutes, about twice what a deploy takes), the catch-up
reports `deploy slow:yak`, and every deploy while it stays slow adds a hit:
deploys that got slower are a bug of their own, never main's gate going red.
When the commit being served is timed for the first time, yaks.app's home page
has to answer 200 within three tries ten seconds apart, or the catch-up reports
`deploy down:yak`.

The catch-up publishes the apps listed in `released.ts` (`RELEASED`) from main's
committed files. This includes yak.sh and the demo apps whose source is in the
repo. The platform home app follows the Worker deployment, which also builds
those pages. Each target declares its space, app, and source directory. An app
released to a customer's space leaves the space out, and a
`release_target{dir, space}` row in the graph names it; without a row the app is
not released, and `yak admin push` asks for `--space`. A target can name a
release account, linked files outside the directory, and files to carry forward
from the live app.

Publishing uses the same machinery as `yak admin push`. The service keeps the
base beside the graph, preserves a deliberate rollback, and carries a change
made on the platform (the space's Operator fixing the app, or its `copy.json`
edited on the page) into the release, merged with git's. It lands its own commit
on main and releases those committed bytes. The service pushes on startup and
when the source tree or a linked file changes. The push deploys only when files
need releasing. Each attempt rereads main and uses its latest app tree, not the
commit that triggered the push. If that tree needs a Worker change that is not
live yet, the app waits rather than releasing an older tree. A live-version race
starts again from a fresh file list and main tree. A failure is reported under
`release:<space>/<app>` and retried at the next look.

```json
{ "use": "@yaks/admin", "with": { "hook": { "secret": "BUILD_HOOK" } } }
```

`hook` is a deploy hook of the `yak` Worker's `main` (Workers & Pages → `yak` →
Settings → Builds → Deploy hooks), a URL that can do nothing but start that
build, kept in the vault. Without one the catch-up can still use the direct
deploy. Serve it with yak.sh's other duties through `yak work` and the
`@yaks/admin` role.

`pass` is one look at main, over `Doors`: what it reads and does (`box` makes
the real ones). Here origin's head is ten minutes old, another commit is live
and no build of the head is running, so it asks for one:

```ts
import { type Doors, pass } from '@yaks/admin/service'
import { adminDoc } from '@yaks/admin/vocab'
import { graph } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let pick = (doc: VocabDoc, ...names: string[]): VocabDoc => ({
  $defs: Object.fromEntries(names.map((n) => [n, doc.$defs![n]])),
})
let vocab = loadVocab([
  pick(kernelDoc, 'entity', 'failed'),
  pick(adminDoc, 'rebuilt', 'deployed'),
], [kernelKeywords])
let g = graph({ vocab, storage: ram(vocab) })

let head = 'a'.repeat(40)
let now = Date.parse('2026-01-02T12:00:00Z')
let doors = {
  main: () => Promise.resolve({ sha: head, at: now - 10 * 60_000 }),
  live: () =>
    Promise.resolve({
      sha: 'b'.repeat(40),
      at: now - 60 * 60_000,
      rollback: false,
      version: 'v1',
      debuts: [],
    }),
  same: () => Promise.resolve(false),
  build: () => Promise.resolve({ prior: 'c'.repeat(40) }),
  start: () => Promise.resolve('build queued'),
  now: () => now,
} as unknown as Doors

equal(await pass(g, doors, () => {}), { sha: head, step: 'rebuild' })
let [row] = await g.get([head], ['rebuilt'])
equal((row.rebuilt as { said: string }).said, 'build queued')
```

`@yaks/admin/watched` lists the source the Worker is built from:

```ts
import { WATCHED } from '@yaks/admin/watched'
import { ok } from '@yaks/testing'

ok(WATCHED.includes('workers/yak'))
```

## The usage watch

A Worker or a Durable Object that suddenly does far more than it used to costs
money by the hour, and nothing fails while it does. The **usage watch**, the
same service's other look, reads the account's usage from Cloudflare's GraphQL
Analytics API ten minutes after each hour ends: each Worker's requests and CPU
time, and each Durable Object's requests, rows read, rows written and duration.
Request volume alone is traffic and never files a bug. Worker CPU normals scale
up with increased request volume: more visitors doing the same work are not a
failure. CPU reports convert Cloudflare's microseconds to seconds. An hour is
**past its normal** when it is at least twice its subject's normal, the median
of the 48 hours before, and past it by the metric's floor, about a cent an hour
(`METRICS` in usage.ts). The hourly cost threshold is three consecutive hours
past normal or 24 floors of excess usage across the run. A Durable Object also
needs evidence from five consecutive minutes of above-baseline usage. At the
hourly cost threshold, five minutes of usage without incoming requests can
qualify. A costly alarm loop can qualify in its first hour. One requires at
least 60 alarms per minute and at least ten alarms per other invocation, with at
least an hour's floor spent in the five minutes. The tracker groups reports by
subject and metric. Each hourly report includes the amount, the normal, the run
length, and the object's entry points. Object reports carry the reason the
minute-level activity qualified.

`look` is one look at an hour. Here the `yak` Worker spends nine times its
normal CPU for three hours:

```ts
import { look } from '@yaks/admin/service'
import { equal } from '@yaks/testing'

let hour = Date.parse('2026-01-03T12:00:00Z')
let workers = Array.from({ length: 49 }, (_, i) => ({
  dimensions: {
    scriptName: 'yak',
    datetimeHour: new Date(hour - (48 - i) * 3_600_000).toISOString(),
  },
  sum: { requests: 1000, cpuTimeUs: i > 45 ? 900e6 : 100e6 },
}))
let said: string[] = []
await look(
  () => Promise.resolve({ viewer: { accounts: [{ workers }] } }),
  (error) => void said.push(String(error)),
  hour,
)
equal(said.length, 1)
equal(said[0].includes('9 times its normal'), true)
```

The watch keeps nothing: Cloudflare holds the history, and an hour's report has
an eid derived from the hour, so a look repeated after a restart lands once. It
reports through yak.sh's spool, never through the platform tracker's Worker, so
a jump in that tracker is still heard.

The watch also checks Durable Object storage each minute over the previous
five-minute window, allowing two minutes for Cloudflare's metrics to arrive. The
same alarm criterion applies. The threshold for a window without incoming
requests is 250,000 writes or 250 million reads in one object, about $0.25 at
overage rates. Overlapping windows that end in the same five-minute bucket share
one occurrence per object and metric.

Each report carries the start of its measured window. When resolving a jump,
record the fix's deploy timestamp with `yak bug resolve --live`. A window
starting before the deploy stays in the bug's history. A jump in a window
starting at or after the deploy can reopen it.

An hourly query retries after five minutes. The storage query takes a fresh
reading at the next minute. A 5xx or 429 also retries within each look
(@yaks/cloudflare/api `resent`). The tracker counts those failures and opens the
bug of an outage that lasts; where nothing counts them, the watch reports it
after ten minutes of failed looks. Other failures, including a 401 or 403, are
reported at once.

```json
{
  "use": "@yaks/admin",
  "with": {
    "hook": { "secret": "BUILD_HOOK" },
    "analytics": { "secret": "CF_USAGE_TOKEN" },
    "account": "0f9613dfd3f0451df0bd0f12a1372ea3"
  }
}
```

`analytics` is an account-owned Cloudflare token with Account Analytics Read
alone. Each look reads it and skips the query if it is missing. The usage watch
runs when `account` is set.

### The credit watch

Once a day the same service reads what Google Cloud's billing export says our
credit has paid, writes it to yaks.app's directory as
`credit_reading{provider, through, used, rate, services}`, and Admin Spending
shows it on the Google Cloud card: the credit used and left, and each service's
cost. Google's export runs days behind, so the card says which day it is billed
through. Where the credit would run out before it ends at the last two weeks'
rate, the card says when, and the watch knocks at `project`, at most once a
month.

```json
{
  "credits": {
    "key": { "secret": "connection:<the google-cloud-box connection>" },
    "table": "project.dataset.gcp_billing_export_v1_ACCOUNT",
    "project": "P-1"
  }
}
```

`key` is a service account's JSON key with BigQuery Job User and Data Viewer. It
is read at each look and never leaves this box. The watch runs when `table` is
set.

## App stores

`query` reads a store, `apply` writes rows to it (`--check` rehearses the batch,
`--operator` names the space's Operator store), and `upload` and `download` move
files. The rest describe what a store holds: `schema` its
[vocabulary](../vocab/README.md#vocabulary), `uses` the words an app borrows
from the apps beside it, and `faces` what its face tagger reads.

```sh
yak admin schema ada/recipes --as admin
yak admin query yak/git '.unreached .count' --as admin   # Git objects marked for removal
yak admin apply ada/recipes @fix.json --check
yak admin uses ada/recipes --as admin
yak admin faces ada/family --untagged
```

## Spending and allowances

- `budget <space> [dollars|plan]` reads or sets a space's monthly AI budget;
  `budget --tier free` the Free plan's.
  `budget <space> --compute <seconds|plan>` sets or clears a space’s monthly
  compute allowance. With `--compute`, specify `--awake` for linked sandbox
  concurrency, `--command` for the command timeout in seconds, and `--image`
  (`standard-3` or `standard-4`) for new linked sandboxes. Read usage and the
  override with `budget <space>`.

- `refund <space> <dollars> <why>` takes dollars off what a space's models and
  voice spent this month.
- `openai-spend` reads what the OpenAI organization spent, by day, model,
  project and API key.
- `spaces <person> [number|unlimited|default]` reads or sets a person's
  allowance of free spaces.
- `credit <invitee> <inviter>` records who invited somebody who signed up
  without the invite link.
- `support-contract [space] [set|log]` reads support hours, sets a contract's
  terms or logs time.

```sh
yak admin budget ada 300 --as admin@bot.yak.sh
yak admin refund ada 12.50 'a runaway loop' --as admin@bot.yak.sh
yak admin openai-spend --since 2026-12-01 --until 2026-12-12
```

## Deploys and rollback

`deploys` shows the versions yaks.app serves beside recent promotions and their
commits (`--live <sha>` waits until a commit is live; `--space <space>` names
the commit that space's Operator store runs, and with `--live` waits for it
too), `tail` follows live events, `revert <sha>` reverts a main commit and lands
the revert, and `rollback [version]` is the emergency step back for when the
build path itself is broken. It waits until the gateway answers from the version
it promoted, then probes the public pages and an app, and says which failed. It
puts back the kernel, the Store and Builder hosts and Site together, each to the
version that served beside the kernel's target, and their objects take that code
at once. `--staging` does the same on yaks.fyi, as a rehearsal. The Workers that
go live after the kernel stay as they are.

```sh
yak admin deploys
yak admin revert <sha>
```

## Store migrations

`move` has each store move its rows into a new shape, a batch at a time
(`--rehearse` rolls every batch back). `copy` reads Operator stores, and app
stores with `--apps`, into SQLite files to rehearse on; a copy holds people's
private words, so remove it afterwards. `graves <since>` reads the directory's
tombstones.

```sh
yak admin copy ada --to .scratch/operators --as admin@bot.yak.sh
yak admin move --rehearse --as admin@bot.yak.sh
```

## Tunnels

`tunnel <space>` reads the tunnel a space has to a machine, and `connect`,
`rotate`, `adopt`, `disconnect`, `restore` and `purge` change it
([@yaks/tunnel](../tunnel/README.md)).

```sh
yak admin tunnel ada connect --port 5173
yak admin tunnel test connect --port 5180 --name TEST_TUNNEL_TOKEN
```

`connect` and `rotate` keep the tunnel's token in this machine's vault as
`TUNNEL_TOKEN`, or as `--name`. A name that holds anything but that tunnel's own
token is refused before the tunnel changes, so a second space's tunnel never
replaces the token this machine's connector reads.

## Gallery and app pictures

`gallery <app> publish|code-review|approve|decline|list` acts on a gallery
request. `video-posters` queues posters for videos without one, and `app-icons`
reads which released apps lack an icon or splash image (`--queue` asks for
them).

```sh
yak admin gallery yak/back-office publish --as admin@bot.yak.sh
yak admin app-icons --queue --as admin@bot.yak.sh
```

## Exports

| export                | what it holds                                                                        |
| --------------------- | ------------------------------------------------------------------------------------ |
| `@yaks/admin`         | the platform API helpers, the tools and the vocabulary                               |
| `@yaks/admin/vocab`   | `adminDoc`: the commands and `public_work`, `rebuilt`, `deployed` and `admin_action` |
| `@yaks/admin/tools`   | the tools' implementations over the host's graph, config and vault                   |
| `@yaks/admin/cli`     | binds `--as` to the tools' `as` input, and `throwaway` and `client`                  |
| `@yaks/admin/service` | the deploy catch-up, the usage watch and the credit watch                            |
| `@yaks/admin/graph`   | `keepers`: `worker`, `oauth-client`                                                  |
| `@yaks/admin/routes`  | `GET /bot/work`                                                                      |
| `@yaks/admin/watched` | `WATCHED`                                                                            |
| `@yaks/admin/action`  | `audit` and `recorded`, which write an `admin_action`                                |
| `@yaks/admin/look`    | a look: the platform admin's ten-minute, read-only sign-in as the platform owner     |

## Limits

The package grants no permission: the platform checks the selected account's. It
keeps no store of its own on yaks.app, and `yak land` and a yak.sh restart do
not update the forwarding service's installed copy.
