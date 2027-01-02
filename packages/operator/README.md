# @yaks/operator

A space's Operator, the agent that answers its people: how a person's words
reach it and answers return over each channel, whose authority an action
carries, its tools, settings and the chat beside an app. A host lends the
stores, channels and platform capabilities; the package supplies the Operator's
graph, tools, views and browser code.

## Approvals

`operator-approval-policy` checks whether a tool call needs approval.
`operator-app-connections` finds the app and connections such a call names.
`operator-approval-ask` records the request and routes it to the people who may
answer it. `operator-approval-answer` checks and applies an answer, so links,
cards, Updates and chat controls share the same checks. The host lends the tool
catalog, signing secret, chat accounts and access to the space store.

## The Operator's object

A space's Operator runs in one Durable Object. `operator-object` is its spec
(`spaceObject`): `@yaks/durable-object`'s one class, composed from the space's
config, given what a deploy lends (`SpaceHost`). Its decisions live here too:
`operator-seat` admits a request by the kernel's word or the person's seat,
`operator-incarnation` says when owed work starts and whether an alarm rings,
`operator-reset` empties and restores the object, `operator-named` names the
work it runs, `operator-slice` says when it stops starting runs,
`operator-kernel-door` answers what the kernel alone asks of its store,
`operator-person-door` what a person asks of it by their seat,
`operator-object-door` every request the object is sent, and `operator-old-door`
takes a line posted to `/api/build`.

## A person's pages

`person-rows` reads what a signed-in person's pages draw: the sidebar's spaces
and apps, their account, friends and invites, who is in a space they own, its
visits and suggestions. `personReads` takes what a host lends (payments,
analytics, domains, connections) and answers each line for the page's first
paint and for the directory's live reads alike.

`page-graph-door` is the server of a tab's page graph: `pageDoors` answers its
queries and writes and hands its socket to the object that holds it.
`page-graph-socket` is that object's half, and `page-graph-reads` the reads both
share, with everything a host lends them (`PageHost`).

`reached-writes` does what a person changes about how they are told things: the
way they chose, a browser allowed to notify them, a number they agree to texts
at. `reachedApplyOf` takes the host's phone proof and rows.

`desk-pages` draws the dashboard's pages, a space's and the person's own, each
from the package that owns it, in the frame every signed-in page stands in.
`deskPages` takes the path of the host's page on connecting an agent.

`manage-reads` starts the reads a dashboard page will need, so they travel in
one trip, and gathers what its side holds. `manageReads` takes what a host
lends.

`manage-door` answers `/manage`, `/updates` and each space's own pages: it finds
who asks and what they may open, draws the page, and does what its forms ask.
`manageDoor` takes everything a host lends it, `ManageHost` in `manage-host`.

## Support threads

`support-reply` carries the platform's answer in a support thread to whoever
filed it, and a visitor's words to an app's owners. `support-title` titles a new
thread and sends its letter, and `support-door` is where the platform's owner
reads threads and answers. The threads are @yaks/feedback's.

`feedback-door` is where a person writes to support and reads the answer: the
feedback tool, feedback sent from a page and its screenshot, and a thread's own
page. `feedbackDoor` takes the host's store, sign-in and tracker reads.

## Search

`search-door` answers the search box: the public pages, the gallery's listings
and, for someone signed in, what their own pages reach. `searchDoor` takes the
host's sign-in, stores, guide and listings.

## The Operator store

The `@yaks/operator` facets supply the store's vocabulary and graph rules;
`tools` runs the Operator and screen tools, `named` in `vocab`, over the reach a
host lends.

- `vocab`, `operator-owner`, `graph`: the Operator store's own words
  (`operatorDoc`), with the `owner{person}` a person's reads are screened by;
  whose each entity is by the components that name its person (`OWNED`, `ON`,
  `MADE`, `owners`, `owner`, `reckon`, and `OWNERS`, where a store says every
  owner is written); and the `@yaks/operator/graph` facet, the rule (`owning`)
  that keeps each owner in the commit that changes what it is read from, and the
  scope (`sighted`) that shows a person only what is theirs or shared, on
  @yaks/api's queries, sockets and write answers alike
