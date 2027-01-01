---
doc:
  title: The Toolkit
guide:
  slug: toolkit
  asks:
    - say: 'Use the platform’s built-in controls for the order page instead of writing another set of controls from scratch.'
      needs: ['package:@yaks/ui']
  brief: everything an app builds with, a line each — the kit's parts, every @yaks package, the platform's features
  description: >-
    Everything a yaks app builds with, whichever starter it began from or
    none: every part of the UI kit (@yaks/ui and @yaks/ux), every @yaks package
    an app imports as a "platform" dependency in package.json, with what each
    one is, and the platform's features (live data, sign-in, files and
    uploads, models, mail, phone numbers and texts, payments, schedules, maps,
    games, voice) with the guide page for each. Read from the packages' own manifests, so it lists
    what there is today.
---

# The Toolkit

Start from the [yaks app standard](https://yaks.app/docs/culture.md). In the
connector, use `guide` with `page: 'culture'`.
[All guides](https://yaks.app/docs.md).

Every yaks app builds with all of this, whether it began from the UI kit starter
`app_new` stages, from `app_new` with `blank: true`, or from files of its own. A
package here is a dependency an app names as `"platform"` in the `package.json`
beside its `index.html`, in place of a version, and imports from any page module
or worker:

```json
{ "dependencies": { "@yaks/ui": "platform", "@yaks/maps": "platform" } }
```

`app_deploy` compiles it against the packages this platform serves today. The
kit's parts are imported by name, `import { Button, Card } from '@yaks/ui'`;
[UI Kits](https://yaks.app/docs/kits.md) says how a page wears them and which
part draws which control.

Use `app_test` to run [app tests](https://yaks.app/docs/code#app-tests) from a
draft or the live files. `app_versions` lists an app's releases; `app_list`
shows the apps you can reach.

To inspect an app's store, a space owner calls `store_inspect`.
`admin_store_inspect` is for platform admins and takes the same arguments, and
`recovery`, which reads the bookmark of the store's present state.
`admin_directory_restore`, also theirs, puts the platform's directory back to
one.

<!-- Everything below is the packages' and pages' own words, written by gen.ts. -->

## The kit

- **@yaks/ui**, how a screen looks: Address, Annotated, AppShell, At,
  Attachments, Badge, Body, Button, Card, Cards, Catalog, ChannelBadge, Check,
  Chip, Chips, Choices, Close, Columns, Combobox, Composer, Contents, Copy,
  Diff, Doc, Dock, Dot, Drop, DropField, Edit, Empty, ErrorNotice, Field, Float,
  Form, Funnel, Gallery, Glyph, Grid, Group, Head, Highlight, Icon, IconButton,
  Id, Identity, Index, Keycap, Layer, Loading, Logo, Match, Menu, MessageOrigin,
  MessageQuote, Meter, Metrics, Modal, More, Notes, Notice, Overlay, Pager,
  Pairs, Palette, Panel, Panes, Passage, Peek, Pills, Plan, Plans, Popover,
  Preview, Printed, Prop, Quote, Reason, Recording, Report, Reveal, Rows,
  RunLabel, Running, Save, Search, Section, Select, Setup, Shares, Shell,
  SideNav, Sidecar, Skip, Spark, Sparkline, Stack, Stamp, State, StepLabel,
  Surface, Surround, TabSet, Table, Tabs, Tile, Time, Timeline, Tip, Toast,
  Toolbar, Transcript, Turns, Value, Viewport, usePlaceAt.
- **@yaks/ux**, what a screen does: Answer, Conversation, Disclosure,
  DisclosureMark, Edit, Fields, Fold, Folds, Loading, Order, Part, Refused,
  Save, SignIn, Sort, Submit, Text, TimeVal, UrlVal, Ux, useAnswered,
  useConversation, useDraft, useDrafts, useEdit, useFold, useFollowed, useHits,
  useHost, useObserved, useOwner, useRows, useStoreEdit, useWatch.

## Packages

- **@yaks/alias**: Assigns persistent, unique names to graph entities and
  resolves those names wherever an entity id is accepted.
- **@yaks/anthropic**: Implements the model interface over Anthropic's Messages
  API, spoken over fetch: streamed text, tool use, automatic prompt caching and
  cancellation, with usage that names what the cache read and wrote.
- **@yaks/archetype**: Identifies component-table sets by content hash, caches
  presence matches and transitions, and maintains each graph entity's archetype.
- **@yaks/backup**: Bounded, encrypted, versioned backup streams with verified
  restore.
- **@yaks/billing**: What a space on a hosting platform pays and uses: plans,
  trials, comps, the month's meter, budgets and where a space stands against
  them.
- **@yaks/blob**: Stores text and binary content under SHA-256 addresses, with
  transparent graph text reads and writes, verified artifacts and HTTP
  responses.
- **@yaks/browse**: The graph browsing app: domain views, editing and
  navigation, painted through @yaks/ui in browsers and terminals.
- **@yaks/builders**: Build query-selected graph inputs into stable, named
  output entities.
- **@yaks/canvas**: Represents canvases, cards, viewports, and split layouts as
  graph components and supplies geometry functions for rendering them.
- **@yaks/chat**: Chat platforms as plugins: a message said in a room, who said
  it, and the reply, for any platform (Discord, Slack, …) that gives itself as
  data.
- **@yaks/cli**: The yak command line: it opens the graph a config file names,
  or connects to an MCP server, and turns every tool it finds there into a
  subcommand parsed through that tool's own input schema.
- **@yaks/client**: Assembles a browser graph with server synchronization,
  reactive queries, and IndexedDB persistence for local components and retained
  server data.
- **@yaks/connections**: Integrations and connections: the outside services a
  space can reach, the link between a space or a person and one, and the
  credential behind it, kept as a secret.
- **@yaks/connector**: The MCP connector: a person's connected agents, the guide
  they read, commands, and what a host lends tools that work across a person's
  spaces.
- **@yaks/context**: Constructs instruction snapshots and prompt entries for
  graph transcripts, leaving admission, storage, and execution to the caller.
- **@yaks/copy**: An app's copy as a file of keyed snippets: read by key, filled
  by slot, set by key, one snippet per line.
- **@yaks/dashboard**: The signed-in app around a person's work: the places an
  app offers in its sidebar, the Updates that wait on them, and yaks.app's
  signed-in pages.
- **@yaks/data-editor**: A store's rows as forms, from the words it declares:
  the kinds it keeps and a field per property, the row form a row is added,
  edited and deleted with, what a row holds shown as words, and the data editor
  page drawn from them.
- **@yaks/design**: A proposal, the review it gets, and the architecture that
  stands once it is decided.
- **@yaks/diagram**: Draws the entities a query selects, and the references
  between them, as SVG: a pure layout that keeps each entity's place as the
  graph changes, the markup, and a mount that follows a graph.
- **@yaks/directory**: The directory store for spaces, apps and their shared
  state: storage configuration, reads, writes and tools.
- **@yaks/doc**: A shared doc component for an entity's title and Markdown body,
  with portable views for displaying both.
- **@yaks/domains**: Search, price, register and renew domains for a space and
  attach them to an app with its DNS records.
- **@yaks/draft**: What a person has typed and not yet sent, kept in the graph
  per person and place, synced to every interface they use, and merged when two
  type at once.
- **@yaks/dreaming**: Standing intentions filed under a project, which
  @yaks/builders builds on a schedule, a record of how often each memory has
  been recalled, and the `.order=hot` ranking that record decays along.
- **@yaks/edge**: Creates directed links as graph entities with content-derived
  eids, validates writes, and follows links through storage reads and SQL
  queries.
- **@yaks/effects**: Runs application code after graph changes commit, with
  isolated failures, an optional pool for persisted runs, and leases for work
  held by one process.
- **@yaks/events**: Calendar event rows, pure occurrence expansion and iCalendar
  feeds.
- **@yaks/extension**: The yaks.app browser extension: yaks.app's Operator chat
  in Chrome's side panel, signed in as the person is on yaks.app, with a small
  bridge that lets the Operator read and act on the tab beside it.
- **@yaks/face**: Finds faces in uploaded photos and stores portrait crops.
- **@yaks/feedback**: The feedback tool and support thread workflow for yak and
  yaks.app.
- **@yaks/file**: Files as entities: a path read in a root (a repository's tree,
  or a volume a machine mounts), the lines of a file an entity sits at, and what
  fills each volume of a machine, day by day.
- **@yaks/filter**: The query field: completion wherever a query is typed, in a
  browser and in a terminal, its state a component in the page's own graph and
  its parts @yaks/ui's.
- **@yaks/forms**: Form, question and registration rows, with pure functions for
  the next question, missing required answers and sign-up availability, the
  rules a registration is accepted by and the letters a completed one owes, and
  the door a page’s form is shown and sent at.
- **@yaks/fp**: Small functions for composition, object copies, lists,
  comparison and waits, with no dependencies.
- **@yaks/friends**: Friends, presence and conversations on yaks.app.
- **@yaks/game**: Game rules, browser controls, HUD parts and live rooms over
  values, without a game world.
- **@yaks/git**: Builds Git trees and commits from a file manifest, stores the
  objects as graph entities, and serves clones and pushes over Git smart HTTP.
- **@yaks/goal**: A standing purpose that work satisfies, and the link recording
  which work satisfied it.
- **@yaks/graph**: The entity-component data model, the bundle write format, and
  the phased, pluggable transaction pipeline the yaks packages share.
- **@yaks/harness**: Runs agent sessions over a yak graph: what the session
  runner is lent (models, tools, skills and a machine, where the host has one)
  and the terminal app.
- **@yaks/heal**: Follows tracker bugs to file tasks and request fixers.
- **@yaks/hook**: An event another system delivered, kept as it arrived: the
  payload, the route it came in on, and whether it was signed.
- **@yaks/host**: The portable capabilities a host lends the plugins it
  composes.
- **@yaks/id**: Formatting and resolution of human ids with opt-in entity
  numbers and vocabulary-declared prefixes.
- **@yaks/identity**: Who is asking: sign-in by code, link and passkey, the
  session token, admitting a caller to a space or app, and a person's account
  and profile pages.
- **@yaks/inbox**: Exact person and thread attention policy, with server-owned
  summaries and lazy conversation reads shared by inbox doors.
- **@yaks/inspect**: Inspect views: graph entities, vocabulary components,
  packages, properties, query rows and the map, drawn through the host’s shared
  renderer registry.
- **@yaks/journal**: Records every committed graph transaction, and who wrote
  it, inside that same transaction: entity history and undo, and a short-lived
  feed that carries every commit to the other processes on the store.
- **@yaks/kernel**: Shared identity, marks and relationship components for
  graphs of work, with vocabulary documents, a completion plugin, citation
  helpers and a comment tool.
- **@yaks/key**: Represents an entity's identifying values as separate graph
  entities, with ids derived from each value and its kind to enforce uniqueness.
- **@yaks/lens**: Compiles reversible JSON document changes, with graph bundle,
  query, and migration adapters.
- **@yaks/logic**: A relational runtime in the miniKanren manner: unification
  over lists and objects, constraints deferred until their variables are bound,
  relations with facts, and effects kept as data and performed by a separate
  pass.
- **@yaks/machine**: Computers, explicit connection transports and durable
  file-and-command workspaces, separate from sandbox provisioning.
- **@yaks/mail**: Represents letters and their delivery outcomes as graph
  components, sends them through a sender the caller supplies, and converts
  arrivals to bundles.
- **@yaks/maps**: Maps of OpenStreetMap data in an app's own colours, from tile
  and lookup providers that are rows of data: serving a PMTiles archive, themed
  styles, <Place> and <Map>, and lookups kept once answered.
- **@yaks/markdown**: Parses GitHub Flavored Markdown into structural renderer
  nodes rather than HTML strings or terminal escape sequences.
- **@yaks/mcp-client**: Consume remote MCP tools as portable graph Tool
  definitions over Streamable HTTP.
- **@yaks/member**: Access control for a graph: space membership, per-app
  permission grants and access modes, with the checks that enforce them on reads
  and writes, and a space's invitations, People page, passes and referrals.
- **@yaks/memory**: Stores a person's words with context as graph entities and
  retrieves them for subsequent conversations.
- **@yaks/model**: Defines provider-neutral model request and reply types,
  vocabulary for providers and models, and helpers for billing and recovering
  generated media.
- **@yaks/model2vec**: Embeds text in-process with a Model2Vec static model: a
  token table read from the Hugging Face hub, averaged per text, in about a
  millisecond, with no native code.
- **@yaks/notify**: How somebody is notified: a knock aimed at an entity, what
  they watch or mute, an open conversation, and where they are available right
  now.
- **@yaks/openai**: Implements the model interface over OpenAI's streaming
  Responses API using fetch, with API-key or Codex sign-in authentication.
- **@yaks/openrouter**: Implements the model interface over OpenRouter's
  streaming Responses API, reusing the portable transport from @yaks/openai
  without its credentials or native tools.
- **@yaks/operator**: A space's Operator, the agent that answers its people: the
  channels words reach it by, whose authority they carry, its tools, its
  settings and the chat beside an app.
- **@yaks/outside**: Portable retries and outage observations for
  outside-service calls.
- **@yaks/page**: Records a web page as it was seen: its canonical address
  becomes its entity id, and its bytes are stored as one self-contained
  document.
- **@yaks/passkey**: Passkeys (WebAuthn): the options a browser makes or uses
  one with, the checks on its answers with Web Crypto, the forms that run each
  ceremony in the browser, and passkey{person, credential, key, alg, signs} kept
  in the graph.
- **@yaks/persona**: Who is acting and with what instructions — the people a
  graph knows, the personas an agent runs with, the skills it loads on demand,
  and a persona rendered as one markdown document.
- **@yaks/phone**: Phone numbers, provider selection, consent, texts and
  delivery outcomes in the graph, through a provider supplied at the transport
  boundary.
- **@yaks/photo-filter**: Photo filters as data: color matrices read from CSS
  filter functions, drawn with WebGL on a live camera preview and on any stored
  photo, and kept as a setting on the photo's entity so the original upload
  stays untouched.
- **@yaks/platform**: What a hosting platform keeps about the apps it serves —
  spaces, apps, deploys, hostnames, plans and meters.
- **@yaks/preact**: Renders registry-selected views with Preact and binds them
  to an entity store with subscriptions scoped to mounted components.
- **@yaks/print**: Printing a book through Lulu for any yaks app: products as
  data, preflight and layout to print specs, cover wrap and spine, quotes with
  Lulu's delivery estimate, checkout as the app, the seller's review before an
  order goes to the printer, and its status.
- **@yaks/process**: Starts, adopts and supervises operating-system processes,
  recording each one as a graph entity with its pid and exit code.
- **@yaks/project**: A portfolio: the projects work is filed under, the boards
  that are saved filters over it, the ventures being built, and where a project
  lands its source.
- **@yaks/provenance**: Who made an entity and who last changed it, when, and
  through what: the created and updated stamps the graph fills in on every
  write.
- **@yaks/push**: Web Push: a browser's subscription, kept on its person; a
  message pushed to it, encrypted for that browser and signed with the site's
  VAPID key; a notification as a view of a row, and the service worker that
  shows it and takes it away.
- **@yaks/ram**: Synchronous in-memory graph storage over a Map of bundles, with
  queries evaluated by @yaks/match.
- **@yaks/reach**: A graph made of graphs: a read asked of every member and
  merged into one bundle per eid, and a write split by component and routed to
  the member each word lives in.
- **@yaks/react**: Renders registry-selected views with React and binds them to
  an entity store.
- **@yaks/release**: Drafts, previews and releases of hosted apps.
- **@yaks/replay**: Session replay and heatmaps for a site's own pages: an rrweb
  recorder that masks what people type and blocks what they mark private, honors
  Do Not Track and sends its events in chunks; the chunk a door admits, kept as
  blobs beside one row per page view and one per click; and the viewer that
  plays a session and draws a page's clicks and scroll depth.
- **@yaks/rtc**: Voice between pages over Cloudflare Realtime: a page joins a
  session, publishes its microphone and hears the tracks it asks for, and a host
  answers the door that keeps the secret, the sessions and the meter.
- **@yaks/sandbox**: Containers and jails recorded separately from computers,
  with provisioning intentions and confirmed disposal in the graph.
- **@yaks/secrets**: Secrets that flow through the graph and are kept somewhere
  else: a write's value is sealed into a vault and the graph keeps a random
  handle in its place.
- **@yaks/selling**: Selling through yaks.app: seller accounts, sales, purchases
  of priced apps, giving and fundraising, quotes and refunds.
- **@yaks/serving**: Answering a request for a hosted app: which file answers,
  what is woven into its page, what a cache may keep, and the scripts its pages
  carry.
- **@yaks/session**: Represents sessions as graph transcripts, derives status
  from their entries, manages claims, and runs a transcript wherever its effects
  are worked.
- **@yaks/speech**: Speech to text, text to speech and speech to speech, each
  provider given as data: Deepgram, OpenAI, ElevenLabs, OpenRouter, Google and
  Gemini, their endpoints, models, voices and prices.
- **@yaks/spend**: Where model tokens go: each day's requests tallied by part of
  the context, session, task, model and large entry, at the price paid, beside
  each plan limit's pace, and a page that reads the tallies so looking costs
  nothing.
- **@yaks/stage**: Three.js scenes, skies, effects, instancing, orbit cameras,
  picking and positional sound over caller-supplied values.
- **@yaks/steward**: Requests for administrative acts, each a configured act and
  arguments checked against its JSON Schema, and the steward's answer.
- **@yaks/store**: An app's Store on yaks.app: the client its Worker reaches it
  with, and what a host composes to serve it: its plugins, door, query and wire,
  seeds, trash and page client.
- **@yaks/sync**: Synchronizes a client graph with a server, applies live query
  updates, and reconciles optimistic writes or reverts them when refused.
- **@yaks/task**: Task components for a graph: a status computed from marks
  instead of stored, dependency counts, and completion attribution.
- **@yaks/threads**: Threads serving a graph's roles, by their own connection or
  over a MessagePort to the graph that owns the data.
- **@yaks/timing**: Timing summaries, stored span-entity traces and trace views
  for insight into request time and rows in tracker stores.
- **@yaks/tmux**: A tmux pane as an entity: what is running in the terminal
  somebody is watching, and the target string tmux accepts.
- **@yaks/tools**: Provides a shared tool registry and schemas, executes
  recorded graph tool calls, and keeps their answers, duration, and execution
  state; parses app-declared commands and provides their HTTP route and answer
  rendering.
- **@yaks/topic**: A knowledge graph of topics: each a cover, contents and edges
  to what it holds, needs, reads and cites, found and made under one name per
  subject.
- **@yaks/trace**: Subscriber-only, bounded, value-free causal runtime activity
  for graphs and their consumers.
- **@yaks/tracker**: Groups tracked errors into bugs, reports without
  interrupting callers, and retains their occurrences.
- **@yaks/trial**: Trials as rows.
- **@yaks/ui**: UI parts with semantic variants, CSS and terminal sheet entries;
  compose kits with themes and skins, and inspect their specimens in the style
  guide.
- **@yaks/ux**: Controlled components for editing, navigation, fields and
  submissions.
- **@yaks/visits**: Who came to a site: visitors and bots, where a visit came
  from, the funnel, visit counts and telling ad networks of conversions.
- **@yaks/visualize**: Shows what a serving platform is composed of and the
  activity running through it, on /visualize and through agent tools, without
  reading stored values.
- **@yaks/voxel**: Worker-safe voxel geometry, heightfield ground and its
  mesher, a worker pool, chunk streaming, baked lamp light and charts, with
  Three.js materials and box rigs at /three.
- **@yaks/wake**: Stores one-shot and recurring schedules as graph components,
  marking due wakes as fired and advancing their next scheduled times.
- **@yaks/workerd**: Makes a Cloudflare Worker from a plugin config, and serves
  the graph API from one with WebSocket upgrades, request authentication, and
  forwarding to Durable Objects.
- **@yaks/workers-ai**: Implements the model interface over Cloudflare Workers
  AI, through the AI binding a Worker is given: chat messages out, either answer
  shape back, no key.
- **@yaks/workflow**: Steps stored as rows, run in a write, after it commits or
  when a wake fires; workflows of steps, the cases moving through them, and
  which step made each row.

## The platform

- [chat](https://yaks.app/docs/chat.md): visitor chat with a script tag, kit
  component, hook or streaming API
- [clipping](https://yaks.app/docs/clipping.md): web clipping, saving a page
  from another site
- [code](https://yaks.app/docs/code.md): backend code in worker.js, who is
  signed in, env bindings, API keys; TypeScript, npm
- [components](https://yaks.app/docs/components.md): the platform's built-in
  components, and declaring your own in vocab.json
- [copy](https://yaks.app/docs/copy.md): copy.json, translations, and on-page
  editing
- [culture](https://yaks.app/docs/culture.md): the standard for every yaks app,
  including custom builds
- [design](https://yaks.app/docs/design.md): layout, type, color, motion,
  wording and the look of a page that was made by default
- [domains](https://yaks.app/docs/domains.md): serving a space or an app at a
  custom domain, with mail (nameservers, DNS)
- [entities](https://yaks.app/docs/entities.md): one entity shared by several
  apps, and reading across apps
- [errors](https://yaks.app/docs/errors.md): error codes, error reports,
  rollback and the trash
- [files](https://yaks.app/docs/files.md): private draft previews, files,
  releases, uploads, guest album links, erasing uploads for good, photos of
  other people and children, searchable PDFs and web pages, scanned documents,
  document questions and page citations
- [forms](https://yaks.app/docs/forms.md): forms anyone can fill in, whose
  sign-ups email the person and the app's own people
- [games](https://yaks.app/docs/games.md): game components for a 3D, voxel or 2D
  game, its page graph, fullscreen play and live rooms
- [guests](https://yaks.app/docs/guests.md): letting an invited guest in without
  an account, by a link that opens and changes only their own rows (RSVPs,
  sign-up sheets, guest albums)
- [home](https://yaks.app/docs/home.md): the app at a space's root address, and
  how a space routes requests
- [kits](https://yaks.app/docs/kits.md): the interactive app starter and shared
  controls, including menus, popovers, autocomplete, dialogs and tabs
- [library](https://yaks.app/docs/library.md): a public app that answers
  questions from a library of documents
- [mail](https://yaks.app/docs/mail.md): sending and receiving email at an app's
  own address, running the app's own code when an email arrives, and who can
  read email
- [maps](https://yaks.app/docs/maps.md): a map of a place or of an app's rows
  from @yaks/maps, in the app's own colours, and place_find for where a place is
- [memory](https://yaks.app/docs/memory.md): store_memory_save and
  store_memory_recall, the person's words verbatim
- [models](https://yaks.app/docs/models.md): calling AI models by family or
  version from an app
- [notes](https://yaks.app/docs/notes.md): NOTES.md, the notes an app keeps for
  the agents that work on it
- [numbers](https://yaks.app/docs/numbers.md): a space's own phone numbers,
  bought, assigned to the space or an app, approved for texting, and released
- [photos](https://yaks.app/docs/photos.md): folder uploads, face boxes,
  portrait crops, optional face recognition, confirmation, and photo filters on
  a camera preview and stored photos
- [querying](https://yaks.app/docs/querying.md): the query filter grammar, with
  examples
- [sandbox](https://yaks.app/docs/sandbox.md): the sandbox, a private Linux
  container for running commands and keeping files
- [selling](https://yaks.app/docs/selling.md): accepting payments by card, Apple
  Pay and Google Pay through Stripe, on its checkout page or a form in your app
  (a paid plan; no PayPal or Venmo)
- [sharing](https://yaks.app/docs/sharing.md): access settings, inviting people,
  custom roles that limit a team to its own rows and files, building installable
  apps, publishing and installing
- [show](https://yaks.app/docs/show.md): the show block, which draws a task,
  decision, list or an app's rows inside an Operator's reply
- [speed](https://yaks.app/docs/speed.md): loading a page in one round trip, and
  measuring a slow page
- [stats](https://yaks.app/docs/stats.md): page view counts for an app, by page,
  referrer, first arrival and country, people apart from bots, and how a
  customer first came
- [steps](https://yaks.app/docs/steps.md): workflow steps your own agent does,
  such as Claude Code on your own subscription
- [storage](https://yaks.app/docs/storage.md): sync, durable, pace and save for
  multiplayer state
- [store](https://yaks.app/docs/store.md): live data and collaboration with the
  app's store client, and signing people in, an app's own customers included
- [texts](https://yaks.app/docs/texts.md): texting an app's customers a code or
  a reminder, from yaks.app's shared numbers or its own, with their consent
- [tools](https://yaks.app/docs/tools.md): commands an app declares for an agent
  to call
- [voice](https://yaks.app/docs/voice.md): voice calls between the people in an
  app, over WebRTC
- [wakes](https://yaks.app/docs/wakes.md): scheduling with a wake row,
  recurrence, cron lines, and rules that run on firing
