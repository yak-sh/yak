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
