# @yaks/topic

A knowledge graph of topics: subjects, each with a short cover and what is
understood about it, holding one another and everything known about them. The
package declares the vocabulary and provides the tools that find and make
topics, the plugin that links a topic named in prose, the markdown a session
opened on a topic starts from, a topic's share of a plan's week, and the views
that browse them.

## Terms

An [entity](../graph/README.md#data-model), a component and a bundle are
@yaks/graph's; an [edge](../edge/README.md) is @yaks/edge's.

- A **topic** is a subject, such as "data model" or "testing": an entity
  carrying `topic{name}`. Any entity may carry it, so a project is its own
  topic. A topic belongs to whatever contains it: one about a project sits under
  the project, and one about the world under none. Together they form a tree,
  and every claim in it leads back to who said it.
- A topic's **name** is its title in lowercase with single spaces. No two topics
  share one, so a name said twice is one topic. It is not the topic's identity:
  the eid is the entity's own.
- The **cover** is its `doc{title, body}` ([@yaks/doc](../doc)): the title and a
  line or two saying what belongs under it, which is what a reader sees in a
  list and decides by.
- The **contents** are its `content{body}` ([@yaks/tools](../tools)): what is
  understood about the subject, written as one document.
- A topic **holds** what it has a `contains` edge to: a subtopic, or any other
  entity, such as a memory or a package.

Its edges are these relations:

| Relation              | Package                   | Means                                                    |
| --------------------- | ------------------------- | -------------------------------------------------------- |
| `contains`            | [@yaks/task](../task)     | what it holds                                            |
| `requires`            | [@yaks/task](../task)     | a topic to understand first                              |
| `reads`, `references` | [@yaks/kernel](../kernel) | related things, listed but not held                      |
| `cites{hash}`         | [@yaks/kernel](../kernel) | its sources: verbatim words, sessions, entries, memories |
| `is_a`                | this package              | what it is: Locust Grove `is_a` Organization             |

`is_a` runs from a topic to a category, and a category is a topic like any other
(Organization, Church, Customer). It is only a link to follow and query,
`.is_a->Q-12` or `.is_a.edge.to=…`: nothing is inherited, and neither end must
carry anything.

## Install

```sh
deno add jsr:@yaks/topic
```

## A complete example

This makes two topics, puts one under the other, finds one, and reads the
markdown a session opened on it starts from. `runs()` of `@yaks/topic/tools` is
the implementation behind each [tool](#the-tools); a server calls it for you.

```ts
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { taskDoc } from '@yaks/task/vocab'
import { sessionDoc } from '@yaks/session/vocab'
import { topicDoc } from '@yaks/topic/vocab'
import { runs } from '@yaks/topic/tools'
import { equal } from '@yaks/testing'

let vocab = loadVocab(
  [edgeDoc, docDoc, taskDoc, sessionDoc, topicDoc],
  [edgeKeywords],
)
let g = graph({ storage: ram(vocab), vocab, plugins: [edges(vocab)] })
let tools = runs()
let call = async (name: string, args: Record<string, unknown>) =>
  await tools[name]!(
    { entity: { eid: 'c1' }, call: { args } },
    g,
  ) as Bundle[]
let make = async (name: string, body: string) =>
  (await g.apply(await call('topic_new', { name, body })))[0].entity.eid

let data = await make('Data model', 'How data is shaped.')
let ids = await make('Naming', 'What names a thing.')
await g.apply(await call('topic_add', { topic: data, ids: [ids] }))

let [found] = await call('topic_find', { said: 'data models' })
equal(found.topic, { name: 'data model' })

let [read] = await call('topic_read', { topic: data })
let said = (read.content as { body: string }).body
equal(said.includes('How data is shaped.'), true)
equal(said.includes('Naming'), true)

// A second topic on one subject is refused.
let refused = await make('data', 'Records.').catch((e) => e.message)
equal(refused.startsWith('data names the subject of'), true)
```

## Names and words

`named` folds a title to a name. `overlaps` says whether a new name names a held
topic's subject by their words, which `topic_new` refuses. A topic of one word
is a broad subject, so a longer name with that word in it is a new topic:
"recipe ideas" stands beside "recipes". A topic is **found** by what somebody
says (`fits`): each word said starts one of the topic's words (its name's,
title's and cover's, which `about` joins), as it is typed, or shares its stem
with one, so "data modeling" finds data model and "tests" finds testing.
`found({ near })` is the query that reads every topic, ranked by meaning to
`near` or else in order of name.

```ts
import { about, fits, found, named, overlaps } from '@yaks/topic'
import { equal } from '@yaks/testing'

equal(named('  Data   Model '), 'data model')
equal(overlaps('economic market design', 'market design'), true)
equal(overlaps('recipe ideas', 'recipes'), false)
equal(overlaps('ui design', 'cover design'), false)
equal(fits('Data Modeling', 'data model'), true)
equal(
  about({
    entity: { eid: 'q' },
    topic: { name: 'ids' },
    doc: { title: 'Ids' },
  }),
  'ids Ids',
)
equal(`${found({ near: 'T-9' })}`.startsWith('.near=T-9&.topic'), true)
```

## Naming a topic in prose

Prose names a topic the way a wiki does: `[[Locust Grove]]` in any text the
vocabulary declares `prose` (a task's, comment's, memory's or mail's body). On
the way in (`mentioned`, ./graph.ts, in the `normalize` phase) each one is
swapped for a link to the topic of that name, `[Locust Grove](<eid>)`, the form
a link written to an id is stored in, and a `references` edge from the text's
entity to the topic records it. The name is matched as `topic{name}` folds it,
so any case finds the topic. A name no topic has yet makes a small one, titled
as written. Code keeps its brackets literal. The grammar is @yaks/markdown's
(`topicNames`, `linked`), and a reader sees the link drawn with the topic's id,
`[Locust Grove](Q-12)`.

`plugins({ vocab })` of `@yaks/topic/graph` is that plugin. It also folds every
`topic.name` a write carries, so a name typed in any case or spacing, through
any door, is the one topic's:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { kernelDoc, kernelKeywords } from '@yaks/kernel/vocab'
import { sessionDoc } from '@yaks/session/vocab'
import { topicDoc } from '@yaks/topic/vocab'
import { plugins } from '@yaks/topic/graph'
import { equal } from '@yaks/testing'

let vocab = loadVocab(
  [edgeDoc, kernelDoc, docDoc, sessionDoc, topicDoc],
  [edgeKeywords, kernelKeywords],
)
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [edges(vocab), ...plugins({ vocab })],
})

