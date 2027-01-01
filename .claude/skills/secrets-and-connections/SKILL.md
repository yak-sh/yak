---
name: secrets-and-connections
description: >
  Use for API keys, tokens, passwords, credentials, vaults, secrets,
  connections, integrations, OAuth, egress, environment reads for credentials,
  auth failures (401/403, not connected), or choosing which outside provider a
  feature calls (comped credits). Covers local and yaks.app secrets. Re-keying
  stored links/tokens is data-migration.
---

# Secrets and connections

A credential is something we hold for someone: the owner's account keys, a
person's calendar sign-in, the API key an app builder pasted. What we built
around that is one idea, pushed all the way through: the value rests in exactly
one place, and everything else holds a stand-in that is worthless to steal.
Treat a value like something hot. It passes through at the moment it is used,
on its way into a request, and never settles anywhere it could be read back: a
bundle, a log line, an error message, a transcript.

What we're proud of here: a leaked sentinel that means nothing, a key rotated
without a restart, a new service added as a row of data. What makes us wince:
`Deno.env.get('SOME_KEY')` by reflex, a key pasted into a chat, a token in a
stack trace.

## The shape

A secret is an entity wearing `secret{name, value}` (packages/secrets). It is
written with its value like any other write. The @yaks/secrets plugin takes the
value out in `normalize`, the first phase of `apply()`, puts the secret's
**handle** where it was, and once the write commits seals the value into the
host's **vault**. The graph, its journal, its sync and its backups only ever
hold the handle: `yak_secret_` and 256 random bits, kept across every rotation
of the value and safe to show anyone. Public graph reads replace `secret.value` with `[set]`;
trusted native storage reads retain the handle. Transcript capture also masks
handles, so a read cannot be mistaken for a credential. The eid is derived from the name
(`secretEid`), so one name is one secret and nobody looks an id up. The file
headers in packages/secrets are the reference; it has no README.

Code uses a secret two ways. Trusted code that needs the value asks for it by
name at the moment it is used (`reveal`). Code that calls out without holding
the value is handed a **sentinel** instead: `yak_sentinel_`, the handle hashed
under the vault's salt, which a swap on the way out replaces with the value. The
salt never leaves the vault, so nobody reading the graph can make a sentinel,
and one that leaks is useless.

You reach for `Deno.env.get('SOME_KEY')` because nearly every codebase you have
read does. Here it is usually the wrong door. An environment variable is fixed
when the process starts, so a new key needs a restart; it is inherited by every
child the process starts; it cannot say which hosts it may go to; and it
belongs to the host, rather than to a tenant connection. A secret written
through the
graph arrives while the process runs, rotates behind the same handle, and
can be scoped by a sentinel. Deleting its entity moves the credential into
private vault trash so restoring the graph record can recover it.

## Where the value rests

- **yak.sh**: one private file per secret in `secrets/` beside the database
  (`~/.yak/secrets` for `~/.yak/yak.db`), plus the salt (packages/cli/vault.ts:
  directory 0700, files 0600, symlinks refused). A graph in memory keeps them in
  memory. A probe's vault sits beside the probe's database, so it holds none of
  yak.sh's secrets.
- **yak.sh's backup leaves the vault out** (`bin/backup` carries the
  databases and the directories it names, never `secrets/`). A value kept only
  there is lost with the box.
- **1Password**: a person's interactive command can read an `op://` reference
  explicitly with `opRead` (packages/secrets/op.ts). Servers, timers and duties
  read local vault values. yak.sh's systemd units have no 1Password sign-in,
  and background reads also exhaust the account's 1,000-read daily allowance.
  A reference kept in a vault is unresolved: `reveal` and `peek` return
  `undefined`, without reading 1Password or falling to another credential in
  the environment. The reference is never returned as a credential.
- **yaks.app**: the directory's store (`yak/platform`) seals into the `VAULT` D1
  database, every value encrypted under `VAULT_KEY` (packages/d1/vault.ts,
  workers/yak/vault.ts). An app's own store runs no secrets plugin and keeps no
  key (packages/directory/store-object.ts). Without both bindings the vault is shut and a key
  is refused before anything commits.

- **An export** of a vault is one age file holding every secret and the salt,
  opened only by an identity its owners keep (D-529). `yak vault check`, `open
  --only` and `restore` take one (packages/connections/README.md, "Exports").
  They are a person's commands: the identity is pasted at a prompt, and an
  agent never asks for it. What yaks.app exports for a space is in "Recovery
  keys and exports" below.

## Reading one

