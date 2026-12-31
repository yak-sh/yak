# @yaks packages

TypeScript libraries for storing, querying and rendering records, plus packages
for agent sessions, tools and application domains. Packages can be imported
individually, but many depend on other `@yaks/*` packages. They are intended for
publication through JSR and npm; runtime requirements vary by package.

Mail providers: [@yaks/resend](resend/README.md) supplies Resend sending, signed
receipts and receiving; [@yaks/cloudflare-mail](cloudflare-mail/README.md)
supplies Cloudflare REST and Workers sending and Email Routing receiving. Both
use the portable mail boundary from @yaks/host, and each is a plugin a config
names to lend its sender; @yaks/mail owns letters and their delivery outcomes
and depends on neither.

## Start here

An **entity** is a record identified by `entity.eid`. Its **components** are
named objects describing different aspects of the record. A **bundle** is one
entity's components as a JSON object. A **batch** is a list of bundles applied
in one transaction. A **vocabulary** is the schema declaring the components,
properties and relationships a graph accepts.

This complete example stores documents in memory. `loadVocab()` loads the
schema, `ram()` provides storage, and `graph()` validates and applies changes:

```ts
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([docDoc])
let g = graph({ storage: ram(vocab), vocab })
await g.apply([{
  entity: { eid: 'first-note' },
  doc: { title: 'Getting started', body: 'A document stored as components.' },
}])
console.log(await g.read('.doc.title="Getting started"'))
```

RAM contents disappear when the process exits. Use [@yaks/sqlite](./sqlite) for
persistent local storage, [@yaks/api](./api) for HTTP access, and
[@yaks/client](./client) for a synchronized browser graph. Each README documents
its exports, setup, storage behavior and limitations. The package index below is
grouped approximately by function, **not** by dependency order.

## Package index

- **[@yaks/directory](./directory)** composes the directory store, reads and
  writes space and app rows, and serves space and app management tools. It holds
  the Durable Object class every app's store and the directory run in
  (`./store-object`), over what a host lends it (`./store-lends`). It also
  inventories platform backups and stages platform recovery.
- **[@yaks/selling](./selling)** sells through yaks.app: seller accounts, sales,
  purchases of priced apps, giving, fundraising, quotes and refunds.
- **[@yaks/billing](./billing)** is what a space pays and uses: the month's
  meter and budgets, trials, comps, subscriptions and where a space stands
  against its plan.
- **[@yaks/serving](./serving)** answers a request for a hosted app: which stack
  its address names, which file answers, what is woven into its page and what a
  cache may keep.
- **[@yaks/release](./release)** manages app drafts, previews, releases and
  rollback.
- **[@yaks/identity](./identity)** is who is asking: sign-in by code, link and
  passkey, the session token, admitting a caller to a space or app, and a
  person's account and profile pages.
- **[@yaks/connector](./connector)** is yaks.app's MCP connector: a person's
  connected agents, the guide they read, commands, and what a host lends their
  tools.

- **[@yaks/onnx](./onnx)** runs CPU ONNX models and decodes oriented image
  pixels for inference.
- **[@yaks/face](./face)** detects faces in uploaded photos and saves portrait
  crops through app and workflow tools.
- **[@yaks/photo-filter](./photo-filter)** — Photo filters as data: CSS filter
  functions read as one color matrix and a vignette, drawn by a WebGL shader (or
  the same arithmetic on the CPU) on a live camera preview and on stored photos.
  The chosen filter is `photo_filter{name, steps, vignette, strength}` on the
  photo's row, so the original upload stays untouched; `bake` makes a filtered
  copy for a download.

- **[@yaks/events](./events)** — Calendar event rows, pure occurrence expansion
  and iCalendar feeds.

- **[@yaks/research](./research)** — Shared vocabulary for historical research,
  genealogy and their sources.

- **[@yaks/forms](./forms)** — Form, question and registration rows, with pure
  functions for question progress and sign-up availability.

  Its `./fill` adapter supplies @yaks/ux `Submit` and `Fields` with question
  visibility, validation and form transport. Its `./graph` and `./effects` are
  the plugin a store runs forms with: the rules a registration is accepted by,
  and `form_post`, the letters a completed one owes, on a clock and a writer its
  host gives. Its `./signup` answers a sign-up held in a conversation, and
  `./feed` keeps each person's private calendar of what they registered for.
- **[@yaks/print](./print)** — Printing a book through Lulu for any yaks app:
  `print_document`, `print_quote`, `print_order`, `print_receipt` and the
  seller's `print_review`, with products as data, preflight, layout to print
  specs, cover wrap and spine, quotes with Lulu's delivery estimate, checkout as
  the app and the steps that carry a paid order to the printer. CrayonBloom and
  PrintBound each sell through it with their own settings and Lulu connection.
- **[@yaks/store](./store)** — an app's Store on yaks.app. Its Worker uses
  `store(env.APP)` to read, write and guard writes (false when another write
  moved a `$was` property first), with `Refusal` for the caller's no, the caller
  the platform vouched for (`./caller`) and the path below the app's mount
  (`./request`). A host composes its plugins, door, query and wire, seeds, trash
  and the client the app's pages import, and reads a CSV into rows (`./csv`).
- **[@yaks/people](./people)** — An app's own people as
  `individual{first, last, born, email, phone, household, status, deceased, …}`,
  `household{street, street2, city, region, postal, …}` and
  `relation{kind, a,
  b}`: pure functions for who a phone, an address and a
  name belong to, what a person's empty properties take from answers and a typed
  address's parts, and `./graph`'s rule that matches a sign-up to them or adds a
  guest and their relatives.

- **[@yaks/browser](./browser)** visits a page and answers what it showed, runs
  guarded browser sessions, and hands control between an agent and a person.

- **[@yaks/code-mode](./code-mode)** — Typed tool objects from a scoped registry
  and bounded short JS/TS executions through an isolated evaluator.

- **[@yaks/benchmark](./benchmark)** — Named workloads, raw samples, JSON runs
  and explicit baseline ratchets, with process-configured reporters.

- **[@yaks/tracker](./tracker)** — Error capture, bug grouping, regression,
  notification and retention, shared by yak.sh and hosted tracker stores.

- **[@yaks/timing](./timing)** — Timing summaries, stored span-entity traces and
  trace views for insight into request time and rows in tracker stores.

- **[@yaks/spend](./spend)** — Where model tokens go: each day's requests
  tallied by part of the context, session, task, model and large entry, beside
  each plan limit's pace, a page that reads the tallies, and a hosting
  platform's dollars by seller and payer.

- **[@yaks/trace](./trace)** — Subscriber-only, bounded, value-free runtime
  activity and causal spans, keyed by the observed graph. Unsubscribed producers
  allocate nothing and read no clock.

- **[@yaks/query](./query)** — Parse query strings into an abstract syntax tree
  (AST), or build the same tree from code. It understands operators, lists,
  ranges and directives, not application field meanings. Time-parsing helpers
  are separate from parsing scalar query values. Given a loaded vocabulary, it
  resolves a bare property from the rest of the line and completes a query at
  the caret.

- **[@yaks/copy](./copy)** — An app's copy as `copy.json`, keyed snippets with
  nested objects read as dotted keys, written one snippet per line. Elements
  name their snippets with `data-copy` and `data-copy-<attr>`; a `%{name}` slot
  is filled by the child marked `data-copy-slot`. Reads by key, fills slots,
  sets keys in a file's text in place, and lists keys. Pure; no file I/O.

- **[@yaks/yaml](./yaml)** — Parse YAML or JSON text and split Markdown
  frontmatter from its body. Frontmatter can contain a partial bundle. Its graph
  dependency is type-only; it uses the standard YAML parser. `fill()`
  substitutes `{{name}}` placeholders. The package performs no file I/O.

- **[@yaks/vocab](./vocab)** — describe a component vocabulary as JSON Schema
  (2020-12) plus a small custom keyword vocabulary, and interrogate it at
  runtime: property types, path routing, display ordering, instance checks. It
  also holds a vocabulary as `_comp`/`_prop` entities and reads it back.
- **[@yaks/id](./id)** — entity ids: generate an eid, and turn the `prefix` a
  component declares plus a number into a human-readable id (`B-7`) and back. It
  also owns the number itself — the `num` property on the `entity` row, the
  allocator behind `$num`, and the resolver from `B-7` to an eid — so a graph
  that does not load this package has no numbers and no prefixes anywhere.
- **[@yaks/names](./names)** — the other way to address an entity: the
  components a vocabulary marks `by_name`, the property each one stores its name
  in, and the lookup for a name somebody typed.
- **[@yaks/sql](./sql)** — Compile a query AST against a loaded vocabulary into
  SQL and bound parameters. Its intermediate representation describes relational
  operations but also contains SQL fragments; the supplied renderer targets
  SQLite. Extensions implement full-text, relationship and vector queries.

- **[@yaks/archetype](./archetype)** — Record each distinct set of
  component-table names in one entity with a SHA-256-derived id, and maintain an
  `archetype` reference on entities. Cached table-presence matches and
  component-add/remove transitions reduce repeated work. SQLite backfills from
  physical tables and retires obsolete descriptors (records describing a table
  set); readers loading fewer schemas still derive the same ids for the same
  sets.