await g.apply([
  { entity: { eid: 'n1' }, doc: { body: 'Visit [[Locust  Grove]].' } },
])
let [grove] = await g.read('.topic')
equal(grove.topic, { name: 'locust grove' })
let [note] = await g.get(['n1'])
equal(
  note.doc,
  { body: `Visit [Locust  Grove](${grove.entity.eid}).` },
)
equal((await g.read('.references&?edge')).length, 1)
```

Beliefs ([@yaks/memory](../memory)) are about topics (`belief{scope, about}`): a
memory marks what was said, a belief concludes something from memories and cites
them, and a topic's contents are written from its beliefs and cite them. So a
reader goes cover, contents, sources, and down the tree.

## A topic as a session's context

A [session](../session) can be **opened on a topic**: this package adds `topic`
to the session's `session` component, the topic it was opened on, beside the
[persona](../persona) it wears. Such a session wears one persona, the **oracle**
(`ORACLE`, a persona at an eid every graph derives alike), unless whoever opened
it named another, and each of its asks is told the topic's tree as it reads
then, compiled into one markdown document after the persona's text
(@yaks/harness `wear`). No persona is made or kept per topic: the topic tree is
the one tree to maintain, and the oracle is what every topic session hears.

The **topic tree** is what that markdown holds (`gather` reads it, `compile`
writes it):

- where it sits: each topic containing it, up to the roots, by its cover;
- the topic: its cover, its contents, and the `$was` token of its contents, so a
  session rewrites them without reading them again;
- what it holds, in full, in edge order, as a persona includes what it contains.
  A body over `CUT` characters is cut at a paragraph and names its id for the
  rest, and past `BUDGET` characters in all, the rest are listed;
- below it: its subtopics as an outline, each with its cover and the titles of
  what it holds, `LEVELS` deep;
- what to understand first, what is related and its sources, a line each.

`compile` is pure, so a tree read elsewhere compiles the same way:

```ts
import { compile, cut } from '@yaks/topic'
import { topicDoc } from '@yaks/topic/vocab'
import { sessionDoc } from '@yaks/session/vocab'
import { docDoc } from '@yaks/doc/vocab'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, sessionDoc, topicDoc])
let said = compile(vocab)({
  topic: {
    entity: { eid: 'q1' },
    topic: { name: 'data model' },
    doc: { title: 'Data model', body: 'How data is shaped.' },
  },
  holds: [{ entity: { eid: 'm1' }, doc: { title: 'Ids', body: 'An eid.' } }],
  path: [],
  below: [],
  needs: [],
  related: [],
  sources: [],
})
equal(said.split('\n\n---\n\n').slice(0, 2), [
  '# #q1 Data model\n\nHow data is shaped.\n\n## Contents\n\nNo text is written here yet. What this topic holds follows.',
  '# #m1 Ids\n\nAn eid.\n',
])
equal(cut('one two\n\nthree four', 12), { text: 'one two', left: 12 })
```

Over a graph, `await gather(g)('Q-9')` reads the tree, or `undefined` where the
id names no topic.

Doors that open one: `yak session new --topic Q-9 "…"` and `session_new` with
`topic` ([@yaks/harness](../harness)); in a browser, the Ask part of a topic's
page; and `yak topic read Q-9` prints what such a session is given.

## The tools

`vocab.json` declares four tools, which `runs()` of `@yaks/topic/tools`
implements. Each is a `yak` command and an MCP tool at `/mcp`:

```sh
yak topic find model
yak topic find --near '#c625160bfa'
yak topic new testing --body 'what a test checks, and how fast a suite runs'
yak topic add Q-9 M-14942 M-59035
yak topic add 'Task Graph' D-391
yak topic add Q-9 M-59035 --drop
yak topic read Q-9
```

`topic read` answers the topic tree compiled from one topic, the context a
session opened on it starts from.

`topic find` answers topics whole: those `said` finds (`fits`), ranked by
meaning to `near` where the server has embeddings, or else in order of name.

`topic new` makes a topic from a name and a cover. One name is one topic, so it
refuses a name that is taken, or whose words hold another topic's or are held by
them ("economic market design" beside "market design"), and says which topic to
use. Whoever makes a topic finds first, so a subject already named is reused,
and the name's unique index refuses the second of two writers that found nothing
at once. Neither the name nor the cover says a project: what a topic belongs to
is whatever contains it, so one about a project goes under the project with
`topic add`.

`topic add` puts entities under a topic, a `contains` edge from the topic to
each, where whoever reads the topic finds them: a memory, a design, a skill, a
package, somebody's words, a subtopic. Adding one already there changes nothing,
and `--drop` takes them out. It refuses a topic that is not one, and a topic
holding itself. A project is its own topic, so a project's id or name places
things under it.

## The views

`@yaks/topic/views` draws the topics wherever the browsing app
([@yaks/browse](../browse)) does, in a browser and a terminal alike, as a
library's catalogue: the shelves on one side, the topic opened on the other.

The **shelves** are every topic as a tree: the topics no topic contains at the
top, each over the topics it contains, each level by title. Over them a field
finds a topic by what is typed, narrowing the shelves to the topics it finds
under the topics holding them; Enter opens the first, and Escape clears it. What
is typed there is the person's draft, through the UX host's `drafts` (@yaks/ux).

`shelves(topics, edges)` builds that tree from the topics and the `contains`
edges among them, and `within(shelves, said)` narrows it to what was said. Both
are pure:

```ts
import { shelves, within } from '@yaks/topic'
import { equal } from '@yaks/testing'