`reveal(vault, name)` answers from the value the vault keeps, then the
same-named environment variable when the vault has no value
(packages/secrets/reveal.ts). The fallback is why a name a service exports needs
nothing written, and why writing the name through the graph overrides the
export. It is a fallback, not where a new key goes. On yaks.app, Node
compatibility can populate `process.env` with the kernel
Worker's bindings and secrets. Connection credentials, OAuth clients, private
records and webhook verification explicitly supply `env: () => undefined`, so
a missing tenant value never selects a kernel credential. App workers receive
only their connected bindings; pages receive sentinels and exclude direct keys.
A kept `op://` reference stays unresolved.

- **In a config** (`~/.yak/yak.json`, a plugin's `with`), a key is `{"secret":
  "NAME"}` where the value would go. The CLI host reads it each time the
  property is read (packages/cli/host.ts `revealing`, @yaks/secrets `peek`). A
  plugin that re-reads its options picks up a local vault value written after
  start without a restart. A
  name nobody supplied reads `undefined`, and the plugin says what it is waiting
  for. Mail, tunnel and embedding take their tokens this way
  (packages/mail/README.md, packages/embedding/README.md).
- **In a plugin's code**, `reveal(host.vault, 'NAME')` at the moment of use,
  not at import, so a rotation lands on the next call and the value lives no
  longer than the request it goes into.
- **A provider's key in the harness** is `lent.secret('NAME')` (@yaks/model
  `Lent`), which reads the vault then the environment through the host's
  synchronous `host.secret`, and hides the value from diagnostics.
- **A record that changes**, such as OAuth tokens, is `records(g, vault, prefix,
  check)`: JSON kept as a secret and updated under `vault.lock`, so two
  processes refreshing one token never spend each other's refresh token
  (packages/secrets/records.ts; @yaks/oauth's store is this).

## Writing one on yak.sh

The write door is `graph_apply`. It takes an optional
`doc{title, body}` beside `secret{name, value}` in the same bundle (T-64284):
a human title, and a body saying what the secret is for and which packages or
services use it. `secret.name` stays the config key and the identity. The doc
is the secret's public face: listings show the name and the title, never the
body, the value or even the handle (packages/secrets/views.ts), so the doc
carries the purpose and nothing that is the credential.

Values stay out of command arguments and transcripts. The plugin strips a
value out of `graph_apply`'s own call record, but the command an agent typed is
already in its transcript. @yaks/session imports transcripts into the graph,
scrubbing only credential shapes it recognizes (packages/session/readers.ts
`scrub`). A value an agent typed is a value leaked, and so is one the owner
pasted into a chat.

For a value held in 1Password, an interactive local script reads it with
`opRead` and passes it directly into yak.sh's vault in memory. It never prints
the value or sends it to another machine. For an existing vault reference,
`vault.lock(secretEid(name), ...)` holds the record while `vault.read` supplies
its handle and `vault.seal` replaces its `op` field with `value`. Keep the same
handle, name and vault salt, so authentication and sentinels keep working. A
config continues to name the secret with `{"secret": "NAME"}`. Writing only an
`op://` reference through the graph does not supply a runtime credential.

A person can also enter a value where no transcript sees it: `yak auth [name]`
takes a sign-in's return URL as masked input, `yak secret set <name>` takes a
key the same way (or piped in: `op read 'op://…' | yak secret set <name>`), and
yaks.app's connections page takes a pasted key. `yak secret list` prints the
names yak.sh's vault keeps, never a value, and `yak secret remove <name>`
disconnects one, to the trash. `yak auth <name> --key` is the same code as
`yak secret set <name>` and keeps working. Both keep a connection, which
`reveal(vault, name)` does not find: a key code reads by name is written as
`secret{name, value}` through `graph_apply`, the value piped in by a script.

## When the owner gives us a key

The owner, verbatim, after a command an agent handed him threw his paste away:
"just let me store it and you can use it after", and "i don't think i've ever
run this command not seen this error ... because it's always referenced before
the agents have ever actually done the thing". Giving us a key should cost him
one paste and nothing else to think about.

