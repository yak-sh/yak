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