let topic = (eid: string) => ({ entity: { eid }, doc: { title: eid } })
let all = shelves([topic('git'), topic('data'), topic('ids')], [
  { entity: { eid: 'e1' }, edge: { from: 'data', to: 'ids' }, contains: {} },
])
equal(all.map((s) => s.topic.entity.eid), ['data', 'git'])
equal(all[0].under.map((s) => s.topic.entity.eid), ['ids'])
equal(within(all, 'git').map((s) => s.topic.entity.eid), ['git'])
```

The sidebar offers them as **Topics** (`places`), at `/topics`: every topic with
its cover (`Topics.Page`). A topic opens on its page, the `Topic` tab, beside
the shelves, titles only, the topic lit and the shelves holding it open;
stacked, as on a phone, the page comes first. The page alone is its
`Inspect.Page`, and a card's face (`Card.Topic`):

- the head: its title and what contains it, each named from the answer that
  brought it;
- the cover's words; then a line to ask about it, where the host draws a
  conversation (`Conversation`; browse's chat), whose first message opens a
  session on the topic wearing the oracle; then the contents, as markdown;
- what it contains, what to understand first, what is related and its sources,
  each in edge order, an ordered list edited in place (@yaks/inspect's `Held`):
  a row dragged between two others is put there, and opens where it stands on
  its title and body;
- the beliefs about it, newest first, and the archived ones on a press, muted;
- the comments on it, with a line to write one, where the host draws a thread
  (`Comments`; @yaks/kernel's in browse), each stamped as its writer's;
- then the facts, links and history any page has.

Whatever it holds or cites is drawn by that entity's own renderer, asked for as
`Topic.List.Tile`: a subtopic as its cover, a belief as what it states
(@yaks/memory), anything else as it reads in any list.

The `Tree` tab draws what a topic contains all the way down, each subtopic's
holdings nested under it. It walks only into topics, draws a topic met again on
its own path without walking it, and links to the rest past `DEPTH` levels.

## A topic's share of the week

A topic can be given a **share**: `attended{share}`, the part, 0 to 1, of each
plan's week (@yaks/model's `rate_limit`) that work for it may use. Work for a
topic is the session opened on it and every session that one started. Any topic
can have one, a project as much as a subject.

A subtopic's share is part of its parent's, so what a topic keeps is its share
less the shares of the nearest topics below it that have one. Work for a topic
with no share is charged to the nearest topic above it that has one, and work
with none above it was never allotted. Only the share is stored. What a topic
keeps, and how much of it is used, are read each time: `yak spend show` prints a
line for each topic with a share ([@yaks/spend](../spend)).

A share refuses nothing. A session reads it beside how much of the week is gone
and paces itself.

`kept`, `holder` (the topic a topic's work is charged to) and `above` are pure;
`shares(g)` reads a graph's shares and how its topics nest.

```ts
import { above, holder, kept } from '@yaks/topic/share'
import { equal } from '@yaks/testing'