- **A key yaks.app itself spends from goes on yaks.app, nowhere else.** The
  owner, verbatim: "how come i have to put all these yaks.app keys in 1p.
  can't they go straight on yaks.app via the vault? like any other
  integration". A provider key the platform uses (ElevenLabs, Deepgram,
  OpenAI, Anthropic) is a connection of the `yak` space that its `platform`
  app uses under the name the Worker reads it by
  (workers/yak/platform-keys.ts; workers/yak/README.md, "yaks.app's own
  keys"). First try `yak command platform_connection_import --binding <NAME>
  --as admin`. It checks the serving connection and imports a same-named
  Worker secret if needed. For OpenAI, add `--project <ID>` to issue a project
  key with the platform's Admin API credential. Remove a copied Worker secret
  once the import confirms `workerMatches: true`. File a paste task only for
  a key nobody holds and the platform cannot issue. Request that key with
  `yak command store_connection_need
  --space yak --owner yak --app platform --integration <name> --binding <NAME>
  --as admin` (a custom integration also gives `--hosts`, `--title` and
  `--instructions`), where he pastes it. If other work waits on it, his task
  says what it unblocks and links to the request,
  `https://yaks.app/manage/yak/connections#<integration>`, and repeats none of
  its steps.
  Never send him to 1Password for one, and never copy one into a Worker
  secret: the connection serves within a minute, and the Worker secret of
  the same name is deleted once it does. The rest of this section is for
  keys yak.sh uses.
- **A key for a person's or venture's space is saved by the platform admin.**
  Ask with `store_connection_need --space <space> … --as admin`, then save it
  from 1Password with `yak admin key <connection eid> 'op://…' --as admin`
  (`--fields` for several). Nobody joins the space to do it, and no bot
  account is made its member (workers/yak/README.md).
- **Look before you ask.** The key he gave weeks ago is probably already here.
  A yaks.app key shows on the `yak` space's connections page, or with
  `yak command store_connection_list --space yak --as admin`. For yak.sh,
  `op item list` lists 1Password's items by title alone (the Telnyx key is
  "telnyx API"); a yak.sh secret shows with `graph_query` `.secret.name=NAME&*`,
  and a connection with `connection_list`, his person as owner. A yak.sh key
  found in 1Password is imported the way "Writing one on yak.sh" says,
  without asking him at all.
- **A request holds everything he needs to finish it.** The owner, verbatim:
  "shouldn't you put the instructions to get it right on the connection, instead
  of on some task i can't see from here?" and "it just doesn't have enough
  information for me to actually fulfill the connection request". So its
  `instructions` give every step from opening the service's page to pasting the
  last field: the link, which account to sign in with, the words on each button,
  the exact values to enter, the permissions to tick, and anything that can stop
  him, such as an approval or an eligibility rule. Check them against the
  service's current documentation. A test account says which address to sign up
  with and that it is only for testing. `integration_set` changes them later.
  The `apple-signin-client` request of the `yak` space is the model.
- **Ask with `connection_need`, never with steps through 1Password.** A yak.sh
  key only he can get is a task assigned to him and a connection asked for it:
  file the task (its body says what the key is for; the steps go in the
  request's `instructions`), then call `connection_need` with his person as `owner`, `task` its id, a
  custom integration's `hosts`, `instructions` and `check` (a call that
  answers 2xx once the key works), and `keep`, where the key is used. The task
  shows him a box he pastes the key into, on tasks.yak.sh. Once he pastes it,
  `connection_given` checks it, hands it to each `keep` place and completes
  the task; a key the service refuses asks again (packages/connections/README.md,
  "A key asked of a person"). Never tell him to open 1Password, save an item
  or run a command with the key.
- **Name where the key goes as `keep`.** Each place is `{via, at}`: `1password`
  with `<vault>/<item>[/<field>]` (field `credential` by default), lent by
  yak.sh's `yak` host and run as the service account whose token is
  `OP_SERVICE_ACCOUNT_TOKEN` in yak.sh's vault; `worker` with
  `<script>/<NAME>`, a Worker secret put with `CLOUDFLARE_ADMIN_TOKEN`, lent by
  @yaks/admin; `oauth-client` with a client's name (`x-ads`), which registers
  a pasted public client ID on yaks.app; `worker` is never the place for a key yaks.app spends from,
  which is a connection of the `yak` space (above). Every connection is also
  in yak.sh's vault, where
  `accountCredential` and `call` read it. A keeper that fails leaves the
  `connection_given` run failed (`effect_check`) and the task open.
- **His own command is `yak secret set <NAME>`, any name** (`yak auth <NAME>
  --key` is the same thing). A name no integration
  holds becomes a custom key integration of that name with no hosts yet, owned
  by his person, and a connection holding the paste
  (packages/connections/auth_command.ts). Anything that could refuse is asked
  before the paste. Pasting again makes a second connection; `--as` names one
  to replace, so a key he gave is never written over by accident.
  `yak secret remove <NAME>` disconnects it.
- **A Claude account's unattended sign-in is one of these keys.** The person runs
  `CLAUDE_CONFIG_DIR=<dir> claude setup-token`, then `yak auth --key
  claude-<name>`; the account's row names that connection (`account{token}`),
  and its runs sign in with it (@yaks/model `signingIn`). It never goes in a
  shell profile, where it would sign in every account's runs. A replacement
  pasted with `--as` keeps the connection the row names; a new connection needs
  the row pointed at it.