- `operator-root`, `operator-access`, `oracle-move`: where a person's
  conversation with a space's Operator is (`rootOf`, `rootAt`) and the space a
  store is for (`spaceOf`, `spacedAt`); whose an Operator's session, request or
  wake is and what a person may read and write of it (`ownerOf`, `owns`,
  `seenBy`, `mayWrite`, `conversant` for @yaks/session's conversation tools);
  and the passes that quarantine legacy oracle projections and restore their
  projects (`oracleBackfill`, `projectRepair`)
- `operator-item-move`: the pass that gives a letter or chat message an
  Operator's door kept but could not take in to the person who wrote it
  (`itemBackfill`), or to nobody where its writer is unknown
- `operator-model`: the model an Operator answers with, as data:
  `@yaks/model/app-models`'s `namedBy` reads the `using{provider, model}` a
  persona names (the directory's `BASE`, or a space's own), `listingOf` what a
  model's own row says of it as a provider lists a model (its `price`, window
  and longest reply), and `operator-model`'s `choosing` the rows that make a
  model, whole with its price, the one `BASE` names
- `operator-store`, `operator-view`, `operator-files`, `operator-metadata`,
  `operator-remove`, `channel-move`, `phone-move`, `operator-updates`: the
  Operator's store as a graph whatever keeps its rows (`operatorGraph`, bound to
  what a host lends it, `OperatorStore`); the frames its page is sent as a
  conversation moves (`frame`, `helperFrame`, `talk`); the files a conversation
  was sent and where a space keeps them (`drawnFiles`, `attachmentKey`); a
  turn's checkpoints and spend for an administrator (`metadata`, `spent`);
  removing what a person asks (`remove`); and the passes that move each line's
  channel, what it keeps of phones, and the lines of its calls, to one shape
  (`channeled`, `phoneBackfill`, `callBackfill`); a person's Updates read and
  answered in the store (`updatesOf`, `updating`, `notification`)
- `operator-durable`, `operator-owing`, `operator-drain`: the store in its
  object's own SQLite. `operatorStores` takes a host's config, loader and
  embedder and answers its words, its plans and `open`, which fits the file once
  a schema and drains its vectors; `owing` stands in for the Operator's effects
  until its code is made; and `drain` works what the store owes, a slice an
  alarm
- `operator-event`: what happened in a space, told to its Operator as input,
  never an Update (`happened`): a line that waits in the conversation of whoever
  it concerns, or, where it may need them (`needs`), a turn that decides whether
  they hear of it
- `operator-config`, `operator-plan`, `operator-in-memory`: the store's config,
  taking the plugins only its host can compose (`operatorConfig`); the plan
  composed from it with a host's loader (`planFor`, `wordsFor`), and as it
  composes over memory (`inMemory`); and stores made over rows in memory with a
  scripted model (`operatorMemories`, `operatorModel`)
- `testing`: `operatorMemory`, the Operator's own plan over memory, with its
  words (`operatorVocab`) and number series (`NUMBERS`), for a test that needs
  the graph and nothing a host lends
- `effects`: `decision_ask`, an app's decision asked in its person's Updates and
  closed once answered (`app-decision-ask`), where the host lends the way there
  (`updates`)

## Pages and tools

Each name below is an export of `@yaks/operator`.

