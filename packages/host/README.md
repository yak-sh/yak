# @yaks/host

The portable assembly and capabilities a host lends the plugins it composes. A
**host** composes a graph and supplies its storage, vault, blobs, artifacts,
tools, effects, caller attribution and shutdown signal. The concrete host owns
connections, directories and resource lifetime; a plugin never receives a SQL
driver or a state directory.

```sh
deno add jsr:@yaks/host
```

## Terms

A [plugin](../graph/README.md#plugins-and-transactions) is a named contribution
to a graph. A **config** is the list of plugins a host composes, each a package
name or `{use, with, words, facets}` (`Config`). A **facet** is a plugin's
subpath, such as `./vocab` or `./graph`. A **role** selects the facets one
process serves. A plugin **lends** a host a named capability, such as a mail
sender, that other plugins ask for by that name.

## A plugin factory

A plugin factory receives a `Host` and its configured options. It keeps the host
reference when its graph or tools are still being assembled:

```ts
import type { Host } from '@yaks/host'
import { equal } from '@yaks/testing'

let factory = (host: Pick<Host, 'stopping'>) => () => host.stopping.aborted
let stop = new AbortController()
let stopped = factory({ stopping: stop.signal })
equal(stopped(), false)
stop.abort()
equal(stopped(), true)
```

| Export                                        | Provides                                                                                                                                                                                                   |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/host`                                  | `assembly`, facet contracts, `Host`, `Config`, `Configured`, `Options`, `Plug`, `Role`, `Feed`, `MigrationMonitor`, `Message`, `Receipt`, `Sender`, `ROLES`, `every`                                       |
| `@yaks/host/assembly`                         | `assembly`, `prepare`, `assemble`, `Prepared`, `Assembly`, `AssemblyOpts`, `Binding`, `Meaning`                                                                                                            |
| `@yaks/host/roles`                            | Role and facet selection data without loading the assembly runtime                                                                                                                                         |
| `@yaks/host/senders`                          | `Message`, `Receipt`, `Sender`, `Built`, `afresh`, `Unsent`, `Unsure`, `Undeliverable`, `Notice`, `Notices`, `Unsigned`, `Arrival`, `Incoming`, `MailDomains`, `MailDomain`, `MailPending`, `DomainRecord` |
| `@yaks/host/lending`                          | `lending`, `Lends`: what plugins lend a host by name                                                                                                                                                       |
| `@yaks/host/remotes`                          | `Remote`, `Place`: another graph rows can be sent to                                                                                                                                                       |
| `@yaks/host/sandboxes`                        | `SandboxProvider`, `SandboxSource`, `Configuration` and the types they name: what a config says about sandboxes and what an adapter (@yaks/sandbox) answers                                                |
| `@yaks/host/payments`                         | `Payments`, `Plans`, `Shops`, `Door`, `Heard`, `Subscription`, `Checkout`, `Sale`, `Paid`, …: a payment provider's contract; `packed` and `unpacked`, a cart as it rides an order's `items`                |
| `@yaks/host/words`                            | Vocabulary assembly, `wordsOf`, `taking`, `Words`, `Declared`, `Taken`                                                                                                                                     |
| `@yaks/host/vocabs`                           | `vocabsOf`: the vocabulary facets a config's plugins name, out of the loaded ones                                                                                                                          |
| `@yaks/host/config`                           | Configuration types, `used`, `given`, `chosen`, `configured`, `revealed`, `holding`, `Reveal`, `meet`, `Unmet`, `numbering`                                                                                |
| `@yaks/host/documents`, `@yaks/host/keywords` | Shared intrinsic declarations and vocabulary keywords                                                                                                                                                      |
| `@yaks/host/anatomy`                          | Composition evidence, projected when read                                                                                                                                                                  |

A config file is a format with lens steps (`configFormat` of
`@yaks/host/config`, see [@yaks/fp/lens](../fp)): the reader runs an older
`yak.json` forward, so only the current `Config` shape is read. A change to that
shape ships as a step there.

## Assembly

A role selects the facets its process serves: `graph` loads vocabulary and graph
hooks, `web` loads routes and UI contributions, `effects` loads effect handlers,
and a plugin's own role loads its service. Tool implementations load on their
first call. `Load` supplies modules or `null` for a subpath a plugin does not
export; an import failure is an error.

`Config.facets` selects the packages a host loads for `routes`, `ui` or
`effects`, in addition to the role and plugin entry's selections. A list names
only the packages to load; `{ except: [...] }` leaves out the named packages.
For example, `facets: { routes: ['@yaks/api', 'shop'], ui: [] }` loads those
route facets and no UI facets when serving `web`. `authenticate: false` disables
graph-facet caller attribution; route `arrived` handlers can still identify
callers.

`assembly(config, roles, load, opts)` loads those facets and builds their
vocabulary. Its `words` lets the concrete host prepare storage before
`bind(binding)` builds the graph, effect bindings, tools, runner and routes. The
returned services are handed to the host's scheduler. `Host.defer(release)`
registers plugin resource cleanup. The concrete host stops admission through
`Host.stopping`, drains effects and services, then awaits the binding's
`close()` before closing its graph or reporter. Cleanup runs once in reverse
registration order; a failed cleanup still lets the remaining cleanups run.

`Host.over(view)` makes the generic tier and the plugins' tools again over one
reader's sight of the graph: `view.graph` as they read it, and the `search` and
`meaning` that rank only among what it admits. Each plugin's runs are handed
that graph, search and meaning in place of the host's, so a tool reads nothing
past the view; `view.with` lends a plugin's runs options over it by the plugin's
name. A space's Operator holds its store's tools so, over the store as its
person reads it (@yaks/operator/operator-own).

A host with synchronous transactions can call `prepare(config, roles, load)`
before opening storage, then `assemble(config, roles, load, prepared, opts)`
inside its transaction. `opts.words` supplies an already-loaded `Words` value
when the host shares its vocabulary with a schema plan. `wordsOf` accepts
`{ implicit: false, keywords }` to hold a graph to its explicit declarations and
keyword vocabularies. Graph facets supply hooks and rules; vocabulary facets and
graph-owned documents supply their declarations.

A config entry's `facets` restricts which subpaths its host imports, within the
roles it serves. `{ use: '@yaks/task', facets: ['vocab'] }` loads declarations
without graph hooks, effects or tool implementations. Omitted `facets` allows
every exported facet; `[]` imports none.

A config entry's `words` selects names from its plugin's vocabulary `$defs`,
including components, tools, rules and effects:
`{ use: '@yaks/task', words:
['task', 'cancelled'] }`. Omitted `words` takes
every definition; `[]` takes none. An unknown name is an error. Selection
retains the plugin's keywords and computed-property factories. The host's
intrinsic machine, git and invocation definitions remain available where no
plugin supplies them.

`opts.docs` supplies the graph's own vocabulary documents. Its component
declarations replace plugin declarations and extensions of the same name;
extensions in `opts.docs` still add to plugin components. Duplicate plugin
declarations are errors even when the graph shadows that name.

This binds an assembly with no plugins to storage in memory, then writes a book
through its graph. The plan is made before any storage is opened:

```ts
import type { Load } from '@yaks/host'
import { assembly } from '@yaks/host/assembly'
import { memoryBlobs } from '@yaks/blob'
import { effects } from '@yaks/effects'
import { ram } from '@yaks/ram'
import { ramVault } from '@yaks/secrets'
import { equal } from '@yaks/testing'

let load: Load = () => Promise.resolve(null)
let plan = await assembly({ plugins: [] }, ['graph'], load, {
  docs: [{
    $defs: {
      book: { component: true, properties: { title: { type: 'string' } } },
    },
  }],
})

let blobs = memoryBlobs()
let { host } = plan.bind({
  host: {
    me: 'example',
    vault: ramVault(),
    blobs,
    artifacts: blobs,
    stopping: new AbortController().signal,
    duties: () => Promise.resolve(),
    end: () => Promise.resolve(),
    bury: () => Promise.resolve([]),
    gone: () => Promise.resolve(false),
  },
  storage: (host) => ram(host.vocab),
  effects: (host, disabled) =>
    effects(host.vocab, {
      disabled,
      owes: 'declared',
      write: (bundles) => host.graph.apply(bundles),
    }),
})
await host.graph.apply([{ entity: { eid: 'b' }, book: { title: 'Dune' } }])
equal((await host.graph.get(['b']))[0].book, { title: 'Dune' })
```

`Binding.storage` receives the host and a shared query-extension list. After
storage binds, the assembly adds plugin extensions, then `Binding.extend` adds
the host's own compilers. `Binding.install` prepares schema before graph-facet
installers run. `Binding.graph` can add the host's own hooks and graph options
around the contributed plugins. `Binding.clock` (an @yaks/fp `Clock`) is the
clock the graph and the tool runner keep, each its own when it is absent.
`Binding.ready` lends graph-dependent capabilities before effect factories run.
A writing host's graph ends with `admitSchema` (@yaks/graph/schema), after every
contributed plugin, so a value whose word opts into schema checks is checked as
the other write hooks left it. `Host.meaning` ranks words by meaning among what
a filter line admits: the index a plugin's graph facet offers, or one the
binding lends in `Binding.host`, never both. A caller asking several searches of
the same words embeds them once with `meaning.embed`, where the index offers it,
and gives each the `vector`. `Binding.search` combines the host's text search
with it, and `Host.matches` is that text search alone, for a caller that ranks
and reads its own rows.

A plugin reaches the graph through the facets `Load` supplies for it. This one
declares two components, adds a hook, registers a cleanup and says a store it
writes requires it. The config selects one of its components. `prepare` loads
the modules and `assemble` composes them, the two steps `assembly` runs:

```ts
import type { Load } from '@yaks/host'
import { assemble, prepare } from '@yaks/host/assembly'
import { memoryBlobs } from '@yaks/blob'
import { effects } from '@yaks/effects'
import { ram } from '@yaks/ram'
import { ramVault } from '@yaks/secrets'
import { equal } from '@yaks/testing'

let closed: string[] = []
let facets = {
  vocab: {
    docs: [{
      $defs: {
        book: { component: true, properties: { title: { type: 'string' } } },
        shelf: { component: true },
      },
    }],
  },
  graph: {
    required: () => true,
    plugins: (host) => {
      host.defer(() => void closed.push('index'))
      return [{
        name: 'shout',
        hooks: {
          normalize: (bundles) =>
            bundles.map((b) =>
              b.book ? { ...b, book: { title: b.book.title.toUpperCase() } } : b
            ),
        },
      }]
    },
  },
}
let load = (async (_plugin, facet) => facets[facet] ?? null) as Load
let config = { plugins: [{ use: '@acme/books', words: ['book'] }] }
let prepared = await prepare(config, ['graph'], load)
let plan = assemble(config, ['graph'], load, prepared)
equal(plan.required, ['@acme/books'])

let blobs = memoryBlobs()
let { host, close } = plan.bind({
  host: {
    me: 'example',
    vault: ramVault(),
    blobs,
    artifacts: blobs,
    stopping: new AbortController().signal,
    duties: () => Promise.resolve(),
    end: () => Promise.resolve(),
    bury: () => Promise.resolve([]),
    gone: () => Promise.resolve(false),
  },
  storage: (host) => ram(host.vocab),
  effects: (host, disabled) =>
    effects(host.vocab, {
      disabled,
      owes: 'declared',
      write: (bundles) => host.graph.apply(bundles),
    }),
})
equal(host.vocab.comp('shelf'), undefined)
await host.graph.apply([{ entity: { eid: 'b' }, book: { title: 'Dune' } }])
equal((await host.graph.get(['b']))[0].book, { title: 'DUNE' })
// Storage in memory offers no statement capability.
equal(host.storage.statements, undefined)
// The tools over one reader's graph. A view that lends no search has no
// search tool.
equal(host.over({ graph: host.graph }).get('search'), undefined)
await close()
equal(closed, ['index'])
```

`@yaks/host/roles` holds which facets each common role selects, without loading
the assembly. `every(config)` is the common roles followed by a service role for
each plugin whose facets allow one:

```ts
import { common, every, ROLES } from '@yaks/host/roles'
import { equal } from '@yaks/testing'

equal(ROLES.web, ['routes', 'ui'])
let plugins = ['@yaks/task', { use: '@yaks/doc', facets: ['vocab'] }]
equal(every({ plugins }), ['graph', 'web', 'effects', '@yaks/task'])
equal([common('graph'), common('@yaks/task')], [true, false])
```

## Vocabulary without a graph

`wordsOf(vocabs, own?, opts?)` loads the vocabulary documents of a config's
`./vocab` facets and the graph's own, without opening anything. It answers the
`docs`, the loaded [vocabulary](../vocab/README.md#vocabulary) and the declared
`tools()`.

```ts
import { wordsOf } from '@yaks/host/words'
import { equal } from '@yaks/testing'

let words = wordsOf([], [{
  $defs: {
    book: { component: true, properties: { title: { type: 'string' } } },
  },
}])
equal(words.docs.some((doc) => 'book' in (doc.$defs ?? {})), true)
```

`wordsOf` puts the documents together with the functions of
`@yaks/host/documents` and `@yaks/host/keywords`:

- `selected(docs, names, plugin)` keeps the definitions a config entry's `words`
  names.
- `beneath(docs, own)` drops the plugin declarations the graph's own replace.
- `docsOf(docs)` adds the machine, file, git and invocation definitions that no
  plugin supplies.
- `understood(keywords)` adds the keywords for typed names and edges to the ones
  brought.

```ts
import { beneath, docsOf, selected } from '@yaks/host/documents'
import { understood } from '@yaks/host/keywords'
import { equal, throws } from '@yaks/testing'

let docs = [{
  $defs: {
    book: { component: true, properties: { title: { type: 'string' } } },
    shelf: { component: true },
  },
}]
let [picked] = selected(docs, ['book'], '@acme/books')
equal(Object.keys(picked.$defs!), ['book'])
await throws(
  () => selected(docs, ['boook'], '@acme/books'),
  "declares no word 'boook'",
)

let own = [{ $defs: { book: { component: true } } }]
let [left] = beneath(docs, own)
equal(Object.keys(left.$defs!), ['shelf'])

equal(docsOf(docs).some((doc) => 'machine' in (doc.$defs ?? {})), true)

let keywords = understood()
equal(keywords.length, 2)
equal(understood([keywords[0]]).length, 2)
```

## Config options

A host reads each option a config writes as a reference, `{"secret": NAME}` or
`{"binding": NAME}`, when it is accessed (`@yaks/host/config`).
`configured(config, reveal)` answers each plugin with its options, `words` and
`facets`, and `holding(env)` is a `reveal` that reads both kinds from one
object, such as a Worker's env.

```ts
import { configured, holding } from '@yaks/host/config'
import { equal } from '@yaks/testing'

let env = { KEY: 'k1' }
let [[plugin, options]] = configured(
  { plugins: [{ use: '@yaks/mail', with: { key: { secret: 'KEY' } } }] },
  holding(env),
)
equal([plugin, options.key], ['@yaks/mail', 'k1'])
env.KEY = 'k2'
equal(options.key, 'k2')
```

## Storage capabilities

`Host.storage` is [graph storage](../graph/README.md#data-model), not a
particular backend. SQL-backed storage may offer a
[statement capability](../sql/README.md#statement-capability) for indexes beside
the graph. It also may offer bound storage diagnostics and a migration monitor.
A plugin needing an absent capability reports that fact rather than guessing a
connection or a file location.

Storage is bound before query extensions are asked for. The graph, request
handler, tool runner and duties become available as composition builds each one.
Factories retain the host reference and use those parts only after their factory
returns.

## Required plugins

A plugin can shape a store so that only it reads and writes the store's rows
correctly from then on: [@yaks/blob](../blob/README.md) keeps an address where a
body's text was. Its graph facet says so with `required(options)`, which may
depend on its options, so a plugin can require itself only under the option that
shapes its rows. `Assembly.required` names every plugin of a composition that
says so. A writing host records them in the store before it writes, and every
host, reading or writing, refuses a store whose recorded requirements its config
does not compose: `meet(config, requirements)` throws `Unmet`, a `CallError`
naming each plugin missing. A plugin listed with its `graph` facet left out is
not composed.

```ts
import { meet } from '@yaks/host/config'
import { equal, throws } from '@yaks/testing'

let config = { plugins: ['@yaks/blob', '@yaks/task'] }
equal(meet(config, ['@yaks/blob']), undefined)
throws(() => meet(config, ['@yaks/fts']), 'this store requires @yaks/fts')
```

A plugin that finds a store it cannot open as it stands, such as one an older
release wrote and nobody has upgraded, says why with `refuses(driver, options)`.
The box's host (@yaks/cli) asks `Assembly.refuses` before it reads or writes a
row, and refuses the store with those words. A Durable Object's host does not
ask: its stores are moved by the store mover.

A plugin removed from a store on purpose leaves the config and drops its
requirement from the store, which for a SQLite store is one statement
([@yaks/sqlite](../sqlite/README.md#the-plugins-a-store-requires)).

## Workspaces and sandboxes

`Host.workspaces.connect(id)` opens an existing file-and-command workspace at
its recorded placement. It never chooses the graph server's directory.
`Host.sandboxes.request(id, request?)` records a sandbox intention before
provisioning; it requires an explicitly configured adapter or default provider.
Sandbox effects provision that intention. Missing configuration refuses rather
than creating a local directory. `Host.resolveHome(session)` may prepare the
worktree of a native session that holds a task or lands another session's work,
independently of sandbox provisioning.

A session's `home{workspace, cwd}` is a default target, not a permission grant.
Changing it, stopping a session or closing a host does not dispose its
workspace. Explicit sandbox disposal stops execution and retains writable files
in recoverable trash; `sandbox_restore` returns the retained resource. See
[@yaks/machine](../machine/README.md) for execution and
[@yaks/sandbox](../sandbox/README.md) for lifecycle and adapter configuration.

This plugin function reads a file in the workspace it is given, and asks for a
sandbox of its own. The host here is a stand-in with one file:

```ts
import type { Host } from '@yaks/host'
import { equal } from '@yaks/testing'

let host: Pick<Host, 'workspaces' | 'sandboxes'> = {
  workspaces: {
    connect: async () => ({ read: async () => 'draft' }) as never,
  },
  sandboxes: { request: async (id) => id },
}
let notes = async (workspace: string) =>
  await (await host.workspaces!.connect(workspace)).read('notes.txt')

equal(await notes('w1'), 'draft')
equal(await host.sandboxes!.request('s1'), 's1')
```

## What plugins lend

`lending(graphs, host, kind, lent?)` (`@yaks/host/lending`) gathers what the
plugins' graph facets lend of one kind: `senders`, `texters`, `chatters`,
`embedders`, `keepers`, `remotes`, `notices`, `arrivals`, `mailDomains`,
`payments` or `children`. One name has one lender: a second fails composition.

```ts
import { lending } from '@yaks/host/lending'
import { equal } from '@yaks/testing'

let post = { send: () => Promise.resolve({ id: 'letter-1' }) }
let provider = { senders: () => ({ post }) }
let senders = lending([[provider, {}, '@acme/post']], {}, 'senders')
equal(Object.keys(senders!), ['post'])
```

## Mail senders

`Host.senders` lends named [senders](../mail/README.md#senders). `@yaks/mail`
selects one with `sender: {via: name}` in its plugin options. The host
constructs its own and owns their credentials, metering and lifetime. A provider
plugin lends one too, from its graph facet's `senders(host, options)`, built
from its own options. One name has one sender: two parties lending a name fail
composition. `afresh(build)` (`@yaks/host/senders`) makes a sender that builds
again at every use, and says through `waiting()` why it cannot send yet, so a
letter waits for a credential instead of bouncing. `Message.id` is the caller's
letter UUID, for an asynchronous receipt. `Message.attachments` are the files it
carries, each `{name, type, bytes}`. A list message can set
`Message.unsubscribe` to the recipient's HTTPS unsubscribe URL. Senders use
`mailHeaders(message)` from `@yaks/host/senders` for the paired one-click
unsubscribe headers, threading and automatic replies. `Incoming` is a
provider-neutral letter with headers, text and attachments; its provider
supplies the receiving server's verdicts separately from the author's headers:
`verified` is DKIM, unset where nobody checked, and `vouched` is DMARC passing
for the From domain. The assembly passes this capability to plugin factories
through `Binding.host` or `Binding.ready`. A sender rejects with `Unsent`
(`@yaks/host/senders`) when the message certainly never left, so mail tries it
again instead of bouncing it; a texter rejects with `Unsure` when its provider
may have taken the text without saying so, and answers later through `went`
whether it did; and a sender rejects with `Undeliverable` when its provider
refused an address on the letter, so mail bounces it as the letter's outcome
rather than a failure of the sender.

```ts
import type { Host, Message } from '@yaks/host'
import { post } from '@yaks/mail/effects'
import { equal } from '@yaks/testing'

let sent: Message[] = []
let host: Pick<Host, 'senders'> = {
  senders: {
    platform: {
      send: (message) => {
        sent.push(message)
        return Promise.resolve({ id: 'letter-1' })
      },
    },
  },
}
let { sender } = post({ via: 'platform' }, host)
let receipt = await sender!.send({
  from: 'hello@books.example',
  to: 'ana@example.com',
  subject: 'Friday',
  text: 'Bring a dish.',
  html: '<p>Bring a dish.</p>',
})
equal(receipt, { id: 'letter-1' })
equal(sent.map((message) => message.subject), ['Friday'])
```

`afresh(build)` builds its sender again at every use. `mailHeaders(message)` is
the extra headers a provider sends with a message:

```ts
import { afresh, mailHeaders, Unsent } from '@yaks/host/senders'
import { equal, throws } from '@yaks/testing'

let key: string | undefined
let sender = afresh(() =>
  key
    ? { sender: { send: async () => ({ id: 'letter-1' }) } }
    : { waiting: 'waiting for a key' }
)
let message = {
  from: 'hello@books.example',
  to: 'ana@example.com',
  subject: 'Friday',
  text: 'Bring a dish.',
  html: '<p>Bring a dish.</p>',
  replyTo: 'question@example.com',
  unsubscribe: 'https://books.example/leave',
}
equal(sender.waiting?.(), 'waiting for a key')
let refused = await throws(() => sender.send(message), 'waiting for a key')
equal(refused instanceof Unsent, true)
key = 'k1'
equal(await sender.send(message), { id: 'letter-1' })

equal(mailHeaders(message), {
  'In-Reply-To': '<question@example.com>',
  References: '<question@example.com>',
  'List-Unsubscribe': '<https://books.example/leave>',
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
})
```

## Hosts that route mail themselves

A host that composes no graph, such as a Worker, names its mail providers in a
config too, and asks their graph facets with `lending` for what each lends by
name: `senders`, the `notices` readers of a provider's signed word about a
letter it carried (a `Notice`: the receipt, and the tags the letter was sent
with, which say whose it was, or the `letters` it received, as `Incoming`s, for
a provider that takes mail in by webhook), and the `arrivals` that read a letter
the runtime handed the host, in the runtime's own shape, as an `Incoming`. A
request its provider did not sign rejects as `Unsigned`. Its `mailDomains` set a
domain up for sending and receiving (`setup`), read the DNS records it needs
with whether each has `arrived` (`read`), and `remove` it, each domain named by
its domain name, never the provider's id for it. The host reads those providers'
options with `configured` (see Config options).

The provider in this example is a stand-in that accepts one signature:

```ts
import { lending } from '@yaks/host/lending'
import { Unsigned } from '@yaks/host/senders'
import { equal, throws } from '@yaks/testing'

let facet = {
  notices: () => ({
    post: async (request: Request) => {
      if (request.headers.get('signature') != 'good') {
        throw new Unsigned('the request is not signed')
      }
      return { receipt: { letter: 'l1', id: 'm1' } }
    },
  }),
  arrivals: () => ({
    post: async (raw: { from: string; body: string }) => ({
      from: raw.from,
      to: 'hello@books.example',
      headers: new Headers(),
      text: raw.body,
      attachments: [],
    }),
  }),
  mailDomains: () => ({
    post: {
      setup: async (name: string) => ({
        name,
        records: [{ type: 'TXT', name, value: 'v=spf1', arrived: false }],
      }),
      read: async () => undefined,
      remove: async () => {},
    },
  }),
}
let graphs = [[facet, {}, '@acme/post']] as never
let notices = lending(graphs, {}, 'notices')!
let arrivals = lending(graphs, {}, 'arrivals')!
let domains = lending(graphs, {}, 'mailDomains')!

let posted = (signature: string) =>
  new Request('https://books.example/post/notice', { headers: { signature } })
equal(await notices.post(posted('good')), {
  receipt: { letter: 'l1', id: 'm1' },
})
await throws(() => notices.post(posted('bad')), 'not signed')

let letter = await arrivals.post({ from: 'ana@example.com', body: 'Yes.' })
equal([letter.from, letter.text], ['ana@example.com', 'Yes.'])

let domain = await domains.post.setup('books.example')
equal(domain.records.map((r) => r.arrived), [false])
equal(await domains.post.read('books.example'), undefined)
```

## Embedders

`Host.embedders` lends named in-process embedders the same way:
`@yaks/embedding` selects one with `embedder: {provider: name, model, dim?}`,
and a provider plugin lends one from its graph facet's
`embedders(host, options)`, as `@yaks/model2vec` lends `model2vec`. An
`Embedding` makes an embedder from the `model` and `dim` a config names; the
embedder's `model` names its vector space, and nothing loads until its first
embed. One name has one embedder.

This embedder is a stand-in whose one dimension is the text's length:

```ts
import { lending } from '@yaks/host/lending'
import { equal } from '@yaks/testing'

let facet = {
  embedders: () => ({
    length: ({ model }: { model: string }) => ({
      model,
      embed: (text: string) => new Float32Array([text.length]),
    }),
  }),
}
let { length } = lending([[facet, {}, '@acme/length']], {}, 'embedders')!
let embedder = length({ model: 'characters' })
equal(embedder.model, 'characters')
equal([...await embedder.embed('hello')], [5])
```

## Texters

`Host.texters` lends named texters to @yaks/phone's `sender: {via}` the same
way: a provider plugin lends one from its graph facet's `texters(host, options)`
(@yaks/phone/plugin builds it), and a texter that cannot send yet says why
through `waiting()`.

A texter whose provider may have taken a text before the answer was lost rejects
with `Unsure`, and its `went` later says whether the text left. This one is a
stand-in for a provider whose call timed out:

```ts
import { lending } from '@yaks/host/lending'
import { type Texter, Unsure } from '@yaks/host/senders'
import { equal, throws } from '@yaks/testing'

let texter: Texter = {
  send: async () => {
    throw new Unsure('the call timed out')
  },
  went: async () => ({ id: 'text-1' }),
}
let facet = { texters: () => ({ sms: texter }) }
let { sms } = lending([[facet, {}, '@acme/sms']], {}, 'texters')!

let text = { to: '+15550100', text: 'Bring a dish.' }
let lost = await throws(() => sms.send(text), 'timed out')
equal(lost instanceof Unsure, true)
equal(await sms.went!(text, '2030-01-01T00:00:00Z'), { id: 'text-1' })
```

## Keepers

`Host.keepers` lends named keepers: places a key goes besides the graph's own
vault. A keeper puts a value at one of its own addresses (`keep(at, value)`),
and a provider plugin lends one from its graph facet's `keepers(host,
options)`.
Whoever asks for a key names where it goes as data, each place a keeper's name
and its address there (`@yaks/host/keepers` `Place`), and @yaks/connections
hands a pasted key to each; it names no keeper itself.

```ts
import type { Place } from '@yaks/host/keepers'
import { lending } from '@yaks/host/lending'
import { equal } from '@yaks/testing'

let held = new Map<string, string>()
let facet = {
  keepers: () => ({
    notes: {
      keep: async (at: string, value: string) => void held.set(at, value),
    },
  }),
}
let keepers = lending([[facet, {}, '@acme/notes']], {}, 'keepers')!

let places: Place[] = [{ via: 'notes', at: 'team/mail-key' }]
for (let { via, at } of places) await keepers[via].keep(at, 'k1')
equal(held.get('team/mail-key'), 'k1')
```

`loans(config, reveal, load, kind, add?, host?)` (`@yaks/host/loans`) loads the
providers a config names and answers what they lend, for a host that composes no
graph for them. `lent(kind, config, borrow)` (`@yaks/host/lending`) picks the
one the config chooses (`via`) and borrows once per environment.

## Child stacks

A meta-stack is a stack whose config names kinds of child in `stacks`. It
reaches a child only through a `Children` loan (`@yaks/host/children`):
`child(kind, name)` is a door whose `fetch(request)` the child answers, started
where it was not running, and whose `stop()`, where the machine has one, ends
it. The plugin that supplies the machine lends it from its graph facet's
`children(host, options)`, as
[@yaks/durable-object](../durable-object/README.md#child-stacks) does on
Cloudflare and [@yaks/process](../process/README.md#child-stacks) on Linux and a
Mac, so nothing that asks for a child learns where it runs. A composed host has
them as `host.children`, by the machine's name.

```ts
import type { Children } from '@yaks/host/children'
import { lending } from '@yaks/host/lending'
import { equal } from '@yaks/testing'

let here: Children = {
  child: (kind, name) => ({
    fetch: () => Promise.resolve(new Response(`${kind} ${name}`)),
  }),
}
let facet = { children: () => ({ here }) }
let children = lending([[facet, {}, '@acme/machine']], {}, 'children')!
let door = children.here.child('app', 'ada/recipes')
let answer = await door.fetch(new Request('http://store/'))
equal(await answer.text(), 'app ada/recipes')
```

## Workers

A **worker** runs some of a stack's effects outside the process that keeps its
store. The config declares each by name, beside `plugins`:

```json
{
  "plugins": ["@yaks/effects", "@yaks/mail", "@yaks/git"],
  "workers": {
    "letters": { "realtime": true, "plugins": ["@yaks/mail"] },
    "git": { "plugins": ["@yaks/git"] }
  }
}
```

- The worker composes only its plugins' `./vocab` and `./effects`, and opens no
  database. Its `host.graph` is the stack's own, over the stack's door, where
  that serves `graphDoor` (`@yaks/effects/remote-graph`). Each write lands under
  the claim of the run it is made in, and is refused once that claim is gone, so
  work a run leaves going can read but not write. Outside a run the graph is
  refused. `host.stand(tool)` has the store write the row of a tool it registers
  (`standDoor`, `@yaks/tools/stand`), since a worker runs none.
- An entry with no options takes the stack's own for that plugin; `words` names
  the effects it takes where that is not all of them, one the graph's own
  documents declare included.
- An entry with `facets: ["graph"]` names a provider, such as
  `{"use": "@yaks/resend", "facets": ["graph"]}`: the worker is lent its
  senders, texters, chatters and embedders. No other `./graph` is loaded.
- The plugin stays in `plugins`, whose vocabulary says what a commit owes. The
  store's process does not load that plugin's effects code.
- A process that serves `graph` without `effects` still owes these runs and
  rings their workers, where its machine lends the bell. It loads no effects
  code.
- `realtime` is for runs a person waits on: one that starts over five seconds
  late is reported.

The plugin that supplies the machine lends the bell from its graph facet's
`workers(host, options)`: `ring(worker, kind, name, about)` (`Workers`,
`@yaks/host/workers`) says that the child stack `name` of `kind` has ready runs
for that worker. It carries no run and waits for none. `about` is what the stack
says of itself (`Host.stack.about`, read at each ring), such as the address its
letters leave from, so one worker can serve many stacks, each as itself.
[@yaks/effects](../effects/README.md#ringing-a-worker) decides when to ring. A
config that declares workers and has no machine to lend them fails composition.

`hired(config, name, load, lent)` (`@yaks/host/hired`) composes a declared
worker on any machine, and its `work(door)` takes a stack's ready runs through
that stack's door until none is left. Its `close()` runs what the plugins
deferred (`Host.defer`), once it takes no more runs.

## Payment providers

A host that takes money itself asks for `payments` the same way: a provider
plugin lends a `Payments` from its graph facet's `payments(host, options)`, its
`name` for the sentences people read, its `plans`, its `shops` and its webhook
`doors` (`@yaks/host/payments`), functions over its own wire that answer in
words naming no provider. `plans` mints a payer once, says whom it is billed to,
opens a hosted checkout for a tier by the month or year (with a trial for time
already given free) and a hosted portal, reads a subscription as
`{id, payer, tier, status, until,
ending, tags}` and moves its next charge. The
provider decides which tier a price buys and where a status stands (`standing`:
`paying`, `owing`, `lapsed` or `ended`); the host keeps its own rules over them.

`shops` is a party selling on an account of its own: it opens the account once
(`{account, ready, submitted}`, ready only once the provider lets it take
payments), answers the address of the provider's onboarding for it, opens a
hosted checkout on it for a sale (its lines, currency, the host's fee and the
tags that ride the checkout and its payment). A sale with a `reference` has one
open checkout at a time, so it is not paid for twice. The host keeps the fee,
the cart and the order.

`doors` are where the provider posts what happened, by name; a host serves each
at `/<via>/<name>`, `via` the name the provider is lent under. A door verifies
one request and answers what it heard (`{heard}`) or why it refused it
(`{refused, ours}`, `ours` where the host's own secret may be wrong), and
nothing where it holds no secret. What it heard is a `Heard` in the host's
words: a subscription changed (`about: 'subscription'`, the subscription read on
asking), or, on a seller's account, the seller changed, the seller revoked the
host, a checkout completed (`Paid`), or a payment was refunded, disputed, lost
or restored, its payment and tags read on asking. @yaks/stripe lends one.

A cart rides a checkout's tags as one string:

```ts
import { packed, unpacked } from '@yaks/host/payments'
import { equal } from '@yaks/testing'

let cart = [{ product: '8f14e45f-ceea-467f-a0e1-1a2b3c4d5e6f', qty: 2 }]
equal(unpacked(packed(cart)), cart)
equal(unpacked('not a cart'), [])
```

A host serves each door at `/<via>/<name>`. This provider is a stand-in with one
door and no `plans` or `shops`:

```ts
import { lending } from '@yaks/host/lending'
import type { Door } from '@yaks/host/payments'
import { equal } from '@yaks/testing'

let events: Door = async (request) =>
  request.headers.get('signature') == 'good'
    ? {
      heard: {
        about: 'subscription',
        at: '2030-01-01T00:00:00Z',
        live: false,
        tags: {},
      },
    }
    : { refused: 'the signature does not match', ours: false }

let facet = {
  payments: () => ({
    card: {
      name: 'Card',
      plans: {} as never,
      shops: {} as never,
      doors: { events },
    },
  }),
}
let { card } = lending([[facet, {}, '@acme/card']], {}, 'payments')!
let posted = new Request('https://books.example/card/events', {
  headers: { signature: 'bad' },
})
equal(await card.doors.events(posted), {
  refused: 'the signature does not match',
  ours: false,
})
```

## Failure reporting

`Host.report(error, context)` hands a failure to the concrete host's reporter.
Context identifies the failing work through `during.entity`, `during.kind`,
`during.session` and `during.process`; `eid` preserves an occurrence's identity
across redelivery. The host owns delivery and shutdown, so plugins use its
reporter without opening a sink.

```ts
import { equal } from '@yaks/testing'
import type { Host } from '@yaks/host'

let told: unknown[] = []
let host: Pick<Host, 'report'> = {
  report: (error) => {
    told.push(error)
  },
}
await host.report?.('missing field', { during: { entity: 'work' } })
equal(told, ['missing field'])
```

## Composition anatomy

`Host.anatomy()` answers what a composition declared, loaded and bound: its
packages, roles, facets, components, tools and routes, and the names of the
secrets its config refers to. `@yaks/host/anatomy` holds the record behind it.
`@yaks/host/store-anatomy` adds a hosted store's hooks, commands and effect
registrations to it. `compositionAnatomy` takes that evidence as it arrives, and
`secretNames` reads the secret names out of a config without reading a secret:

```ts
import { compositionAnatomy, secretNames } from '@yaks/host/anatomy'
import { ROLES } from '@yaks/host/roles'
import { equal } from '@yaks/testing'

equal(secretNames({ key: { secret: 'MAIL_KEY' } }), ['MAIL_KEY'])

let packages = [{ name: '@yaks/task', facets: ['vocab'] }]
let record = compositionAnatomy(packages, ['graph'], ROLES)
record.loaded('@yaks/task', 'vocab', true)
let facet = record.read().facets.find((f) =>
  f.package == '@yaks/task' && f.name == 'vocab'
)!
equal([facet.selected, facet.loaded], [true, true])
```

## Concrete hosts

[@yaks/cli](../cli/README.md) opens yak.sh's database and binds this interface.
Its caller owns shutdown and closing. This package imports no CLI, native
storage implementation or filesystem API. It owns the shared assembly and
contract; yak.sh owns its loader, command line and resource provisioning.

## App workers

`@yaks/host/app-runner` defines the runner an app-serving host lends. The
platform chooses the installed release, caller, and invocation limits; the
runner provides the request and response transport.
