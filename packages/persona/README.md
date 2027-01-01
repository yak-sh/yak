# @yaks/persona

Who is acting and with what instructions: the people a graph knows, the personas
an agent runs with, the skills it loads on demand, and a persona rendered as one
Markdown document. The package writes each project's personas and skills into
its checkout; it opens no database and starts no agent.

```sh
deno add jsr:@yaks/persona
```

## Terms

[Entity, component, bundle](../graph/README.md#data-model) are @yaks/graph's, an
[edge](../edge) is @yaks/edge's and a [host](../host) is @yaks/host's.

- A **person** is a human being the graph knows (`person{}`), addressable by
  name.
- A **persona** is a set of instructions an agent runs with
  (`persona{home, base}`). The `doc` body on the same entity is the instruction
  text, **home** is the project it works for, and **base** is the persona it is
  worn on. The component declares `governed`, so [@yaks/project](../project)'s
  check reports a persona no project can reach.
- A **skill** is a set of instructions an agent loads on demand
  (`skill{invoke, arguments, paths, fork, options}`,
  [Repository skills](#repository-skills)).
- To **wear** a persona is to read it and every document it is built from; what
  comes back is **worn** (`wear`, `Worn`).
- Its **voice** is the Markdown a worn persona renders as (`voice`).
- A project's **common persona** is the one the project contains, which every
  agent there hears; its other personas are **specialists**.

A person is not a persona: keeping them apart lets provenance fields such as
`created.by` name the actual author. A persona is that author for what its
agents write, so its `doc.title` is its name as an actor: short, and read after
"by" ("by Shep", "by Task Graph agent"), never a description. What a session
wearing a persona is about is the session's, not the persona's: a session opened
on a [topic](../topic) names it as `session.topic` and wears one persona, the
oracle, whatever the topic.

## Rendering a persona

A persona links to the documents it is built from: a `contains` edge
([@yaks/task](../task)'s) for each included in full, a `reads` edge
([@yaks/kernel](../kernel)'s) for each named only by id and title. Those
documents and the persona's own body render as one Markdown document, which is
what an agent is given at the top of its context.

```ts
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel'
import { offer, personaDoc, voice, wear } from '@yaks/persona'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { equal, ok } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab(
  [docDoc, edgeDoc, kernelDoc, taskDoc, toolsDoc, personaDoc],
  [edgeKeywords],
)
let storage = ram(vocab)
let g = graph({ storage, vocab })
await g.apply([
  {
    entity: { eid: 'reviewer' },
    persona: {},
    doc: { title: 'Code reviewer', body: 'Check changes against the tests.' },
  },
  { entity: { eid: 'tone' }, doc: { title: 'Tone', body: 'Be brief.' } },
  { entity: { eid: 'log' }, doc: { title: 'Release log', body: 'Long.' } },
  { entity: { eid: toolEid('grep') }, tool: { name: 'grep' } },
  link('reviewer', 'contains', 'tone'),
  link('reviewer', 'contains', toolEid('grep')),
  link('reviewer', 'reads', 'log'),
])

let worn = ok(await wear(storage, vocab)('reviewer'))
let text = voice(vocab)(worn)
equal(text.includes('Check changes against the tests.'), true)
equal(text.includes('Be brief.'), true)
// A document it reads is named, not said; a tool it contains is offered.
equal([text.includes('Release log'), text.includes('Long.')], [true, false])
equal(offer(worn), ['grep'])
```

`wear(storage, vocab)(eid)` needs only a storage's `read` and `get` (`Reads`),
so a page can hand it one answered from what the page holds. It returns
`undefined` if the entity is missing or is not a persona. A relation the
composed vocabulary does not declare contributes nothing rather than throwing.

### What the voice holds

- **It is text.** Where it goes (`AGENTS.md` in a repository, the system prompt
  of a spawned agent, a card in a browser) is the caller's decision.
- **A proposal is not said.** A document carrying [@yaks/kernel](../kernel)'s
  `proposed` is left out, by either edge, until a `decided` approves it; a
  declined one stays out.
- **A linked entity's words stay where they are.** Its title is `doc.title` and
  its text is `doc.body`, or `content.body` when that is empty or absent, so a
  [memory](../memory) marked on a comment or transcript entry renders those
  words in full. A linked entity needs `doc` or `content`; its kind does not
  decide whether it is included.
- **An included persona's documents are included too.** A base persona reaches
  every persona built on it and nobody copies its text. A persona linked by
  `reads` is only listed.
- **A contained tool is offered, not said.** A registered tool
  ([@yaks/tools](../tools)' `tool{name}`) that a persona contains, or that a
  persona it includes contains, is in `worn.tools` and never in the text.
  `offer(worn)` names them, and a native session wearing the persona is offered
  those tools and no others ([@yaks/harness](../harness)). A persona containing
  none leaves a session its runner's own tools.
- **A contained topic is a line of the glossary.** A topic
  ([@yaks/topic](../topic)'s `topic{name}`) that a persona contains, or that a
  persona it includes contains, is in `worn.topics` and never said in full. They
  print as a `## Topics` section straight after the persona's own text, one line
  each: the title linked to its id, then the first paragraph of its cover
  (`doc.body`), as `- [Space](Q-74): a person's place`. The topics one
  `requires` are listed under it, indented, with no link from the persona. A
  topic is drawn once, where it is first met, so a ring of topics ends; one the
  persona contains itself stays at the top. A better cover changes the line in
  every persona listing the topic. `listed(worn.topics)` is every topic of the
  glossary. What a topic `contains` is not said:
  `holdings(storage, vocab, topics)` reads it, and @yaks/harness's `read_open`
  opens any of the topics in full, listing what is below it, and then any of
  those.
- **A persona running a project carries its goals.** A persona whose home is a
  project, other than the project's common persona, carries the open goals
  ([@yaks/goal](../goal)) of its home, of every project filed under it, and
  those with no scope, in `worn.goals`. They print as a `## Goals` section
  before the Reads, one line each: the goal's id and title, then its
  `goal.measure` if it has one. A goal archived, deleted, or proposed and not
  approved is not open. Goals follow the home alone: a `runs` edge from the
  persona to another project has [@yaks/session](../session) route that
  project's work to it, and adds none of its goals.

At each level, documents are ordered by their edge's `ord`, then by entity id;
those without `ord` come last. Nested personas are read breadth-first for up to
eight levels, and cycles and repeats are removed. Full inclusion, and a goal's
line, take precedence over a `reads` mention. The order depends only on the
graph, so the text changes only when the graph does.

### A base

A persona with `persona.base` says the base first: the base's text and
documents, then its own, as `fold` says several worn personas as one. An edge
stays within one graph, so the base is named by its eid, and
`wear(storage, vocab, bases)` reads it from `bases` (by default the same
storage). One platform persona can sit under every space's own, read again each
time it is worn.

```ts
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { personaDoc, voice, wear } from '@yaks/persona'
import { ram } from '@yaks/ram'
import { equal, ok } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([docDoc, personaDoc])
let platform = ram(vocab)
let own = ram(vocab)
await graph({ storage: platform, vocab }).apply([{
  entity: { eid: 'operator' },
  persona: {},
  doc: { title: 'Operator', body: 'Answer the person.' },
}])
await graph({ storage: own, vocab }).apply([{
  entity: { eid: 'shop' },
  persona: { base: 'operator' },
  doc: { title: 'Shop', body: 'Sell bread.' },
}])

let text = voice(vocab)(ok(await wear(own, vocab, platform)('shop')))
equal(text.indexOf('Answer the person.') < text.indexOf('Sell bread.'), true)
```

## The tools

`persona_read` returns a persona's voice by id or name. `persona_sync` writes
[the persona files](#the-persona-files), and with `check` reports what would
change instead. `@yaks/persona/tools`' `runs(host)` implements both; a call
names its persona in `call.args`.

```ts
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { personaDoc } from '@yaks/persona'
import { runs } from '@yaks/persona/tools'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([docDoc, personaDoc])
let g = graph({ storage: ram(vocab), vocab })
await g.apply([{
  entity: { eid: 'reviewer' },
  persona: {},
  doc: { title: 'Reviewer', body: 'Read the diff.' },
}])
let call = { entity: { eid: 'c1' }, call: { args: { persona: 'reviewer' } } }
let [said] = await runs({}).persona_read!(call, g) as { content?: unknown }[]
equal(String(JSON.stringify(said.content)).includes('Read the diff.'), true)
```

## The persona files

A harness started in a checkout reads its instructions from files, so each
project's personas are written into its checkout:

- the persona the project `contains` is `.tasks/AGENTS.md`, which the
  repository's `CLAUDE.md` and `AGENTS.md` link to (for a sub-project with a
  checkout of its own, folded with the common personas above it);
- every other persona whose `home` is the project, or a sub-project landing in
  its checkout (below), is `.tasks/personas/<name>.md`, which a
  `.claude/agents/<name>.md` links to. `<name>` is the persona's
  [@yaks/alias](../alias) name, or its id; an alias that is itself an id (an old
  number kept when a series was renumbered) is not a name. The file opens with
  the frontmatter a Claude agent file needs (`name`, `description`), and leaves
  out what `AGENTS.md` already says, since the two are read together.

Each file is `voice`'s text under a line naming the persona it was generated
from. The checkout is the main worktree of the project's
[@yaks/project](../project) `repo` → [@yaks/git](../git) `repository`: the
`worktree` whose `gitdir` is the repository's `common` directory. A linked
worktree never gets the files, whoever cut it. An archived project keeps what it
last had.

The files are a write-only [@yaks/mirror](../mirror) binding: the graph owns
them. A hand edit is put back; one made while the graph also moved is left and
reported; the file of a renamed or deleted persona is removed. The links in
`.claude/agents` follow the files: a specialist no link names gets `<name>.md`,
and a link into `.tasks/personas` naming no current file is removed, so a
renamed persona's link moves with its file. Anything else in `.claude/agents` is
left alone. What each file last agreed on is kept in `mirror/personas.json`
beside the database.

`persona_sync` writes them (`check` reports what would change instead). A host
keeps them current after every write that touches a persona or a document one
says, when its config asks:

```json
{ "use": "@yaks/persona", "with": { "files": true } }
```

It is off by default because the paths come from the graph, not the database: a
host opened on a copy of a graph would write into the checkouts the original
names.

## A persona a package ships

The persona files go from the graph to a checkout. A package may also ship a
persona as files, which a store keeps the other way round: the files own it.
Each is a content file ([@yaks/yaml](../yaml)'s `front`): the frontmatter is the
bundle and the document under it is the `doc` body. One file carries `persona`
and lists under `contains` the names of the others, in the order it says them;
each other file is a document it contains. A name is the file's name without
`.md`. A file carrying `topic` is a line of the glossary, and may list under
`requires` the topic files drawn under it, and under `contains` the documents
and topics it opens into. The persona need not list either.

```md
---
persona: {}
doc:
  title: Helper
contains: [tone]
---

Help.
```

A **shipped persona** is a persona kept as such files. `@yaks/persona/shipped`
reads them, apart from the main entry so that only a host that reads files loads
a YAML parser. `shipped(files, eid)` reads the texts, by file name, into the
persona's rows: the persona, each document, and a `contains` edge to each in
order, or a `reads` edge to each it lists under `reads`, named by id and title
for an agent to open (@yaks/harness `readOpen`). `eid` gives the row a name
stands for, so the files name no entity. A set without exactly one persona, a
document the persona does not contain, or a name no file holds is refused.
`kept(storage, rows)` is what a store still needs written to keep them: each row
it does not already hold as the files say it, and the removal of each `contains`
or `reads` edge the persona has there that the files no longer say. It writes
nothing where the store already agrees. Both take texts rather than a directory,
so a host without a filesystem is handed them when it is built. yaks.app's
Operator is worn on one: `plugins/yaks-app/persona/`, kept in its directory.

```ts
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { kernelDoc } from '@yaks/kernel'
import { personaDoc } from '@yaks/persona'
import { kept, shipped } from '@yaks/persona/shipped'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab(
  [docDoc, edgeDoc, kernelDoc, taskDoc, personaDoc],
  [edgeKeywords],
)
let storage = ram(vocab)
let g = graph({ storage, vocab })
let rows = shipped({
  'helper.md':
    '---\npersona: {}\ndoc:\n  title: Helper\ncontains: [tone]\n---\n\nHelp.\n',
  'tone.md': '---\ndoc:\n  title: Tone\n---\n\nBe brief.\n',
}, (name) => derivedEid('helper|' + name))

await g.apply(await kept(storage, rows))
// Once the graph holds what the files say, there is nothing left to write.
equal(await kept(storage, rows), [])
```

A host that does not wear such a persona can still keep it, to map, ablate and
show it like its own: `shipped` in the config names each one by its directory in
the primary checkout and the key its eids derive from
(`derivedEid(key + '|' + name)`), as the host that wears it derives them.

```json
{
  "use": "@yaks/persona",
  "with": {
    "shipped": [
      { "dir": "plugins/yaks-app/persona", "key": "operator-persona" }
    ]
  }
}
```

The `persona_shipped` effect keeps each at startup and polls its files, keeping
them again when they change. They are kept as written: a slot the wearing host
fills (`{{plus_price}}`) stays a slot. A set `shipped` refuses is reported once
each time it changes, and the graph keeps what it last said.

## Repository skills

Skills are reusable instructions, not tools. A skill has a stable minted id and
`skill{invoke, arguments, paths, fork, options}` beside `doc{title, body}` and
`content{body}`. The title is its folder name, the document body is its short
description, and the content body is the instructions. Unknown Claude YAML
fields survive in `options`; parsing does not run or expand them.

`parseSkill` reads a SKILL.md into those components and `renderSkill` writes
them back.

```ts
import { parseSkill, renderSkill } from '@yaks/persona/skill-text'
import { equal } from '@yaks/testing'

let skill = parseSkill(
  '---\ndescription: Use when testing.\n---\n# Testing\n',
  'testing',
)
equal(skill.doc, { title: 'testing', body: 'Use when testing.' })
equal([skill.skill.invoke, skill.content.body], ['both', '# Testing\n'])
equal(renderSkill(skill).endsWith('---\n# Testing\n'), true)
```

A `references` edge from the skill to a separate `file{path, root}`
([@yaks/file](../file)), rooted in the repository, locates its
`.claude/skills/<title>/SKILL.md`. The locator uses the existing file identity
and has no content. Companion files use `file` plus `content`. Renaming a title
keeps the skill id, moves its companions, and changes the locator only after the
repository change lands. An unlinked skill remains readable in the graph but
cannot be exported into a repository.

The checkout readers and the mirror need a repository on disk, so this is not
run:

```ts ignore
import { loadSkill, skillsAt } from '@yaks/persona/skill-checkout'
import { syncSkills } from '@yaks/persona/skill-mirror'

let catalogue = await skillsAt(graph, sessionCheckout)
let skill = await loadSkill(graph, 'testing', sessionCheckout)
let report = await syncSkills(
  graph,
  primaryCheckout,
  '/tmp/skills-baseline.json',
)
```

`skillCatalog(graph, repository?)` returns descriptions without instruction
bodies; `graphSkill(graph, title, repository?)` loads one exact graph skill. The
catalogue holds the titles `graphSkill` loads, so a title two skills share is
left out of it. `repoSkills(graph, repository?)` reads complete graph skills.
With a repository, it reads only that repository’s instruction bodies and
refuses ambiguous locators on each selected skill.
`skillScope(graph, repository)` returns those `skills` and their `places`
together for consumers that need both. `skillLocation` follows one locator and
`skillLocations(graph, skills)` resolves a batch of locators together.
`skillFiles(graph, repository)` renders repository-relative text;
`renderFiles(skills, locations, files)` renders an already-read snapshot without
further graph reads. Everything in `@yaks/persona/skills` reads only the graph,
so a host without a filesystem (a yaks.app space's Operator) loads its skills
the same way. `skillsAt` and `loadSkill` (`@yaks/persona/skill-checkout`)
overlay a session checkout's files read-only: local edits, additions and
deletions are visible without importing them. A missing or ambiguous title is
refused. Instructions are loaded by title only when needed; discovery needs just
titles and descriptions.

`syncSkills` uses [@yaks/mirror](../mirror) to reconcile tracked text files in
the primary checkout with graph values, on whichever branch it has checked out.
Only current local checkouts are polled. Imports are atomic, attributed and
guarded against concurrent graph changes. Concurrent file/graph changes are
conflicts, not last-writer wins. Exports use a clean dedicated linked worktree,
commit only skills and land before updating the agreement. Whatever an earlier
export left in that worktree (an untracked file, an unlanded commit, a stopped
rebase) is kept on a `skills-kept-<tree>` branch, and the export starts again
from the current head. A skill file being changed in the primary checkout waits
for a later pass. A git-common lock serializes manual and automatic passes.

The host enables this independently of persona files:

```json
{ "use": "@yaks/persona", "with": { "skills": true } }
```

The awaited `skill_files` effect reconciles graph edits; `skill_watch` polls the
files continuously with a singleton watcher lease. A poll only stats what a sync
would read (each root's Git index and HEAD and everything under
`.claude/skills`) and syncs when that moved, while anything changed within the
last two seconds (an equal-size rewrite in one timestamp tick moves no stat), or
when the last sync of a root left a conflict or refusal. Per-root agreements are
stored under `mirror/skills` beside the configured database. Without a database
(or with `:memory:`), effects retain agreement bytes in instance memory and
materialize an owned temporary directory for each awaited handler batch. A live
watcher keeps that directory until shutdown or failure; cleanup is awaited. They
never fall back to another host's database environment. This option is off by
default because repository paths come from the graph.

## What an agent is owed

The persona files reach only the checkout a person keeps. An agent's own
worktree of the same repository has the repository's `AGENTS.md` link but not
the ignored `.tasks` directory it points into. So a harness starting an agent
asks what it is owed:

```ts
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { gitDoc } from '@yaks/git'
import { graph, mint } from '@yaks/graph'
import { machineDoc } from '@yaks/machine/vocab'
import { carried, owed, personaDoc } from '@yaks/persona'
import { projectDoc } from '@yaks/project'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { equal, ok } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab(
  [docDoc, edgeDoc, machineDoc, gitDoc, projectDoc, taskDoc, personaDoc],
  [edgeKeywords],
)
let g = graph({ storage: ram(vocab), vocab })
let [project, repository, common] = [mint(), mint(), mint()]
await g.apply([
  { entity: { eid: project }, project: {}, repo: { repository } },
  { entity: { eid: repository }, repository: { common: '/src/app/.git' } },
  {
    entity: { eid: mint() },
    worktree: { repository, gitdir: '/src/app/.git' },
    workspace: { root: '/src/app' },
  },
  {
    entity: { eid: common },
    persona: { home: project },
    doc: { title: 'App agent', body: 'Ship small changes.' },
  },
  link(project, 'contains', common),
])

let owes = ok(await owed(g, '/src/app/lib', ['# The repository README']))
equal(owes.text.includes('Ship small changes.'), true)
equal((await carried(g, '/src/app'))?.persona.entity.eid, common)
```

`owed(graph, path, files)` finds the project whose repository has a checkout
holding `path` (the nearest directory at or above it the graph knows as a
worktree), and returns its common persona (`source` is its id, `text` is
`voice`'s rendering), unless one of `files` (the text of each instruction file
the agent's provider reads there) is exactly that persona's file: the same
banner and the same text the persona files would write now. A stale file, or
another repository's, leaves the persona owed. The harness gives it through the
provider's own instruction mechanism and the provider still reads its files. A
fourth argument says who the agent is: `{ persona }`, a persona id or registered
name, chooses that persona instead of the checkout's common one (an unknown
persona is refused); `{ work }`, the task or project the agent works on, makes
it the common persona of the work's lineage, less what a file there already says
of the checkout's.

A harness that says the persona whole on every ask, instead of once beside the
files, asks the reverse: `unsaid(graph, path, files, as)` is each of `files` but
one that is exactly the projection of the persona worn, or of the checkout's
where the worn one says all of it, which would say the same twice and go stale
beside it.

`carried(graph, path)` is that common persona alone, as `wear` returns it: the
persona a session started anywhere in the checkout wears (@yaks/session's
`session_context`), unless it was started with an agent file
(`claude --agent shep`): then it wears the persona `agentPersona(graph, name)`
finds for that file, by the persona's name, a name it was keyed by, or its id.

## Sub-projects

A sub-project ([@yaks/project](../project)) hears every common persona along its
lineage: its own first, if it has one, then each project's above it, folded into
one document with nothing said twice. One without a persona of its own hears its
parent's. One without a `repo` of its own lands in its nearest ancestor's
checkout, so its personas, its common one included, are written there as
specialists, each saying its home's common persona beside the checkout's
`AGENTS.md`.

## Names

A persona's name is its `doc{title}`, the name alone. `NAMES` are the ones a new
persona is given: short, plain to say aloud, mostly trees and creatures.
`pick(eid, taken)` is the first from the entity's own place in them that `taken`
lacks, and `christened(eid, others)` one clear of the names `others` go by
(those its people already reach), so personas named in one pass, which cannot
read each other's, still choose apart. `given(said)` is a name a person typed,
its spaces closed up, refused when it is empty or longer than `LONGEST` (40)
characters. `named(said, others)` is a name given as a persona is made: what
`given` takes, refused when one of `others` already goes by it.

```ts
import { christened, given, named, pick } from '@yaks/persona'
import { equal, throws } from '@yaks/testing'

let name = pick('a1')
equal(pick('a1', new Set([name])) == name, false)
equal(christened('a1', [{ eid: 'b2', name }]) == name, false)
equal(given('  Old   Oak '), 'Old Oak')
throws(() => named('fern', [{ eid: 'b2', name: 'Fern' }]))
```

`@yaks/persona/ui`'s `NameCard` is where its people change it: a card of the
kit's parts holding one field, `name`. The host's form holds the card, so where
the name is sent is the host's (yaks.app's Operator page posts it to `?name`).

## The desk

`@yaks/persona/views` draws what agents are given wherever the browsing app
([@yaks/browse](../browse)) does, in a browser and a terminal alike, as a
writer's desk: every persona and skill on one side, and the one open beside it,
as an agent gets it.

The sidebar offers it as **Context** (`places`), at `/context`: every persona
with the project it works for and every skill with its description
(`Context.Page`). A field over them finds one by the words of its title and
description; Enter opens the first, and Escape clears it. What is typed there is
the person's draft, through the UX host's `drafts` (@yaks/ux).

A persona or a skill opens on its `Context` tab: the desk, titles only, the one
open lit, and beside it what an agent gets.

A persona's is its text as it is printed for an agent (`Context.Printed`,
./printed-page.ts): `wear` and `printed` (./voice.ts), the code `voice` joins
for every session, run over what the page holds, so what shows in full is what
an agent is given in full, and a Read shows as the one line it is given. The
text sits on its own sheet in the code face (@yaks/ui's `Printed`), part by
part; what the page says about each part is in the margin beside it, in the
page's own type:

- what it costs, in tokens at four characters a token, and its share of the
  whole; a bar over the text (@yaks/ui's `Shares`) draws every part by its cost,
  each a link down to it;
- where it came from: its id, a link to the original, whose correction it
  records (`feedback{by}`) and the context it was saved in (`memory{context}`);
- what it holds up: the corrections that needed it (`miss{needed}`), and a place
  for the behaviors and trial results the context workshop measures;
- **Edit** and **Remove**. A change is a proposal, never a write to what agents
  wear: the words typed are the person's draft until **Save proposal** writes a
  document carrying `proposed` with a `supersedes` edge to the part
  (`proposing`), and Remove proposes one with no words, which takes the part
  out. A proposal waits under its part as a diff, with its change in tokens,
  until it is decided or withdrawn; a persona never says one, so nothing an
  agent is given moves until one is adopted.

A Read opens, when pressed, to what it names, marked as not given. The session
that tries the persona sits beside it where the host draws one (`Conversation`;
browse's chat). Stacked, as on a phone, each margin sits over its part and the
desk comes last.

A skill's is its Full page, without the chat a page has beside it, and the
SKILL.md an agent loads beside that.

The body of its Full page (`Full.Body`, and a card's face, `Card.Context`) is
where it is written, every part typed into where it shows:

- a persona says the project it works for, picked where it stands, then its own
  text; a skill its description, then its instructions;
- then a list for each relation it carries documents by, headed by the
  relation's name: **Contains** (`contains` edges: for a persona, each said in
  full, in the order an agent is given them, `served`) and **Reads** (`reads`
  edges: each listed by id and title under the text's `## Reads`). Each document
  shows its title over its body, and a click on either types into it in place
  (@yaks/ux's `Edit.Text`, @yaks/inspect's `Words`): nothing to open first, and
  nothing on it drags. A tool it contains is offered to an agent, not said, so
  it is among the page's relationships rather than here;
- under each list, **+ new document** writes a document with nothing in it yet
  into the list, linked by its relation after the others (`written`), with its
  title open for typing.

The **Markdown view** of a persona or a skill (`Markdown`, more specific than
any doc's, so it is the one browse's Markdown tab draws) is the text an agent
receives. A persona's is `voice` of `wear`, what `persona_read` returns and a
session wearing it is given, composed in the page by that same code over what
the page holds (@yaks/inspect's `useReading`) and composed again whenever a
write moves anything it read. A skill's is its SKILL.md (`renderSkill`). Either
is drawn as its source, as written.

`inspectViews()` loads these views for a host:

```ts
import { inspectViews } from '@yaks/persona/views'
import { equal } from '@yaks/testing'

let views = await inspectViews()
equal(views.some((v) => v.view == 'Context.Page'), true)
```

## Exports

| subpath          | what it provides                                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `.`              | `wear`, `voice`, `owed`, `unsaid`, `wearing`, `offer`, `common`, the [names](#names), the component names, and the vocabulary document |
| `./vocab`        | the component declarations alone                                                                                                       |
| `./part`         | `PART`, what stands between the parts of what an agent is told, importing nothing else                                                 |
| `./shipped`      | `shipped`, `kept` — a persona's files read into the rows a store keeps                                                                 |
| `./tools`        | `runs(host)` — `persona_read` returns the Markdown, `persona_sync` writes                                                              |
| `./effects`      | `effects(host, {files, skills})` — independently enables persona files and skills                                                      |
| `./skills`       | Graph skill reads and read-only checkout views                                                                                         |
| `./skill-text`   | Portable skill parsing, frontmatter and rendering                                                                                      |
| `./skill-mirror` | `syncSkills`, `skillRoots` — bidirectional landed repository mirror                                                                    |
| `./views`        | `inspectViews()`, `tabs`, `places`, `icons` — the desk, as the browsing app draws it                                                   |
| `./ui`           | `NameCard` — where a persona's people change its name                                                                                  |

`host` in `runs(host)` is the process that opened the graph; its config names
the database the persona files' memory is kept beside. Tool calls supply the
graph separately.

## Limits

This package opens no database and starts no agent: [@yaks/session](../session)
and [@yaks/harness](../harness) do. It declares neither `contains` nor `reads`,
which are [@yaks/task](../task)'s and [@yaks/kernel](../kernel)'s.

## Compatibility

`.` and `./vocab` run in Deno, Node and the browser — they call no platform API.
`./views` are Preact components a host mounts through @yaks/inspect's contract,
and `./ui`'s card is one a host draws in its own form. `./tools` and `./effects`
write files through @yaks/file.