- Operator chat: `operator-talk`, `operator-talk-browser`, `operator-chat`,
  `operator-corner`, `operator-conversation`, `operator-conversation-browser`,
  `operator-conversation-picture`, `operator-opening-browser`, `operator-box`,
  `operator-box-browser`, `operator-box-lift`, `operator-draw`,
  `operator-render`, `operator-rows`, `operator-aside`,
  `operator-aside-browser`, `operator-lists`, `lists-reader` (reads them from a
  person's servers), `operator-lists-view`, `operator-lists-browser`,
  `operator-early-draft`, `operator-drafts`, `operator-drafts-browser`,
  `operator-message`, `operator-panel`, `operator-panel-view`,
  `operator-panel-browser`, `operator-voice`, `operator-voice-view`,
  `operator-speakers`, `operator-timing`, `operator-timing-view`,
  `operator-timing-browser`, `operator-activity`, `operator-activity-view`,
  `operator-reply-view`, `operator-approval-card`, `operator-copy-browser`,
  `entry-actions`, `entry-actions-browser`.
- What an app's store owes outside itself: `app-relay` (`appRelay`), the effects
  a host runs over that store's door for the workers that claim them, with the
  models, keys and uploads the host lends.
- The chat's page: `chat-page` (a conversation as a page, over the reads its
  host lends), `panel-page` (a conversation in a panel of its own),
  `updates-pages` (a person's Updates, in one space or all of them),
  `dashboard-page`, `settings-page`, `tasks-page`, `matches-page`,
  `version-page` (a version of an app), `talk-page` (the frame every Operator
  page stands in, and what a phone installs), `talk-side` (its side),
  `talk-beside` (the lists beside a conversation), `operator-ways` (the card of
  ways to reach the Operator) and `chat-script` (what the page runs).
  `page-assets` lists the files it loads, and `page-words` the words its graph
  holds.
- What a conversation is doing now and its helpers' rows are @yaks/session's
  (`@yaks/session/now`, `@yaks/session/ui`), as is the page of a session that is
  no Operator's (`@yaks/session/page`). `operator-aside` is the pane that holds
  them here.
- What the page asks: `page-requests` (words sent, files, settings and
  attachments), `chat-files` (a sent form's files kept as they stream, and a
  kept one shown), `store-answer` (its store's doors and sockets) and
  `conversation-read` (the conversation it opens on), each over its host.
- A panel's way in: `panel-door` (the ticket an app's panel or the extension's
  side panel bears, and the page, store and requests it opens, over the host's
  directory, sessions and pages).
- A TV paired by a code: `screen-pair` (the code and its row), `screen-door`
  (the TV's doors and the phone's, over the host's directory, sign-in and
  preview links), `screen-view` (their pages).
- Calls: `operator-call-doors` (a ring on the host's number, and the stream its
  provider opens with a sealed ticket), `operator-calls` (the call itself, by
  phone, browser or voice room), `operator-call-words` (its ticket, greeting,
  instructions and tools), `operator-call-opening` (who is calling, and the
  first words thought of while the phone rings), `operator-carried` (calls on a
  speech provider's own line), `operator-voice-rooms` (`voice_join` and
  `voice_notes`), and `operator-calls-host` (what a host lends them).
- `operator-role`: the role a number or address has, an ordinary doc the space's
  persona reads, titled for its door, such as “Your role on calls to (866)
  812-0002”. A turn is told the door it came through, and a call to the number
  is opened and held with the role in mind.
- `operator-voices`: the tools that list, speak in, design and clone ElevenLabs
  voices, over the speech account and files a host lends (`VoicesHost`).
- Operator tools and turns: `operator-api-page`, `operator-door`,
  `operator-browser`, `operator-pages`, `operator-lend-browser`,
  `operator-page-image`, `operator-go`, `operator-go-tool`, `operator-go-step`,
  `operator-go-browser`, `operator-images`, `operator-picture`,
  `operator-record`, `operator-recall`, `operator-selection`, `operator-reach`,
  `operator-beyond`, `operator-own`, `operator-docs`, `operator-notes`,
  `operator-words`, `operator-source`, `operator-start`, `operator-brief`,
  `operator-handoff`, `operator-maker`, `operator-memory`, `operator-replies`,
  `operator-safety`, `operator-odd`, `operator-route`, `operator-rooms`,
  `operator-room-reads` (a chat room read back by its bot),
  `operator-room-leads` (what leads up to words said there),
  `operator-room-tools` (`chat_read`, `chat_send`, `chat_room_set`),
  `operator-room-api`, `operator-room-lines`, `operator-integrations`
  (`api_call`), `operator-escalate`, `operator-sent`, `operator-settle`,
  `operator-wait`, `operator-watches`, `operator-given`, `operator-tasks`,
  `operator-work`, `operator-holding`, `operator-outdated`,
  `operator-update-title`, `operator-heard-wakes`, `operator-machine`,
  `operator-machine-helper`, `operator-answering`, `operator-listening`,
  `operator-models`, `operator-offering`, `operator-reads`, `operator-telling`,
  `operator-receive`, `operator-letters` (where a letter that arrived goes),
  `operator-texts` (what the Operator texts its person), `operator-text-words`,
  `operator-text-arrivals` (where a text that arrived goes), `operator-line`
  (texts from a person's own number), `operator-signup` (signing up by text, and
  where a text to a space's number goes), `operator-contacts` (`contact_add`),
  `operator-whole` (the page of a text cut to fit), `operator-hearing` (words
  given to a conversation by the door they came to), `operator-take-in` (words
  saved at their door, taken in later), `operator-framings` (what the Operator
  is told before words, by channel), `operator-writers` (who wrote them and what
  proves it), `operator-channel-answers` (how an answer goes back on each
  channel), `operator-channels` (the effects that run these),
  `operator-channels-host` (what a host lends them), `operator-mail`
  (`mail_send` and the letters a space's Operator writes), `operator-kept`
  (files kept for a conversation, and the words read from them),
  `operator-attachment-tool` (`operator_attachment`),
  `operator-attachment-reads` (a kept file read by whoever it is theirs),
  `operator-graph-tools` (the connector's graph tools, with `space`, `app` and
  `self`), `operator-trust`, `operator-acting`, `operator-chat-fork`,
  `operator-chat-move`, `operator-helpers`, `operator-skills`,
  `operator-skill-copy`, `operator-decisions`, `operator-alerts`,
  `operator-alerting` (how an alert is sent, and taken away once read),
  `updates-desk` (what Updates are read from and answered in), `app-following`
  (a caller's tool calls followed as work on an app), `operator-push`,
  `operator-schedule-move`, `operator-escalation-move`, `attachment-move`, and
  `operator-upkeep`, which runs every such pass and the task review from the
  store's alarm, in order (`upkeep`), and those a reader needs as the store
  opens (`opening`). The shared build queue is `@yaks/platform/build-queue`.

## Operator screen tools

A message from the Operator's chat or its panel beside an app carries up to 240
characters of [screen headings](../ux/README.md#screen-descriptions). The
Operator can call `screen_read` for the current structure and displayed data or
pass `ref` to read one section. `screen_screenshot` asks that page to draw the
viewport using the [feedback camera](../feedback/README.md). `screen_highlight`
takes the same `ref` and an optional `note`. It scrolls to the target and
returns a link such as `/checks/operator#highlight=watching`. A link carrying a
private ticket stays on the page.

The chat opens its socket to the Operator's store on the first send or call. The
app panel uses its existing socket and forwards calls to its parent. The socket
answers for one screen and one signed-in person. If that screen closes, the call
fails without switching to another tab.

`@yaks/operator/operator-browser` declares the three tools (`screenTools`), and
`browsers` sends a call down the socket of the page that sent the message. Here
that page is a stand-in that answers as soon as it is asked:

```ts
import {
  browsers,
  screenTools,
  type Socket,
} from '@yaks/operator/operator-browser'
import { answer, callOf } from '@yaks/extension/wire'
import { equal } from '@yaks/testing'

equal(screenTools.map((t) => t.name), [
  'screen_read',
  'screen_screenshot',
  'screen_highlight',
])

let page: Socket = {
  send: (data) => {
    let { id, tool } = callOf(data)!
    lent.heard(page, answer({ id, text: `${tool}: Recipes` }))
  },
}
let lent = browsers(
  () => [page],
  () => ({ person: 'p1', space: 's1', screen: 'tab-1' }),
  () => Promise.resolve(true),
)
let said = await lent.ask('p1', 'screen_read', {}, 'tab-1')
equal(said.text, 'screen_read: Recipes')
```

## Operator chat

`OperatorChat` (`./operator-chat`) is the React component an app embeds for a
visitor's conversation with the space's Operator. Rendered without a browser, it
is the loading card:

```ts
import { OperatorChat } from '@yaks/operator/operator-chat'
import { ok } from '@yaks/testing'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

let html = renderToStaticMarkup(createElement(OperatorChat, {}))
ok(html.includes('Loading conversation'))
```

A member's chat page watches the line `operatorTalk` makes (`./operator-talk`),
and the Operator offers places to go on its reply (`./operator-go`):

```ts
import { operatorTalk, talkAsked } from '@yaks/operator/operator-talk'
import { destination, goPath } from '@yaks/operator/operator-go'
import { equal } from '@yaks/testing'

let line = operatorTalk('s1', 't1')
equal(talkAsked(line), { space: 's1', task: 't1' })

let billing = destination({ kind: 'manage', tab: 'billing' })!
equal(goPath(billing, 'ada'), '/manage/ada/billing')
equal(destination({ kind: 'manage', tab: 'nowhere' }), undefined)
```

`chatPages(host)` (`./chat-page`) draws the page itself, whole or its frame
first. The host reads three things for it (`ChatHost`): the conversation, the
lists the person's own servers offer, and whether the person is new and how they
are alerted.

`updatesPages`, `dashboardPages`, `matchesPages` and `versionPages` draw the
pages beside it the same way, each over the reads its own host type names
(`UpdatesHost`, `DashboardHost`, `MatchesHost`, `VersionHost`).

A host of a person's own (`yak serve`) lists `@yaks/operator/page` in its
config, and adds it to `facets.routes` where the config names those. It lists no
`@yaks/operator`: that package's graph rules are for a store many people read,
and hide every row from a caller who names no person. The page answers at
`/box/operator`, with the doors it asks and the files it loads, to the config's
`person` alone. `with: { slug, title, operator, persona }` names it and the
persona its conversation wears.

`box-conversation` is that conversation: one session on the host, filed in the
project its persona is at home in. The page keeps the person's words as an
arrival, the `operator_arrive` effect gives them to the session, and the host's
own harness (`@yaks/harness`) answers, with its tools, helpers and schedules.
The same session opens in `yak session tui`. The page hears each step from the
host's commits, whichever process made them.

`box-lists` lends `lists-reader` that host's own `mcp_server` rows, called with
the sign-ins `yak auth` made. A server offers the page a list by an `mcp_list`
row ([@yaks/mcp-client](../mcp-client/README.md#graph-server-definitions)).

Beside it the page draws the person's Updates (`/box/updates`) and the graph's
tasks by project (`/box/tasks`). It names the pages it has in `Host.pages`
(`@yaks/platform/host`), and a link to any other, such as the Dashboard or a
Manage page, is not drawn. `box-approvals` carries out an act the person
approves, on its card or in Updates, through the host's own tool runner, and
tells the conversation what came of it.

## App Operator API

`app-operator` handles app requests to `/api/operator/`: visitor chat, page
messages, record conversations and notices from an app's worker. The host
provides store access, the caller directory, attachment storage and model
selection. `app-decisions` delivers workflow decisions and their answers between
an app store and its space's Operator store. `app-feedback` asks an accounted
model for a first reply using only the visitor's feedback thread.

## Reading an app being made

`@yaks/operator/canvas-read` reads what the app beside a conversation is made
of: `canvasReads(host)` answers its data, pages, steps and drafts once, or live
as they change.
