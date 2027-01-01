# @yaks/connections

The outside services a yaks graph can reach, and the links between a space or a
person and one. No key or token is ever graph data: the graph holds a handle,
the vault holds the credential, and code that calls out is handed a sentinel.

```sh
deno add jsr:@yaks/connections
```

## Terms

A [bundle](../graph/README.md#data-model) is one entity's components as a JSON
object. A vault, a secret and a sentinel are [@yaks/secrets](../secrets)'. This
package adds:

- An **integration** is an outside service as data.
- A **connection** is one link through an integration, owned by a space or a
  person, holding the credential it uses. It is also a @yaks/secrets secret.
- A **needed connection** is one with no credential yet: an ask for one.
- A **`uses` link** is the edge from an app to the connection it calls out
  through, and its **binding** is the name the app's code reads it by.
- A **broker** signs a person in through its own app and hands back access
  tokens (see Brokers).

## An app that asks for a key

An app says what it needs, a person gives the key, and the app's code is handed
a sentinel. `need` returns bundles for the caller to apply, the connection
first; `connect` and `resolve` act on the graph and vault they are given.

```ts
import {
  connect,
  disconnect,
  install,
  list,
  need,
  resolve,
} from '@yaks/connections'
import { connectionsDoc } from '@yaks/connections/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { provisionalDoc } from '@yaks/effects'
import { graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel'
import { platformDoc } from '@yaks/platform/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { ramVault, secrets, secretsDoc } from '@yaks/secrets'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

// The host's own `space` and `app`, beside the vocabularies this one stands on.
let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  {
    $defs: {
      space: { component: true, type: 'object', properties: {} },
      app: { component: true, type: 'object', properties: {} },
      published: platformDoc.$defs!.published,
      featured: platformDoc.$defs!.featured,
    },
  },
  edgeDoc,
  secretsDoc,
  provisionalDoc,
  connectionsDoc,
], [edgeKeywords])
let vault = ramVault()
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [
    secrets(vault, (b) => g.apply(b, { trusted: true }), vocab),
    edges(vocab),
  ],
})
await g.apply([
  { entity: { eid: 'kitchen' }, space: {} },
  { entity: { eid: 'recipes' }, app: {} },
])
let texts = { name: 'texts', hosts: ['api.texts.example'] }
await g.apply(await install(g.read, [texts]), { trusted: true })

let [connection] = await g.apply(
  await need(g.read, {
    owner: 'kitchen',
    app: 'recipes',
    integration: 'texts',
  }),
)
let ctx = { graph: g, vault, redirect: 'https://kitchen.example/back' }
await connect(ctx, connection.entity.eid, { key: 'private-key' })
let used = await resolve(ctx, 'recipes', 'texts')
equal(used?.connection.entity.eid, connection.entity.eid)
equal(String(used?.sentinels.key).includes('private-key'), false)

// The owner's connections, the `uses` links and the integrations behind them.
let owned = await list(g.read, 'kitchen')
equal(owned.some((b) => b.entity.eid == connection.entity.eid), true)

// Disconnecting leaves the app asking again.
await disconnect(ctx, connection.entity.eid)
equal(await resolve(ctx, 'recipes', 'texts'), undefined)
```

Its `./views` facet draws connections as integration title, account and how each
stands (`standing`), and names the apps whose `uses` links the host holds. An
unknown integration title falls back to its name. Neither the secret's key nor
its value is drawn. The CLI composes these views for commands such as
`yak connection list Alex`; browser hosts use the same views for tiles and
connection pages.

```ts
import { integrationEid } from '@yaks/connections/identity'
import { views } from '@yaks/connections/views'
import { connectionsDoc } from '@yaks/connections/vocab'
import { resolve } from '@yaks/render'
import { secretsDoc } from '@yaks/secrets'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let texts = {
  entity: { eid: integrationEid('texts') },
  integration: { name: 'texts', title: 'Texts' },
}
let connection = {
  entity: { eid: 'c1' },
  connection: { integration: 'texts', account: 'ann@example.com' },
  secret: { name: 'connection:1', value: 'handle' },
  answered: {},
}
// A host supplies its elements and reads; here an element is its text.
let h = (_tag: unknown, _props: unknown, ...kids: unknown[]): string =>
  kids.flat(Infinity).filter(Boolean).join('')
let vocab = loadVocab([connectionsDoc, secretsDoc])
let title = resolve(views, connection, 'Title', vocab)!
let ctx = { get: () => texts }
equal(
  title.render(connection, h as never, ctx as never),
  'Texts · ann@example.com · Connected',
)
```

A host draws the page where a person connects and runs the OAuth callback with
these verbs, and [@yaks/egress](../egress) swaps sentinels on the way out with
them.

## Stored data

- `integration{name, title, tagline, site, logo, authorize, token, scopes,
  params, auth, refresh_encoding, client, client_id, redirect, broker, hosts, api,
  signature, testing, built, instructions, owner, account, chat}`
  is an outside service. `name` is its identity, so one name is one integration.
  `title`, `tagline`, `site` and `logo` are how a page shows it: what a person
  calls it, one line saying what it is, its address on the web, and its mark as
  an SVG document, which a page draws as an image and never as markup. An
  integration with `authorize` and `token` is connected by signing in (OAuth 2
  with PKCE, through [@yaks/oauth](../oauth)); one without is a pasted key.
  `fields` are what a person gives to connect one that takes more than a key,
  each `{name, label, shown}`: S3's access key ID, secret key and region. The
  connections page asks for each by its label, masked unless `shown`. One that
  comes as a file names it in `file` (`AuthKey_{key_id}.p8`, or an ending such
  as `.json`), so the page takes the file dropped or chosen as well as its text
  pasted, and its name fills the `key_id` field. None is one key, the field
  `key`. A field's `header` is the request header `call`, `probe` and
  `yak connection request` send it in, as Porkbun's `X-API-Key`; a single key
  that names none is sent as a bearer token.
  `signs{id, issuer, key,
  audience}` names the fields a short-lived ES256
  token is made of, for a service that takes one in place of its key: `call` and
  `probe` send that token, and the key is never sent (./signs.ts). Only the host
  writes it. Fields are said when the integration is made and never change.
  `broker{name, integration}` says new connections through it are made through a
  broker (see Brokers below) and what the broker calls it; none is direct.
  `hosts` are the only API hosts its credential may be sent to, and `signature`
  is the [@yaks/hook](../hook) scheme its webhooks are signed with. `built` is
  server-owned: it marks one this package builds, or one the host wrote from a
  broker's catalog (see The catalog below). `instructions` is markdown saying
  how a person gets the credential (where to sign up, which page issues the key,
  what to paste), written for them and for the agent helping them; a host shows
  it wherever the integration is met. `owner` is the space or person that made a
  custom integration, and the only one who may change its `title`, `tagline`,
  `site` or `instructions`. Its `hosts` may wait until it is used: a key kept
  with none is sent nowhere, and its owner names them once, after which nobody
  changes them. A built integration has no owner, and one whose owner is gone is
  nobody's to change. `account` is the field that names a connection's account
  where it is not an email address, as a dotted path: of the token endpoint's
  answer (Discord's `guild.id`, the server its bot was added to), else of
  `userinfo`'s (a Discord user's `id`). `account_title` is the field of the same
  answer that names that account for people (the server's `guild.name`, a user's
  `global_name`). `links` names another integration whose account the same
  sign-in names for the person who signed in, and connects it as theirs: adding
  yaks.app's Discord bot with `identify` granted also links the adder's Discord
  user (`discord-account`), read at its `userinfo` with the same token. `chat`
  names the [@yaks/chat](../chat) platform its connections talk through:
  connecting it is all it takes for a space's Operator and apps to hear and
  answer there. `api{base, docs, reads}` is its API, for an agent calling it as
  a connection: the address its paths are under (on one of `hosts`), its
  reference, and the calls that only read though their method is not GET, each
  `METHOD /path` with `*` for one segment (Calendar's `POST /freeBusy`). One
  with none is reached at its first host. Each built integration asks for the
  broadest `scopes` useful to an assistant: everything it can read, and the
  writes that matter.
- A custom integration its owner listed in the **integration directory**, which
  anyone may read and add to a space of their own apart from any app, wears
  @yaks/platform's `published{at}`, as anything shared on a platform does;
  taking it off takes it out. Every built integration is in the directory
  without it.
- `integration.check` is a call that answers 2xx once a credential works, a
  method and an https address on one of its `hosts`: Cloudflare's
  `GET
  …/user/tokens/verify`. Its owner may change it, as with `instructions`.
- `connection{integration, owner, account, title, scopes, broker, keep}` names
  its integration, the space or person that `owner`s it (and is deleted with
  them), the outside account and what people call it where the account is an id,
  and the scopes asked for or granted. The same entity wears
  `secret{name, value}`: its name is `connection:` and a random id, and the
  entity id is derived from it. A connection holds a credential once its secret
  has a value (`holds`; `.secret.value` in a query); one without is a needed
  connection, an ask for one (`!secret.value`). Its value is the handle of a
  pasted key, of its several fields kept as a JSON object by name, or of the
  OAuth tokens kept as a JSON record. `broker` names the broker it was made
  through; its record then holds the broker's id for it, what the broker calls
  its integration, and the current access token. A connection signed in to again
  at its broker wears the mark `reconnecting{at, by}` until `settle` takes the
  new grant. `keep` lists where else a pasted key goes once it is given, besides
  the vault: each `{via, at}`, a keeper the host lends by that name
  (@yaks/host/keepers) and the keeper's own place for the key. This package
  names no keeper; yak.sh's `yak` host lends `1password`
  (`<vault>/<item>[/<field>]`), and @yaks/admin lends `worker`
  (`<script>/<NAME>`, a Worker secret).
- `answered{at}` and `refused{at, reason}` are the marks the newest call through
  a connection leaves (./answers.ts): its service took the credential, or turned
  it away (a 401 or 403, or a grant it would not refresh) and said why. `call`,
  the egress (@yaks/egress) and the check after each new key or sign-in
  (`probe`: the integration's `check`, else a GET of its `userinfo`) write them,
  and only when the service says something other than the mark already there.
  `standing` computes from them how a connection stands, which its card says:
  Connected once a call worked, Connecting… while a new credential waits on its
  check, Saved where there is no check and no call yet, and Not Connected with
  no credential or the service's refusal. Nothing else says how a connection
  stands: a reconnect button, a blocker and a key box read the same credential
  and marks.
- `integration.mint{create, revoke, body, resources, value, id, expires,
  permissions, withheld, ways}`
  says how the service mints a narrower credential from one it gave (./mint.ts,
  and Minting below). It is server-owned.
- `limited{calls}` on a connection names the only calls its credential is sent
  on (Limits, below). Clients only read it, and it is a copy: the vault keeps
  the list that is checked.
- `minting{accounts, permissions, longest, hosts, calls, tap, way}` on a
  connection is what its owner lets be minted from it. Clients only read it, and
  it is a copy: each mint reads the bounds the vault keeps beside the key.
- `minted{from, id, permissions, accounts, hosts, expires, for, way}` marks a
  connection whose credential was minted. It is sent only to its own `hosts`, of
  those its integration names, and is never picked in place of the key its owner
  gave.
- `asks` is the relation on an @yaks/edge link from a task to the connection it
  asks a person for. The task shows the box the key is pasted in while the
  connection holds no key or its service refused the one it holds, and is
  completed once a key is given, checked and kept (see A key asked of a person,
  below).
- `why{does, who, skipped}` on that `uses` link is the asker's reason, in the
  words of the person who connects it: what the app does with the connection,
  who should connect it and with which account, and what happens if nobody does.
  `connection_need` takes it, and it stays on the link as the connection is
  given, replaced or copied. `@yaks/connections/why` draws from it: `reasonFor`
  fills each part left out with what holds of any app asking, and `accessOf`
  says what access a sign-in asks for, read off the scopes requested and the
  integration's `scope_labels`, never off the asker's words.
- `uses{anyone, each, binding, direct, cap}` is the relation on an
  [@yaks/edge](../edge) link from an app to the connection it calls out through.
  Only a caller holding a level on the app may call out through it, unless
  `anyone` opens it to everyone, signed in or not, as a public widget's key is.
  Opening it, like giving an app a connection, is the person's act. `each` says
  the app asks each person who uses it to connect their own: it marks the app's
  ask, a needed connection its space holds, and the link to every person's own
  connection through that integration, and a link marked so is spent only by the
  person who owns its connection. `binding` is the name the app's code reads it
  by (`env.NAME` in a worker; for several fields, one name each,
  `env.NAME_FIELD`, as `namesOf` says), and `direct` hands that code the key
  itself rather than a sentinel, for a key it must sign with; only a pasted key
  shared by everyone may be direct. `cap` is the most calls a month that may go
  out through the link, which [@yaks/egress](../egress) counts on it as
  `calls{month, count}` and refuses past; none is no limit. Only the host sets
  it, never the app it caps.

```ts
import { accessOf, reasonFor } from '@yaks/connections/why'
import { equal } from '@yaks/testing'

let reason = reasonFor(
  { does: 'Texts you each new recipe.' },
  { app: 'Recipes', service: 'Texts' },
)
equal(reason.does, 'Texts you each new recipe.')
equal(
  reason.who,
  'Someone who can sign in to the Texts account Recipes should use.',
)
equal(accessOf({ title: 'Texts', hosts: ['api.texts.example'] }, []), [
  'An API key, sent only to api.texts.example',
])
```

Every integration is an entity in the graph. The ones this package builds ship
as seed data, one JSON file each, which a host installs into its graph at
start-up, trusted (`install`); nothing reads the files after that. A custom one
is made by `need`, only where no integration holds the name yet, so no verb a
space can reach writes over a built integration or changes where its tokens are
sent, and only the host can mark one `built`. Each logo is the service's mark
from [Simple Icons](https://simpleicons.org) (CC0, simple-icons 16.32.0), in its
brand colour; voip.ms's is its own site's mark, iNaturalist's is its app's bird,
and OpenAI's is Nango's. One that keeps neither `logo` nor `image` shows the
mark Nango lists under its name. Gmail keeps no SVG: its `image` is Nango's
google-mail logo, which yaks.app fetches once and serves itself. For a custom
integration, yaks.app looks for an icon at its `site` and keeps the bytes in its
blob store. The integration's `image` holds their content address. The owner can
supply an HTTPS image URL to either connection tool. `anthropic` is built: a
pasted API key, sent to `api.anthropic.com` alone. `backblaze-b2` is built: a B2
key pair, `key_id` and `application_key`, sent to `api.backblazeb2.com` alone.
It has no `check`, since B2 takes the pair as Basic and a check sends a bearer
token; `authorize` in @yaks/backup/b2 tests one. `porkbun` is built: an API key
and a secret key (`api_key`, `secret_key`), sent to `api.porkbun.com` alone in
its `X-API-Key` and `X-Secret-API-Key` headers. Its `check` reads the account's
balance, which Porkbun refuses without a key, where its `/ping` answers anyone;
`/ping` is its `userinfo`, which names the `account` a key opens. Its
`key_request` lets the account's owner approve a key on Porkbun's site instead
of pasting one (./key-request.ts): the return comes to the same door as a
sign-in's, and pasting stays under it. `app-store-connect` is built: an App
Store Connect team key (`key_id`, `issuer_id`, `team_id`, `private_key`), whose
signed tokens go to `api.appstoreconnect.apple.com` alone. The platform admin
calls it with `platform_connection_request`, which takes only the calls that
make signing files, register a phone and send a build to TestFlight and its
testers (./platform-credentials.ts). `bunny` is built: a scoped API key, sent to
`api.bunny.net` alone in its `AccessKey` header, for DNS zones and records.
`voipms` is built: a person's own phone number at voip.ms, its fields the
account's sign-in email (`username`) and API password (`password`), sent to
`voip.ms` alone. `elevenlabs` is built in-house: a pasted API key, sent to
`api.elevenlabs.io` alone in its own `xi-api-key` header. It takes the place of
Nango's listing of the same name, so a key kept through that listing is the same
connection. Its `mcp` names ElevenLabs' own MCP server, which a connections page
offers to sign in to instead: an integration's `mcp` is connected as any MCP
server is (./mcp.ts), and `hostKey` finds the credential a server took for a
host, which yaks.app's speech sends to `api.elevenlabs.io` as a bearer token.
`robinhood` is built and is used only through its `mcp`: no key, no hosts, and
no connection of its own, so `need` refuses it and a person signs in to its
server. Its `mcp_tools` start the agentic card's purchases and balance on and
every other tool off, the one returning the card number included. `lulu` is
built: Lulu's print API, its fields the account's client `key` and `secret`,
sent to `api.lulu.com` and `api.sandbox.lulu.com` alone. An app exchanges them
for a token (Basic or form body, the egress swaps either) and every book it
orders is charged to that Lulu account, and each app that prints books uses its
own. Its logo is a plain mark, not Lulu's. `openrouter` is built: its sign-in
needs no registered client, and its exchange answers an API key
(`answers: 'key'`, @yaks/oauth), kept as the connection's grant. `gmail` is
brokered by Nango's CASA-verified Google app
(`broker: {name: 'nango', integration: 'google-mail', managed: true}`). Its
grant is the whole mailbox (`https://mail.google.com/`), the fixed scope Nango's
app is verified for, and it sends its token to `gmail.googleapis.com` alone.
Google blocks a sign-in to Nango's app that asks for any other scope:
`gmail.settings.basic`, which Gmail's filters need, made every Gmail sign-in
answer "This app is blocked". Filters stay out of reach until an app of ours is
verified for that scope. Gmail stands in for Nango's own listing of Gmail
(`standIn`): the catalog, the integration directory and a connections page
opened at `#google-mail` all offer `gmail` instead. A gmail connection made
earlier, directly as the `google` client asking for `gmail.send`, keeps using
its existing grant until reconnected. A space's own mailbox is one of its gmail
connections, chosen as the mailbox (@yaks/connections/gmail-mailbox).
`google-calendar` and `google-drive` are brokered by Nango's managed Google apps
the same way: Calendar's fixed grant is `calendar`, every calendar read and
written, and Drive's is `drive`, every file read, made and shared. Each sends
its token to `www.googleapis.com` alone. A calendar connection made earlier,
directly as the `google` client asking for `calendar.events` and
`calendar.calendarlist.readonly`, keeps signing in that way until it is
connected again. `google-search-console` is built on the `google` client: it
asks for `webmasters`, which reads a site's search numbers and submits its
sitemaps, asks for offline access, sends its token to
`searchconsole.googleapis.com` alone, and is `testing: true` while Google's app
is in testing mode, where only the people Google lists may sign in, so yaks.app
offers it only on a connections page opened with
`?enable=google-search-console`. Each Google API an integration calls through
the `google` client is enabled once in its Cloud project; until then Google
refuses every call with "API has not been used in project … or it is disabled".
`openai` is built for the native harness's ChatGPT sign-in; it uses a public
OAuth client, asks for a refreshable grant, and sends its bearer to
`chatgpt.com`. `openai-api` takes an OpenAI project key and sends it to
`api.openai.com`. `x-ads` is built: X's own ads MCP server, connected through
its `mcp` alone, so it names no `hosts` and nothing calls X's ads API beside
that server. X registers no client, so its sign-in uses the host's client
`x-ads`.

`spends` on an integration lists the calls of its MCP server's tools that spend
the account's money: `{tool, when, unless, idle, say}`, a tool, the arguments
that make a call of it spend, those that keep it from spending, and what it does
in the words its person approves. `idle` is for a call that spends only on what
is already running, such as adding an ad to a live ad group: it names a read of
the same server, and the call goes ahead where that read shows a draft or a
paused row. `./mcp` refuses such a call with code `approval` unless its caller
passes `approved`, which a host does only once the person who connected the
server said yes.

`approval` is the same rule for a plain API: `{say, how, free}`. Every call to
its hosts waits for a yes but those `free` names, each a `METHOD url` and the
JSON Schema its body meets. `call` refuses the others with code `approval`, and
the egress refuses them too. `awaits` says what one waits for and whose yes it
is: the connection's `approver`, the person who signed in. A host passes
`approved` to `request` once it has that yes, as the Operator's `api_call` does.
`google-ads` is the one that has it. It is built on the `google` client, calls
Google's REST API, and is `testing: true`. Google starts a new campaign unless
it is made `PAUSED`, so its reports, its paused drafts and its pauses are free.

An integration reached by OAuth signs in as the client it names
(`client: 'google'`), registered once with the service and shared by every
integration that names it: google-search-console, and the direct connections
made earlier through google-calendar and gmail, name `google`. The client is a
secret, kept as `oauth_client <name>`: `registration(name, {id, secret, bot?})`
is the bundle that seals it, so the graph holds its handle and the vault its id
and secret, and `clientOf` reads it back at sign-in. `bot` is the token of the
bot the client's application speaks as on a chat platform (Discord's), kept with
`yak admin client --bot`. `botOf(ctx, connection)` answers the bot that speaks
for a chat connection: that client's bot for one that added the platform's own
bot to a server, or the pasted key of a bot the space brought (`discord-bot`). A
custom integration never signs in as a client a built one names, whose secret
would go to the custom one's token endpoint. `connectable` says whether an
integration can be connected there at all, and the page offers only those. A
built integration with a public OAuth client carries its `client_id` directly as
data; there is no secret to register or reveal. `redirect` beside it is the only
address that client returns a person to, where the service registered one.
`returnable(i, at)` says whether a sign-in can return to `at`: the page does not
offer one that can't, and `begin` refuses it. OpenAI's client returns only to a
loopback address, so its sign-in is offered by `yak auth` and Configuration on
yak.sh, never on yaks.app, where `openai-api` takes a key.

## Verbs

The two an untrusted caller may ask are the tools. Each returns bundles for the
caller to apply in its own name:

- `need(read, {owner, integration, app?, task?, keep?, scopes?, hosts?,
  fields?, each?, binding?, separate?, direct?, title?, tagline?, site?, instructions?,
  check?})`
  makes a `needed` connection and the `uses` link from the app, read by
  `binding` (default: the integration's name in capitals, `bindingOf`). For a
  service with no integration, it makes a custom key integration sent to the
  `hosts` given, asking for the `fields` given, owned by `owner` and saying what
  `title`, `tagline`, `site` and `instructions` give; any of those four given
  for an integration that stands is `set` by its owner, and refused for anyone
  else. Hosts may wait: one made with none (a key kept before anyone uses it, or
  a `direct` key, handed to the app's code) is sent nowhere until its owner asks
  with them, and hosts that differ from ones already named are refused. An app
  that already uses a connection through that integration is answered with it,
  and with its link changed where `binding` or `direct` was given. With
  `separate: true`, give a binding to identify its own shared connection. An app
  can ask for several credentials through one integration this way. `need` never
  links an app to a connection that holds a credential: giving an app a person's
  account is the person's act. With `each`, the owner is the space asking each
  person, or a person making their own, and an app is answered with the one that
  owner holds. An ask the owner already has standing through that integration
  for the same scopes is answered instead of a new one, with the app linked to
  it. Separate asks also match by binding. `task` links the task asking for it
  (`asks`), and `keep` says where else its key goes; only a pasted key is kept
  anywhere but the vault. The connection comes first in what it returns.
- `connection_mint` is a tool too, which writes for itself (see Minting).
- `list(read, owner)` returns the owner's connections, the `uses` links to them,
  and the integrations they go through.

`attach(read, {owner, app, connection, binding?, anyone?})` plans an owner's
grant of an existing connected space connection to an app. The host checks that
the actor owns the space and that the app belongs to it; `attach` checks the
connection's owner and requested OAuth scopes. It replaces an unmet ask, retains
that ask's binding, removes the unused needed connection, and gives the app a
sentinel. `anyone` opens the link to visitors or keeps it to the app's members
within the integration's visitor policy. When `anyone` is omitted, the link
keeps any explicit choice and otherwise follows the integration's default.
Attaching the connection an app already uses, with a new `binding` or `anyone`,
changes only that. The key stays in the vault.

`set(read, {owner, integration, title?, tagline?, site?, instructions?, listed?})`
plans an owner's change to what is said about a custom integration: each
property given, trimmed, and an empty one cleared; `listed` publishes it in the
integration directory or takes it out, and publishing it again while it is
published keeps the moment it was first published. It refuses a built
integration, an owner other than the one the integration names, and a `site`
that is not an https address, and it never touches `hosts`. As with `attach`,
the host checks that the actor may act for that owner. `through(read, bundles)`
is the integrations the connections among `bundles` go through, but for those
already among them. `listing(read, words?)` is the integration directory: every
built integration but one in its service's testing mode, and every listed custom
one, by title, and with `words` only those whose name, title, tagline, site,
hosts, instructions, description, details, docs, categories or service app hold
every word. A search matches the catalog without its prose (`catalogued`, or the
one `catalogHeld` keeps, given as `listing(read, words, catalog)`), asks the
store which rows hold a word in their prose, and reads whole only the rows
found, so it never reads the thousand rows of the catalog whole.

`carry(read, {source, app, owner})` plans what a copy of an app asks for: a
`needed` connection owned by `owner`, the copy's space or person, for each
connection the `source` app uses and the copy does not yet, made by `need`
through the same integration, with the same `binding`, `direct`, `each` and
scopes. No credential travels, and neither does a link opened to anyone. A host
asks it when it installs a copy, and again when it updates one, which adds the
asks for what the new version gained and leaves the rest as the copy's person
made it.

`using(read, {app, integration, binding?, owner?, each?})` answers the
connection an app uses through an integration, optionally by binding. With
`each`, it is the one the owner holds. A host reads the space's ask with it
before a person connects their own.

A connected space connection is given to an app, its integration is listed, and
a copy of the app asks for its own:

```ts
import { compose } from '@yaks/cli/host'
import {
  attach,
  carry,
  connect,
  type Ctx,
  envOf,
  need,
  set,
  using,
} from '@yaks/connections'
import { listing } from '@yaks/connections/integrations'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'

let host = await compose({
  db: ':memory:',
  plugins: [
    '@yaks/kernel',
    '@yaks/edge',
    '@yaks/effects',
    '@yaks/secrets',
    '@yaks/platform',
    '@yaks/connections',
  ],
}, ['graph'])
let { graph, vault } = host
let ctx: Ctx = { graph, vault }
let kitchen = mint(), recipes = mint(), bakery = mint(), copy = mint()
let [row] = await graph.apply(
  await need(graph.read, {
    owner: kitchen,
    integration: 'texts',
    hosts: ['api.texts.example'],
  }),
)
let id = row.entity.eid
await connect(ctx, id, { key: 'private-key' })

await graph.apply(
  await attach(graph.read, { owner: kitchen, app: recipes, connection: id }),
)
let used = await using(graph.read, { app: recipes, integration: 'texts' })
equal(used?.entity.eid, id)
// The app's code is handed a sentinel by binding, never the key.
let env = await envOf(ctx, recipes)
equal(Object.keys(env), ['TEXTS'])
equal(env.TEXTS.includes('private-key'), false)

await graph.apply(
  await set(graph.read, {
    owner: kitchen,
    integration: 'texts',
    tagline: 'Send a text message',
    listed: true,
  }),
)
let listed = await listing(graph.read, 'text message')
equal(listed.map((i) => i.name), ['texts'])

// The copy is asked for a connection of its own owner's, with no key.
await graph.apply(
  await carry(graph.read, { source: recipes, app: copy, owner: bakery }),
)
let asks = await using(graph.read, { app: copy, integration: 'texts' })
equal((asks?.connection as { owner: string }).owner, bakery)
await host.close()
```

`known(read, name)` is an integration by name, and `installed(read)` every built
one a graph holds. `install(read)` returns the bundles that install the built
integrations: each one missing, or held otherwise than its seed says, written
whole and marked `built`, and nothing where all match.

`pick(read, owner, integration, as?)` chooses an account. With no `as`, it
chooses the person's own email address, otherwise the oldest connection through
that integration. The default is computed, never stored. An explicit `as` is a
whole address or a local part that names just one account.

```ts
import { pick } from '@yaks/connections'
import { equal } from '@yaks/testing'
let accounts = [
  {
    entity: { eid: 'first' },
    connection: {
      integration: 'calendar',
      owner: 'ann',
      account: 'ann@example.com',
    },
  },
  {
    entity: { eid: 'second' },
    connection: {
      integration: 'calendar',
      owner: 'ann',
      account: 'work@example.com',
    },
  },
]
let read = (q: unknown) =>
  String(q).includes('.connection.owner=') ? accounts : []
equal((await pick(read, 'ann', 'calendar'))?.entity.eid, 'first')
equal((await pick(read, 'ann', 'calendar', 'work'))?.entity.eid, 'second')
```

A `Ctx`'s `observed` ([@yaks/outside](../outside/README.md)) hears how the
services this package ships integrations for answer, and nothing of any other
host.

The rest are for trusted code, and act on the `Ctx` they are given (the graph,
its vault, and the redirect):

- `begin(ctx, connection, again?)` returns the sign-in link and the attempt to
  keep until the person returns. `again` signs a connection in again in place:
  it asks for every scope its integration now asks for beside those it holds,
  and the same account renews the same row, keeping the apps that use it.
  Nothing is disconnected first. `lacking(integration, scopes)` names the scopes
  a connection lacks that signing in again would give it.
- `connect(ctx, connection, given, account?)` keeps a pasted key (`{key}`),
  every field its integration names (`{fields}`), and no other, or completes a
  sign-in (`{attempt, callback}`), and marks the connection `connected`. A key
  goes from here straight to the vault. An OAuth sign-in names its account from
  the exchanged `id_token` email or `integration.userinfo`, or by the field
  `integration.account` names in the `userinfo` answer (asked even beside an
  `id_token`). A brokered Google grant has no identity scope, so Drive, Calendar
  and Gmail name the service's own profile as `userinfo`. It keeps what
  `integration.account_title` names as its `title`, and keeps the scopes the
  service says it granted. Another account makes another connection; the same
  account renews behind its held handle. Connecting answers the owner's other
  asks through the same integration and scopes, and the same binding for
  separate asks. Each closes, and the apps it served are linked to the
  connection now connected.
- `disconnect(ctx, connection)` trashes the connection and retains its
  credential in the vault’s trash for restoration. Each app that shared it is
  linked to a new `needed` connection in the same batch, by the same name, as
  directly and as openly; a person's own is not replaced, since the app still
  asks them.
- `resolve(ctx, app, integration, person?, binding?)` returns the connected
  connection an app uses through an integration for that person, its `uses` link
  and the sentinel for each field of its credential by name (`key` for one key
  or a sign-in), or nothing. `used(ctx, app, person?)` returns every one: the
  shared ones, and the person's own. Whether the caller may use a shared one is
  the egress's check.
- `envOf(ctx, app, person?)` is what the app's code is handed, by binding: the
  sentinel for each connected connection it uses, or the key itself where the
  link is direct, and for several fields each under its own name.
- `credential(ctx, connection, field?)` returns what a call out sends in a
  sentinel's place: the pasted key, the one `field` of several it names, or an
  access token, refreshed first when it is about to expire.
- `refresh(ctx, connection, stale)` gets a new access token behind the same
  handle once the service has refused `stale`. A grant the service refuses, here
  or in `credential`, marks the connection `refused`. A failure on the wire does
  not.
- `call(ctx, connection, request)` sends a request for the one who holds the
  connection, as their host's own code does for them (yaks.app's Operator), with
  the credential in the headers its fields name, or as a bearer: over https to a
  host its integration names and no other, following no redirect, and once more
  with a refreshed token when the service answers 401.

A sign-in from the link to a call, the service standing in as a `fetch`:

```ts
import { compose } from '@yaks/cli/host'
import {
  begin,
  call,
  connect,
  credential,
  type Ctx,
  install,
  need,
  probe,
  refresh,
  registration,
} from '@yaks/connections'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'

let host = await compose({
  db: ':memory:',
  plugins: [
    '@yaks/kernel',
    '@yaks/edge',
    '@yaks/effects',
    '@yaks/secrets',
    '@yaks/connections',
  ],
}, ['graph'])
let { graph, vault } = host
let calendar = {
  name: 'calendar',
  hosts: ['api.calendar.example'],
  authorize: 'https://calendar.example/authorize',
  token: 'https://calendar.example/token',
  userinfo: 'https://api.calendar.example/me',
  scopes: ['events'],
  client: 'calendar',
}
await graph.apply([
  ...await install(graph.read, [calendar]),
  registration('calendar', { id: 'client-id', secret: 'client-secret' }),
], { trusted: true })

let issued = 0
let service: typeof fetch = (input) =>
  Promise.resolve(Response.json(
    String(input instanceof Request ? input.url : input).endsWith('/token')
      ? {
        access_token: `token-${++issued}`,
        refresh_token: 'renew',
        expires_in: 3600,
      }
      : { email: 'ann@calendar.example' },
  ))
let redirect = 'https://kitchen.example/back'
let ctx: Ctx = { graph, vault, redirect, fetch: service }
let [row] = await graph.apply(
  await need(graph.read, { owner: mint(), integration: 'calendar' }),
)
let id = row.entity.eid

let { url, attempt } = await begin(ctx, id)
// The person approves, and the service sends their browser back.
let state = new URL(url).searchParams.get('state')
await connect(ctx, id, {
  attempt: attempt!,
  callback: `${redirect}?code=approved&state=${state}`,
})
equal(await credential(ctx, id), 'token-1')
let me = await call(ctx, id, new Request(calendar.userinfo))
equal(await me.json(), { email: 'ann@calendar.example' })
equal(await refresh(ctx, id, 'token-1'), 'token-2')
equal((await probe(ctx, id))?.status, 200)
await host.close()
```

`standing(connection, integration?)` computes how a connection stands from its
credential and marks:

```ts
import { holds, probeOf, standing } from '@yaks/connections/answers'
import { equal } from '@yaks/testing'

let entity = { eid: 'c' }
let secret = { name: 'connection:1', value: 'handle' }
equal(holds({ entity, secret }), true)
equal(probeOf({ check: 'GET https://api.example/me' })?.method, 'GET')
equal(standing({ entity }).state, 'unconnected')
equal(standing({ entity, secret }).state, 'untried')
equal(
  standing({ entity, secret }, { check: 'GET https://api.example/me' }).state,
  'connecting',
)
equal(
  standing({ entity, secret, refused: { reason: 'expired' } }),
  { state: 'unconnected', reason: 'expired' },
)
```

## MCP servers

`./mcp` is a person's remote MCP servers as commands:
`remoteCommands(person, host)` lists and calls the tools of each
`mcp_server{owner, space, everyone, name, url, machine, enabled, allow, header}`
the person keeps in `host.space` (@yaks/mcp-client), each addressed
`mcp:<server eid>` with its exact remote name. A server is connected in a space
(`reachedIn`), for its owner alone or, with `everyone`, for whoever the host
asks for there, each call carrying the owner's credential; one kept without a
space reaches its person in every space and where the host names none, and
`host.every` reaches all of them, for an app's code, which calls only what the
person granted it. A server's credential is the person's connection to the
integration `mcp:<server eid>`: a sign-in its OAuth metadata names, discovered
when the server first refuses a call, or a key where it names none (`give`),
sent as `Authorization: Bearer` or in the header `mcp_server.header` names.
Every call rereads the definition and the credential, so changing either stops
later calls.

`configure` adds or changes a server, `set` turns it off or says which tools are
offered (`allow`), which `configure` only narrows: a new server on the host of a
built integration's `mcp` starts with that integration's `mcp_tools`, and only
`set`, which the person's own page calls, switches a tool on. The vault keeps
the list that is enforced, so a graph write to `mcp_server.allow` can narrow it
and never widen it. `remove` puts it in the trash (`trashed{}`, the host's mark)
and `restore` brings it back. `shown` and `tools` are what a page shows, and
`acted` is what a page's forms do. The host gives the graph, the vault, where a
person signs in, and how a server on a machine is reached. A host that also
gives `listings` has `catalogue` keep what each server last offered, its tools
or the sign-in it asks for, and give that at once. One a minute old or more is
asked for again behind the answer, for the next catalogue. Changed settings or a
changed credential retire it.

A server that takes a key, from adding it to erasing what it left behind:

```ts
import { compose } from '@yaks/cli/host'
import { hostKey, remoteCommands } from '@yaks/connections/mcp'
import { retirement, retiring } from '@yaks/connections/mcp-retirement'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'

let mark = { component: true, type: 'object' as const, properties: {} }
let host = await compose(
  {
    db: ':memory:',
    plugins: [
      '@yaks/kernel',
      '@yaks/provenance',
      '@yaks/edge',
      '@yaks/effects',
      '@yaks/secrets',
      '@yaks/mcp-client',
      '@yaks/connections',
    ],
  },
  ['graph'],
  undefined,
  // The host's own mark for what is in the trash.
  { docs: [{ $defs: { trashed: mark } }] },
)

// A stand-in for a remote server that takes a key and has one tool.
let server: typeof fetch = async (input, init) => {
  let req = new Request(input, init)
  if (new URL(req.url).pathname != '/mcp') {
    return new Response(null, { status: 404 })
  }
  if (req.headers.get('authorization') != 'Bearer private-key') {
    return new Response(null, { status: 401 })
  }
  if (req.method != 'POST') return new Response(null, { status: 405 })
  let { id, method } = await req.json()
  if (id == null) return new Response(null, { status: 202 })
  let result = method == 'initialize'
    ? {
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'Books', version: '1' },
    }
    : method == 'tools/list'
    ? { tools: [{ name: 'find', inputSchema: { type: 'object' } }] }
    : { content: [{ type: 'text', text: 'Dune' }] }
  return Response.json({ jsonrpc: '2.0', id, result })
}

let person = mint()
let ctx = {
  graph: host.graph,
  vault: host.vault,
  redirect: 'https://kitchen.example/back',
}
let remote = remoteCommands(person, {
  ...ctx,
  signIn: 'https://kitchen.example/connections',
  report: (e) => console.error(e),
}, { fetch: server })

let added = await remote.configure({
  name: 'Books',
  url: 'https://books.example/mcp',
})
equal(added.needs, 'key')
await remote.give(added.server, 'private-key')
let at = `mcp:${added.server}`
equal((await remote.list()).map((c) => c.name), ['find'])
equal((await remote.call(at, 'find', {})).text, 'Dune')
equal((await remote.shown())[0].status, 'connected')
equal(await hostKey(ctx, await remote.kept(), 'books.example'), {
  key: 'private-key',
  header: null,
})

await remote.set(added.server, { allow: [] })
equal(await remote.list(), [])
await remote.remove(added.server)
equal((await remote.shown())[0].trashed, true)
await remote.restore(added.server)

// What erasing the server for good takes with it: its integration and the
// person's connection to it.
let [plan] = await retirement(host.graph, [{
  id: added.server,
  owner: person,
}])
equal(plan.rows.length, 2)
equal(retiring([plan]).length, 3)
await host.close()
```

`./mcp-retirement` is that last step, for a host that erases servers
permanently. `retirement` plans which rows and vault entries a server leaves,
keeping a connection another app uses and an OAuth client another integration
names, and `retiring` is the batch that deletes them and records the
`mcp_retirement` the host's own effect erases the vault entries from.

## Sources of tools

A person's sources of tools are named by address: `mcp:<server>`,
`connection:<connection>` and `service:<service app>/<app>` (`addressed`). An
app's code reaches one only where the person holding it granted it to that app:
`grant` is a `uses` link from the app to the source, spent by that person alone
and naming no binding; `revoke` removes it, and `granted`, `grantsOf` and
`grantees` read it on every call. `grantable` is what a page offers them to
grant. A connection's own command is `request` (`requests` lists it), an HTTPS
request to its integration's hosts with the credential added, answered without
it. A chat integration's connection offers none: its bot is read through its
platform (@yaks/chat's `Api`), only in the servers it serves.

```ts
import { compose } from '@yaks/cli/host'
import {
  connect,
  type Ctx,
  grant,
  grantable,
  granted,
  need,
  request,
  requests,
  revoke,
} from '@yaks/connections'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'

let host = await compose({
  db: ':memory:',
  plugins: [
    '@yaks/kernel',
    '@yaks/edge',
    '@yaks/effects',
    '@yaks/secrets',
    '@yaks/connections',
  ],
}, ['graph'])
let { graph, vault } = host
let ctx: Ctx = {
  graph,
  vault,
  fetch: () => Promise.resolve(Response.json({ sent: true })),
}
let ann = mint(), app = mint()
let [row] = await graph.apply(
  await need(graph.read, {
    owner: ann,
    integration: 'texts',
    hosts: ['api.texts.example'],
  }),
)
await connect(ctx, row.entity.eid, { key: 'private-key' })
let at = `connection:${row.entity.eid}`
equal((await requests(graph.read, [ann])).map((c) => [c.at, c.name]), [
  [at, 'request'],
])
let answer = await request(ctx, {
  at,
  owners: [ann],
  name: 'request',
  args: { url: 'https://api.texts.example/messages', method: 'post' },
})
equal(answer.value.body, '{"sent":true}')

equal((await grantable(graph.read, ann, 'connection:')).map((g) => g.about), [
  'requests to api.texts.example',
])
await graph.apply(await grant(graph.read, { app, person: ann, at }))
equal(await granted(graph.read, { app, person: ann, at }), true)
await graph.apply(revoke({ app, at }))
equal(await granted(graph.read, { app, person: ann, at }), false)
await host.close()
```

## Brokers

A broker signs a person in through its own app with a service, keeps the refresh
token, and hands back the current access token (./brokers.ts). It is a source of
credentials, never a proxy: the egress and `call` still send the token straight
to the integration's `hosts`, so who brokers an integration changes no caller.
Nango is the one implemented (`BROKERS`). Its key is the secret `broker nango`
(`brokerKey`), which yaks.app keeps with `yak admin broker nango <op://…>`.

Nango's key selects its environment. Keep a dedicated, scoped **prod** key in
yaks.app's platform vault; keep **dev** for local development and manual checks.
Automated tests supply an in-memory vault and a fetcher, and use no live key.
The platform's `broker nango` secret is independent of a local graph's secret
with the same name. Changing one does not change the other.

Create the prod key in Nango's **Environment Settings → API Keys**, and save it
in 1Password before copying it with `yak admin broker`. Environment keys cannot
mint another key or change environment settings: those operations require an
Account API key or a signed-in dashboard. The runtime needs integration read and
create, connect-session write, and connection list, read-credentials and delete
permissions. It needs no account, deploy, sync, action or proxy access.

Each environment has its own integrations and connections. Before replacing a
key, configure the same integrations in the destination and inventory the people
whose grants stay behind. Preserve those grants. Nango-managed OAuth apps retain
Nango's callback URL; a custom callback requires an OAuth app of your own.
yaks.app settles brokered sign-ins when it reads connections. The Connections
page and `connection_list` return the connections as the directory holds them
and check the broker in the background. A brokered sign-in holds its grant once
the broker confirms it.

- `begin` on a brokered integration answers the broker's sign-in link and no
  attempt: the sign-in returns to the broker, not to us.
- `settle(ctx, connection)` asks the broker whether a sign-in finished for a
  needed connection, found by the connection's eid, and connects it with its
  account and granted scopes. For one marked `reconnecting` it waits for a grant
  newer than the one kept, takes it in place, and has the broker forget the old
  one. A mark left over an hour is removed. A grant approved by an account other
  than the beginner's address is held, attaching nothing, under the mark
  `approving{id, account, began, at}`, until that account confirms it
  (`approve`) or declines (`decline`). A service that refuses to name the
  account fails the settle, which reaches the host's reporter and holds nothing.
  A hold naming no account was asked of nobody, so the next settle reads its
  grant again.
- A hold lasts one day (`HOLD`). Writing it owes the effect
  `connection_hold_lapse`, which waits until the day is out, then forgets the
  grant at the broker and clears the mark, whether or not anyone reads the
  connection; a broker that does not answer is asked again an hour later.
  `approve` on a hold past its day connects nothing and forgets it. The start-up
  effect `connection_holds` owes the same run for every hold already standing.
- `credential` answers the kept token while it is good for a minute more, and
  otherwise the broker's. `refresh` asks the broker for a new one. A broker that
  says the grant is gone marks the connection `refused`.
- `disconnect` forgets a grant held for its approver through the same cleanup as
  expiry; a broker that does not answer stops nothing. It retains the attached
  grant for restoration. Calls through the trashed connection are refused.
- A connection's death, by a disconnect or with the space or person that owned
  it, owes the effect `connection_gone` (`ended`). It asks the broker for every
  grant it holds under the connection's eid, including grants held for approval.
  Grants in saved vault versions remain available for restore while the owner
  exists.
- Purging a saved broker credential queues `credential_purged` before erasing
  the vault version. It forgets the grant once the connection is disconnected
  and the vault has no other copy of that grant. Permanent space or account
  erasure queues `connection_owner_gone` for grants retained by previously
  disconnected connections. Broker cleanup retries an hour apart with up to 24
  attempts.
- `signsInWith(vault, read, i)` is what `connectable` is asked with: the broker
  once its key is kept, else the OAuth client.

A brokered sign-in, with a `fetch` standing in for Nango's API:

```ts
import { compose } from '@yaks/cli/host'
import {
  begin,
  brokerKey,
  credential,
  type Ctx,
  install,
  need,
  settle,
} from '@yaks/connections'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'

let host = await compose({
  db: ':memory:',
  plugins: [
    '@yaks/kernel',
    '@yaks/edge',
    '@yaks/effects',
    '@yaks/secrets',
    '@yaks/connections',
  ],
}, ['graph'])
let { graph, vault } = host
let mail = {
  name: 'mail',
  hosts: ['api.mail.example'],
  broker: { name: 'nango', integration: 'google-mail' },
}
await graph.apply([
  ...await install(graph.read, [mail]),
  brokerKey('nango', 'test-key'),
], { trusted: true })

let tags: unknown
let nango: typeof fetch = (input, init) => {
  let { pathname } = new URL(String(input))
  return Promise.resolve(Response.json(
    pathname == '/connect/sessions'
      ? (tags = JSON.parse(String(init?.body)).tags, {
        data: { connect_link: 'https://connect.example/session' },
      })
      : pathname == '/connections'
      ? {
        connections: [{
          connection_id: 'n1',
          provider_config_key: 'google-mail',
          tags,
        }],
      }
      : {
        credentials: { access_token: 'brokered-token' },
        connection_config: { email: 'ann@example.com' },
      },
  ))
}
let ctx: Ctx = { graph, vault, fetch: nango }
let [row] = await graph.apply(
  await need(graph.read, { owner: mint(), integration: 'mail' }),
)
let id = row.entity.eid
let { url } = await begin(ctx, id, false, 'ann@example.com')
equal(url, 'https://connect.example/session')
// Once the person has signed in there, a read settles the connection.
await settle(ctx, id)
equal(await credential(ctx, id), 'brokered-token')
await host.close()
```

Changing an integration's `broker`, or removing it, sends only new connections
another way. Each connection keeps working through the broker it was made
through, until its person signs in again.

## The catalog

Every service a person can be offered, connected or not, is one list of offers
(./catalog.ts): the built integrations, and every service a broker lists.
`Broker.catalog()` answers the broker's list as
`Listing{name, title, logo,
categories, hosts, connects, fields, keyGuide, popular}`,
`logo` the address of an SVG. Nango's comes from its provider list
(`listingOf`): a service it signs in to with an OAuth app of its own (`signin`),
one the person brings an OAuth client for (`client`), or a key (`key`), whose
`fields` come from Nango's credential schema. The key guide is a link to a known
key page or to the provider's connection guide in the catalog. A sign-in is
listed only for a provider Nango has an OAuth app of its own with, which its
guide's list says (`managedIn`, read from the snippet the guide imports it from
where it does, `listedIn`; its API tells only its dashboard): Nango refuses to
make any other ready. A way to connect that hands back no access token is left
out.

- `catalogue(built, listings, broker)` merges them, direct first: a built
  integration stands in for the listing of the same name or the one its broker
  names (Gmail for Nango's google-mail, `standIn`), takes that listing's kinds,
  and is featured. The integration directory (`listing`) leaves out a described
  row a built one stands in for the same way. A listing reached with a key is
  direct too: it becomes a pasted key kept here and sent only to the listing's
  hosts, so the broker is never asked. Only `signin` and `client` listings are
  brokered. A listing whose hosts depend on the account
  (`${connectionConfig.subdomain}`) names none and is left out.
- An `Offer` is the integration it would be, plus its `categories`, its logo's
  address (`image`) and whether it is `featured`: built, featured by its broker,
  or wearing the platform's `featured{at, by, via}` mark (@yaks/platform), which
  `catalogued` and `listing` read beside the row. `find(offers, words)` ranks a
  title starting with each word first, then a word of the title, then its name
  or kinds, then featured. `kinds` lists the kinds by how many hold them.
- `catalogHeld()` holds what `catalogued` read and reads it again only once the
  catalog changed: each call reads a stamp of a few rows (the mark
  `catalogMoves()` of `./graph` moves with each write to the catalog, and which
  are featured), and the whole only when it moved. A graph without that mark
  (`./vocab/catalog.vocab.json`) is asked its newest integration and newest
  edit, which reads every row of the catalog. A page holds one for its isolate,
  so a view reads the 1,000-odd integrations only after one is adopted, edited
  or featured.
- `Broker.enable(integration, connects)` makes the broker ready to sign people
  in to one service: for Nango, an integration made once, through its own app
  for a sign-in.
- `adopted(offer, logo)` is the integration an offer is written as once someone
  connects it: `built`, since only the host writes it, its logo the SVG fetched,
  and never `featured`, which is the platform's mark and not the row's. From
  then on it is an integration like any other.
- A logo is fetched from `logoSources(address)`, the listing's own first, then
  where the broker also keeps it (Nango's repository, since Nango's CDN can
  answer a missing logo with its web app's page). Only a body `isSvg` holds is a
  logo; a service with none wears `initialLogo(title)`.

A broker's listings merged with what is built, searched, and one adopted:

```ts
import {
  adopted,
  catalogue,
  find,
  kinds,
  type Listing,
} from '@yaks/connections'
import { equal } from '@yaks/testing'

let listed = (
  name: string,
  title: string,
  categories: string[],
): Listing => ({
  name,
  title,
  logo: `https://logos.example/${name}.svg`,
  categories,
  hosts: [`api.${name}.example`],
  connects: 'signin',
})
let offers = catalogue([], [
  listed('slack', 'Slack', ['communication']),
  listed('gmail', 'Gmail', ['email']),
], 'nango')
equal(find(offers, 'mail').map((o) => o.name), ['gmail'])
equal(find(offers, 'sla').map((o) => o.name), ['slack'])
equal(kinds(offers).length, 2)
let slack = adopted(find(offers, 'slack')[0], '<svg/>')
equal([slack.built, slack.broker?.integration], [true, 'slack'])
```

## Hosting it

`@yaks/connections/vocab` declares the components and the tools
`connection_need` and `connection_list`; `@yaks/connections/tools` implements
the tools; `@yaks/connections/graph` answers a direct tool call whose answer
names a connection with the integration it goes through too (its `reply`), so an
agent that asked for a connection reads how to get its key;
`@yaks/connections/effects` installs the built integrations when the process
starts, and keeps, checks and completes the asks for a key once it is given
(`connection_given`). `@yaks/connections/identity` derives an integration's id
from its name for views and other readers, and `@yaks/connections/integrations`
lists them (`listing`) for a reader that holds no connection. A host that
composes this package also composes @yaks/secrets over its vault, the plugin and
its effect, which seals each credential once the write commits and drops it when
the connection is deleted, and @yaks/edge, which derives each `uses` link's id.

```ts
import { compose } from '@yaks/cli/host'
import { reply, through } from '@yaks/connections/graph'
import { integrationEid } from '@yaks/connections/identity'
import { runs } from '@yaks/connections/tools'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'

let host = await compose({
  db: ':memory:',
  plugins: [
    '@yaks/kernel',
    '@yaks/edge',
    '@yaks/effects',
    '@yaks/secrets',
    '@yaks/connections',
  ],
}, ['graph'])
let args = {
  owner: mint(),
  integration: 'texts',
  hosts: ['api.texts.example'],
  why: { does: 'Sends your reminders as texts.' },
}
let call = { entity: { eid: mint() }, call: { args } }
let asked = await runs().connection_need(call, host.graph)
let [connection] = await host.graph.apply(asked as never)
// What is read beside a connection: the integration it goes through.
let about = await through(host.graph.read, [connection])
equal(about.map((b) => b.entity.eid), [integrationEid('texts')])
equal(await reply(host)(call, [connection]), about)
await host.close()
```

### A server's own doors

`@yaks/connections/routes` is what a server composing this package answers for
its configured person. It needs a vault.

- `POST /connections/authorize` begins a sign-in from a page on the same host.
  Browse's Configuration page uses it.
- `GET /connections/callback` is where the service sends the person back. It
  finishes the sign-in and returns them to `/config`. For a client of your own,
  register `https://<your host>/connections/callback` with the service and keep
  that address as the client's `redirect`
  (`registration(name, {id, redirect})`). A client without one, or one the
  integration carries (`client_id`, as OpenAI's does), returns to the loopback
  address, and its return URL is pasted by hand. A sign-in under way is kept in
  memory, and a restart forgets it.
- `POST /connections/page` reads the Connections page and does what is pressed
  on it, for a page of the same host only. `/connections/logo/*` draws each
  service's logo.
- `POST /connections/hooks/<connection>` keeps a webhook as a `hook` in this
  graph, where @yaks/hook is composed too. An integration that names a
  `signature` has each request checked against the connection's key, and one
  that fails is refused.

A service has to reach the server to deliver a webhook, so one behind
@yaks/tunnel opens `/connections/hooks/*` in the tunnel's `routes`.

The page is the one yaks.app draws (below), bound by `servedPage`
(`@yaks/connections/served`) to the server's own graph, vault and blobs. Its
configured person owns every connection, so it has no spaces, apps, plans or
recovery keys to show. `@yaks/connections/views` offers it to a browsing app as
the place `/connections`. A sign-in begun there waits in the vault, so a restart
does not lose it. A service whose client is registered to another address is
refused before the person leaves, and is signed in to from `/config` or with
`yak auth`.

`webhook(options)` (`@yaks/connections/webhook`) is the check and the write
alone, for a host with addresses of its own. yaks.app calls it for
`/_yaks/hooks/<app>/<connection>`, and keeps each hook in the app's store.

### Tools across a person's spaces

`@yaks/connections/vocab` declares the tools that find their space from the call
as `named`, so only a config that names them takes them, and
`@yaks/connections/tools` implements them. Unlike `connection_need` and
`connection_list`, they need a `Reach` (`@yaks/connections/reach`), which the
host makes for each caller and passes as the `reach` option: the space a call
names, the caller's own connections and the page where one is added.
`./listed-vocab` and `./listed-tools` are the older forms a directory still
lists, until its next listing.

- `connection_attach` lets an app use a connection its space or the caller
  keeps, and `connection_lend` lends one to the app's installed copies.
- `secret_set`, `secret_list` and `secret_remove` keep a key an app's worker
  reads as itself, under the name given.
- `integration_list` searches the integration directory, and `integration_set`
  describes or lists a custom integration its space made.
- `integration_publish` lists an app as a service, and `service_connect`
  connects the caller to the operations of one they choose.
- `search_stats`, `search_inspect` and `search_sitemap` read a site's Google
  Search numbers, ask whether a page is indexed and submit a sitemap, through
  the caller's `google-search-console` connection.
- `connection_need`, `connection_list` and `app_secret_*` (`listed.vocab.json`)
  are names a connector directory still lists, answering in words. They go at
  the next listing.

`holdOf(read, {space, person}, connection, app)` (`@yaks/connections/hold`) says
what a person acting for a space holds of a connection and an app's link to it,
and `barred(act, hold)` why they may not do an act with it, or nothing.

`connectionAccess(person, admins)` (`@yaks/connections/access`) is the graph
plugin that lets only a connection's owner change whether an app receives its
key directly. `person` answers who is behind a writer, and `admins` names the
store of the space whose owners act on every space.

`askGoogle(ctx, connection, url, init)` (`@yaks/connections/google`) calls any
Google API through a connection. It says a refusal in Google's words, and names
an API the host's Google Cloud project has not enabled as the host's to fix.

## A key asked of a person

An agent that needs a key only a person can get asks with `connection_need`: the
person as `owner`, the `task` assigned to them, the custom integration's
`hosts`, `instructions` and `check`, and `keep` naming where the key is used.
The key never enters the task, a comment, or an agent's context. `instructions`
hold every step to get the key, since the person finishes the request from where
it is pasted; asked without them for a key, the answer says what the person will
be missing (`@yaks/connections/catalog` `stepless`).

1. The task shows the box the key is pasted in (`@yaks/connections/form`
   `KeyForm`, drawn by @yaks/browse on the task's page). The page writes
   `pasted(connection, integration, fields, given)` through the graph, and
   @yaks/secrets seals the value out of the write into the vault.
2. Once it is sealed, the effect `connection_given` calls the integration's
   `check` with it. A key the service refuses (401 or 403) marks the connection
   `refused`, with the service's reason, and the host asks again.
3. A key that works is handed to each keeper `keep` names, and every open task
   that `asks` for the connection is completed. A keeper that cannot keep it
   fails the run, which the pool retries and reports, and the task stays open.

```ts
import { compose } from '@yaks/cli/host'
import { need } from '@yaks/connections'
import { effects } from '@yaks/connections/effects'
import { KEY } from '@yaks/connections/form'
import { pasted } from '@yaks/connections/paste'
import { mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { equal } from '@yaks/testing'

let mark = { component: true, type: 'object' as const, properties: {} }
let host = await compose(
  {
    db: ':memory:',
    plugins: [
      '@yaks/kernel',
      '@yaks/edge',
      '@yaks/effects',
      '@yaks/secrets',
      '@yaks/connections',
    ],
  },
  ['graph'],
  undefined,
  { docs: [{ $defs: { task: mark } }] },
)
let { graph, vault } = host
let task = mint()
await graph.apply([{ entity: { eid: task }, task: {} }])
let [connection] = await graph.apply(
  await need(graph.read, {
    owner: mint(),
    task,
    integration: 'builds',
    hosts: ['api.builds.example'],
    check: 'GET https://api.builds.example/verify',
  }),
)
// What the page writes when the person pastes the key.
await graph.apply([
  pasted(connection, 'builds', [KEY], { key: 'private-key' }),
])

// The effect a process working effects runs once the key is sealed.
let service: typeof fetch = () => Promise.resolve(Response.json({}))
await effects({ graph, vault, fetch: service }).connection_given(
  {
    kind: 'removed',
    name: 'provisional',
    entity: { eid: connection.entity.eid },
  },
  undefined as never,
  (bundles) => graph.apply(bundles),
)
let [done] = await graph.read(line`.entity.eid=${task}&*`)
equal(!!done.completed, true)
await host.close()
```

`@yaks/connections/form` is the one box a key is pasted in: `keyBox` (plain
markup, which yaks.app's pages draw) and `givenOf`, which reads it back, and
`KeyForm`, a live page's.

```ts
import { givenOf, KEY } from '@yaks/connections/form'
import { equal } from '@yaks/testing'

let form = new FormData()
form.set('key', ' k ')
equal(givenOf(form, [KEY]), { key: 'k' })
equal(givenOf(new FormData(), [KEY]), 'Enter the API key.')
```

## A space's Connections page

A hosting platform's page of a space's connections, and the work behind it. Each
name is `@yaks/connections/<name>`, and each takes the directory, the vault and
the space's rows from its host.

- The page: `connections-page` (its row and its forms), `connections-rows` (what
  it is drawn from), `connections-view`, `connections-browser`, `connect-parts`,
  `theirs`, `connection-links` (its rows in site search).
- Its acts and doors: `connection-acts`, `connection-doors`,
  `connection-install`, `connection-signin`, `connection-settling`,
  `connection-reads`, `connection-apps`, `connected-mcp`, `attempts`,
  `credential-trash`.
- The catalog and icons: `connection-catalog`, `connection-icons`,
  `integration-icons`.
- Drafts of what a person typed: `settings-drafts`, `settings-drafts-browser`,
  `settings-browser` (the settings pages' script: their Save bar, over those
  drafts), `credential-drafts`, `credential-draft-move`, and `store-draft-move`,
  that move over the store that holds the directory.
- Recovery keys: `recovery` (a space's recovery keys and the export they open)
  and `recovery-browser`, and `space-exports`, that export as a file over a
  host's reads.
- A space's Gmail: `gmail-mailbox`, `gmail-mailbox-tool`, `gmail-outbox`, and
  `gmail-post`, which chooses, sends from and polls the mailbox.
- `google-tools`: the tools a person's Google Calendar and Gmail connections
  give their Operator (`calendar_events`, `calendar_add`, `gmail_read`,
  `gmail_draft`, `gmail_label`).
- A person's own phone numbers: `own-numbers`, which lists an account's numbers
  (`relisted` does so later for a connection whose provider did not answer when
  it was saved), points their callbacks and opens the account that sends from
  one, and `own-number-door`, which hears their texts.
- `machine`: the rows that let the machine linked to a space send through a
  connection. The door it calls is `@yaks/serving/machine-link`.
- `calls`: how many calls went out through a `uses` link this month, and the
  most it may make. [@yaks/egress](../egress/README.md) counts them.
- `browser-signins`: the sign-ins a managed browser (@yaks/browser) opens with,
  each an ordinary connection, and what a run keeps in the vault
- `vault`: where yaks.app keeps a connection's credential: `vaultOf(env)`, the
  `VAULT` D1 database with every value sealed under `VAULT_KEY` (@yaks/d1
  `d1Vault`), each wait timed, or a shut vault where either is missing;
  `vaulted(env)` says which

`platform_connection_import` moves a provider key the host itself spends from
into the connection that serves it. `platform_client_import` keeps an OAuth
client pasted into one of the platform's connections (`APPLE_SIGNIN`) as the
client its sign-ins use (`apple-signin`). Their `reach` is `platform()`, which
admits only the platform's admin.

`./leave` is the button that leaves for the payment provider's page, pressed by
this page's upgrade and a space's payment pages alike.

## Setup blockers

A **blocker** is one thing a person must do before something in a space works,
asked for by whoever needs it and shown to the space's owners in a card
(`@yaks/connections/blockers`, `blockers-view`, `blockers-browser`). Nothing
keeps the list: it is computed from the requests, a needed or broken connection
an app uses and each `need{space, app, of}` in the directory, and from each
domain serving the space that is not live yet.

The test for where one blocker ends is: can this be completed in isolation?

- If it can, it is a blocker of its own, a `need` (or a needed connection).
  Setting up Stripe, turning on ACH Direct Debit, granting another space
  donation access and applying for nonprofit pricing are four blockers, never
  one blocker with a numbered list.
- A blocker that can only be done after another names it in `need.requires`. It
  shows as waiting, saying what it waits on, until that blocker is done.
- `why{does, who, skipped}` (@yaks/connections) says what the blocker is for,
  who should do it and what happens if they skip it. Write all three on every
  need; a `marked` blocker has no reason of its own to fall back on.
- `directions{body}` carries only what has no completion of its own: open a
  page, sign in, which value goes in which box. It never points at a control
  ("choose Set up payments below"): the blocker's own button, inside its pane,
  does its action and says what it does with a verb.

A blocker's done state is computed from where the truth lives, never a stored
flag: `payments` from the seller's account status (`seller.ready`), `bank_debit`
from its bank debit capability (`seller.bankDebit`), `donation_loan` from the
`donation_loan` row granting `borrower`, `domain` from the custom hostname as it
stands live: done once its ownership is verified and its certificate active.
Where nothing can tell, as with a provider's application reviewed by email, the
need is `of: 'marked'` with a `title` and the page it is done on as its `link`,
which the blocker opens beside its Mark done, and the person marks it done from
its pane; that `done{at, by}` mark is the record.

Each blocker has an address of its own, the space's Dashboard with the Setup
pane open on it: `https://yaks.app/<space slug>?blocker=<eid>` (`blockersPath`),
the eid of its need, connection or hostname. The blocker's name is that link, so
a long press copies or shares it; send it to point a person at the blocker.

A `payments` blocker begun and not done opens to what the provider is still
waiting for (`seller.due`, in plain words, one item each), before the asker's
directions, so the person knows what to have at hand. The provider's word on the
account arrives as a webhook, which rewrites the seller row, and the card on an
open page redraws from it: the blocker turns done seconds after the provider
says the account can take payments.

Filing one, write each blocker as its own `need` row in the directory, with
`requires` on every blocker that must wait, and directions only where a blocker
leaves yaks.app:

```json
[
  {
    "entity": { "eid": "$pay" },
    "need": { "space": "<space>", "app": "<app>", "of": "payments" }
  },
  {
    "entity": { "eid": "$ach" },
    "need": {
      "space": "<space>",
      "app": "<app>",
      "of": "bank_debit",
      "requires": "$pay"
    }
  },
  {
    "entity": { "eid": "$apply" },
    "need": {
      "space": "<space>",
      "of": "marked",
      "title": "Apply for nonprofit pricing",
      "link": "https://support.stripe.com/questions/nonprofit-pricing-program",
      "requires": "$pay"
    },
    "why": {
      "does": "Lowers the fee Stripe takes from each donation.",
      "who": "Someone who can sign in to the Stripe account.",
      "skipped": "Donations still arrive, at Stripe's standard fee."
    },
    "directions": {
      "body": "Sign in to the Stripe account first."
    }
  }
]
```

A `domain` blocker is filed by nobody: every `hostname` serving the space or one
of its apps is one until its stage is `active`, a domain's bare name and its
`www` together where they open one place. A name bought here, or under one, is
none, since the platform holds its DNS, nor is a name on the platform's own
zone. While it is not live it says where it stands in one plain line and leads
to the space's Operator, with no reasons beside it. While a bare name waits, its
step says what to ask the Operator, and its row on the Domains page says how
many records are still to add and where. The records a person adds for a domain
are on that page, under Records to add. Reading the blocker asks Cloudflare, so
it turns done on its own.

Done blockers stay in the card, checked, so a person sees how far they are; the
next blocker that can be done opens by itself, and the card goes once every
blocker is done.

`blockersOf` computes the list from what a host has read, and `blockersPath`
gives each its address:

```ts
import { blockersOf, blockersPath } from '@yaks/connections/blockers'
import { equal } from '@yaks/testing'

let asked = blockersOf({
  space: { slug: 'ridge' },
  seller: null,
  apps: [{ eid: 'give', title: 'Give' }],
  connections: [],
  uses: [],
  needs: [
    { eid: 'pay', of: 'payments', app: 'give' },
    { eid: 'ach', of: 'bank_debit', app: 'give', requires: 'pay' },
  ],
  lent: [],
  spaces: new Map(),
  integrations: new Map(),
  provider: { title: 'Stripe', bankDebit: 'ACH Direct Debit' },
})
equal(asked.map((b) => [b.title, b.state]), [
  ['Set up Stripe', 'unstarted'],
  ['Turn on ACH Direct Debit', 'waiting'],
])
equal(blockersPath('ridge', 'pay'), '/ridge?blocker=pay')
```

## Minting

A connection can mint a narrower credential where its integration has `mint`,
whether it holds a pasted key or a sign-in. Its owner says what may be minted as
they give the credential:

```sh
yak auth cloudflare --key --mints '{"accounts": ["<account id>"], "permissions": ["Workers CI Read"], "longest": "90d"}'
```

`accounts` and `permissions` are required, and `longest` is too where the
service gives its tokens an expiry. `hosts` narrows the integration's own,
`calls` is the only calls a minted credential may be sent on (Limits, below),
`way` picks one of the ways the integration names (Cloudflare's `user`, for
tokens a person owns), and `tap` holds every send for the owner's approval.
Nothing asks for that approval yet, so a connection with `tap` sends nothing. A
permission name the service uses twice is given by its id.

The
`connection_mint{from, for, permissions, accounts, expires, hosts, calls, keep}`
tool refuses anything outside those bounds, sends the service's `create` with
`from`'s credential, seals what it answers as a new connection of the same
owner, and answers that connection, never the value. `keep` hands the value to
keepers as for a pasted key. A token minted and then not kept is revoked. In
code these are `allowMinting(ctx, connection, bounds)`, which a host calls only
for the owner, and `mintToken(ctx, ask)`.

`call`, `request` and the egress refuse the calls that answer with a credential,
through any integration on the same host: each `create`, and those
`mint.withheld` lists, among them the update that would widen a minted token.
`withheld` is a list of known calls, so a service's new one is let through until
it is added. A connection limited to some calls has no such gap.

`cloudflare` and `resend` mint. Cloudflare's permissions are read from its
permission groups, and its tokens reach whole accounts, with every zone in them.
Resend mints only `sending_access`; its `accounts` is one domain's id, and its
keys never expire.

## Where a credential may go

The vault keeps what each credential was given for beside it: the integration,
its `hosts`, and the endpoints that renew or check it. `call`, `request`, the
MCP client and the egress read that record, so no graph write sends a key
anywhere new:

- A connection written onto another integration is sent nowhere, and neither is
  one whose `secret.name` is another secret's.
- A host or endpoint an integration gains later is not reached by a credential
  already kept, until its owner gives it again. One this package's own seed
  gains is reached at once.
- A key given with no hosts takes the first its owner names.

`connect` and a finished sign-in write the record. A key a page writes itself is
recorded once it is sealed, and `integration_install` records, once for a vault,
the credentials kept before there were records. Code that moves connections to
another integration has their owners connect again.

## Limits

A credential can open more of its service than a job needs, and some calls
answer with another credential. Its owner can limit a connection to the calls it
is for:

```sh
yak auth cloudflare --key --calls '["GET https://api.cloudflare.com/client/v4/zones/{zone}/dns_records"]'
```

Each call is `METHOD url`, with a `{slot}` for one path segment that varies.
`call`, `request` and the egress refuse every other call: another method, a
longer path, another spelling of the path, or a second method in an override
header. The query and the body are not checked, so a service that names its
operation there (GraphQL) is not narrowed by its path. An integration's check
outside the calls is not sent, so such a connection stands as Saved until it is
used.

The vault keeps the calls beside the key, so no graph write widens them or takes
them off, and a connection marked `limited` whose list the vault lacks is sent
nowhere. Pasting a new key with `--as` keeps the limit. An app whose link is
`direct` gets a sentinel for a limited connection, never the key, and a limited
key goes to no `keep` place. The host's own code can still read it
(`credential`).

`minting.calls` limits what is minted, and `connection_mint`'s `calls` narrows
it further. A minted credential with calls takes no `keep`, since nothing holds
it to them outside the vault. A limit on the minting connection itself does not
pass to what it mints. In code, `limitCalls(ctx, connection, calls)` sets a
limit and `unlimitCalls(ctx, connection)` takes it off. Both are the owner's
act, as `allowMinting` is: a host calls them only once it knows it is them.

On yaks.app `connection_limit` sets the calls. Narrowing them runs at once.
Allowing more, or taking the limit off, waits for the owner's approval: the
space's Operator asks for it, and another assistant's call is filed there as the
same request (`reach.connections.ask`). The Connections page says in a sentence
that a connection is limited and has no control for it. Every app using the
connection is bound again, so a `direct` one holds a sentinel while the limit
stands.

## Terminal sign-in

The `./cli` facet declares `yak auth` and loads its implementation when the
command runs. It lists integrations, or signs in to one named by its name or
title. The sign-in link may be opened on another machine; paste the complete
return URL into the masked terminal input.

```sh
yak auth
yak auth openai
yak auth google-calendar
```

Connections belong to the configured person, not to a provider entity.
`signins({g, vault})` holds attempts only in memory and reads credentials
through `pick`. Native sessions use the person's default provider account.
`authorize({graph, vault, owner}, {prepare, callback})` lets a host discover an
integration before sign-in, or return a callback without terminal input. A
callback may include a website session, kept only in the connection's vault
record as `website_session`; it is not the OAuth bearer.
`@yaks/connections/authorize-cli` exports `authorizeCLI`, `authIO`, `readHidden`
and their types for hosts that supply terminal sign-in. The masked line reader
is `@yaks/cli/hidden`'s.

A terminal stand-in shows the whole exchange: it reads the link the command says
and pastes back the return URL.

```ts
import { compose } from '@yaks/cli/host'
import { authorize, install } from '@yaks/connections'
import { authorizeCLI } from '@yaks/connections/authorize-cli'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'

let host = await compose({
  db: ':memory:',
  plugins: [
    '@yaks/kernel',
    '@yaks/edge',
    '@yaks/effects',
    '@yaks/secrets',
    '@yaks/connections',
  ],
}, ['graph'])
let { graph, vault } = host
await graph.apply(
  await install(graph.read, [{
    name: 'calendar',
    hosts: ['api.calendar.example'],
    authorize: 'https://calendar.example/authorize',
    token: 'https://calendar.example/token',
    client_id: 'public-client',
  }]),
  { trusted: true },
)
let auth = authorize({ graph, vault, owner: mint() }, {
  fetch: () => Promise.resolve(Response.json({ access_token: 'token' })),
})
let link = ''
let io = {
  say: (text: string) => {
    link ||= text.match(/https:\S+/)?.[0] ?? ''
  },
  hidden: () => {
    let state = new URL(link).searchParams.get('state')
    return Promise.resolve(
      `http://localhost:8765/oauth/callback?code=approved&state=${state}`,
    )
  },
}
equal(await authorizeCLI(auth, 'calendar', io), 'calendar connected.')
await host.close()
```

### yaks.app

`yak auth yaks.app` discovers the MCP resource at `https://yaks.app/mcp`,
registers a public OAuth client, and accepts the browser's return at
`http://localhost:8765/oauth/callback`. While it listens, it opens the sign-in
page in this machine's browser (`open` on macOS, `xdg-open` where Linux has a
display), and prints the address where it can't, such as over SSH. If the
browser runs on another machine or can't reach the listener, paste the whole
return address into the terminal. The input is masked, and the first valid
return completes the sign-in. The account's address comes from the discovered
`userinfo` endpoint.

```sh
yak auth yaks.app
yak auth yaks.app --as probe-example@bot.yak.sh
```

A `@bot.yak.sh` sign-in needs no browser: the command asks for a code, reads it
from this graph's mail, then grants the request through the ordinary consent
page. This graph must receive that address's mail. The resulting connection
holds OAuth tokens and the website session in its vault; neither reaches graph
text. Browser sign-ins hold only OAuth tokens. `--as` is never required; it only
reaches another account. The terminal-only `./yaks-app` subpath owns MCP
discovery. A supplied website session in its `yaksApp` host seam is for
migrating held sign-ins, not a command-line option.

`botSession` is the sign-in by code on its own, the site standing in here:

```ts
import { botSession } from '@yaks/connections/yaks-app'
import { equal } from '@yaks/testing'

let cookie = (value: string) => ({ 'set-cookie': `yak_session=${value}` })
let site: typeof fetch = (input) =>
  Promise.resolve(
    String(input).endsWith('/login')
      ? new Response('code sent', { headers: cookie('asking') })
      : new Response(null, { status: 303, headers: cookie('website') }),
  )
let session = await botSession(
  { read: () => [] },
  'https://yaks.app',
  'probe@bot.yak.sh',
  { fetch: site, code: () => Promise.resolve('123456') },
)
equal(session, 'website')
```

A pasted agent grant uses the same connection door, with masked input:

```sh
yak auth yaks.app --key
```

The grant never goes on the command line or into a tool-call record.
`YAKS_TOKEN` remains the sandbox's graphless credential.

### Keys

`yak secret set <name>` keeps a key in yak.sh's vault as the person's connection
through the integration of that name. It is the same code as
`yak auth <name> --key` (`keep` in ./auth_command.ts). The value is a
`secret: true` property: pasted at a hidden prompt, or piped in, and never an
argument. A name no integration holds becomes a key integration with no hosts
yet.

```sh
yak secret set openrouter
op read 'op://vault/item/credential' | yak secret set openrouter
yak secret list
yak secret remove openrouter
```

A name is matched to an integration however it is capitalized, by its name or
its title, so `yak auth Mercury --key` fills `mercury`.

`yak connection request <integration> <url>` sends a request through the
connection kept under that name (`send`), its credential added on the way and
sent only to the integration's hosts. `--method` and `--body` shape it, and
`--as <account>` picks one of several.

```sh
yak connection request mercury https://api.mercury.com/api/v1/accounts
```

Given `--app <space/app>`, the same three verbs keep the key for that app on
yaks.app instead, by calling the host's `secret_set`, `secret_list` and
`secret_remove` tools. The app's worker reads it as `env.NAME`.

```sh
yak secret set WEATHER_KEY --app ada/notes
yak secret list --app ada/notes
yak secret remove WEATHER_KEY --app ada/notes
```

`list` prints the names that hold a credential, with the account where one is
named, and never a value. `remove` is `disconnect`: the connection goes to the
trash and can be restored. `--as <account>` names which account `set` replaces
or `remove` disconnects.

The same commands, run in process:

```ts
import { compose } from '@yaks/cli/host'
import { commands } from '@yaks/connections/cli'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'

let host = await compose({
  db: ':memory:',
  person: mint(),
  plugins: [
    '@yaks/kernel',
    '@yaks/edge',
    '@yaks/effects',
    '@yaks/secrets',
    '@yaks/connections',
  ],
}, ['graph'])
let said: string[] = []
let print = (text: string) => void said.push(text)
let context = { out: print, note: print } as unknown as Parameters<
  (typeof commands)[number]['run']
>[2]
let run = (name: string, args: Record<string, unknown> = {}) =>
  commands.find((c) => c.name == name)!.run(args, host, context)

await run('secret_set', { name: 'probe', value: 'sk-probe' })
await run('secret_list')
equal(said.at(-1), 'probe')
await run('secret_remove', { name: 'probe' })
equal(said.at(-1), "probe is no longer kept in this box's vault.")
await host.close()
```

`./platform-keys` reads a hosting platform's own provider keys from the
connections its `platform` app uses, over the host's secrets of the same names
(`platformKeysOf`), and reads them again once a minute.

### Exports

`yak vault` works on an export of a vault, an age file holding every secret and
the salt ([@yaks/secrets](../secrets/README.md), "Exports of a vault"). The age
identity that opens it is pasted at a hidden prompt or piped in, and never an
argument. An identity file from `age-keygen` can be piped in as it is. Each
command prints names and never a value.

```sh
yak vault check vault.age --space yak
yak vault open vault.age --only github --only cloudflare
yak vault restore vault.age --d1 <account id>/<database id>
```

- `check` opens the export and compares its names with the keys kept now:
  yak.sh's, or with `--space` the connections of a space on yaks.app. It then
  tries each key whose integration has a `check`, sending it only to a host the
  key was given for. It exits 1 when a key is missing from the export or fails
  its check. Sign-ins, and keys of several fields that name no header, are not
  tried.
- `open` keeps the named keys in yak.sh's vault while yaks.app is down, each
  with the hosts it was given for and the calls it is limited to. It lists them
  afterwards: replace each at its service once yaks.app is back. A name is the
  service's, or the secret's own where a service has several keys. A sign-in is
  refused, since `yak auth <name>` makes a new one, and so is a name yak.sh
  already keeps.
- `restore` puts the whole export into yak.sh's vault, or with `--d1` into the
  D1 database yaks.app's vault is kept in, asking next for the new `VAULT_KEY`
  and for a Cloudflare token that may write to that database. Piped in, the
  three are one to a line in that order. After a lost key, restore into a new
  database, before the Worker serves from it. A vault keeping other keys is
  refused unless `--replace` is given, because its salt is replaced and the
  sentinels made under it stop working. One space's export from yaks.app has no
  salt, so it is added to what the vault keeps. The `yak` space's export also
  holds the Worker's own secrets, which are named and not restored: read them
  with the `age` command and set each on the Worker, except `VAULT_KEY` when the
  vault has a new one.

## License

Apache-2.0