- **[@yaks/sqlite](./sqlite)** — A SQLite storage adapter. It compiles queries,
  returns bundles and applies component changes through the graph `Storage`
  interface. The caller supplies a database driver; the adapter creates
  component tables from schemas.

- **[@yaks/blob](./blob)** — Store text and binary content by hash, and read and
  write zips. A marked text property stores a hash while a table, directory or
  object store holds the content. Text substitution requires both the graph
  plugin and read resolution. SQL content and component writes share a
  transaction only on the same connection; files and object-store writes cannot
  roll back with SQL.

- **[@yaks/fts](./fts)** — Build SQLite FTS5 indexes and compile text search
  terms. By default it indexes stored scalar text properties marked
  `search: true`, with one index per component. A bare query term needs this or
  another search extension.

- **[@yaks/embedding](./embedding)** — Store vectors and compile
  `.near=<entity>` and `.order=similar`. An injected embedding function
  determines what similarity means; as a plugin, a config names a provider and a
  model, and a provider reached over HTTP (Ollama, an OpenAI-compatible server)
  is a `provider` row serving the `model` row. Triggers queue the entities whose
  text a write touched, from any process, and the plugin's service settles the
  queue a batch at a time.

- **[@yaks/model2vec](./model2vec)** — Embed text in-process with a Model2Vec
  static model read from the Hugging Face hub: a millisecond a text, no native
  code, the same vector on a server, in a Worker and in a browser. A plugin that
  lends its host the embedder `@yaks/embedding` names `provider: "model2vec"`;
  @yaks/embedding does not import it.

- **[@yaks/match](./match)** — Evaluate supported query AST clauses against
  bundles in memory. Tests compare shared behavior with SQL, but search,
  ordering and unsupported queries differ; see the package's compatibility
  table.

- **[@yaks/host](./host)** — The portable plugin assembly and capabilities a
  host lends its plugins; concrete hosts own connections, directories and
  resource lifetime.
- **[@yaks/graph](./graph)** — The entity/component API and phased `apply()`
  operation: filter, normalize, validate and commit changes using a supplied
  `Storage` adapter. Plugins add schema declarations and lifecycle hooks.
  `apply()` returns composed patches, not complete entity snapshots.

- **[@yaks/render](./render)** — Select renderers by query specificity and a
  requested view name (more specific name segments are on the right), collect
  component actions, and select property renderers by schema. Renderers receive
  an element-construction function so the caller chooses the output
  representation.

- **[@yaks/preact](./preact)** — Connect the render registry to Preact, with
  mounted entity subscriptions and a preview host for Preact apps.

- **[@yaks/react](./react)** — Connect the render registry to React, with
  mounted entity subscriptions, preview updates and drawing into a DOM tree.

- **[@yaks/html](./html)** — Render the same registry to server-side HTML using
  @yaks/preact and Preact's serializer, without a browser DOM.

- **[@yaks/text](./text)** — Markdown and plain text from those same trees,
  preserving headings, lists, links, code and emphasis while stripping control
  bytes from every text leaf and destination.

- **[@yaks/web](./web)** — The browser door: the page, bundle, stylesheet and
  assets that run configured applications through @yaks/api. An application
  contributes source assets through its `./web` facet.
- **[@yaks/browse](./browse)** — The graph browsing app: domain views, editing
  and navigation painted through @yaks/ui in browsers and terminals. Packages
  offer it their views, sidebar destinations, the owner's home page and entity
  tabs through their `./views` facets. Its browser entry is served by @yaks/web;
  @yaks/tui paints its terminal.
- **[@yaks/blog](./blog)** — Draw static blog pages, Atom feeds and link cards
  from published posts.
- **[@yaks/markdown](./markdown)** — Parse GitHub Flavored Markdown into
  structural nodes, not an HTML string or terminal control sequence. Its link
  filter permits relative URLs and explicit `http`, `https` and `mailto`
  schemes.

- **[@yaks/dom](./dom)** — the in-memory DOM Preact renders into outside a
  browser, which @yaks/tui paints to a terminal and @yaks/native to native
  views.
- **[@yaks/tui](./tui)** — the same Preact trees on a terminal: @yaks/dom, a
  swappable backend (a diffing ANSI painter today), and the three widgets a
  console app is made of — a scrolling transcript, a multi-line input box, and a
  frame with a sidebar of pluggable panels.
- **[@yaks/native](./native)** — the same Preact trees as native views: it
  paints @yaks/dom as plain nodes (box, text, field, toggle, press) that a
  native host, the iOS shell in `native/`, draws with its own widgets.
- **[@yaks/ui](./ui)** — the UI components: display-only parts with semantic
  variants (`Dot`, `Id`, `Stamp`, `Tabs`, `Menu`, `Tip`, `Field`, `Choices`,
  `Button`, `Chip`, `Value`, `Pairs`, `Tile`, `Rows`, `Section`, `Timeline`,
  `Shell`, `Edit`) built with `el` and `block`, each a Preact component, a CSS
  file and terminal sheet entries, so it paints in a browser and in @yaks/tui
  alike. Themes and skins (yak.sh's gouache and paper the default), `relative`
  for a moment in words, and the style guide at `/ui`.
- **[@yaks/filter](./filter)** — the query field: completion wherever a query is
  typed, in a browser and in a terminal. A domain component built of @yaks/ui's
  `Field` and `Choices`, its state the `filter` component in the page's own
  graph, its actions patches to it, completing through @yaks/query `complete`
  from a vocabulary and a data source the host supplies.
- **[@yaks/ux](./ux)** — UX components, between @yaks/ui's look and a domain
  component's meaning: each controlled by a bundle and emitting a bundle of the
  same shape, its own state a CamelCase component (`Edit`) in the page's graph.
  `Edit` is a property's value changed where it stands: typed over in place so
  nothing moves, or picked from a popout, each control selected by the
  property's type through @yaks/render and drawn with @yaks/ui, under the host a
  page hands down (web's and the inspector's alike). `Disclosure` is a summary
  opening optional content. `Fields` renders controlled inputs and repeat
  groups; `Submit` keeps durable drafts and calls supplied readers and senders.
  `@yaks/ux/anchor` tracks the reader’s position in browser and terminal lists.
- **[@yaks/maps](./maps)** — Maps of OpenStreetMap data in an app's own colours.
  Tile and lookup providers are rows of data: the door serves a PMTiles
  archive's tiles and fonts from a bucket, `style(theme)` makes the MapLibre
  style, `<Place>` and `<Map>` draw, and a lookup asks a geocoder once and keeps
  the answer.
- **[@yaks/inspect](./inspect)** — Inspect views for entities, vocabulary
  components, packages, properties, query rows and the map. Browse mounts them
  in its shared renderer registry; the views know neither door nor store.
- **[@yaks/visualize](./visualize)** — the platform MRI at `/visualize`: its
  composed parts, value-free contracts and relationships, with bounded causal
  activity from the exact serving graph's shared trace channel. Agents use the
  same anatomy and capture contracts through tools and `yak visualize`; this
  standalone page does not depend on the stored-data inspector.
- **[@yaks/diagram](./diagram)** — the entities a query selects, and the
  references between them, drawn as SVG: a pure layout that keeps each entity's
  place as the graph changes, the markup, and a mount that redraws a graph's
  answer after every commit.
- **[@yaks/ram](./ram)** — Implement graph storage with a synchronous in-memory
  `Map` and @yaks/match queries, suitable for browsers and tests. Shared
  operations and declared rules are tested against SQLite, but RAM does not
  support every SQL query.

- **[@yaks/bun](./bun)** — what the packages ask of Bun: the platform side of
  each `#platform` import, starting with `bun:sqlite` as @yaks/sqlite's engine.
- **[@yaks/node](./node)** — what the packages ask of Node: the platform side of
  each `#platform` import, starting with `node:sqlite` as @yaks/sqlite's engine.

- **[@yaks/edge](./edge)** — links between entities as a component: the
  `edge{from, to}` component an entity carries, the id derived from the
  from/relation/to triple it records, the relations a vocabulary declares, and
  traversal — both as a walk over storage and as the `@yaks/sql` extension that
  compiles `.cites->p1`.
- **[@yaks/key](./key)** — Store lookup values as entities with `key{of, value}`
  plus an application tag such as `isbn`, `email` or `alias`. Each key id is
  derived from `sha256("<kind>|<value>")`, making a value unique within its
  kind. An entity can have several such values, each referencing its owner
  through `of`.

- **[@yaks/alias](./alias)** — the kind of key that is a name: `alias{name}` on
  an entity, expanded into a separate key entity, so seed data written twice
  updates one entity rather than creating two — and a name can be used anywhere
  an eid can, in a reference property and in an API request.
- **[@yaks/feedback](./feedback)** — page capture, support chat and the feedback
  tool for yak and hosted apps.
- **[@yaks/file](./file)** — files as entities: `file{path, root}`, a path read
  in a root (a repository's tree, abstract, or a `volume{machine, mount}`, a
  filesystem a machine mounts), and `lines{file, start, end}`, where in a file
  an entity sits. `@yaks/file/local` is this computer and the files on its
  disks; its duty keeps what fills each disk a day,
  `occupancy{volume, day, at, size, used, free, counted, paths}`, which the
  Disks page and a machine's Disks tab draw.
- **[@yaks/git](./git)** — git objects as entities: an object's eid is its SHA-1
  object id, with its SHA-256 name beside it as a key, its body in a @yaks/blob
  store, and the two traversals a pack supports (`entry`, `parent`) as edges —
  plus the builders that turn a `path → sha256` manifest into trees and a
  commit. It keeps a hosted app's source that way, through what the host lends,
  and says who held each path across renames and erasures. It also models the
  working copy: the `repository` and `worktree` a checkout consists of (a
  repository is the root of its @yaks/file files), the landed `commit` attached
  to the work it is about, and the `cites` edge that ties a document to a file,
  a symbol or a place in a file, with `revision` beside it and staleness
  re-derived from Git. `cites check` reports the citations that moved or were
  never checked, and `cites verify` records that somebody looked. Its `land`
  tool operates on the checkout at the calling process's `cwd` (the CLI working
  directory), fast-forwarding its branch into the base in the primary worktree.
  If the base moved, it rebases and lands, unless the rebase conflicts or both
  sides changed a file; then it returns without landing, to rerun tests and land
  again.