let shares = {
  share: new Map([['pilots', 0.5], ['grove', 0.25]]),
  up: new Map([['grove', ['pilots']], ['site', ['grove']]]),
}
equal(kept(shares).get('pilots'), 0.25)
equal([holder(shares, 'site'), above(shares, 'grove')], ['grove', 'pilots'])
```

## Exports

| Import              | What it exports                                                                                                                                                                                          |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/topic`       | `named`, `overlaps`, `fits`, `about`, `found`, `shelves`, `within`, `gather`, `compile`, `cut`, `ORACLE`, `topicDoc`, and `TOPIC`, `HOLDS`, `FIND`, `TOPICS`, `CUT`, `BUDGET`, `LEVELS`, `LINES`, `GIST` |
| `@yaks/topic/vocab` | `topicDoc`, `docs` and `description`, for schema loaders                                                                                                                                                 |
| `@yaks/topic/graph` | `plugins()`, the [`[[Name]]` and name-folding plugin](#naming-a-topic-in-prose)                                                                                                                          |
| `@yaks/topic/tools` | `runs()`, [the tools](#the-tools)                                                                                                                                                                        |
| `@yaks/topic/share` | `shares`, `above`, `holder`, `kept`, and `SHARE`, the component's name                                                                                                                                   |
| `@yaks/topic/views` | `inspectViews()`, `tabs`, `places` and `icons`, [the views](#the-views)                                                                                                                                  |

## Limits

The vocabulary and the pure functions use no platform API, so they run in a
browser, on Deno and on Node. The tools need a configured graph, and `near` a
vector index ([@yaks/embedding](../embedding)). The views are Preact components
a host mounts through [@yaks/inspect](../inspect). Beliefs about a topic are
[@yaks/memory](../memory)'s, and how much of a share is used is
[@yaks/spend](../spend)'s.

## License

Apache-2.0