- **Hosts are named when the key is used, not when it is stored.** Until then
  the key is sent nowhere: `call` and the egress refuse every host. Whoever
  first uses it asks `connection_need` with the integration, the person as
  owner and its `hosts`, which names them once; after that they never change.
  The vault records them beside the key, so editing the integration's `hosts`
  or a connection's `integration` in the graph sends a kept key nowhere new:
  its owner gives the key again (packages/connections/README.md, "Where a
  credential may go").
- **Reading it back.** Trusted code on yak.sh reads it by name with
  `accountCredential({graph, vault}, person, NAME)`, or sends through it with
  `call(ctx, connection, request)`, which holds it to its hosts.
- **Hand him only a command you have run.** Run it first, as he will type it,
  in your own process against a throwaway vault (a temporary directory's
  `fileVault`, never `~/.yak/secrets`), and see it do what you will tell him it
  does. A command written from reading the code is a guess, and his paste is
  what the guess costs.

To check one: `graph_query` with q `.secret.name=NAME&*`. It wears `provisional`
while its value is on the way to the vault, with `content` explaining a retry,
and `failed{reason}` when sealing was given up on; the value is then gone and
has to be given again. The original failure reaches the host's reporter; the
secret holds its operation's outcome. A successful seal removes `failed`.
Deleting the entity, or its `secret` component, moves the credential into
private vault trash (`unsealed(name)` is those bundles, one for each eid the name can be kept at). Rotation also retains the
previous value there. Restoring the graph record recovers the latest retained
value for its eid and handle when there is no active credential. The Vault
interface offers `trash()`, `restore(id)` and `purge(id)`; restore archives any
active value it displaces. Permanent purge is a person's explicit choice through
the shared confirmation page. An ordinary connection disconnect keeps its
broker grant so restoring the connection can use it again.

## Choosing a provider: comped credits

Several vendors gave us free credit, so a call to them costs us nothing while
it lasts, and list price is the wrong number to plan with. D-153914 "Comped
credits" has a row per program: the amount, when it ends, what the owner said
it may be spent on (Anthropic's is for product use, not our own coding), what
is left, and the title of the 1Password item that holds its key. Read it
(`graph_show` D-153914) before choosing which provider a feature calls or
estimating what one costs. When you learn an amount, an end date or a balance
it lacks, or a new program arrives, edit its row.

## Connections: a credential for an outside service

A key or sign-in for an outside service is a **connection**
(packages/connections/README.md): `connection{integration, owner, account,
scopes, status}` on an entity that also wears `secret{name, value}`, its name
`connection:` and a random id. The value is the handle of a pasted key, of
the several fields its integration names (`integration.fields`: S3's access
key ID, secret key and region) kept as a JSON object, or of the OAuth tokens
kept as a record. Each field has a sentinel of its own, which an app reads as
`env.<BINDING>_<FIELD>`, and `credential(ctx, eid, field)` reads one. A
field's `header` is where `call`, `probe` and `yak connection request` put it
(Porkbun's `X-API-Key`); a single key that names none goes as a bearer. An
**integration** is the service as data, and its `hosts` are the only hosts its
credential may be sent to.

A new service is data, not code. The owner, verbatim (M-39503): "We implemented
oauth once, and the providers are specified via data. You can see this
principle as the primary inspiration of this entire project." A built
integration is a seed JSON (packages/connections/openrouter.json,
google-calendar.json, openai.json) that `install` writes into the graph; a
custom one is made by `need` with its `hosts`. @yaks/oauth is the one OAuth
implementation, and a provider is a row in it. When a new service seems to want
its own OAuth client in code or its own environment variable, that's the
signal to give it a row instead.

- **An OAuth client** is a secret, `oauth_client <name>`. yaks.app's is kept
  with `yak admin client <name> <id> [secret] --as admin@bot.yak.sh`, whose id
  and secret are `op://` references read by that interactive command and never
  printed. Servers do not run this command. One a person pasted into a
  connection of the `yak` space (`APPLE_SIGNIN`) is kept with `yak command
  platform_client_import --binding <BINDING> --as admin`.
- **A broker** holds the grant for us where we have no client of our own
  (Nango, for Gmail's restricted scopes: D-439). The integration names it
  as data (`integration.broker`), each connection remembers it
  (`connection.broker`), and the token it hands back still goes only to the
  integration's `hosts`. Its key is the secret `broker <name>`, kept on yaks.app
  with `yak admin broker <name> <op://…>` (packages/connections/README.md,
  "Brokers").
- **The catalog** is every service a person can be offered: the built
  integrations and every service Nango lists, as data (`Broker.catalog()`,
  kept on yaks.app in the bucket and refreshed daily, workers/yak/catalog.ts).
  Direct comes first: a Nango service reached with a key becomes a pasted key
  kept here; only a sign-in goes through Nango. A service is written as a
  built integration the first time someone connects it, and the page never
  names the broker (packages/connections/README.md, "The catalog").
- **The yaks.app Slack app's** client and signing secrets are the item `Slack
  yaks.app application` in the `Yak Shaving LLC` vault; registering them is in
  packages/slack/README.md (`--as admin@bot.yak.sh`).
- **On yak.sh**, the harness's sign-ins (OpenAI, OpenRouter, MCP servers) are
  connections in yak.sh's vault; `yak auth` lists them and signs in, as does
  Configuration at `/config`. Any `yak serve` answers a sign-in's return and a
  connection's webhooks (packages/connections/routes.ts). Nothing on
  yak.sh swaps a sentinel for an agent's own fetch yet (T-39537).
- **An agent's own pictures** draw through `image_draw` (@yaks/draw), on
  yak.sh's `OPENAI_DRAW_KEY`, held to the session's budget with each drawing's
  cost kept in the graph. Never mint an OpenAI project key with
  `OPENAI_ADMIN_KEY` or read a key out of 1Password to draw for yourself.

## Our own products, as Shep

Shep, the Task Graph operator, has his own yaks.app account,
`shep@bot.yak.sh`, an editor of the `printbound`, `crayonbloom` and `yak`
spaces. Agents on yak.sh use PrintBound's and CrayonBloom's tools as him,
never through Jeff's connector:

- **MCP tools**: every Claude config on the box (`~/.claude.json`,
  `~/.claude-teams-*`) and Codex's name `yaks-app-shep`, `printbound` and
  `crayonbloom`, each `yak mcp --host <host> --as shep`. So a session sees
  `mcp__printbound__quote`, `mcp__crayonbloom__make_coloring_book` and the
  rest beside `yaks.app-agent`, which stays the platform admin.
- **The CLI**: `yak mcp --host printbound.net --as shep` is the same server
  over stdio. `yak commands app=printbound --as shep` lists the app's
  commands, and `yak command quote --app printbound/printbound document=…
  --as shep` runs one.

Each product's `/mcp` is a yaks.app app door, whose sign-in is yaks.app's. A
token granted for it opens that door alone, so it is a connection of its own,
named by the address. A bot address signs in to one without a browser:
`yak auth https://printbound.net/mcp --as shep@bot.yak.sh` walks yaks.app's
code and consent pages and reads the code from yak.sh's mail
(packages/connections/yaks-app.ts). A new bot account starts the same way
with `yak auth yaks.app --as <name>@bot.yak.sh`; a standing one goes in
`PROTECTED` (packages/platform/names.ts) so the idle sweep keeps its seats.

## Recovery keys and exports

A space's owner keeps a copy of its keys with an export encrypted to age
recipients, `recovery{recipients}` on the space, and a change that waits 72
hours, `recovery_next{recipients, starts}` (@yaks/connections/recovery, D-529). The
identity is made in the owner's browser and never sent. An ordinary space's
export holds its own connections, with what each was given for and is limited
to, and no salt, since every space shares the vault's one salt. The `yak`
space's export also has the salt, the OAuth clients, the broker keys and every
string the Worker was started with (`worker`), so a new Worker secret is in it
without a list to update. A linked machine's `@yaks/tunnel` service fetches the
export once a day from `/api/machine/export` with its link's token and keeps it
as `vault.age` beside its database. An agent can't change recovery keys.

## yaks.app: calling out without holding the key

An app never holds a key. It says what it needs with `connection_need`; the
person pastes the key or signs in at
`https://yaks.app/manage/connections?space=<slug>`, and `connection_attach`
grants one the space already has. What app builders read is the guide's
"Keys" section (plugins/yaks-app/public/docs/code.md).

- The app is handed a sentinel per binding: `env.NAME` in its worker, set as a
  Workers secret on the live release's script (workers/yak/connections.ts
  `rebind`, directory.ts `scriptOf`: each release uploads a script of its own)
  the moment a connection is made, attached, replaced or ended, and on a
  release put back; a draft preview's worker is bound the same way
  (@yaks/release/app-preview `built`, connection-work.ts `bind`); or from
  `./api/env` in a page. A connection never waits for a redeploy.
- A key needs no worker. The owner, verbatim: "That should be able to work
  from the front-end. The token is filled in by the egress anyway, so nothing
  would be exposed by writing that front-end." The guide's page path
  (`./api/env`, then `./api/fetch?url=…` with the sentinel in a header, the
  query or the body) is the default; a worker is for `direct` keys and what a
  page can't do.
- Every fetch a worker makes leaves through the outbound Worker; a page sends
  its call to `./api/fetch?url=…` (@yaks/serving/outbound). @yaks/egress
  `forward` swaps the sentinel, in a header, a Basic credential, the query or
  the body, for the credential only for a connected
  connection the app uses, a caller allowed to call out through it, and https to
  a host its integration named when the credential was given; it follows no
  redirect
  (packages/egress/README.md).
- Every call that goes out is counted on its `uses` link by the month,
  `calls{month, count}` (@yaks/egress), written to the directory after the
  answer through the host's `defer` (@yaks/serving/outbound `egressOf`), so nobody waits
  on it and a count that fails reaches the tracker. A link's `uses.cap` is the
  most calls a month it may make; the connections page and `connection_list`
  say both.
- An app's code also reaches each connection it uses as a source of tools,
  `connection:<connection>` at `./api/commands?at=` and `./api/command`
  (@yaks/connector/command-sources `grants`): `request` sends through @yaks/connections
  `call`, and a built-in integration's tools run beside it, each call admitted
  and counted on the app's link by @yaks/egress `admit`, the same rules as
  `./api/fetch`.
- A machine linked to a space calls out the same way with no app between, at
  `/api/machine/fetch?url=…` (@yaks/serving/machine-link), its link's token in
  `x-yak-link`. The space's owner links it with `yak machine link <space>`,
  which keeps the token in the machine's vault, and gives it each connection with
`yak machine give`. Each request sent is a
  `sent{link, connection, method, url, status}` row in the directory. Deleting
  the link, or disconnecting the tunnel, stops it at its next request.
- `direct: true` hands the worker the key itself, for a key it must sign with
  (a request signature, SigV4). Only a pasted key shared by everyone
  may be direct.
- `secret_set`, `secret_list` and `secret_remove` keep a key of an app's own
  (packages/connections/link-tools.ts): `secret_set` makes a direct connection
  named for the binding. At a terminal they are `yak secret set <name> --app
  <space/app>`, `yak secret list --app` and `yak secret remove <name> --app`,
  the value pasted at a hidden prompt or piped in. `app_secret_set`,
  `app_secret_list` and `app_secret_remove` are the names the directory
  listed, kept as translations onto them (M-37853, packages/connections/listed-tools.ts).
  Where the person should paste the key themselves, use `connection_need`. T-34353 is the open problem with a tool that takes a
  key as an argument.
- The write log never keeps a write that carries a value (@yaks/store/write-log
  `keyed`, @yaks/secrets `carries`).

## Where an environment variable is still right

The environment is right where the vault can't be: for the keys that open the
vault, for what an outside program reads on its own, and for a grant that dies
with the child it was handed to.

- **The kernel Worker's own credentials** are Worker secrets, set with `npx
  wrangler secret put` and read off `env` (workers/yak/env.ts; the table in
  workers/yak/README.md, "Everything set by hand"). `VAULT_KEY` is among them
  because it opens the vault and cannot live inside it. A provider key the
  platform spends from is not one of them: it is a connection of the `yak`
  space (above), which `keyed` (platform-keys.ts) lays over `env`.
- **What 1Password itself needs**: `op` runs with a cleared environment but for
  `PATH`, `HOME`, `XDG_CONFIG_HOME` and `OP_SERVICE_ACCOUNT_TOKEN`.
- **A placeholder handed to a child**: the build sandbox's `YAKS_TOKEN` is a
  sentinel for a short-lived grant, swapped for the grant's token only on its
  way to yaks.app or the space's own address (@yaks/sandbox/workbench
  `swapped`, the same @yaks/egress swap apps' calls get), and the grant dies
  with its container. The `yak` CLI reads
  `YAKS_TOKEN` before the selected yaks.app connection; a graphless machine
  makes a personal account graph on first `yak auth` (packages/cli/accounts.ts).
- **Outside CLIs** a managed spawn runs (Claude Code, the Codex CLI) find their
  own logins through `HOME`.
- **A tool a person runs**: `STRIPE_KEY` for the Stripe sandbox (the `testing`
  skill). Local Worker secrets go in `workers/yak/.dev.vars`, which git ignores.

## Registering and linking JSR packages

On yak.sh, the `full access token` field of `jsr @yaks` in the 1Password vault
`Yak Shaving LLC` can create package pages and change their settings. Pass it
directly to the registration process as `JSR_TOKEN`. Put the package name in
`pkg` first to limit the write to that package.

```sh
JSR_TOKEN="$(op item get 'jsr @yaks' --vault 'Yak Shaving LLC' \
  --fields 'label=full access token' --format json | jq -er .value)" \
  deno task jsr --apply --create "$pkg"
```

The release agent runs this from a session with access to yak.sh's 1Password
service account, then cuts a release. The release publishes through GitHub
OIDC (`packages-and-plugins`).

## Reading Cloudflare telemetry and traces

yak.sh has its own token for this: the secret `CLOUDFLARE_WORKERS_LOGS_TOKEN`
in its vault, which the secret's doc describes as read-only Workers
Observability on the yaks account. A local script reads it with
`reveal(fileVault('<home>/.yak/secrets'), 'CLOUDFLARE_WORKERS_LOGS_TOKEN')`
(`reveal` from packages/secrets/reveal.ts, `fileVault` from
packages/cli/vault.ts) and sends it as a Bearer token in a POST to
`/accounts/<id>/workers/observability/telemetry/query`; the account id is in
workers/yak/wrangler.toml. A body with `view: 'events'` and a filter on
`$metadata.service` = `yak` returns events, `view: 'traces'` returns traces, and
a filter on `$metadata.traceId` returns one trace's events.

A call the Worker made to an outside service is an event of its own. A filter
on `url.full` (`includes` the service's host and path), with no `datasets`
parameter, returns them, each with its address at `source.url.full` and its
status at `source.http.response.status_code`; with `datasets:
['cloudflare-workers']` only the invocations come back. Each platform
Worker's config but the frozen executor's (workers/model) sets
`redact_query_string`, which Cloudflare documents as
removing query strings from request URLs in logs and traces. Whether an
outbound call's span is covered is unchecked, so print only the parameters you
name.

What the edge answered, a request no Worker saw included, is `admin_logs`
with `hostname` (or `path`, or `ray`). It reads with the secret
`CLOUDFLARE_ZONE_ANALYTICS_TOKEN`, an account-owned token holding Analytics Read
on the yaks.app zone alone; custom domains' requests are rows of that zone, not
of their own.

The admin's Wrangler commands have a token of their own:
`yak admin deploys|tail|rollback --as admin` run Wrangler with
`CLOUDFLARE_ADMIN_TOKEN` (Workers Scripts read and write, Workers Tail read;
packages/admin/README.md).

Workers Builds logs take a user-owned token; every account-owned one gets 403 or 12006. The 1Password item "cloudflare user read-only" (vault Yak Shaving LLC, field credential) is one; it is the owner's key and stays on yak.sh. An agent on yak.sh reads a build's log with `yak admin builds <uuid>` (packages/admin `./built`), which sends the key of yak.sh's `cloudflare-build-logs` connection through @yaks/cloudflare `./builds`, the reader the Worker's failed-build consumer uses. Listing a script's builds is `/accounts/<id>/builds/workers/<script tag>/builds` (yak's tag is f1694d3fa03d42dabe44ba70137c678a). The Worker's `BUILD_LOG_TOKEN` is a separate user token he made, scoped to Workers CI Read on the yaks account (it sees no scripts or zones), kept in 1Password as "Cloudflare build logs" and set on yak with `wrangler secret put`.

## Limiting a connection to some calls

A key can open more of its service than a job needs, and a service's other calls
can hand out another credential. Its owner limits it as they give it, `yak auth
<name> --key --calls '["GET https://api.example.com/zones/{zone}"]'`, and
`connection_mint` takes `calls` for the credential it mints. `call`, `request`
and the egress refuse every other method and path. The vault keeps the list, so
no graph write widens it; the connection's `limited{calls}` is a copy to read.
Query and body are not checked, so this does not narrow a GraphQL service
(packages/connections/README.md, "Limits"). On yaks.app `connection_limit` sets the
calls: the space's Operator asks its owner to approve each change,
and another assistant's call narrows the list at once or files the same
request. The Connections page only says the connection is
limited. Trusted
code that reads a key whole (`keysOf`, `credential`) is not held by a limit.

## Minting a Cloudflare token

`connection_mint` mints from a connection that wears `minting`, and keeps the
new token in the vault without showing it (packages/connections/README.md,
"Minting"). Use it wherever such a connection exists: `graph_query` with q
`.minting&.connection` lists them. A person makes one as they give the key,
`yak auth cloudflare --key --mints '{…}'`. The steps below are for when there is
none.

An agent mints Cloudflare tokens itself, as **account-owned** tokens. The
minting credential is the 1Password item "Homelab Cloudflare" (vault Yak
Shaving LLC, field `credential`), the account token named "homelab full
access": Account API Tokens Write on the yaks account, no expiry, no IP limit,
readable by every agent shell on the box through `OP_SERVICE_ACCOUNT_TOKEN`.
Never copy it anywhere else.

1. A script reads it with `op read` and never prints it.
2. `GET /accounts/<id>/tokens/permission_groups` names the groups;
   `POST /accounts/<id>/tokens` with `name` and `policies` mints. The answer
   carries the new value once.
3. The same script hands the value to where it is used: yak.sh's vault
   (`graph_apply` with `secret{name, value}`), a Worker (`wrangler secret put
   NAME` on stdin), or a 1Password item. If the value is lost along the way,
   delete the token it belonged to.
4. Verify it at `/accounts/<id>/tokens/verify`, then with one call it exists
   for.

Scope each token to one service: the one account, zone or bucket it touches,
only the permission groups that service needs, and an expiry when the service
can live with one. Its name says which service and which secret holds it
(`yak-worker CF_HOSTNAMES_TOKEN`). Two services get two tokens.

The prefix tells you the owner, and the owner tells you the endpoint. A
`cfat_` token is account-owned and verifies only at
`/accounts/<id>/tokens/verify`. A `cfut_` token is user-owned and verifies only
at `/user/tokens/verify`. On the wrong endpoint a live token answers
`401 1000`, and an account token answers `9109` from any `/user/…` path.

**User-owned tokens.** Only a service that refuses account tokens needs one;
the Workers Builds API is one (its API reference says so, and it answers
12006). The `cfut_` tokens in My Profile → API Tokens that agents made were
minted in June and July 2026 with `POST /user/tokens` through the Cloudflare
OAuth MCP (`cloudflare-api`, `https://mcp.cloudflare.com/mcp`, Jeff's login),
from its `execute` tool's `cloudflare.request()`. That route is closed: on
2026-11-26 the MCP answered `POST`, list and per-id `GET` on `/user/tokens`
with `9109` and "No OAuth scope covers this endpoint", through this repo's
`cloudflare-api-yak` login and through homelab's `cloudflare-api` login alike.
The only token scope its OAuth offers is `account-api-tokens.write`, which
mints account tokens. Our account tokens get `9109` from
any `/user/…` path, and Wrangler's OAuth has no token scope.

So an agent mints a user token only with a user token that holds **User › API
Tokens › Edit** (the dashboard's "Create Additional Tokens" template). With one,
the steps above apply to `/user/tokens` and `/user/tokens/permission_groups`,
and the same credential lists and deletes user tokens. Until one is in
1Password, ask Jeff with a task assigned to him and `connection_need` (see
"When the owner gives us a key") that names the exact permission and account.

To drive the MCP from a shell, use the saved login in
`~/.claude/.credentials.json` (`mcpOAuth`, key `cloudflare-api-yak|…`): refresh
at `https://mcp.cloudflare.com/token` with its `refreshToken` and `clientId`,
send a `User-Agent` (Cloudflare refuses Python's default with 403), and write
the new access and refresh tokens back into the file, or the next session's
login breaks.

Listing: `GET /accounts/<id>/tokens` with the minting credential gives each
token's name, policies, `issued_on` and `last_used_on`. `last_used_on` does not
count R2's S3 calls. An R2 token's id is its S3 access key id, so "never used"
is not evidence. `yak-graph-backups-write` reads as never used, yet it is
`bin/backup`'s `YAK_BACKUP_R2_ACCESS_KEY_ID`. Before you delete a token, check
that no vault secret, 1Password item or Worker secret holds it (M-37923).

Wrangler's sign-in gets a 403 from this API. That refusal sends you here, not
hunting for a token that might work. A token in another project's `.env` was
minted for that project's job, so another project's `.env` is never read, not
even to try a key without printing it. Wrangler's OAuth token stays in wrangler's
config, for wrangler.

## Whose keys these are

- **The repo is public, and stays that way** (M-37867: security never rests on
  the code being hidden). So a value belongs in `secret.value` and nowhere else:
  not a commit, a task, a comment, a memory, a brief, an error message or any
  other bundle (M-17876). History can't be unpublished, so a secret found in it
  is rotated, not hidden.
- **The owner's keys are his, and they live here** (M-4524).
  `~/code/holdco/.env` and the owner's 1Password stay on this server: they are
  not embedded, sent or reused anywhere else. A service that needs access gets
  a newly minted key scoped to that one service, not the account key, and an
  owner-configured credential keeps the auth he gave it.
- **What people hold keeps working** (M-37923). Sessions, the CLI's bearer,
  sign-in links and a letter's tickets are sealed under keys derived from
  `SESSION_SECRET` (packages/platform/seal.ts); every kept key is encrypted under
  `VAULT_KEY`, which the README marks never changed; every sentinel an app was
  handed is a handle hashed under its vault's salt. Rotating any of them, or
  changing how a token is sealed, a value is encrypted or a sentinel is derived,
  breaks what people hold. So such a change is a migration in which the old
  form keeps working until it could have expired, as
  packages/platform/token_legacy.ts does (`data-migration` has the craft). One
  that can't avoid a break is the owner's call before it lands.

## When a call fails on auth

- **"yaks.app refused this call: …" (403)**: the egress refused. The host is not
  one the integration names, the app does not use that connection, the
  connection is another person's own, the caller has no level on the app and
  the link is not open to anyone, it is not https, or the link already made the
  calls its `cap` allows this month (the refusal says whose limit it is).
- **The service received `yak_sentinel_…` verbatim**: the call never passed the
  egress. A page fetched the service directly instead of through `./api/fetch`,
  or a process on the box sent a sentinel nothing swaps.
- **A connection `broken`**: the service refused the grant; the person connects
  it again. A failure on the wire does not break it.
- **`{"secret": "NAME"}` reads `undefined`**: nothing was written for that name,
  no variable of that name is exported, or the vault holds an unresolved
  `op://` reference. Import the value into yak.sh's vault interactively. A
  probe's own vault starts empty.
- **"OpenAI is not connected"**: the harness has no OpenAI sign-in; `yak auth`.

When this skill is wrong or missing something, fix it in the same change.