- **[@yaks/chart](./chart)** — a chart of days as a PNG for a letter: bars, a
  line and headline numbers, drawn from its address alone, in colours that read
  in light and dark. The bug digest and the task burn-down share it.
- **[@yaks/code](./code)** — a codebase read into the graph: a `package` per
  manifest, a `module` per file (wearing @yaks/file's `file`), a `symbol` per
  export and an `imports` link per import, each with its doc comment in `doc`
  for search. `code sync` reads only the files whose Git blob moved. Its graph
  facet describes the vocabulary the graph is served with as @yaks/vocab's
  `_namespace`, `_comp` and `_prop` entities, derived when read.

- **[@yaks/mirror](./mirror)** — one sync between files and a graph: a binding
  names its files and carries a `read` (files → graph), a `values` (graph →
  files), or both. Each path remembers the Git blob and value hash it last
  agreed on, so a path both sides changed is reported as a conflict and never
  overwritten.
- **[@yaks/reach](./reach)** — a graph made of graphs. Each member is a value
  that reads a line, applies bundles and says its words; a read is asked of
  every member that speaks it and merged into one bundle per eid, and a write
  sends each component to the member its word lives in, rehearsed everywhere
  before any commits. yaks.app's stores are its members. An entity that left for
  another store says where in `moved{host, space, app, num}`.
- **[@yaks/effects](./effects)** — Run code after committed component changes or
  newly matching query patterns, isolating failures from the original
  transaction. What a commit owes is declared in the vocabulary
  (`effect: true`); with the optional `effect` component, each commit writes its
  runs down in its own transaction and any number of processes claim and run
  them with priority, retries and backoff. A bulk job creates missing outputs
  from a query in one write per part and counts completed outputs. It does not
  guarantee exactly-once external effects. `lease{name, holder, until}` records
  named duty ownership using deterministic ids and transactional preconditions.
  Coordination requires suitable storage isolation and lease configuration. This
  package provides mechanisms, not domain-specific actions.

- **[@yaks/threads](./threads)** — Start a Deno or browser Worker for a graph's
  roles, using its own connection or authoritative access over a MessagePort.
  The ordinary effects pool and leased services run on the same graph, and
  shutdown stops new work and drains what was started.

- **[@yaks/journal](./journal)** — Record committed transactions as after-images
  in three append-oriented tables on the same database transaction/connection.
  APIs read entity history, produce limited inverse changes for undo, and
  provide a cursor-based change feed. Provenance fields are skipped by default;
  explicit redaction is supported. Undo cannot reconstruct deleted entities.

- **[@yaks/doc](./doc)** — the text a person reads: `doc{title, body}`, the one
  component a task, a letter and a recipe all share, so search, editing and
  rendering are implemented once. Its `body` uses `@yaks/blob`'s `store` keyword
  without depending on the package that implements it — content-addressed when
  blob is loaded, plain text otherwise.
- **[@yaks/data-editor](./data-editor)** — a store's rows as forms, from the
  words it declares: `kinds` and `fields` (a field per property, `facts` for
  every property shown), the row form a row is added, edited and deleted with
  (`./form`), and the data editor page drawn from them (`./editor`), which
  yaks.app serves for every app and any app can import to edit another store.
- **[@yaks/domains](./domains)** — domains a person buys through their space:
  `domain_order{name, space, serves, checkout, cents, live}` written by a paid
  checkout, `fulfil()` registering it at a registry and attaching it with every
  DNS record written, or refunding it once where it can't be, and `renew()`
  keeping renewal beside the space's plan. A registry is a port;
  @yaks/cloudflare/registrar is one. `./connect` builds the Domain Connect link
  where a person approves records at their own DNS provider.
- **[@yaks/dashboard](./dashboard)** — the signed-in app around a person's work:
  the places an app offers in its sidebar, the Updates that wait on them, and
  yaks.app's signed-in pages: a space's Dashboard, Apps, Settings and Domains,
  the frame and sidebar around them, site search and page parts.
- **[@yaks/operator](./operator)** — a space's Operator, the agent that answers
  its people: its channels, authority, tools, settings and chat beside an app.
- **[@yaks/documents](./documents)** — an upload read as cited pages:
  conversion, extraction, search over the pages, and the library tools.
- **[@yaks/backup](./backup)** — bounded age-encrypted parts, immutable
  destination versions, encrypted inventories, verified restore streams, and
  S3-compatible storage with Backblaze B2 setup. `./bucket` copies a live bucket
  consistently. `./service` records a GitHub witness's head on another machine
  and reports a rewind.
- **[@yaks/draft](./draft)** — what a person has typed and not yet sent:
  `draft{by, place, text}` on an entity derived from the person and the place,
  kept by the store and seen by every interface they use until it is sent or
  discarded. A write says what it was typed over and the store merges, so two
  interfaces typing at once lose nothing; `desk()` is an interface's side, typed
  into at once and kept across a reload.

- **[@yaks/friends](./friends)** — friendship, presence, conversations and the
  friends dock on yaks.app.

- **[@yaks/gallery](./gallery)** — publishing an app for other spaces: listings,
  review, installs, copies and their updates.

- **[@yaks/site](./site)** — yaks.app's public pages, drawn from the copy and
  kit a host hands in, and the brand they share.

- **[@yaks/lens](./lens)** — reversible JSON document operations (from
  @yaks/fp/lens), including bundle patches. Private `_lens{package, step, ops}`
  rows compile vocabulary changes into writes, old read views, queries, and rows
  still to move; the graph plugin translates at generic read and write
  boundaries.

- **[@yaks/tools](./tools)** — Share provider catalogs, discovery and schemas
  through one tool registry. Run functions that accept and return bundles,
  recording the tool declaration, `call`, claimed `execution`, and `result`.
  Direct callers invoke the runner; configured effects execute queued or
  recoverable calls. The graph stores both the operation and its outcome,
  including errors and timing.

- **[@yaks/member](./member)** — Declare space memberships, app grants and app
  access modes. A `precondition` hook rejects unauthorized writes; callers must
  separately enforce `canRead` for reads. Authentication and graph opening are
  supplied by the application. HTTP and MCP signing alone do not enforce read
  permission. Also a hosting platform's invitations, People page, app roles,
  passes and sign-up referrals.

- **[@yaks/secrets](./secrets)** — Write a secret through the graph and keep it
  elsewhere: `secret{name, value}` holds a random handle, and an effect seals
  the value into the host's vault once the write commits, the secret wearing
  @yaks/effects' `provisional` until it has. The package defines the vault and
  keeps one in memory; yak.sh's files are @yaks/cli's and yaks.app's D1 is
  @yaks/d1's. Trusted code reads it back by name; a config names one as
  `{"secret": "NAME"}`; code that calls out gets its sentinel, the handle hashed
  under the vault's salt.

- **[@yaks/connections](./connections)** — The outside services a graph can
  reach: `integration` (a service as data: OAuth endpoints or a pasted key, and
  the hosts its credential may go to) and `connection` (one link owned by a
  space or a person, whose credential is a @yaks/secrets secret), with the
  `uses` link from an app. Verbs to need, connect, disconnect, list, resolve a
  sentinel, read a credential and refresh a token; `need` and `list` are its
  tools.

- **[@yaks/canva](./canva)** — Canva for an Operator: designs found, made,
  copied, resized, filled in and exported through Canva's REST API, as tools a
  `canva` connection offers. Each request leaves through the connection, which
  adds the person's credential. The API cannot edit text inside a design.

- **[@yaks/egress](./egress)** — Calls going out with a credential the caller
  never holds: `forward` swaps each sentinel for its connection's key or token,
  in a header, the query or the body, once the caller may call out through it
  (@yaks/member `callsOut`) and the request goes to a host its integration
  names. A refused access token is refreshed and the call made once more. Each
  call is counted on its `uses` link by the month, `calls{month, count}`, and a
  link's `cap` refuses calls past it until the month turns.

- **[@yaks/session](./session)** — Store agent transcripts as `entry` entities:
  content, model requests, tool calls/results and stops. Status is derived from
  transcript entries and outstanding calls. The package also provides model
  execution, claims on entities and conflict records for competing claims.

- **[@yaks/machine](./machine)** — computers and explicit local, SSH and PVE
  connectors, with durable workspace file/command execution and process
  receipts. Owns `machine{address}` and `workspace{machine, root, sandbox}`;
  provisioning belongs to @yaks/sandbox. Compatibility providers remain during
  coordinated caller conversion.
- **[@yaks/sandbox](./sandbox)** — containers and jails distinct from computers:
  `sandbox{provider, address, from, branch, image}` records the request and
  external locator, `released{at, by, via}` confirms disposal. Placement is a
  workspace from @yaks/machine. Owns graph provisioning/disposal and Docker
  Sandboxes, linked PVE LXC clones, bubblewrap and Cloudflare adapters, and a
  person's sandbox in a yaks.app space: its container class, tools and the `yak`
  it runs, over what a host lends.
- **[@yaks/process](./process)** — a running program as an entity, so whatever
  needs one points at it instead of keeping a pid: `process{pid, command, cwd}`
  for the one that is running, `service{command, cwd, restart, attempts}` for
  the one that should be, and `exit{code}`; its output stays in its files, read
  with `tail`. Four entry points over one loop — launch a child detached, adopt
  one by pid, re-adopt every unfinished row at start-up, and supervise the ones
  that should be running on a timer. It also lends a meta-stack its child stacks
  (`stack{kind, name}`), each a process started by its first request and stopped
  when idle. The program doing the launching gets a row too:
  `started()`/`ended()` are what a process writes about itself, which is what it
  signs its writes with and what a start-up effect fires on. The same rows back
  the harness's `shell`, `wait` and `stop` tools, so a long-running tool call
  returns the process instead of blocking on it.
- **[@yaks/spawn](./spawn)** — combine tools, sessions and processes: a session
  whose provider is an agent CLI. The `using` component on a session's first
  entry is the request; a provider that is a command line (`claude`, `codex`) is
  started as a detached child process through @yaks/process, recorded on the
  session's own entity; and its JSON-lines stdout is read back as that session's
  entries — exactly once, tracked by the `imported{source, line}` component on
  each. It defines no components of its own.
- **[@yaks/heal](./heal)** — follows a separate tracker graph. Each bug gets one
  task and an `about` edge; its count and stack stay in the tracker. The
  follower requests a native session on the harness's default model, holding the
  task's claim and marked `fixer{bug}`, behind the `nofix`, cap and cooldown
  gates. Tracker regressions can start another fixer on completed work.
- **[@yaks/monitor](./monitor)** — records infrastructure samples and files
  repair tasks that reach the configured operator.
- **[@yaks/steward](./steward)** — takes requests for administrative acts, each
  a configured act with arguments checked against its JSON Schema, and records
  the steward's answer.
- **[@yaks/context](./context)** — Build instruction entries with source ids and
  snapshot hashes so a transcript can record what a model was given.
  `promptEntry()` itself performs no writes; `outputView()` stores projection
  snapshots. The caller selects permitted sources and persists prompt entries.

- **[@yaks/model](./model)** — Provider-neutral conversation items,
  request/reply types and a model function interface, plus schemas for
  `provider` and `model` entities. It exports the `Tool` TypeScript type; stored
  `tool` declarations belong to @yaks/tools.

- **[@yaks/model-cli](./model-cli)** — Native harness models through the local,
  subscription-signed-in Grok Build and Google Antigravity CLIs.
- **[@yaks/draw](./draw)** — An agent's own pictures through one door,
  `image_draw`: small unless proofing, held to the session's drawing budget,
  each kept as a `drawing` row with its `cost`, on yak.sh's key or the mock.
- **[@yaks/mock](./mock)** — A free, instant model provider: a fixed text reply
  and a placeholder picture at the asked size, for tests and for running a whole
  book end to end without spending.
- **[@yaks/openai](./openai)** — that interface implemented over OpenAI's
  Responses API: one streamed exchange over `fetch`, a bearer token from
  `OPENAI_API_KEY` or from the Codex sign-in, and the two endpoints those tokens
  are valid for.
- **[@yaks/oauth](./oauth)** — The authorization-code client for a provider
  described as data (begin, complete, token, refresh), and its building blocks:
  a private-store interface, PKCE (Proof Key for Code Exchange) and expiring
  attempts. Secrets remain outside graph data.
- **[@yaks/passkey](./passkey)** — Passkeys (WebAuthn) for a relying party: the
  options a browser makes or uses one with, the checks on its answers with Web
  Crypto, the forms that run each ceremony in the browser (with the address
  field's autofill), and `passkey{person, credential, key, alg, signs}` kept in
  the graph. yaks.app's sign-in uses it (@yaks/identity/passkeys).
- **[@yaks/anthropic](./anthropic)** — Implement the model interface over
  Anthropic's Messages API over fetch, with no SDK: streamed text, tool use,
  automatic prompt caching and Stop. The application supplies the key.
- **[@yaks/openrouter](./openrouter)** — Implement the model interface over
  OpenRouter's Responses API, with response metadata schemas and optional PKCE
  authorization. The application supplies credentials or a private store.
- **[@yaks/vertex-ai](./vertex-ai)** — Serve Gemini text and image models, Veo
  video and Lyria music through Vertex AI, with a scoped Google Cloud service
  account and host artifact storage.
- **[@yaks/workers-ai](./workers-ai)** — Implement the model interface over
  Cloudflare Workers AI through the `AI` binding a Worker is given, with no key:
  chat messages out, either of the catalog's answer shapes back. As a plugin it
  serves `workers-ai` and the binding's own metered door (`./provider`) and
  lends a `workers-ai` embedder (`./graph`).
- **[@yaks/kernel](./kernel)** — Shared identity and metadata schemas: `entity`,
  `decided`, `quarantined`, `comment`, `image`, `favorite` and relationship
  tags, and the lifecycle marks a status is read from (`completed`, `failed`,
  `broken`, `resolved`, `verified`). It also defines schema keywords such as
  `governed`, `lazy` and `well`. Its one plugin keeps who completed something.
- **[@yaks/provenance](./provenance)** — Who made an entity and who last changed
  it, when, and through what: `created{at, by, via}` and `updated{at, by, via}`,
  which the graph stamps on every write. A graph composed without it keeps
  neither.

- **[@yaks/task](./task)** — Task records, plans and containment relationships.
  Status is computed from marks such as @yaks/kernel's `completed` and its own
  `cancelled`, using rules for both SQL and in-memory evaluation. Projects and
  saved boards belong to @yaks/project, not this package.

- **[@yaks/wake](./wake)** — coming back to something later, as data: a
  `wake{at, every, target, note}` on any entity, the wakes due at an instant,
  and the recurrence — a duration or a cron expression — that schedules the next
  one. It calls no handler: `tick` writes `fired` and advances the wake, and
  graph rules do the rest. The Cloudflare and Deno drivers share that same
  write. `wake_new` (`yak wake new`) schedules one aimed at something.
- **[@yaks/mail](./mail)** — Store messages and delivery requests/outcomes. An
  effect on `created(mail)` sends messages that also have `deliver`, through a
  supplied transport. Incoming messages become bundles; subjects and bodies use
  @yaks/doc, and a configured package's `./mail` facet says what else one means.
  It also holds yaks.app's letters to its members and owners, and its outreach
  trials. Failed delivery cannot roll back the original graph transaction.
- **[@yaks/pinnacle](./pinnacle)** — Pinnacle texting transport and webhook
  events.
- **[@yaks/speech](./speech)** — Speech to text, text to speech and speech to
  speech, each provider given as data (Deepgram, OpenAI): a recording heard,
  text spoken, a call's audio heard a turn at a time, and a model that hears and
  speaks a call itself; and ElevenLabs sound effects as a model provider.
- **[@yaks/stripe](./stripe)** — Stripe's API over fetch with retries under one
  idempotency key, acting on a connected account when asked; its graph facet
  lends Stripe as a payment provider whose plans are customers, Checkout, the
  portal and subscriptions, whose shops are Connect accounts and Checkout on
  them with an application fee, and whose doors verify the events its two
  webhook endpoints post and read them into the host's words. The host lends the
  key and the secrets.
- **[@yaks/telnyx](./telnyx)** — Telnyx texting transport, signed webhook
  events, and Call Control with its media stream.
- **[@yaks/voipms](./voipms)** — voip.ms texting transport, numbers and
  callbacks.
- **[@yaks/phone](./phone)** — A person's mobile number as `phone{number}`
  beside their `email{address}`, the words they agreed to before being texted as
  `sms_consent{person, consent, at, space}`, and `mobile()`
  (`@yaks/phone/mobile`) for US numbers in E.164 form. Texts are
  `text{from, to, at, message_id, rcs}` entities, sent through a texter lent by
  name (a provider plugin such as @yaks/telnyx, @yaks/pinnacle or @yaks/voipms,
  or a stash) with their outcomes written back; a provider plugin takes its
  signed webhook at `/<via>/webhook`. Phone names no provider. A provider that
  takes calls says when one rings, answers it with its audio streamed, and names
  its stream's frames. A host that resells numbers lends its spaces the tools
  that find, buy, assign, verify and release them (`@yaks/phone/tools`).
- **[@yaks/chat](./chat)** — Chat platforms as plugins: a message said in a room
  as
  `chat_message{via, room, author, message_id, reply_to, at,
  addressed, connection}`
  with its words in `doc{body}`, the room as
  `chat_room{via, id,
  server, name}` and who said it as
  `chat_account{via, id, name}`. A platform package gives itself as data
  (`Platform`: its socket as pure steps, how a reply is posted, its message
  limit), and `@yaks/chat/socket` holds any platform's socket over a wire its
  host opens, and `@yaks/chat/voice` keeps which voice rooms a bot is in and
  when it joins or leaves one. A host lends it a `ChatHost` to keep bots for
  many spaces: what they hear, whose account wrote it and where it goes. Chat
  names no platform.
- **[@yaks/discord](./discord)** — Discord for @yaks/chat: its Gateway's
  handshake, heartbeat and resume as pure steps, messages read as said, replies
  posted with a bot's token, and its voice rooms joined and left.
- **[@yaks/discord-voice](./discord-voice)** — The relay that holds a Discord
  voice room for its host, over UDP with Discord's end-to-end encryption, and
  streams the room's audio both ways over a WebSocket as a phone call's is.
- **[@yaks/slack](./slack)** — Slack for @yaks/chat. Verifies Events API
  callbacks and posts threaded replies with a workspace's bot token.
- **[@yaks/replay](./replay)** — Session replay and heatmaps for a site's own
  pages: an rrweb recorder that masks what people type and what their pages say
  outside the site's public parts, a door keeping each chunk as a blob beside
  `replay{view, session, path, at, until, width, height, page, depth}` and
  `replay_click{view, n, path, x, y, width, at}` rows, and a viewer that plays a
  session and draws a page's clicks.
- **[@yaks/push](./push)** — Web Push: a browser's subscription as
  `push_subscription{person, endpoint, p256dh, auth}`, and `push()`, which
  encrypts a message for that browser (RFC 8291) and signs it with the site's
  VAPID key (RFC 8292) through a fetch the caller may lend.

- **[@yaks/inbox](./inbox)** — A person's inbox, as a plugin a config may leave
  out: the thread and attention policy (Needs you, Replies, Updates and Recent
  lanes, unread state, said/received search), its `inbox_summary` read, the
  `inbox new|list|archive` tools, its views, and its email door (blocking
  decisions and a daily digest by mail, and the replies that answer them).
  Starts no sessions.

- **[@yaks/memory](./memory)** — what a person said, kept in their own words: a
  `memory` component on a `doc` whose body is what they said plus a few lines of
  context, the query that recalls them, and the text handed to an agent at the
  start of its next conversation.
- **[@yaks/trial](./trial)** — scores a persona on the corrections agents missed
  (`miss{entry, needed, across, told, kind}`): whether the fact was in front of
  the agent unasked before it erred, whether a search with its words finds it,
  and how many tokens were put in front:
  `trial{case, variant, asked,
  unasked, tokens}`.

- **[@yaks/topic](./topic)** — A knowledge graph of topics: each a cover,
  contents and edges to what it holds, needs, reads and cites, found and made
  under one name per subject.

- **[@yaks/persona](./persona)** — Declare human identities, agent instruction
  sets and assigned roles. Read a persona's own document and its
  included/reference documents, then render one Markdown string. The caller
  decides whether to write a file or use it directly as model context. Its views
  are the Context desk in browse, where personas and skills are written.

- **[@yaks/project](./project)** — a portfolio: the `project` work is filed
  under, the `filed` that files it, the `board` that is a saved filter over it,
  and the `venture` being built.
- **[@yaks/goal](./goal)** — an objective that is never finished, and the
  `satisfies` edge recording which work contributed to it.
- **[@yaks/design](./design)** — Store design proposals, review verdicts and
  adopted architecture as separate components. CLI/MCP tool implementations
  create and decide proposals; an approved review does not automatically add
  `architecture`.

- **[@yaks/builders](./builders)** — a `builder` query and tool define a
  transformation. Each outer query binding has one durable `build`; changed
  content starts a tool `call`, and named `built` outputs keep their identity. A
  model is one tool adapter, using `content.body` and `using` on the builder.
- **[@yaks/workflow](./workflow)** — a `step` is a rule stored as a row: for
  each binding of its match it writes its template, in the write, after it
  commits, or when its wake fires. A `workflow` contains steps, a case
  (`workflow_case`) is one item moving through, and `made` says which case and
  step wrote a row. A workflow's page draws its map and its cases, in a browser
  and a terminal. It also provides a shared task queue with attempt history,
  evidence, questions and handoffs.
- **[@yaks/dreaming](./dreaming)** — what an agent works on when nothing else is
  asking for its attention: a `dream`, which runs as a @yaks/builders builder,
  and the `recall` it consolidates.
- **[@yaks/notify](./notify)** — Declare notification records, subscriptions
  (`watch` or `mute`) and chats. It stores intent and relationships, not a
  delivery service.

- **[@yaks/hook](./hook)** — Declare stored external events: source, event name,
  payload, HTTP method/path/headers and verification result. Receipt handling
  and signature verification are responsibilities of the importing application.

- **[@yaks/page](./page)** — Capture web pages with source URL, archive
  timestamp and document content. Fetching, asset capture, rewriting and
  scrubbing helpers are optional operations; the graph stores the resulting
  metadata. Its `feed_read` tool reads news feeds and changelogs.

- **[@yaks/extension](./extension)** — the yaks.app browser extension:
  yaks.app's Operator chat framed in Chrome's side panel on the person's own
  sign-in, and a small bridge that answers the Operator's browser tools from the
  tab beside it (reading the page, acting on it), and `./build`, the unpacked
  extension.

- **[@yaks/tmux](./tmux)** — a terminal somebody can watch: `tmux{of, pane}`,
  what is running in it, and the target string tmux itself accepts. Components
  only — the session is the transcript, the process is the pid, and the terminal
  is the third, separate fact.
- **[@yaks/rtc](./rtc)** — voice between pages over Cloudflare Realtime: a page
  `join`s a call, publishes its microphone and hears the tracks it asks for,
  naming what it says in the relayed `rtc` component; `./door` is the host half,
  which answers Realtime's own API for one app, keeps each session as an `sfu`
  row under a lease, and weighs what a session receives on the host's meter.
- **[@yaks/tunnel](./tunnel)** — a hosted space's tunnel to a machine without an
  open port: the Cloudflare Tunnel and Workers VPC Service that carry a Worker's
  requests to one service on the machine, the account calls that make and remove
  them, `./hosted`, the hosting platform's door onto its spaces' tunnels and the
  requests it relays through one, `./routes`, which keeps what comes through the
  link to the paths the machine opened, `./service`, which keeps `cloudflared`
  running there, and `./cli`, `yak machine link` and the commands that give the
  linked machine the space's connections.
- **[@yaks/platform](./platform)** — what a hosting platform keeps about the
  apps it serves: `space`, `app`, `deploy`, `published`, `hostname`,
  `installed`, `plan`, `meter`, `signin` and `report`, and the names and rules
  the kernel and `yak admin` share: `./names`, `./cookie`, `./bots`, `./budget`
  and `./mover`. It owns shared row types and the sign-in graph facet.
  Membership of a space is [@yaks/member](./member)'s `member`, and the access
  level on top of it is its `grant` — two separate facts, not one enum. It reads
  uploaded documents into cited pages (`./document-*`).
- **[@yaks/visits](./visits)** — who came: visitors and bots, where a visit came
  from, the funnel, visit counts and telling ad networks of conversions.
  `./visits` gives a stranger a store of their own at a private app, and
  `./tools` offers `app_stats`.
- **[@yaks/esbuild](./esbuild)** — compiles a web app's TypeScript and npm
  imports at deploy: `plan` reads an app's files and says what must be compiled
  (the server source, each page's module scripts), or nothing, and `./compile`
  compiles it with native esbuild, pinned by `package-lock.json`. It also holds
  what a host runs around the compiler: a release's scripts as modules of their
  own, page packs, the compiler Worker and the toolkit an app builds with.
- **[@yaks/api](./api)** — the HTTP layer: a plain `Request` → `Response`
  handler over a graph, serving `/apply`, `/query` and the `/ws` WebSocket
  endpoint. It authenticates the writer, and a subscription is a saved query
  whose results are pushed again whenever a committed transaction changes them.
  Its `./body` reader takes JSON objects and native form fields under one byte
  limit. It is also the plugin that makes a host answer HTTP at all: its
  `./routes` builds that host's one handler out of every listed plugin's routes,
  and its `serve` tool binds a port and answers with it — so `yak serve` is a
  plugin's verb rather than a command of the CLI, and a config that does not
  list this package has neither.
- **[@yaks/mcp](./mcp)** — the same graph exposed to an agent: an MCP server of
  five generic tools that accept and return bundles, served either as a portable
  `fetch` handler or over stdio, with one output schema on every tool: the
  bundle answer itself. Its `./routes` is that handler at `/mcp`, one route on
  whatever is serving the host's routes.
- **[@yaks/mcp-client](./mcp-client)** — the client side of MCP: a remote MCP
  server's tools reached over Streamable HTTP and presented as the same `Tool`
  definitions a graph hands to its own model, with credentials resolved by the
  calling program. Its `./repl` view calls a server by hand from a page, over
  the JSON-RPC client in `./rpc`.
- **[@yaks/cli](./cli)** — The `yak` command and reusable CLI APIs. Local graph
  commands load configured plugins and open storage in the same process;
  `--host` selects remote MCP and discovers its tools at runtime. Built-ins are
  `help`, `login`, `logout` and `apply`; graph tools and application commands
  add others. Multiple processes can share a SQLite WAL database, but writes
  serialize. `yak serve` runs @yaks/api's tool over the same composition rather
  than being mandatory for local commands. The host keeps the graph's secrets in
  private files beside its database and hands that vault to every plugin.
  `./page` is what a plugin's routes serve a page with: a body made once and
  kept, and a page's script bundled for the browser.

- **[@yaks/admin](./admin)** — Platform operations on yaks.app as the selected
  connection: stores, fee, deploys, logs, rollback and revert, the deploy
  catch-up that builds a main head Workers Builds left undeployed, and the
  platform admin's reads of every space. Unpublished.

- **[@yaks/harness](./harness)** — runs agent sessions over a graph: what the
  session runner is lent (models, tools, skills and a machine, where the host
  has one) and the terminal app. As a `yak` plugin, its verbs are tools
  (`session new`, `session send`, `model list`) and its terminal app is how
  `--tui` draws a session (`./tui`). The TUI backend runs in a Web Worker. Blob
  text is stored in SQLite; artifacts, private authorization state and draft
  recovery files also use the filesystem. It starts no HTTP server by default
  and does not require synchronization.

- **[@yaks/workerd](./workerd)** — a Cloudflare Worker made from a plugin config
  (`compose`, each plugin's `./worker` facet: routes, letters, queue batches,
  Durable Object and entrypoint classes loaded on first call), and that handler
  as a Worker: the `WebSocketPair` upgrade that `/ws` needs, the `fetch`
  entrypoint a Worker exports, authentication from a cookie or a bearer token,
  and the forwarding to a Durable Object when the graph lives in one. It also
  asks an inner entrypoint behind Cloudflare's cache and purges it by tag
  (`./cache`, `./purge`); what may be kept there is the host's to say.
- **[@yaks/durable-object](./durable-object)** — the storage adapter inside that
  Durable Object: its embedded SQLite driven through `@yaks/sqlite`, plus the
  adapter that passes a hibernatable WebSocket's frames to `@yaks/api`'s
  subscriptions.
- **[@yaks/d1](./d1)** — the other Cloudflare database, and the one that is only
  reachable asynchronously: the same `Storage`, answered with promises, where a
  transaction buffers its writes and sends them as one atomic `batch()`, because
  D1 has no interactive transaction to hold open. It also keeps a vault of
  secrets in D1, encrypted under a key the caller holds, meeting @yaks/secrets'
  vault shape without importing it.
- **[@yaks/cloudflare](./cloudflare)** — Cloudflare's account API outside a
  binding: the fetch that resends what Cloudflare failed on its own side, its
  analytics, the Workers Builds deploy hook's answer, the pinned Wrangler every
  Worker's deploy door and yak.sh's admin run, and the deploy of a Worker with
  the Workers it is bound to.
- **[@yaks/bunny](./bunny)** — Bunny DNS as the provider that holds a connected
  domain's zone for @yaks/domains, under nameserver names of the host's own.
- **[@yaks/porkbun](./porkbun)** — Porkbun as the provider that holds a
  connected domain's zone for @yaks/domains, in the account of the person whose
  domain it is.
- **[@yaks/redirect](./redirect)** — a small host that sends each bare domain on
  its list to another name, from its own copy of the list, with a certificate
  for each.
- **[@yaks/sync](./sync)** — Send local graph changes to a server and reconcile
  or revert optimistic updates. `now()` estimates store time from measured
  socket round trips. Deletion batches wait for the server. Schema keywords
  `sync` and `durable` separately describe delivery and intended lifetime. There
  is no durable offline write queue or automatic retry of failed writes.

- **[@yaks/canvas](./canvas)** — the user interface stored as data: a `canvas`
  of `card`s each `pin`ned at a position, the `camera` a window looks through, a
  `cursor`, split `layout`s of `pane`s, folds and a shelf. The layout is stored,
  queried, shared and undone exactly like the content it frames, and the package
  ships the geometry needed to draw it.
- **[@yaks/client](./client)** — the browser layer over all of that: one call
  assembles the graph, its connection to the server and its plugins; a query
  becomes a value that updates as commits change its results; and components
  declared `sync: none` with `durable: forever` are kept in IndexedDB between
  page loads when local persistence is enabled.

- **[@yaks/testing](./testing)** — declare tests (`test`, `suite`), check them
  (`equal`, `ok`, `match`, `throws`) and wait on facts (`tick`, `until`); its
  runner loads every test module into one runtime, runs the examples beside the
  code (fenced blocks and `///` doctests) as tests, and leaves out a file that
  passed while nothing it depends on has changed.
- **[@yaks/game](./game)** — game rules, browser controls, HUD parts and live
  rooms over values: randomness, progression, paths, combat, timed effects, peer
  motion, a party panel, and invitation-only rooms served from an app's worker.
  Its root is safe in a worker; each game owns its graph and world.
- **[@yaks/stage](./stage)** — Three.js presentation over supplied values:
  renderer and frame loop, a lit scene with a following camera, a sky with
  daylight and haze, ordinary-geometry instancing, effects, cameras, picking and
  positional sound; no graph or game-world dependencies.
- **[@yaks/voxel](./voxel)** — voxel and box meshing into packed quads with
  baked lamp light, heightfield ground and its mesher, a worker pool, streaming
  of chunks by distance and detail, cached heightfield charts and a walker over
  the ground, with the voxel look at `/three`. The root is renderer-free and
  worker-safe; `/three` supplies voxel materials, box rigs and puppets. No graph
  or game world.
- **[@yaks/fp](./fp)** — a vocabulary of small curried functions, each made of
  the ones before it: `compose`, a `pipe` that stops on nil, `when` dispatch
  tables, copy-tweak-return (`beget`, `update`, `defaults`), `tally`, `fold`,
  and `cmp` and `bsearch` for order. Its `./imports` boundary observes module
  loading. Its `./lens` holds reversible JSON document changes and the steps a
  file format declares to read its older documents. The package has no
  dependencies.
- **[@yaks/logic](./logic)** — a relational runtime in the miniKanren manner:
  unification over lists and objects (`splat` for a run of items), relations
  that answer from whichever arguments are bound, constraints deferred until
  their variables are, facts said and asked, and effects kept as data and
  performed by `race`. Depends only on @yaks/fp.

## Domain plugins

Domain packages declare application data: documents, tasks, sessions, processes,
mail, memories, tools, people, projects, goals, proposals, notifications and UI
layout. A package's `vocab.json` is JSON Schema 2020-12; optional graph rules,
tools, effects or views implement behavior. An application defines its own
components the same way and combines them on entities by id.

Each component name has one declaring package. `packages/facets_test.ts` checks
that every package's words load beside every other's, and that a package's
`./vocab` export cannot silently include a second package's declarations.

## A plugin is a package; its parts are subpath exports

A program does not import a plugin as a whole. A plugin says what it
contributes, one subpath per kind of contribution, and never where it runs. A
process serves roles and imports only the subpaths of the roles it serves
(`@yaks/host` `assembly`): `graph` takes `./vocab`, `./graph` and `./tools`
(tool code loads on first call); `web` takes `./routes` and `./ui`; `effects`
takes `./effects`; a plugin's own role, named by its package, takes its
`./service`; and rendering, a browser tab or the `yak` command, takes `./vocab`,
`./views` and `./tui`.

| subpath     | what it exports                                                                                               | may import          |
| ----------- | ------------------------------------------------------------------------------------------------------------- | ------------------- |
| `./vocab`   | `docs`, `description`, `keywords?`, `derived?`                                                                | nothing server-side |
| `./graph`   | `plugins: (host, options) => Plugin[]`, `extend?` (@yaks/sql), `reply?`, `meaning?`, `authenticate?`, `feed?` | anything            |
| `./tools`   | `runs: (host, options) => Runs` — the code behind its `tool: true` declarations                               | ajv, SQL, anything  |
| `./effects` | `effects: (host, options) => Handlers` — the code behind its `effect: true`                                   | anything            |
| `./routes`  | `routes: (host, options) => Route[]`, `handler?`                                                              | anything            |
| `./service` | `service: (host, options, signal) => void \| Promise<void>`                                                   | anything            |
| `./views`   | `views` — `@yaks/render` renderers                                                                            | nothing server-side |
| `./tui`     | `views` — Preact components a terminal holds an answer with                                                   | no graph facet      |
| `.`         | the library API and types; runtime requirements vary by package                                               |                     |

Throughout this section, **host** means the process that opened the graph — a
server, CLI command or Worker — for the roles it serves. The `host` argument is
an object exposing that process's graph, vocabulary and other resources, not an
operating-system process object. `options` contains the plugin configuration.

Server behavior exports (`plugins`, `runs`, `effects` and `routes`) are
factories taking `(host, options)`; `service` additionally takes an
`AbortSignal`. Schema `docs`, `keywords` and renderer `views` are values, while
`derived(vocab)` produces computed-property definitions. A **facet** is one of
these sub-module exports, not another kind of plugin. For example, a check that
queries a package's own index gets its statement capability through
`host.storage.statements`, and a threshold or a relation name comes from config
rather than being hard-coded. Everything a tool needs per call arrives with the
call instead: `run(call, graph)` hands it the call's bundle — its arguments, the
caller, the process that made it — and the graph it runs on.

### Health checks are just tools named `check`

A health check is a tool whose verb is `check`. That is the entire mechanism:
there is no health-check package and no registry. Running the health checks
means running every tool the loaded vocabulary declares with that verb
(`checks(host.tools)`, @yaks/tools), so a program that loads a plugin gets that
plugin's invariants checked, one that drops the plugin drops them too, and no
hand-maintained list can go out of date.

A check belongs to the package whose invariant it is — `@yaks/mail` checks for a
letter that arrived with no sender, `@yaks/session` for a lock whose holder has
exited, `@yaks/sqlite` for the database file's own keys. It returns bundles like
any other tool: its message in `content{body}`, `output{source}` naming the call
it came from, and `finding{level}` set to `fail` (a violation it measured) or
`warn` (a possible problem, or something it could not verify). A check that
finds nothing still returns a result, and one that cannot run reports that
rather than passing silently. `packages/cli/checks_test.ts` shows the whole idea
end to end.

What does not belong in a package: checks on a particular deployment's health.
The fleet doctor read Cloudflare Email Routing's live rule set, and a provider
credential file on one machine. Both are questions about a deployment, answered
using a credential that deployment holds, and both give the same answer whatever
graph is running. A package's check only reads the graph its own components
describe.

There used to be a `./digest` export, where each plugin contributed its part of
the text a session reads before its first turn. It was removed (T-37707). What a
session should be told is still undecided, and `session_context` now returns
only what a lifecycle hook needs: the session's own id, and the work it holds a
lock on. It can create or update that session; file-based instruction loading is
a separate harness operation.

There is no `./boot` export. A plugin's start-up work is an effect declared
`start: true` (@yaks/effects): each process that starts working the effects owes
itself one run of it (`@yaks/connections` installs the integrations it builds,
`@yaks/code` describes the served vocabulary), and a command passing through
owes none. A `yak` process writes its own `process` row when it opens the graph
(`@yaks/process` `started`), with the roles it serves.

`./service` is work a plugin keeps doing for as long as the program is running:
a clock, a poll, a periodic sweep (`@yaks/wake/service` fires the wakes that
have come due). It is neither a response to a request nor a reaction to a
commit, which is why neither `routes` nor `effects` could hold it: a scheduled
time arriving, and a mailbox that has to be polled, are things nobody is calling
in about.

It is given an `AbortSignal`, is expected to make an initial pass when it
acquires the lease, and then keeps going until that signal aborts — which is
what lets the same function work in both a long-running process and a one-shot
command. A service, and the sweep that retries failed effects, are duties
(`@yaks/cli` `Served.duties`). Each is held under a `lease` named after the
package that owns it (`@yaks/effects` `holding`): a server or a TUI claims the
duty and holds it for as long as it is running, renewing periodically. A
one-shot `yak` command passes its duties a signal that has already aborted, so a
service that acquires its lease makes one pass and then releases it — clearing
anything overdue on the way through, and leaving alone whatever another process
is already holding. A second long-running process waits for the duty and takes
it over when a killed holder's lease expires.

None of this assumes a separate process exists. A machine where the only thing
anybody runs is `yak session tui` still fires its wakes, and one that splits the
HTTP server, the clock and the sweep across three processes can coordinate
ownership of those duties. Leases do not guarantee exactly-once external side
effects after a crash.

A subpath a package does not export is a contribution it does not make, and the
program skips it. A subpath that exists but fails to import is an error, never a
skip. Each factory declares only the parts of the host it uses — for example
`(host: { vocab: Vocab })` — so no package has to import `@yaks/cli` in order to
state its requirements.

`./graph` can export graph plugins through `plugins`, and query compiler
extensions through `extend`. Graph plugins need not use SQL. When a package
maintains a SQL index, both exports can use the same host connection and
configuration: `plugins` maintains the index and `extend` compiles queries
against it. The store receives these extensions during construction, so callers
do not register them separately for each read. `@yaks/embedding/graph` is the
worked example: it creates the vector table and compiles `.near`.

Each file is named after the subpath it is exported at. Where a package already
uses that filename for something else, the subpath maps to a different file and
the subpath is still the canonical name (`@yaks/harness` has a `tools.ts` of its
own, so its `./tools` export points at `./runs.ts`).

**`./vocab` and `./views` are the browser's half.** The browser imports those
two subpaths from every package, so neither may touch storage, SQL or a server
runtime, and `deno task check:types` type-checks both with only the web
platform's types in scope. This separation lets `@yaks/process/vocab` describe a
running program inside a page that could never start one. A terminal has a half
of its own: `./tui` exports views that are Preact components, which a `yak`
command holding an answer (`--tui`) draws with ahead of `./views` (@yaks/cli
`terminal`); `@yaks/harness/tui` is the terminal app. `packages/facets_test.ts`
walks the whole set: every package with components exports them, every subpath
has the shape a program expects, and `compose` over the fleet's own config loads
all of them.

### Cases that do not split cleanly

Listed here rather than forced into a shape that does not fit. These notes
distinguish implemented behavior from remaining proposals.

- **Two different things both want the name `pane`.** `@yaks/canvas` declares
  `pane{layout, parent, dir, content, view}` — a region of a layout — and a
  terminal pane is the other thing people call a pane. Component names share one
  flat namespace and `loadVocab` rejects a name declared twice
  (`packages/facets_test.ts` checks that every package's words load beside every
  other's), so only one of them can have it — and a program may well want both a
  canvas and a terminal. Resolved by nesting one: `@yaks/tmux` declares
  `tmux{of, pane}`, where the component is named after the package and `pane` is
  just a property naming what tmux addresses. The alternative, renaming the
  canvas's `pane` to `region`, is a better name for a layout split but belongs
  with the canvas's own redesign rather than with this split.
- **The list of statuses depends on loaded schemas.** `task.status` is computed
  from marks. `@yaks/session/vocab` contributes computed-property rules
  including `claim` as `wip`; load it after `@yaks/task/vocab` to select that
  calculation. The schemas' status enums are combined for board validation, so
  `@yaks/project/graph` already recognizes `wip` when session schemas are
  loaded. `projects(vocab, marks)` remains available for an explicit status
  list; it is not required just to enable the loaded session statuses.
- **Effects may require configuration.** Implemented: an entry in the config's
  `plugins` list is either a module specifier or an object with `use` and
  `with`, and whatever is under `with` is passed to each of that plugin's
  factories alongside the host. So `@yaks/mail/effects` builds its own transport
  from what the config named
  (`{"via":"cloudflare","account":"account-id","token":{"secret":"MAIL_TOKEN"}}`),
  and a value written as `{"secret": "NAME"}` is that secret, read when it is
  asked for ([@yaks/secrets](./secrets)) — so a config can name a secret without
  containing one. See
  [@yaks/cli](./cli/README.md#what-a-config-passes-to-one-plugin).
- **`handler` is what hosts the routes.** It is exported from `./routes` by at
  most one plugin in a program — @yaks/api — and is handed the host once
  `host.routes` holds every listed plugin's routes. What it returns is the one
  handler that host answers with. A program whose config lists no such plugin
  has no handler and never calls the other plugins' `routes` factories: a route
  with nothing listening is a facet the host ignores.
- **`authenticate` is access policy, not a route.** It is exported from
  `./graph`, because every door over a graph asks it who is writing — a command
  line naming its session as much as an HTTP request — and at most one plugin in
  a program may define it. Authentication identifies the caller; `@yaks/member`
  implements authorization after that identification. Its `members(where)` needs
  an application-specific `Guard`, so it exports `./vocab` but no `./graph`.
  Plugin options can describe policy data, not executable guard functions. A
  config-expressible guard is a remaining design question, not an implemented
  authentication service.
- **Numbers and prefixes are one package, and they are opt in.**
  [@yaks/id](./id) declares the `num` property, ships `numbers(allocate)` for
  explicit `$num` requests and `ids(vocab)` for resolving what a person typed;
  storage numbering is the other, plugin-free way to have them: `number: true`
  numbers each entity once, in the series of the first of its components that
  declares a `prefix`, and an entity whose components declare none is not
  numbered. A graph that loads none of this refuses `$num` rather than ignoring
  it.
- **`./tools` is a reserved subpath that one core package still uses for
  something else.** `@yaks/vocab/tools` is the tool mechanism — validating a
  declaration's input — rather than one plugin's implementations, and it
  predates this convention. @yaks/vocab is a plugin now (its `./vocab` is the
  meta vocabulary) but declares no tool, so a host never asks it for tool code
  and nothing breaks; the check in `packages/facets_test.ts` reads `./tools` as
  a facet only on packages whose words declare a tool. `@yaks/graph/tools` was
  the same until the generic tool tier moved into that package's own
  `vocab.json`: it now exports `loadTools` and the implementations behind
  `graph apply` and the rest, which is exactly what the subpath name means. The
  proposal, if the remaining one ever causes a problem: rename it to `./tool`,
  singular — one declaration, not a table of implementations.
- **A tool call that another process already ran.** A provider CLI's transcript
  is full of them, and `call{to, args}` plus `result{call}` are exactly the
  right components to describe what it did — except that a `call` in this graph
  is an instruction: @yaks/tools registers "a call with no result" as an effect
  and runs any call naming a tool this program has, which covers most of what a
  fleet agent calls. So `@yaks/spawn`'s adapters leave another process's tool
  calls in the log file rather than writing a row that would be executed a
  second time. The proposal: a component marking a call as a record rather than
  a request — one extra component, matched by the runner's pattern — so an
  imported transcript can record everything it saw.
- **A view that needs SQL.** No package has one yet. When one does — a renderer
  that wants a computed property the store produces — the property is declared
  as `derived` in `./vocab` and the renderer reads it off the bundle. A
  `./views` that imports a database driver has crossed into the server half, and
  `deno task check:types` will fail it.
- **`@yaks/render`'s `vocab.json` describes a property schema**, not a set of
  domain components, so it is the one vocabulary document with no `./vocab`
  subpath, and `packages/facets_test.ts` lists it as an exception.

## How they compose

Choose packages for the required operations. Their imports, not the order of
this list, determine dependencies. Storage adapters share an interface but
differ in supported queries, rules and transaction guarantees:

- Use `@yaks/query` alone to parse or build a query AST for your own evaluator —
  an in-memory filter, a different backend, a UI that just needs the structure.
- Add `@yaks/vocab` to describe your data's shape as a loadable schema and
  interrogate it (routing, types, ordering) without committing to SQL.
- Add `@yaks/sql` once you want that AST and schema compiled straight to a SQL
  string and params for a real database.
- `@yaks/sqlite` provides persistent local storage: point it at a SQLite
  database and it handles reading and writing entities for you, using the query,
  vocabulary and SQL packages plus schema/storage support.
- `@yaks/blob` moves long values out of the rows transparently: one schema
  keyword on the property, a plugin that substitutes the text for its hash
  inside the write's own transaction, and a read override that resolves it back
  in the SQL statement — so a writer sends text and a reader gets text.
- `@yaks/fts` adds search on top: by default it indexes stored scalar text
  properties marked `search: true` and registers a clause compiler with
  `@yaks/sql` — the same extension point the other search and traversal packages
  use.
- `@yaks/embedding` adds the other half of search through that same extension
  point — keyword matching comes from `@yaks/fts`, vector similarity from here —
  with the embedding function passed in, so nothing ties you to one model. It is
  also the clearest example of what that extension point looks like in practice:
  its `./graph` creates the vector table and gives the store its `.near`
  compiler (`extend`), its `./service` settles the queue of entities whose text
  moved, and the model, endpoint and API key are options the config passes to
  the plugin.
- `@yaks/match` is the path with no storage at all: give it the same AST and
  vocabulary and it filters bundles you already hold in memory, for the
  supported shared subset. Unsupported clauses fail rather than silently
  approximate a database result.
- `@yaks/ram` puts that evaluator behind the same `Storage` interface: a whole
  graph in a `Map`, with the same graph `apply()` API and a subset of database
  queries, for a page, a worker, or a test with no database to install.
- `@yaks/edge` adds relationships the same way search was added: a component
  your entities carry, and a clause compiler registered with `@yaks/sql` — so
  `.cites[<=3]->p1` is answered by the database rather than by a walk in your
  own code.
- `@yaks/effects` responds to committed writes: graph hooks validate and
  transform changes inside a transaction; effect handlers respond after it
  commits — send a notification, write a receipt, start a process — registered
  per component or as a pattern over what committed, run after the commit, and
  isolated so that a broken handler can never break a write.
- `@yaks/journal` is the record of the same write: it stores what each
  transaction changed in tables of its own, inside that transaction, so a
  rejected transaction leaves nothing behind. Its default skip list excludes
  provenance fields; only recorded changes appear in history. History, undo, and
  the change feed a live client replays are three different reads of that one
  log.
- `@yaks/doc` is the smallest domain plugin there is — one component, no hooks —
  and it exists because a shared component deserves a single home: `@yaks/mail`
  stores a letter's subject and body in it, and anything else with a title
  renders through the same renderer. It ships the `store: "blob"` declaration
  and none of the machinery behind it, which is what lets a graph adopt
  content-addressed bodies later without changing its vocabulary.
- `@yaks/member` checks who may make a write through `apply()` — enforced as a
  `precondition` hook, so a rejection rolls the whole transaction back, and
  paired with a `canRead` check that applications must integrate for reads,
  which never reach `apply()` at all.
- `@yaks/session` adds ownership claims for concurrent work. A lock is stored on
  the entity it locks, taking somebody else's lock rolls the transaction back,
  and the collision is recorded in the `audit` phase — after the rollback, where
  the record survives.
- `@yaks/task` is a domain rather than a mechanism — what a plugin looks like
  when it ships components instead of machinery. Its one interesting decision is
  that a task's status is not stored: it is computed from the marks a task
  carries, and the rule is a list the package gives to both evaluators, so a
  saved board filter means the same thing in the database and in the browser.
- `@yaks/mail` is what a domain plugin looks like with both halves present: it
  contributes components like `@yaks/edge`, depends on `@yaks/doc` for a
  letter's subject and body, and registers an effect using the mechanism
  `@yaks/effects` ships empty. Sending happens after the commit, so a mail
  server being down cannot reject a write, and the outcome is written back as
  components, so what became of a letter is answerable by a query. It also
  implements the `created(member)` handler that `@yaks/member` documents and
  leaves open — an invitation is a letter, written through the same `apply()` as
  everything else. Receiving uses a pure function from message to bundles, the
  two lookups that need a graph, and an HTTP endpoint for a mail provider to
  POST to — idempotent on the Message-ID, so a retry and a sweep record one
  letter, not two.
- `@yaks/api` puts the whole stack behind three HTTP routes. It combines
  `@yaks/graph` (for writes), a storage adapter (for reads) and `@yaks/match`
  (to decide cheaply which subscriptions a committed transaction changed), and
  uses only web-standard types, so the same handler runs on Deno, Node and a
  Cloudflare Worker.
- `@yaks/mcp` serves the same graph to an agent instead of to a program: it uses
  `@yaks/api`'s `Authenticate` and its signing, so the HTTP and MCP servers
  agree about who is writing, and it returns the same bundles — described by the
  one output schema every tool declares, so an agent reads structure instead of
  parsing text, and asks `graph_schema` what a component holds.
- `@yaks/workerd` is the last step of that on Cloudflare: the three things a
  Worker does differently — create a WebSocket, export a `fetch` handler,
  identify the writer — so a graph can be served from Cloudflare without
  `@yaks/api` referring to a single Cloudflare API.
- `@yaks/durable-object` is the storage underneath, where the database ships
  with the compute: one Durable Object is one graph, strongly consistent, with
  nothing to connect to — and its hibernatable WebSockets are where the
  subscriptions live.
- `@yaks/d1` is the same `Storage` interface where the database is across a
  network rather than in the same process, which is what makes the synchronous
  pass-through worth having: one `apply()` runs synchronously over SQLite and a
  Durable Object and returns a promise here, with the phases, plugins and
  cascade unchanged. Its README states exactly what D1's lack of an interactive
  transaction costs, rather than claiming an isolation level D1 does not offer.
- `@yaks/sync` synchronizes a client graph: a `@yaks/graph` over `@yaks/ram` in
  a page, plus this plugin, optimistically applies eligible writes and
  reconciles with the `@yaks/api` server afterwards. Both transports are passed
  in, so the whole round trip can run inside one process in a test.
- `@yaks/client` assembles that browser configuration: the assembly in one call,
  subscriptions surfaced as values a renderer can hold (a signal when you hand
  it a signal factory, `useSyncExternalStore` when you hand it to React), and
  IndexedDB under the components the server never sees.

## Publishing requirements

Packages are intended for [JSR](https://jsr.io) and npm publication. Each must
meet the registry's requirements before publication. When you add or change a
package:

- **Every exported symbol has a doc comment.** Functions, types, constants —
  anything in the public API is documented where it is declared.
- **The entrypoint has a module doc.** `mod.ts` opens with a module-level doc
  comment (`/** … */` at the top) describing what the package is.
- **`package.json` has a `description`.** One clear sentence naming what the
  package does.
- **State runtime support accurately.** Portable libraries should target Deno
  and Node at minimum, but host-specific packages may require Deno, Linux or
  Cloudflare. JSR analyses the code to derive compatibility; there is no
  `deno.json` compatibility field. State and test actual requirements in each
  README's Compatibility section rather than promising every runtime.

Run `deno publish --dry-run` in a package to check it before landing — it
reports missing docs, slow types, and metadata gaps.

- **[@yaks/outside](./outside)** retries declared safe outside-service calls
  with bounded attempts and emits value-free outage and recovery observations.
