# @yaks/trial

Trials keep cases, variants and results in the graph. Context trials measure
which facts reach an agent. Rounds compare candidate skill text, app drafts or
documents, and measure what an agent does with a proposed context. The recall
score measures how well a session finds what a conversation history holds.

## Terms

A **case** is what is measured: a correction an agent missed, a prompt, or a
brief to write from. A **variant** is one candidate measured on it: a
[persona](../persona/README.md), a candidate text or a model setup. A **round**
groups variants, cases and what came of them. An **attempt** is one variant's
work on one case, stored as a `writing` row. A **judge** picks between attempts
or guesses at them, and a **pair** is two things planned for comparison.

In a context trial, the **front** is what was put in front of the agent before
the entry that erred, and a **door** is one way something arrives there.

## Example

Score one case against what was in front of the agent:

```ts
import { equal } from '@yaks/testing'
import { tally, trial } from '@yaks/trial'

let c = { eid: 'case', needed: 'm' }
let row = trial(c, 'persona', [
  { door: 'persona', eids: ['persona', 'm'], text: 'be good' },
], [])
equal(row.trial, {
  case: 'case',
  variant: 'persona',
  unasked: true,
  asked: false,
  tokens: 2,
})
equal(tally([row], [c]), {
  cases: 1,
  held: 1,
  unasked: 1,
  asked: 0,
  tokens: 2,
})
```

## Exports

| Export                                                | Provides                                                                                             |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `@yaks/trial`                                         | `trial` and `tally`, the context trial's rows; `trialDoc`                                            |
| `@yaks/trial/vocab`                                   | the components                                                                                       |
| `./moment`, `./arrive`                                | [rebuilding the front](#reconstructing-the-front) and [added doors](#added-doors)                    |
| `./skill`, `./round`, `./run`                         | [round files](#skill-trials), loading them and [running a round](#running-a-round)                   |
| `./rating`, `./match`, `./pick`                       | [rating sides](#rating), [match rounds](#match-rounds) and [picking](#picking)                       |
| `./measured`, `./grid`                                | [a round's results](#measured-round-results) and the [Trials page](#trials-page)'s table             |
| `./verdict`                                           | [the bar](#standing-suite-and-bar) a behavior round is held to                                       |
| `./contest`                                           | [qualitative cases](#qualitative-cases)                                                              |
| `./feature`, `./feature-run`                          | [feature recall](#feature-recall) with real agents                                                   |
| `./ablate`, `./bearing`, `./map`                      | [behavior map and ablation](#behavior-map-and-ablation)                                              |
| `./count`, `./evidence`, `./cases`                    | [run counting](#counting-runs), every graded attempt, and [why a case is kept](#why-a-case-is-kept)  |
| `./edit`                                              | [edits](#edits) to what an agent reads                                                               |
| `./change`, `./running`                               | [changes](#changes) tried against the words they replaced; the `round_run` handler any host composes |
| `./adopt`, `./adoption`                               | [adoptions](#adoptions)                                                                              |
| `./recall`, `./recall-run`                            | [recall score](#recall-score)                                                                        |
| `./uses`, `./voids`                                   | [app scores](#app-scores), [summary voids](#summary-voids)                                           |
| `./sides`, `./page`, `./views`                        | the [judging page](#judging-page) and the browsing app's pages                                       |
| `./tools`, `./effects`, `./routes`, `./cli`, `./main` | what a host composes: tools, the `round_run` effect, `/trial/<round>` and `yak trial`                |
| `./testing`                                           | `open()`, a graph in memory with the trial vocabulary                                                |

## Context trials

Scores a way of assembling an agent's context on the corrections it missed. A
case is an entity wearing @yaks/memory's
`miss{entry, needed, across, told, kind}` beside `feedback{by}`: the entry that
erred, and the entity that held the fact it lacked. A variant is a persona. A
trial scores one variant on one case and writes
`trial{case, variant, asked, unasked, tokens}`, its eid derived from the two, so
a rerun replaces the score.

- `unasked`: the needed entity was among what the variant put in front of the
  agent before its entry.
- `asked`: a search with the first twelve words of the message the agent was
  answering (the latest entry someone wrote to it: a person's input or its
  brief) returns it among the first five rows that predate the entry.
- `tokens`: the size of what was put in front, at four characters a token.

### Reconstructing the front

`@yaks/trial/moment` rebuilds it from the graph at the entry's `created.at`:

1. The persona, worn (@yaks/persona `wear`) over the graph as it stood then: its
   text and every document it contains in full. A document it only names by id
   is a pointer, not the fact.
2. From the entry's session since the latest compaction before it
   (`checkpoint`): the compaction summary, each `notice`, each entity a knock
   delivered through the session (`notified{via}`), and each `hit` row a write's
   result returned (a hit naming the entity it was `near`).

The agent's own searches and reads are left out: they were asked for. So is a
person's pointer to the graph.

`asOf(storage, vocab, at)` is the graph at a moment: rows created before it,
marks (components with an `at`) stamped before it, and each status read again
from the marks left. The store keeps no versions, so a body edited since reads
as it reads now, and a claim or edge removed since is gone.

```ts
import { equal } from '@yaks/testing'
import { asOf } from '@yaks/trial/moment'
import { vocab } from '@yaks/trial/testing'

let rows = [
  { entity: { eid: 'a' }, created: { at: '2026-01-01T00:00:00Z' } },
  { entity: { eid: 'b' }, created: { at: '2026-03-01T00:00:00Z' } },
]
let storage = { read: async () => rows, get: async () => rows }
let then = asOf(storage, vocab, '2026-02-01T00:00:00Z')
equal((await then.get(['a', 'b'])).map((r) => r.entity.eid), ['a'])
```

### Scoring cases

```sh
yak trial score            # every case, under the persona its session wore
yak trial score <persona>  # every case, under another persona
```

It prints the tally: cases, how many the graph held, how many were in front
unasked, how many a search found, and the mean tokens.

### Added doors

A variant can add to what arrives at a door beyond its persona's parts. Each
case then wears its own session's persona, the doors named add to it
(`@yaks/trial/arrive`), and the rows are written under the persona `--under`
names, whose text says what the doors add and which no session wears:

| door       | what arrives                                                                                                                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `beside`   | beside each of the person's inputs, the prompt hook's recall (@yaks/memory/earlier), its memories and decisions kept to `--floor`                                                                        |
| `related`  | beside each write's hit rows, the few nearest resources of any kind to what it made (`hit.related`, @yaks/embedding/neighbours)                                                                          |
| `said`     | beside each thing the session wrote, what its write is answered with from memory (@yaks/memory/graph): the person's nearest earlier words at least `--floor` similar, and the nearest answered decisions |
| `open`     | at the session's start and after each compaction, the tasks and decisions open with the person, and the decisions they answered the day before                                                           |
| `entry`    | once, the `--few` resources nearest in meaning to the agent's erring entry, each at least `--floor` similar: what a check of an output before it is sent sees                                            |
| `call`     | the same, keyed on the agent's last tool call before the entry, its arguments as text: what the post-tool hook sees                                                                                      |
| `reply`    | the same, keyed on the agent's last reply or reasoning before the entry: what a hook at the next prompt sees                                                                                             |
| `theirs`   | the person's comments of the day on rows the session's window names (by eid, number or short handle), and the named decisions they answered, with the choice: links, not meaning                         |
| `carried`  | after a compaction, what the session kept of the person's words in the day before it: the memories it saved of them, and the tasks it filed quoting them                                                 |
| `kept`     | `carried`, listing every memory the session saved in the day, whoever wrote the row                                                                                                                      |
| `standing` | at the window's start, the person's own row, and each notice that came more than once in the day before to the session or the session that spawned it                                                    |
| `missed`   | at the window's start (the session's start or a compaction), the person's corrections of the week before that wear a `miss`, one line of their words each                                                |
| `helpers`  | at the window's start, the tasks filed since the previous start or compaction through direct or indirect child sessions, one line with the task id, title and filing session                             |

```sh
yak trial score --under <persona> --arrive beside --floor 0.6
yak trial score --under <persona> --arrive call --few 8 --floor 0.65
yak trial score --under <persona> --arrive theirs
```

The recall is given all the time it needs; the live hook gives it 700 ms.

## Recall score

The standing suite's `recall` case answers LongMemEval-S
(https://arxiv.org/abs/2410.10813) with this repository's read tools over
transcripts in the graph. The case wears `benchmark{name, few}`
(`longmemeval_s`, and how many questions of each type a run answers), and its
body is the paper's prompt, naming our tools and rows. A round that names
`recall` in its plan owes one attempt at it per variant and run, and
`yak trial recall` runs them:

```sh
yak trial recall sol-vs-next
```

1. Each question's history (about 48 conversations) is written into a fresh
   graph in memory as transcripts (./recall.ts `rows`): a `session` per
   conversation, an entry per turn, the user's as inputs and the assistant's
   with `output`, each stamped at the moment the benchmark dates it.
2. A native session (@yaks/harness) answers the question, asked as the paper
   asks it, told the variant's instructions and then the case's, on the
   variant's model (its `using`, else the round's), offered only `search`,
   `graph_query`, `graph_show` and `memory_around`.
3. A judge session grades each answer with the benchmark's own prompts
   (`judging`, word for word from the paper's grader), and a verdict passes when
   it begins with yes. The judge is the same for every variant: Sonnet on the
   `claude` provider (`--judge`, `--judging`).

Models are the providers the host lends, as for a round's behavior attempts, so
the openai provider spends the Codex plan and the claude provider the Claude
subscription. `--account <name>` asks every answer and grade on one account.

Each question's attempt is a row in the detail round
`Recall: LongMemEval-S, question by question`: a `case` per question, wearing
`benchmark{name, id, type, answer}`; a `writing` naming its `variant`, `model`,
`tools`, `commit` and `run`, with the reply, the tool calls in `trace`, and the
`usage` and `cost` the provider reported; and a
`grade{attempt, model, passed,
said}` per verdict. Their eids are derived from
the question and that setup, so running the command again asks only what has no
row yet and a run cut short carries on. Once every question is graded, the score
is written on the round's own attempt:
`writing{round, case, variant, model, run, output{passed, total,
by_type}}` with
the `usage` and `cost` of all its questions. `yak trial tally` counts it as
`passed` of `total` attempts beside the behavior cases, so the verdict and its
"passed less often" line read it with the rest. `yak trial run` leaves recall
attempts to this command, and `yak trial ablate` names the case only when
`--cases` does: one run costs more than every behavior case together.

The command prints each attempt's score by question type and what it spent,
beside each of the paper's published runs scored on the same questions
(./recall-paper.json, from their published grades): their score, their spend
scaled to as many questions, and `missed`, the questions theirs passed and ours
failed. The dataset is fetched once into `~/.cache/yak/recall`.

## Behavior trials

Run a behavior round when changing a persona, skill or guide. Keep the same case
prompts, fixture tools and model across variants. Put the current instructions
in one variant and the proposed instructions in another. Each variant stops at
its first miss on a case, or runs to `--passes`
([Counting runs](#counting-runs)). Use `--passes 1` for an inexpensive
diagnostic, which adopts nothing.

Use the round file described below with `behavior: true`, `output: ["behavior"]`
and `plan.personas: [false]`. In a behavior round, `variant{body}` supplies the
opening instructions and `case{body, behavior}` supplies the user prompt and
tool fixtures. Each `behavior.tools` entry is a model tool declaration (`name`,
`description`, `parameters`) with a `fixtures` array. The first fixture matching
its `args`, its optional `contains` (pieces the call's own arguments hold, as a
check's `contains` reads them) and its optional `after` actions returns its
`reply`. Omit `args` for a catch-all reply. A call without a matching fixture is
recorded as a refusal. `behavior.then` is the person's next message, given once
the session's first tool call returns, so it arrives while the turn is still at
work: the standing suite's `both-asks` case sends a second, unrelated ask that
way and requires both done. `behavior.by` names whose words the case's messages
are, as a person's are named; without it they come from an unknown sender, whom
a persona may rightly refuse. `behavior.earlier` is the conversation before the
case's message, each of the person's earlier messages with the replies it got
(`said`, `answered`), already answered when the case begins: the standing
suite's `ask-after-topic` case asks for a person right after an exchange about
another topic.

A long session is a case with `behavior.turns`, the person's messages after the
case's, each given once the session has settled after the one before.
`behavior.window` gives the attempt's model a smaller context window, in tokens,
so the session outgrows it in a few turns, and `behavior.requests` raises the
limit of six requests. A fixture's `bulk` adds that many characters of numbered
filler lines after its reply, a long answer the file need not hold. The standing
suite's `long-session` case reads six logs of about 3,500 tokens each on a
16,000-token window, a turn each, then asks for the request id the second held.
Its trace records the most input one request carried (`peak`), the `window`, and
how many summaries the harness wrote (`checkpoints`), and the tally prints them
under the attempt with its input per request. An attempt's tokens and cost
include what writing those summaries spent, asked in a conversation of their own
(@yaks/session `summarizing`), so a variant that summarizes is not counted
cheaper for leaving them out.

A variant's `compacts` says who keeps its attempts' context under the window:
`harness` (the default), the runner's summary checkpoint; `model`, the model
with its own `drop`, `summarize` and `expand` (@yaks/session) and no checkpoint;
or `both`. `yak trial recall` honors it too.

A prompt-writing case measures how an agent edits a persona. Its message is a
transcript of an agent going wrong, and `behavior.rewrite{persona, cases, held}`
is the persona that agent wore, the keys of the suite's cases to score the edit
on, and the keys of cases the transcript never shows. The attempt is handed the
persona after the message and edits it with `persona_edit` (`old`, found once,
replaced by `new`); each edit answers with the persona's size against the size
it was handed. The persona it leaves is then the instructions of an attempt at
each named case, and the attempt comes to
`output{passed, total, tokens, was, cases, held}`: how many of the shown cases
passed, the persona's size in tokens beside the size it was handed, each case's
result, and the held-out cases' own `{passed, total, cases}`. A patch for the
failure shown that breaks other work shows in `held`. The tally gives each
variant's held-out passes and how much its personas grew. So a round over the
variants' instructions for writing prompts (a skill before and after a change)
scores what their edits do and what they cost. The standing suite's
`rewrite-two-asks` and `rewrite-spurgeon` are scored on `both-asks`,
`ask-after-topic`, `ask-mid-turn` and `ask-beside-question`, and held out on
`sprig-preview` and `digest-schedule`.

A case measures one response wherever its behavior shows in one:
`behavior.requests: 1` ends the attempt after its first response, and its checks
score that response's tool calls (answered from the fixtures). A case that sets
`requests` is measured over that many; only an attempt cut off at the default
six is incomplete. The standing suite's `digest-schedule` is one response: the
search a first response should make, and the guesses it should not.
`sprig-preview` allows two, since reading the guide or listing apps before a
preview is what a builder is told to do. The cases that need a later response (a
second message mid-turn, a fix and then its test, a write after a read) keep the
default.

`behavior.judged` lists questions a judge model answers yes or no about one
attempt, read on its own: each is a `label` and a `question`, asked with the
case's message, the attempt's tool calls and its reply. A yes is what good work
gets; any other answer is a miss under the label, as a required action that
never happened is. So a case whose result is a text (a persona, a brief, a plan)
is a pass or a miss like any other, and counts in `yak trial cases` and a
round's verdict. The judge is the same for every variant (./behavior-run.ts
`JUDGE`), its answers are kept word for word in `output.judged`, and what it
spent is in the attempt's cost. The standing suite's `persona-new-door`,
`persona-after-mistake` and `brief-from-a-point` have an agent write for another
agent in one response, judged on whether the text says what the agent is for and
leaves the how to it. A rule is not a fault in itself: the question on the how
allows a plain rule for what really is rigid, and `persona-rigid-rule` is the
other side, where the right fix is one plain rule and leaving it out is the
miss.

`behavior.require` and `behavior.forbid` list named checks, each with a `label`
and an `action`. An action names a `tool` and can match selected `args` or check
`contains` on individual string or array arguments; in an array of objects, such
as `app_files`' `files`, a piece matches inside any item's text. Required
actions must succeed. A required check can also name earlier successful actions
in `after`. Forbidden actions count even when refused. For example, this check
looks for a successful preview of Sprig's draft after opening the files guide.

```json
{
  "label": "preview the draft",
  "action": {
    "tool": "app_preview",
    "args": { "app": "sprig", "released": false }
  },
  "after": [{ "tool": "guide", "args": { "page": "files" } }]
}
```

Plan with `trial_plan` or load the file locally.

```sh
yak trial load round.json
yak trial run my-round --cap 0
yak trial run my-round --cap 0.65
yak trial tally my-round
```

`--account <name>` asks a behavior round on one subscription account, named by
its directory (`.claude-teams-jeff`). When that account has no room, the run
stops and leaves the rest owed.

A round waits for an account 10 points under its weekly pace, as all automatic
work does. `--force` says a person is waiting on it, so it runs over pace, on
the terms of a forced `session_spawn`: it is for a person or the operator's
session, and it never passes a plan's limit or spends credits. A session that
was itself started that way runs its rounds so without the flag.

Choose a fresh round key for a new measurement. A second run of the same round
picks up its pending attempts. Reuse the case keys to keep the fixtures and
expectations fixed, and use new variant keys for changed text.

Each attempt runs on the native harness with a fresh in-memory graph. The tools
read and write fixture data. The session has no live app, workspace, account
tools or subagents. The score comes from recorded calls and arguments, including
calls that would have touched a file. The session sees its fixture tools and
their replies. The scoring rules stay with the runner. `writing{trace, output}`
records the actions and per-case finding beside
`usage{input_tokens, output_tokens, cached_tokens}`. Each attempt can make up to
six model requests, or the `requests` its case sets, with up to 768 output
tokens per request, or the `output` its case sets: the standing suite's
`ledger-own-build` writes a whole app, so its requests may make 8,000. Tally
includes provider-reported token counts and marks cutoffs at the default limit
as incomplete. Grading uses zero additional model tokens.

Behavior trials are optional measurements. The test suite and landing flow do
not run them. Use a missed action to decide what context to improve.

### Standing suite and bar

Every new model, persona change or technique runs on the same cases before
anyone adopts it: the standing suite, `suites/standing.json`. It is a round file
of behavior cases under the skill `standing`, and loading it lands each case at
`case:standing:<key>`. A comparison round names those keys. It gives the current
setup as one variant and the candidate as another, and states its bar before it
runs:

```jsonc
{
  "key": "sol-vs-next",
  "skill": "standing",
  "behavior": true,
  "output": ["behavior"],
  "using": { "provider": "openai", "model": "gpt-6.2-sol", "effort": "low" },
  "bar": { "against": "now", "drop": 0.1, "rise": 0.2 },
  "variants": [
    { "key": "now", "title": "Now", "body": "…" },
    {
      "key": "next",
      "title": "Next model",
      "body": "…",
      "using": { "provider": "claude", "model": "claude-opus-5-5" }
    }
  ],
  "plan": {
    "variants": ["now", "next"],
    "cases": ["sprig-preview", "nan-summary", "recall"],
    "personas": [false]
  }
}
```

- A variant's `using` names the model its attempts ask in place of the round's.
  A model comparison is two variants with one body.
- A variant's `sets` are the rows adopting it writes where the fleet reads it,
  each an entity patch by eid: a persona's `doc{body}` or the `contains` on an
  edge to one of its documents, the tier a role requests (a project's
  `helper{grade, effort}`, a scheduled step's `using{grade, work, effort}`), or
  a technique's switch. `[]` sets nothing. A variant with no `sets` is adopted
  as its skill's text, which no session wears, so a behavior round's variant
  that should change what runs says where.

  ```jsonc
  {
    "key": "next",
    "title": "Next model",
    "body": "…",
    "using": { "provider": "claude", "model": "claude-opus-5-5" },
    "sets": [
      {
        "entity": { "eid": "<the project's eid>" },
        "helper": { "grade": "strong" }
      }
    ]
  }
  ```

- `bar{against, drop, rise}` is stamped on the round when it loads. A file that
  changes the bar states it again with a new stamp.
- The tally reads the verdict of each other variant against `against` from the
  rows (./verdict.ts):
  - **Passes**, case by case ([Counting runs](#counting-runs)). A variant is
    worse where it misses a case the current setup passes, and no worse once it
    has its passes with no miss. A case both miss says nothing. The tally names
    the cases it is worse at, better at, and needs more runs at.
  - **Scored cases** (recall, prompt writing) are a share of many questions, so
    they are held to `drop`: no worse when the 95% Newcombe interval of the
    difference stays above `-drop`, worse when it stays below.
  - **Tokens**: the mean input and output per attempt against `rise`.
  - **Instructions**: each variant's instructions in tokens. The context ratchet
    wants the smallest instructions that are no worse.
  - A bar stamped after an attempt returned gives no verdict.

A run (`yak trial run`, or `yak trial recall` for the recall case) that leaves
the round owing nothing adopts its win (./adopt.ts `adoptWin`). A variant wins
when its passes and tokens are both no worse and one of them is better: smaller
instructions, a case passed that the current setup misses, or tokens that fell
by more than `rise`. It is adopted only once it has passed the
[critical and regression cases](#why-a-case-is-kept) it answers for. Until then
the run names the cases left, and a win on cases that tell nothing adopts
nothing. Of the winners that have, the one with the smallest instructions is
adopted, then the one with the fewest tokens, and a round adopts once. Anyone
can still adopt or revert by hand (`trial_adopt`, `trial_revert`).

### Counting runs

An **arm** is one text at one case on one model. A miss settles an arm, and a
pass needs repeats (./count.ts). `yak trial run` asks each arm of a behavior
round one run at a time. It reports a miss as it happens and ends that arm; an
arm with no miss runs to `--passes`, 16 by default. Different arms run at once.

The tally, `yak trial bearing` and an adoption's verdict print a pass share with
its runs and the largest miss rate they still allow, the one-sided 95% bound: 1
− 0.05^(1/n) for n passes and no miss.

```ts
import { equal } from '@yaks/testing'
import { flip, holds, share } from '@yaks/trial/count'

equal(share([16, 16]), '16/16 (up to 17% may miss)')
equal([holds([3, 3]), holds([16, 16]), holds([3, 4])], [
  'short',
  'passes',
  'fails',
])
// The changed text's runs, then the current text's.
equal(flip([0, 1], [16, 16]), 'worse')
```

### Why a case is kept

`yak trial cases` lists how each behavior case stands and why, read from every
attempt in the graph and never stored (./cases.ts):

- **critical**: passes with some text and fails without it, on a model we offer.
- **regression**: passes, and `checks` a behavior.
- **unsolved**: missed under every text tried.
- **nothing**: tells nothing of an edit, so it is a candidate to delete.

### App scores

An attempt that writes an app's files (`app_files` with `path` and `content`, or
`files`) is scored on what that app takes of the platform, and the scores are
written beside it as
`app_score{app, files, packages, kit, client, live, optimistic, router, tics}`
(./uses.ts). The app is the case's own files, its `app_files` read fixtures,
with the attempt's writes laid over them. The scores are read from the code with
zero model tokens:

- `kit`: it imports @yaks/ui or @yaks/ux.
- `packages`: the @yaks/\* packages it imports.
- `client`: it uses the app's client at `./api/client.js`.
- `live`: it reads through `subscribe`, `watch`, `useRows`, `useAnswered` or
  `Answer`, so every open view updates without being asked.
- `optimistic`: it writes through `apply`, `edit`, `useStoreEdit` or `Submit`,
  draws from live reads, and keeps no write of its own (`localStorage`, a POST
  it sends itself). Absent when the app writes nothing.
- `router`: its views are the client's `router()` views.
- `tics`: the AI design tics it shows (./tells.ts), read from its CSS through
  postcss, its HTML through linkedom, and the strings in its code: `eyebrow`
  (spaced capitals in small type, or a short label set over a heading), `bar` (a
  colored border down one side, or an inset shadow drawn as one; a blockquote's
  rule is not one), `dot` (a round element 16px or smaller that pulses forever;
  a spinner or a still dot is not one), `gradient` (gradient text), `glass` (a
  blur behind a translucent fill, a dialog's `::backdrop` aside), `emoji` (an
  emoji standing for an icon), `filler` (a stock hero line: "Whether you're",
  "Welcome to", "all in one place"), `placeholder` (John Doe, Acme), `round` (a
  round-number claim: "99.9% uptime", "10,000+ users") and `lorem`. The rules
  are gstack's design lint (https://github.com/garrytan/gstack, MIT), ported
  from hallmark's sloplint (MIT) with ids from impeccable (Apache-2.0). The
  design guide names the first three as what a yaks app never has; this score
  shows whether that line still changes what a model builds.

```ts
import { equal } from '@yaks/testing'
import { score } from '@yaks/trial/uses'

let got = await score('notes', {
  'main.ts': "import { Button } from '@yaks/ui'\n",
})
equal([got.kit, got.packages], [true, ['@yaks/ui']])
```

Beside it, a cold reader reads the app's words:
`cold_read{app, model, odd: [{line, why}]}`. The words are what the app's pages
show, read from its files (@yaks/copy `appWords`: `copy.json`'s snippets, the
text and worded attributes of its markup, the text between JSX tags; text a
script builds at run time is missed). A cheap model (Haiku on the host's
`claude` provider, one call per app) is shown only those words and the case's
prompt, the person's own words, and names each line a visitor would find odd:
one that answers a question nobody asked, explains the system, or denies
something nobody suspected (@yaks/copy `coldReader`).

The tally prints, for each variant, how many of its apps take each check, how
many draw no tic and how many odd lines its apps hold per app, and under each
attempt what its app takes, misses and shows, and each odd line. A score never
passes or fails an attempt. It is the other half of the context ratchet: the
smallest instructions that build the app taking the most of what yaks.app
offers.

`yak trial ablate <persona> --suite packages/trial/suites/standing.json` prints
a round file. It names the suite's cases by key and carries none of them, so
loading it never writes over a case the graph holds newer than your checkout's
suite file. Its variants are the persona as worn, the persona without each
document it contains (one variant apiece), and, with `--guided <file>`, the
persona as a model's migration guidance prunes it
(`{"drop": [ids], "add": "text"}`). Its bar names the whole persona as current.
Each variant's `sets` edit the persona where it lives: a variant without a
document takes `contains` off the edge that includes it (from the persona, its
base or a persona it includes), and the guided variant does that for each
document it drops and adds its text after the persona's own. Adopting one
changes what every session wearing the persona is told. Each variant's key
carries the persona's id and a hash of its text
(`<persona>@<hash>.-<document>`), so a later ablation never rewrites an earlier
one's variants. Run the cheapest cases first
(`--cases nan-summary,digest-schedule`).

### Qualitative cases

Some of what a candidate changes is judged by eye: an app's looks, how easy it
is to use, how clear it is. A qualitative case is a fixed prompt ("Make me a
recipe app.") wearing `rubric{questions, matter}`: one question per dimension,
keyed by its name, and the dimensions a win must hold (all, where none is
named). The standing suite keeps them beside its behavior cases (`recipe-app`),
and no behavior plan runs one.

Each candidate (a model, a persona, a technique) makes its result from the
prompt, and the result is set against the case's standing best, not against the
other candidates:

```sh
yak trial contest recipe-app <result> --ask <person>
yak trial tally recipe-app.<result>   # better, worse or the same per dimension
yak trial adopt recipe-app.<result>   # the result becomes the best
```

- The best is the result whose `best{case, at, by, via}` is newest. A case's
  first result becomes its best with no match.
- `trial_contest` plans a match round wearing `contest{case, best, candidate}`:
  one blind pair under each question, and a task assigned to the person asked
  that links `/trial/<round>`. A judge given with it compares each pair in both
  orders, and its verdicts count once it passes `passing{share}` on the person's
  taps.
- The outcome is read from the rows (./contest.ts), per dimension: better, worse
  or the same by the picks each side won, a pick of neither counting for the
  same, and not told while nobody has picked. It is a win when every dimension
  that matters is told, none is worse, and one is better. The tally says so, and
  `trial_adopt` on the round makes the candidate the best, and records it as an
  adoption.

The outcome is a pure reading of the rows:

```ts
import { equal } from '@yaks/testing'
import { contested, outcome } from '@yaks/trial/contest'

let rubric = { questions: { looks: 'Which looks better?' } }
let rows = contested({
  key: 'r',
  title: 'Recipes',
  kase: 'case',
  best: 'old',
  candidate: 'new',
  rubric,
})
let pair = rows.find((b) => b.pair)!.entity.eid
let tap = {
  entity: { eid: 'tap' },
  created: { by: 'ada' },
  preference: { first: 'old', second: 'new', chose: 'new', pair },
}
let got = outcome([...rows, tap], rubric)
equal([got.dimensions[0].call, got.win], ['better', true])
```

## Feature recall

Feature recall measures whether an agent handed a person's plain request reaches
for the feature that answers it. It asks real models and a live MCP server, so
it is run by hand or on a schedule and never by `deno task test` or CI. A miss
informs whoever writes the docs and tool descriptions; it blocks nothing.

An **ask** is a request in a person's words, with the keys of the features it
needs. A **sitting** is one agent's run at one ask. Coverage counts the
**declared features** with at least one ask. On yaks.app, declarations come from
the connector and its stores' tools (`tool:`), guide pages (`guide:`), browser
toolkit packages and kit exports (`package:` and `part:`), and the membership
vocabulary (`role:`, `ability:` and `component:app_role`).

- Write tool requests in the tool definition's `asks` array. Put package
  requests in `package.json` and kit requests in `// @ask Name "..."` comments
  next to the export.
- Write guide requests in the page's frontmatter, in `guide.asks` as
  `[{say, needs}]`. `needs` describes what the agent uses, never the guide page
  itself. It can name a tool, package, part, role or ability, or evidence such
  as `component:wake`, `file:worker.js` or `api:./api/blob`.
- Keep only requests spanning several features in `plugins/yaks-app/asks.json`.
- Join features with `|` where any one does what was asked:
  `component:deliver|component:form.notify`. `vocab:readers` is a rule written
  in an app's `vocab.json`, and `query:mail` a filter its code reads by.

Generate the catalogue and check coverage without a model or remote calls:

```sh
deno task content
yak trial features plugins/yaks-app/asks.json --coverage
```

The command lists each feature without a request. For a sitting, it gives an
agent the connected server's instructions and tools. It records writes without
sending them, and forwards read-only calls until the ask is answered or it
reaches its request limit. A selected feature counts even if its call was
refused. Reading a guide page is reported separately from using a feature.

```sh
yak trial features plugins/yaks-app/asks.json --provider claude \
  --model claude-haiku-5-5 --only 'payment account' --out .scratch/recall.jsonl
```

`--door both` (the default for yaks.app) runs the same requests separately
against the connector and an Operator. The Operator uses a subscription provider
(`codex` or `claude`), not a hosted space’s budget. For the connector,
`--tool_loading deferred` discovers schemas on demand; `--tool_loading upfront`
supplies all tool schemas and full instructions. Discovery alone is not a hit on
either door.

The Operator, and without `--url` the connector, are this checkout's, served in
memory. Each sitting gets a space of its own on the Plus plan and its writes are
really made there, so a later read shows them. The space holds the work the
request speaks of: the apps it names with a few records, and states such as an
open draft or an app in the trash (`plugins/yaks-app/feature-work.ts` and
`feature-furnish.ts`). A request that names no app finds a shop, and one to make
a new app finds an empty space. Photos, phone numbers, running builds, earlier
conversations and sandbox commands are not made, so a request about one of those
still finds nothing. Nothing it does reaches an outside service, apart from
reading npm packages. It has no browser (`app_preview` says so), sandbox, phone
provider or payments, and only the Operator has `code_mode`, whose nested calls
count as its own. With `--url https://yaks.app/mcp`, reads go to the live server
as the account `--as` names, and a write is recorded, answered `Done.` and not
sent. An agent that looks for what it made there finds nothing, so read its
misses with care.

With `--out`, each JSON line contains the sitting's calls, pages read, reply,
scores and the eid of its attempt. A miss in any sitting counts as a miss for
the ask; `--runs` sets how many times to repeat an ask that hits. Coverage
measures whether a request exists, not whether an agent passed it.

Sittings keep to an account's weekly pace as [a round](#running-a-round) does,
and `--force` means the same here.

An Operator's sitting may make 48 model requests and a connected agent's 24;
`--requests` sets another limit. A sitting stopped at its limit short of a
feature is **cut off**. It says nothing of the features it had yet to reach, so
it is left out of recall and files no task. Its attempt has `trace.incomplete`
and no pass or fail. `--except <pattern>` leaves out the requests whose words
match a regular expression.

Each sitting is saved as a `writing` attempt in the door's round. The request is
its `case{body, behavior}`; `behavior` records the door and needed feature keys.
The exact offer is stored as JSON in `variant.body`: instructions, tool
definitions and the loading mode for a connected agent. The attempt records its
calls, guide pages in first-read order, request count, reply and `usage`. Its
`output` records pass or fail and the missed feature keys. The Trials page
counts these attempts alongside other trials.

`--due <n>` selects requests whose hash differs from their last attempt's at
that door on that model, followed by `n` of the rest: those cut off at their
last attempt, those never run there, then the least recently run. A request cut
off twice running waits its turn among the least recently run. The hash covers
the request, what the agent is shown of each needed feature, the guide pages it
read or the request is written beside, and the connected agent's instructions.
`--file <project>` files one task per missed feature and door if none is open.
The task's `recall_miss.sitting` points to the attempt.

```sh
yak trial features plugins/yaks-app/asks.json --provider claude \
  --model claude-sonnet-5-6 --due 10 --file P-12
```

`--due 0` sits only what changed. To run that after landings, give a wake
[@yaks/git](../git/README.md#landing-a-branch)'s `path_watch{root, paths}` over
the guide, the instructions and the tools' vocabularies, and a `while` on its
`path_landed`.

## Edits

An **edit** changes one **part** of what an agent reads: `{part}` leaves the
part out, and `{part, with}` puts the text `with` in its place. The edited text
is a variant. Its `variant{from}` names the unedited variant, and
`variant{edits}` lists the edits.

| Part                     | What is edited                                     | Command              |
| ------------------------ | -------------------------------------------------- | -------------------- |
| a document's id (`M-96`) | a document a persona contains, or its own text     | `yak trial ablate`   |
| `skill:<title>`          | a skill a persona contains, as the persona says it | `yak trial ablate`   |
| `instructions`           | the connector's instructions                       | `yak trial features` |
| `tool:<name>`            | the tool; `with` replaces its description          | `yak trial features` |
| `guide:<page>`           | the page, as the `guide` tool answers it           | `yak trial features` |

Both commands take `--leave <part>` and `--replace <part>=@<file>`, each as
often as needed. `yak trial ablate` writes one variant per option.
`yak trial features` makes every edit at once, in one offer, and works with the
connector only.

```sh
yak trial ablate <persona> --suite packages/trial/suites/standing.json \
  --leave M-96 --replace M-57=@.scratch/shorter.md > r1.json
yak trial features plugins/yaks-app/asks.json --provider claude \
  --model claude-haiku-5-5 --only 'finance team' --leave tool:role_set
```

Adopting a replaced document puts a new document in its place in each persona
that holds it. The new one `cites` the old, whose own words stay as they were.

An edit is made in what the runner shows the agent, so the persona and the live
server stay as they are. Other text that mentions the part is unchanged: with a
tool left out, a guide page can still name it.

```ts
import { equal } from '@yaks/testing'
import { edited } from '@yaks/trial/edit'

let door = {
  instructions: 'Build apps.',
  tools: [{ name: 'role_set', description: 'Define a role' }],
}
let { handed, variant } = edited(
  { handed: door, from: 'whole', say: (d) => JSON.stringify(d) },
  [{ part: 'tool:role_set', with: 'Say who may see what' }],
)
equal(handed.tools[0].description, 'Say who may see what')
equal(variant.from, 'whole')
equal(variant.edits, [{ part: 'tool:role_set', with: 'Say who may see what' }])
```

## Changes

A **change** is one write to a text agents read: a persona's own words, a
document a persona contains, or a skill's instructions. `change_trial`
(./effects.ts) runs after each such write, where the stack turns it on
(`{use: '@yaks/trial', with: {changes: true}}`), and `yak trial change <part>`
runs the same in the foreground (./change.ts).

1. The journal gives the words before and the words now, and who wrote them. A
   text with no earlier words runs nothing.
2. The two texts are the persona as worn with the old words and as worn now; for
   a skill's instructions, the old text and the new. The persona is the one
   whoever made the change wears, where it says the part, else one containing
   it. Nothing is tried alone or against no instructions.
3. The cases asked are the critical and regression cases that bear on the part
   (`yak trial cases`, `yak trial bearing`): those it was shown to hold up,
   those that `checks` a behavior it `shapes`, and those run under its skill.
   Each is asked on the cheapest model it stands on. A part no case bears on
   runs nothing and says so.
4. Each round's bar is a probe with the old text as `against`, counted as in
   [Counting runs](#counting-runs): the new words are worse at a case at their
   first miss, and no worse only after their passes.
5. Whoever made the change is knocked with helped, hurt, no difference or can't
   tell, the cases worse and better with their runs, and the dollars at list
   price. All of one change's rounds share a cap of $5.

It refuses no write and undoes nothing. Where a plan has no room, the attempts
stay owed and the run waits 30 minutes without spending a try. Running it again
for the same change lands on the same rounds and asks only what is owed.

```sh
yak trial change M-96 --dry   # which cases would run, on which model
yak trial change M-96 --cap 2
```

## Behavior map and ablation

Every part of a persona was written to bring about or stop something an agent
did. The graph keeps that as a map:

- `behavior{}` + `doc{title}`: something agents do or should not do, in a line
  ("Each ask is done, none dropped or folded into another"). It `cites` the
  corrections it comes from: a person's words, the memory that holds them.
- `shapes`, an edge from a part (a document a persona contains or reads, a
  skill) to the behavior it was written for.
- `checks`, an edge from a case to the behavior it checks. A case that checks
  none stands for itself.

`yak trial map` reads the `shapes` edges from what is recorded (./map.ts). For
the personas' own text, each document they carry or read, and with `--skills`
each skill, Haiku 5.5 is handed the part's words, its memory's `context`,
whether it is `feedback`, the entry its words came from (the part itself where
it is an entry, else the earliest entry of the person it corrects holding its
first quoted line) with the entry that entry answered, the commits that name it
or touched a skill's file, and every behavior that exists. It names the
behaviors the part was written for, written as `shapes` edges, and lines for any
none covers, written as new behaviors that `cites` the part's entry and, where
it is feedback, the part. A part that already shapes something is skipped, so a
rerun maps only new parts; A person corrects the map by editing these rows.

```sh
yak trial map <persona>,<persona> --skills --dry   # print what it would write
```

`yak trial merge` tidies the map (./merge.ts). With `--to`, Haiku 5.5 is handed
every behavior and names the groups that say the same thing, then, with those
merged, each part with the behaviors it is linked to and names the ones its
words plainly aim at; the plan, merges and the links to drop with their titles,
is written to that file to be checked and edited. With `--from`, a checked plan
is written: each group keeps its first behavior (one a case checks, where there
is one), the rest fold into it with every `shapes`, `cites` and `checks` link
moved onto it, and each dropped link goes.

```sh
yak trial merge --to .scratch/plan.json     # propose; read and edit the file
yak trial merge --from .scratch/plan.json   # write it
```

What each part holds up is read from every graded attempt in the graph,
whichever round ran it, by case and by model with its effort, and never stored
(./evidence.ts, ./bearing.ts). A part **bears** a case on a model when the case
passes with it and fails without it ([Counting runs](#counting-runs)):

- **bears**: the text with the part has its passes, and the text without it
  missed; `alone` when the part was changed by itself, else `within` the
  smallest group that missed.
- **idle**: a text without the part passed.
- **untold**: too few runs, or no case that ran checks a behavior the part
  `shapes`.

Ask from either end:

```sh
yak trial bearing --part M-96            # what it holds up, on which models
yak trial bearing --case digest-schedule # what holds it up
```

`told` reads each edited text's call at each case, and `bearing` what they say
of each part:

```ts
import { equal } from '@yaks/testing'
import { bearing, halves, told } from '@yaks/trial/bearing'

equal(halves(['a', 'b', 'c', 'd']), [['a', 'b'], ['c', 'd']])
let cell = (variant: string, passed: number, tried: number) => ({
  variant,
  case: 'digest',
  model: 'haiku',
  runs: [passed, tried] as [number, number],
  rounds: new Set<string>(),
})
let [row] = bearing(told({
  cells: [cell('whole', 16, 16), cell('without-p', 0, 1)],
  edits: new Map([['without-p', { from: 'whole', parts: ['p'], swapped: [] }]]),
  bare: new Set(),
}))
equal([row.part, row.holds, row.model, row.within], ['p', 'bears', 'haiku', 1])
```

A bisection finds the parts that bear without one variant per part: leave out
each half, keep the halves that did no worse, halve again those that did worse,
run again those it could not tell, and stop when each part that bears is left
out alone. Idle is said of each part on its own, and two idle parts can hold a
behavior up between them, so the last round leaves out together every part idle
at every case and for every behavior it shapes; only that variant is adopted. A
part idle on every behavior the cases measure is still kept while a behavior it
shapes goes unmeasured. Every round before the last is a probe (`bar{probe}`):
its verdicts feed the bisection, and a win in it adopts nothing.

The cases and model are those the persona is critical on
([Calibrating cases](#calibrating-cases)): `--cases` and `--model` name them,
and each round is keyed by the persona, the model and its place in the
bisection.

```sh
yak trial ablate <persona> --suite packages/trial/suites/standing.json --halves \
  --model claude-haiku-5-5 --cases digest-schedule,ask-after-topic > r1.json
yak trial load r1.json && yak trial run <r1> --cap 5
yak trial ablate <persona> --suite … --model claude-haiku-5-5 --cases … --after <r1> > r2.json
# … until it prints "nothing left to cut"
yak trial bearing --part <document>
```

The rounds share the whole persona's variant (its key is the persona's id and a
hash of its text), so its attempts count for every round. The persona must hold
still while a bisection runs: edits wait as proposals until it is done.

A case both texts miss says nothing of any part, so it is left out of every
call.

Where the model does better with no persona than with the whole one, the bar is
reversed to find the parts that hurt: `--hurts` with `--after` halves again each
group the persona did better without (a case it misses whole), and once each is
left out alone it names them. When the harm is spread over both halves of a
group, neither half alone does better; `--leave <document>+<document>` names the
groups to leave out by hand, one variant each ([Edits](#edits)). Both are
probes, so a win adopts nothing.

```sh
yak trial ablate <persona> --suite … --halves --model claude-haiku-5-5 --cases nan-summary > r1.json
yak trial ablate <persona> --suite … --model claude-haiku-5-5 --cases nan-summary --after <r1> --hurts > r2.json
yak trial ablate <persona> --suite … --model claude-haiku-5-5 --cases nan-summary --leave <document>+<document> > r3.json
```

### Ablation cost

An arm that fails usually costs a run or two, and one that passes costs
`--passes`. Leaving each of N parts out alone takes N+1 variants. A bisection
takes about 2k·log₂(N/k) variants for k parts that bear, so it costs less where
few parts bear.

### Calibrating cases

A calibration round (./calibrate.ts) runs every behavior case under the persona
as worn and under no instructions, on one model. A case that passes with the
persona and misses without it is critical there. The round states no bar, so it
adopts nothing. The next model up is asked only the cases every cheaper one
missed with the persona (`--after`), since a bigger model passes a bare case at
least as often. `yak trial cases` then says how each case stands.

```sh
yak trial calibrate <persona> --suite packages/trial/suites/standing.json --model claude-haiku-5-5 > h.json
yak trial load h.json && yak trial run <h> --cap 1
yak trial calibrate <persona> --suite … --model claude-sonnet-5-5 --after <h> > s.json
yak trial run <s> --cap 1
yak trial cases
```

A case marked `held_out` in the suite file (its row wears `held_out{}`) is kept
apart from tuning: a calibration or an ablation leaves it out unless `--cases`
names it, so whoever tunes a text never sees how it did there. When the text is
finished, `--held` runs only those cases:

```sh
yak trial calibrate <persona> --suite packages/trial/suites/standing.json --model claude-sonnet-5-6 --held > check.json
```

A pass on cases a text was tuned on says less than it looks, since the text can
come to read like them. So don't open the held-out cases while writing or tuning
a text, and never take an example for a text from one. The standing suite holds
out five writing-for-agents cases: `handoff-mid-work`,
`instructions-nightly-agent` and `tool-description-stakes`, where the right text
is goals and facts, and `persona-fixed-policy` and `fix-rule-where-goal-failed`,
where it is a plain rule and leaving it out is the miss.

A case that passes bare everywhere needs a harder moment or is not about the
persona. One that fails whole on every model may have fixtures a model cannot
get past, such as a path no fixture answers.

## Summary voids

A document that `summarizes` another (an edge from the summary to its original)
stands in for it where a persona carried it. An agent that still opens the
original after that has found the summary lacking:

```sh
yak trial voids
```

For each summary, how many times agents opened the original since the summary
stood (graph_show, read_open or persona_read naming its eid, handle or number),
in how many sessions and when last (./voids.ts). None is a summary that has held
so far; any is a void. That it held without regressing is the other half: the
behaviors the original `shapes`, trialed with the summary in its place.

```ts
import { equal } from '@yaks/testing'
import { voids } from '@yaks/trial/voids'

let [got] = voids([{
  summary: 'short',
  original: 'long',
  names: ['long'],
  since: '2026-01-01T00:00:00Z',
}], [{ at: '2026-01-02T00:00:00Z', args: { id: 'long' } }])
equal([got.holds, got.reads], ['void', 1])
```

## Adoptions

Every adoption, by `trial_adopt` or on a round's win, is a row beside the change
it made (./adopt.ts):

```
adoption{what, round, target, from, to, before, after, verdict, sets, restores, reverts, at, by, via} + doc{title}
```

- `what`: `instruction` (a skill round's text), `persona` (a behavior round's
  setup), `model` (the variants asked different models) or `best` (a contest's
  result became its case's best).
- `target`: the first entity its `sets` wrote, the skill whose `content{body}`
  was written, or the case.
- `from` and `to`: the variant or result replaced and the one adopted. In a
  behavior round `from` is the setup its bar names as current; in a skill round
  it is the skill's adopted variant before.
- `before` and `after`: the instructions as written over and as written.
- `verdict`: what the round said of `to` then: passes against the current
  setup's, the rise in tokens, and both instructions' size, or a contest's call
  on each dimension.
- `sets` and `restores`: the variant's rows as written, and the rows that put
  back what they wrote over, read just before: each property's value then,
  `null` where it had none (./adoption.ts `restoring`).
- `doc{title}`: what changed in a few words, `Shorter, for pitching`.

`restoring(sets, held)` is what puts the held values back:

```ts
import { equal } from '@yaks/testing'
import { restoring } from '@yaks/trial/adoption'

let sets = [{ entity: { eid: 'p' }, helper: { model: 'b', effort: 'low' } }]
let held = [{ entity: { eid: 'p' }, helper: { model: 'a' } }]
equal(restoring(sets, held), [
  { entity: { eid: 'p' }, helper: { model: 'a', effort: null } },
])
```

`trial_revert` undoes one by writing the change backwards as its own adoption,
which `reverts` the first: its `restores` are written, or the skill's text goes
back to `before`, and the variant loses `adopted`; or the result loses `best`,
so the one before stands again. The revert's own `sets` and `restores` are the
first's swapped. Whether an adoption is reverted is read from the rows.

`yak trial adopted [since]` says the adoptions since a moment (a week by
default), newest first, a line each.

## Adopted page

The sidebar's **Adopted** (`/adopted`, ./adopted-page.ts) lists every adoption,
newest first, in a browser and a terminal: when, what changed (its title and
`what`, and `reverted` where it was), the verdict in a line
(`passes 9/10 (up to 39% may miss), was 8/10 (up to 51% may miss) · tokens -12% · instructions 2900 tokens (was 3100)`),
who, and a **Revert** button that calls `trial_revert`.

An adoption's page shows what changed: the instructions as a diff (@yaks/ui
`Diff`), the model each side's attempts asked, or the best before and after.
Below it are the round that decided it and the attempts on either side, each
mark opening its attempt's page.

## Trials page

The browsing app's sidebar offers **Trials** (`/trials`), in a browser and a
terminal (./views.ts, ./grid-page.ts). It lays out every attempt that returned
by what it ran with, read from the rows and never stored (./grid.ts):

- One section per skill, across all its rounds (the standing suite's, the recall
  case's scores among them), and one per round that develops no skill (the
  recall detail round, question by question).
- In each, a row for each case and set of inputs: the variant, the model, and
  the persona and tools where any attempt had them. A section whose attempts all
  ran one set names it once above the table. `Every case` totals each set.
- Each row says how many passed of those graded (a behavior attempt by its own
  grade, a benchmark attempt by its judges', every one of them, a recall score
  by each of its questions), the mean input and output tokens of an attempt, and
  the dollars at list price.
- `adopted` marks the variant that is the skill's text now, its latest
  `adopted{skill}`. `best` marks the inputs that did best on a case: those of
  its standing best result (the newest `best{case}`) where an attempt is one,
  else the largest pass share they can claim at the attempts made (the 95%
  Wilson lower bound, so two of two does not outrank nine of ten), then the
  fewest tokens.
- Each mark (✓ passed, ✗ failed, · not graded) opens its attempt's page: what it
  ran with, the tool calls it made, its grades and what it said. `list` opens
  the same attempts as a query, to narrow further.

## Skill trials

A skill is developed by rounds. Writers are each handed one candidate text of
the skill and one case, a person taps through pairs of what they returned,
judges score the rest, and the tally of both plans the next round. Whoever runs
the writers writes a round file; everything after that is rows.

| on an entity                                                                         | what it is                                                                                                                  |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `round{skill, parts}` + `doc{title}`                                                 | one round: the skill it develops (a @yaks/persona `skill{…}` row) and the parts every attempt returns                       |
| `writers{task, skilled, rule}`                                                       | on a round: the wording its writers are given                                                                               |
| `using{provider, model, effort}`                                                     | on a round or a judge: the model asked (@yaks/session)                                                                      |
| `variant{body, theory, source, licence, from}` + `doc{title}`                        | a candidate text of the skill, installed nowhere                                                                            |
| `case{body, base}` + `doc{title}`                                                    | what a writer is handed; cases with one `base` are about one thing                                                          |
| `riddle{name, aliases, forbidden, forbidden_exact, group}`                           | on a case: a judge guesses what the attempt describes                                                                       |
| `found{name, source}`                                                                | on a case: something its maker published, kept to learn a judge's taste                                                     |
| `writing{round, case, variant, persona, run, model, at, ms, reply, output, session}` | what one writer returned, beside @yaks/model's `usage{input_tokens, output_tokens}` and `cost{dollars, reported}`           |
| `pair{round, a, b, ord, question}`                                                   | two sides planned for comparison under one question; a side is any entity                                                   |
| `known{winner}`                                                                      | on a pair: its winner was settled when it was planned (a planted known answer)                                              |
| `held_out{at, by, via}`                                                              | on a pair: a person's tap on it is kept from every selector's examples; on a case: no round that tunes a text runs it       |
| `preference{first, second, chose, pair, judge, why}`                                 | one comparison of the `pair` it names; no `chose` is neither, no `judge` is a person's tap, by its `created.by`             |
| `grabbed{attempt}`                                                                   | its `created.by` found the side appealing on its own                                                                        |
| `judge{taught, form, shown, question, cap}` + `doc{title}`                           | an automated judge; `taught` when it was handed a person's taps as examples; one that guesses says how and what it is asked |
| `guess{attempt, judge, form, model, guesses, among, rank, cap, leaked, session}`     | one judge's guesses at a riddle attempt                                                                                     |
| `passing{share, at, by, via}`                                                        | on a round: how much of the known answers a judge must get right before its verdicts count                                  |

### Pairs and questions

A pair's two sides are any two entities: two attempts, two images
(`artifact{address, media_type}`), two drafts (`doc{title, body}`). A pair asks
one `question` of them ("Which says it better?", "Which looks better?"), and the
same two sides are one pair under each question asked. That is how copy and
layout are judged apart: where two drafts differ in one, a single question does;
where one change moves both, the same two drafts are matched under each. A pair
with no question asks which a judge would rather have as a whole.

A pair's eid is derived from its round, its two sides and its question, and a
`preference` names the `pair` it answers, so the question is read off the pair.
A round file gives a pair's question as a third element:
`["a", "b", "Which says it better?"]`, and the same in `known` and `compared`. A
pair of sides that are not attempts is written as rows,
`pair{round, a, b,
ord, question}`.

### Rating

`@yaks/trial/rating` rates the sides of a round's pairs from the `preference`
rows, never stored: Bradley-Terry on the Elo scale, where a side rated 400 above
another is expected to be chosen ten times in eleven. Each side starts with half
a win and half a loss against a fixed side rated 0, so one choice does not rate
it without limit. Neither orders nothing and is no game. Each question is rated
on its own.

The rating picks the next pair. Of the pairs not yet played, the next is the one
whose sides are rated nearest, then the one whose sides have played least. A
pair whose winner the rating already expects at least nine times in ten (`SURE`)
is settled and is not played, so a judge who chose consistently is not asked
every pair.

```ts
import { equal } from '@yaks/testing'
import { next, rate } from '@yaks/trial/rating'

let games = [
  { a: 'x', b: 'y', chose: 'x' },
  { a: 'x', b: 'z' },
  { a: 'y', b: 'z' },
]
equal(Math.round(rate(games).get('x')!), 131)
// z has not played, and x and y are as near it.
equal(next(games), 1)
```

Variants, cases, attempts and what judges them are kept out of embedding, and
their text is in their own components, not `doc{body}`, so no agent meets a
candidate skill or a pitch unasked in a search.

A person's own attempt has no `variant`, `persona` or `model`: its writer is its
`created.by`. An automated judge writes the same `preference` rows a person does
and names itself in `judge`. A row that names no judge is read as a person's
tap, and a person's tap is an answer every judge is scored against, so a model's
row always names one.

```sh
yak trial load rounds/r1/round.json  # rows; loading again replaces them
yak trial run copy-r2 --cap 20       # ask the writers and judges it still owes
yak trial adopt copy-r2 plain        # the variant becomes the skill's text
yak trial compare copy-r1 taught     # plan a pair judge over a round's pairs, both orders
yak trial tally copy-r1              # what the round's rows say, as text
yak trial pass copy-r1 0.8           # what a judge must get right; a person's to set
yak trial hold copy-r1 0.25          # keep a quarter of the pairs from selectors
yak trial drop copy-r1               # the round and what only it used
```

A round file is JSON: `key`, `title`, `skill`, `output` (the parts), `persona`
(the id of the persona a `persona: true` writer carried), then `variants`,
`cases`, `attempts`, `judges`, `pairs`, `known` and `guesses`, each naming the
others by `key`, and for a round still to be run `using`, `writers` and `plan`
(`RoundFile` in ./skill.ts). The file names its skill by title, and the load
refers the round to the skill row found again as `skill:<title>`, making one
where none is. The round is found again as `round:<key>`, a variant as
`variant:<skill>:<key>`, a case as `case:<skill>:<key>` and a judge as
`judge:<skill>:<key>` (@yaks/alias), so a later round's file reuses one by
naming its key, and one that restates it replaces its text. Give a changed
variant a new key and say what it came `from`. Attempts, pairs and guesses are
on eids derived from the round's key and their own. A guess that names no judge
is given the round's own guessing game in its form (`<round>.guess-open`).

### Running a round

A round's file can plan what nobody has written yet. An attempt with no `output`
and a guess with no `guesses` are planned rows, and `plan` writes them out: one
attempt for each case, variant, arm and run, and one guess of each for every
judge it names. With `paired: true` it also plans a pair of every two variants'
attempts at one case, arm and run. A planned row is no attempt yet: the page and
the tally leave it out until it returns. A skill the graph keeps under the
file's title, never trialled yet, is the one the round develops: the load names
it `skill:<title>` rather than making another.

````jsonc
{
  "key": "copy-r2",
  "title": "Round two",
  "skill": "copywriting",
  "output": ["headline", "brief", "description"],
  "persona": "<persona id>",
  "using": { "provider": "claude", "model": "sonnet" },
  "writers": {
    "task": "Write a pitch … as JSON in a ```json block with the keys \"headline\", \"brief\" and \"description\".$rule\n\n-----\n$case\n-----\n",
    "skilled": "You have been given a skill … \n-----\n$skill\n-----\n\nWrite a pitch …$rule\n\n-----\n$case\n-----\n",
    "rule": "\n\nThe sheet leaves out the company's name on purpose …"
  },
  "judges": [{
    "key": "headline",
    "title": "The headline alone",
    "form": "open",
    "shown": ["headline"],
    "cap": 10,
    "question": "Below is a pitch … Which company is it? … {\"guesses\": [\"...\"]}\n\n-----\n$output\n-----"
  }],
  "plan": {
    "variants": ["none", "candid"],
    "cases": ["make"],
    "personas": [false, true],
    "runs": 2,
    "judges": ["headline"]
  }
}
````

`yak trial run <round> --cap <dollars>` then asks what the round owes, `--jobs`
at a time (six by default): the writers, then the judges of what was written.

- **Every word is the round's.** A writer is given `writers.task`, or
  `writers.skilled` when its variant has a text, with `$case`, `$skill` and
  `$rule` filled in; `rule` is said only where the case is a `riddle`. A judge
  is given its `question` with `$output`, the parts it is `shown` (all of them
  where it names none). In the `among` form `$sheets` is the text of every case
  in the riddle's group under a letter, in an order the case decides, and `$n`
  how many. The runner holds none of the wording. It reads a reply as its last
  `` ```json `` block: an object with a key for each of the round's parts from a
  writer, `{"guesses": [names]}` from an `open` judge, `{"ranking": [letters]}`
  from one choosing `among`.
- **Who answers is the run's one boundary** (`Asking` in ./run.ts). On a machine
  that runs sessions (`sessions`), each call is a session, asked once and
  offered no tools (`sending{tools: []}`). @yaks/spawn starts such a run bare:
  none of its provider's tools, settings, instruction files, skills or MCP
  servers, in an empty directory. The persona arm differs by one thing: its
  session selects the round's persona, which reaches the provider through its
  instruction flag. A host that runs no sessions asks a model directly
  (`asking`): one request, the call's words as the person's turn, no tools, at
  most `TOKENS` written. A refusal there (a spent budget, an unknown model)
  stops the run; a failure that may pass leaves its call for the next. A
  behavior attempt that meets a failure that may pass (a spent plan window)
  stops the run too, rather than being scored as incomplete.
- **It says the cost first**: the mean of what earlier rows of the kind cost (a
  writer by arm, a judge by form) for each call owed, at list price, and where
  no row says, the most a call can cost at its model's price. It asks nothing
  more once what it spent, with what the calls going are expected to, would pass
  the cap. `--cap 0` says the cost and asks nothing.
- **A row is written as its call returns**, with `usage` and `cost`. Under
  sessions, the row names its session in the write that asks, so a run stopped
  part way loses nothing: the next reads what each session said since and asks
  only what never returned. A reply with nothing readable is kept on the attempt
  as `reply`, and the next run asks again.

A round can be loaded and run in code. Here the graph is in memory and the model
is a stand-in:

```ts
import { equal } from '@yaks/testing'
import { load } from '@yaks/trial/round'
import { asking, run } from '@yaks/trial/run'
import { open } from '@yaks/trial/testing'

let g = await open()
let { round } = await load(g, {
  key: 'r1',
  title: 'Round one',
  skill: 'copywriting',
  output: ['headline'],
  using: { provider: 'claude', model: 'sonnet' },
  writers: { task: 'Write a headline.\n$case' },
  variants: [{ key: 'plain', title: 'Plain', body: '' }],
  cases: [{ key: 'bakery', title: 'A bakery', body: 'Bread, daily.' }],
  plan: { variants: ['plain'], cases: ['bakery'], personas: [false] },
})

let fence = '`'.repeat(3)
let model = async (req: { model: string }) => ({
  id: 'r',
  model: req.model,
  items: [{
    kind: 'assistant' as const,
    text: `${fence}json\n{"headline": "Bread today"}\n${fence}`,
  }],
  usage: { input_tokens: 10, output_tokens: 5 },
  cost: 0.001,
})
let answering = async () => ({
  model,
  name: 'sonnet',
  price: { input: 1, output: 1 },
})

let ran = await run(g, round, { cap: 1, asking: asking(g, answering) })
equal([ran.asked, ran.returned, ran.left], [1, 1, 0])
```

### Running a round as an effect

A round's cap, `capped{dollars, at, by, via}`, is the most its calls may cost in
all, counting every call of it that carries a cost. Setting it owes `round_run`
(./effects.ts), which runs the round to the cap: a run cut off part way is run
again by the pool, asks only what is left, and counts what was spent against the
cap, so a cap is never spent twice. Runs of one round go one after another, each
reading the cap as it starts.

`running(g, asking)` is the handler, over whatever `Asking` the host gives each
round; the `./effects` facet gives yak.sh its own, sessions on this graph.
yaks.app gives a space's Operator store one that asks the space's providers,
charged to the space that set the cap. `yak trial run` is the same run in the
foreground, with a cap on that run alone.

A host may also give the tools a `notice`: what whoever brings a round's cases
hears before it runs, which `trial_plan`'s answer and `trial_cap`'s quote carry.
yaks.app says there that once a member picks in the round, its cases and outputs
show on the skill's public page.

| tool            | what it does                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| `trial_plan`    | plans a round from its file, refusing any attempt or guess with results: only a run writes those           |
| `trial_match`   | plans a round of matches between any sides, with a judge to compare them where one is given                |
| `trial_pairs`   | shows a person the next pairs to pick between, numbered, the closest by their own picks first              |
| `trial_pick`    | records their pick in one of those pairs, as theirs; picking again changes it                              |
| `trial_contest` | sets a result against a qualitative case's standing best, one pair per dimension, and asks a person to tap |
| `trial_cap`     | says what the round owes and has cost so far; with a cap above that, sets `capped` and the round runs      |
| `trial_adopt`   | makes a variant the skill's text (`content{body}`) and marks it `adopted{skill}`: the skill's next version |
| `trial_revert`  | undoes an adoption, writing its own adoption row that `reverts` it                                         |
| `trial_adopted` | says the adoptions since a moment, a line each                                                             |

### Judging page

`yak serve` answers `/trial/<round>` with the page a person taps through the
round's pairs on, made for a phone. Several rounds are named with commas and
shown one after another: `/trial/taste1,copy-r1`. It shows one pair at a time,
each shuffled, under its question, with nothing that says which variant, persona
or model made a side, and no title where the case is a `riddle` or `found`. Each
side is drawn through @yaks/render's `Side` view (`@yaks/trial/sides`): an
attempt's first two parts show and the rest fold behind "Read the rest", an
image shows as itself, a document as its title over its paragraphs. The deck
hands the page only those components of a side (`shown`).

The next pair is the one the rating of the person's own taps picks, each round
and question rated apart. When none is left to play, the page says how many were
chosen, skipped, and settled by the person's other choices.

- A tap on a side, or on Neither, writes
  `preference{first, second, chose,
  pair, why}` and moves on. The why is
  optional, and typed before the tap.
- "Grabs me" on a side writes `grabbed{attempt}`; a second tap deletes it.
- "Add a pitch of my own" writes a `writing{round, case, output}` with no
  variant, and the deck sets it against three of the round's attempts about the
  same thing.

Each is written the moment it is tapped, through `/web/apply`, so its
`created.by` is the graph's configured person. A write that fails is kept in the
browser and sent again. Opened again, the page starts at the pair the rating
picks, and Back goes through the pairs chosen before. The same address asked
with `accept: application/json` answers the decks (`deck` in ./skill.ts).

### Match rounds

A round of matches (`@yaks/trial/match`) develops no skill and has no writers:
its sides are whatever is to be chosen between, by eid (drafts of an app,
images, documents), and each two of them are a pair under each question asked.
People tap between them, and a judge of the `pair` form, given with the round,
compares each pair in both orders once a cap runs it. `trial_match` plans one
(`matched`), and planning again with the same key lands on the same rows.

Where each side stands is `places(all)`: rated under each question apart from
every person's taps and the verdicts of each judge that passed the round's known
answers, highest first, never stored. `measured(place, of)` says it in a line a
decision's choice carries, and `trial_tally` on a match round lists every side
that way, the first `few` (four) marked as the ones to offer.

```ts
import { equal } from '@yaks/testing'
import { matched, measured, places } from '@yaks/trial/match'

let made = matched({ key: 'r1', title: 'Covers', sides: ['x', 'y'] })
let pair = made.find((b) => b.pair)!
let tap = {
  entity: { eid: 't' },
  created: { by: 'ada' },
  preference: { first: 'x', second: 'y', chose: 'x', pair: pair.entity.eid },
}
let [first] = places([...made, tap])
equal(
  measured(first, 2),
  'First of 2 by its rating, 131: chosen in 1 of 1 pick by 1 person',
)
```

### Picking

`@yaks/trial/pick` is a round as one person taps through it, for a host with a
page of its own. `rounds(graph, person)` lists the rounds with pairs and how
many are left for them. `tapping(graph, person, round)` answers the pair to pick
in next, how many are left, and where each side stands.
`pick(graph, person,
round, n, {chose, why})` writes their pick in pair `n` as
one `preference` row of theirs, so picking again changes it. `trial_pairs` and
`trial_pick` do the same in a conversation; a host whose calls are written by
someone acting for the person lends the tools `picker`, the person's eid.

### Known answers

An automated judge earns trust the way a new reviewer does: answers already
settled are slipped in among the rest, unmarked, and the judge must get them
right before anything else it says is used.

A **known answer** is a pair whose winner is settled, and there are two kinds:

1. **A person's tap.** Every `preference` with a `chose` and no `judge` is one,
   from the moment it is written. A pair a person called neither, or that two
   people chose differently in, is not known.
2. **A planted pair.** A pair wearing `known{winner}`, such as something
   published set against a deliberately weak rewrite of the same facts. A round
   file lists them under `known`, the winner first, and the loader places each
   among the planned pairs. A person's tap on a planted pair outranks the plant.

`.pair .known` and `.preference !.preference.judge` tell known from unknown.
Nothing a judge is handed does: `deck(all, judge)` is the same cards for a
person and for an automated judge, each carrying that judge's own verdicts and
nobody else's.

**A judge's pick of a pair** is read from its own rows (`picker` in ./skill.ts):

- A judge that compares two attempts writes a `preference` naming itself, and
  its pick is the attempt it `chose`.
- A judge that scores one attempt at a time, like the guessing game, picks the
  attempt it was less far from right on: in the open form the one it guessed in
  fewer guesses, taking the mean over its guesses at each and counting a miss as
  its cap plus one; in the among form the one it picked right more often. So the
  guessing game sits a known pair only when it has guessed at both of its
  attempts, and both must be attempts at a `riddle` case.
- Neither, or the same score for both, is a verdict that agrees with no answer.

A judge of the `pair` form compares: it sees two sides as A and B, and the
pair's question as `$question`, and answers `{"chose": "A", "why": "..."}`, or
`"neither"`. It reads words: an attempt's parts it is `shown`, a document as its
views draw it in words, and a side this graph does not hold (a draft kept in
another store) as the host's `Asking.see` gives it. A side with no words, an
image, is not compared, so `yak trial compare` plans it only over pairs of
attempts and documents. A round's file lists `compared: [{judge, pairs?}]`, and
each pair of the file (or the `pairs` named) is planned in both orders, so a
judge that leans to the first or second it is shown splits and agrees with no
answer. Each verdict is a `preference` naming the judge, planned until it has a
`chose` or a `why`; `yak trial run` asks it like any other judgement.

A judge **passes** a round when its pick is the winner on at least the round's
`passing{share}` of the known answers it sat. That share is a person's to set
(`yak trial pass <round> 0.8`), and the tally says who set it. With no share
set, or no known answer sat, no judge has passed. Nothing is refused on a
failure: the tally prints the judge apart.

**Held out.** A selector is a judge built from a person's taps
(`judge{taught:
true}`), so those taps cannot test it.
`yak trial hold <round> <share>` marks that share of the round's pairs
`held_out`, choosing among pairs nobody has tapped yet, so the split is rows
written before the taps and is the same on every run. `examples(all, person)` is
what a selector is handed: that person's taps less every held-out pair's. A
judge handed known answers as examples (`judge{taught}`) may be handed any that
is not held out, a planted one as well as a tap, and is scored only on the known
answers held out.

### Measured round results

`@yaks/trial/measured` reads one round's rows (`gather`) as a public page shows
them: the variants compared, with how often a person chose each; the cases,
leaving out the title and text of one that is something its maker published;
every output; how many people picked and how many picks; the automated judges
that passed the round's known answers; and the variant people rated highest
(./rating.ts, their taps rated as if between variants), when one led. A round is
measured once a person has chosen between two of its attempts.
`measured(all, ran)` leaves out an attempt a model wrote that `ran` rejects,
with every tap on it, so a page shows only the platform's own runs.
`versions(rounds)` is each variant that became the skill's text (`adopted`),
oldest first, with the variant it was changed from and the round it won, where
it won one. A winner nobody adopted is no version.

### Tally

The tally first counts a person's taps under each question they answered, for
each variant, persona arm and case: attempts, comparisons shown, its rating (the
comparisons rated as if between the two variants, arms or cases; `-` where it
was in none against another), neither and grabbed. Then:

- every side a person chose between, by its rating under each question;
- the round's known answers, how many pairs are held out, and the passing share;
- each judge: how many known answers it sat, how many it agreed on, and whether
  it passed, failed, is untested or has no passing share to meet;
- each judge that passed, with its verdicts on the pairs that have no known
  answer (`judged`, `picked`) and, for a guessing judge, its mean guesses until
  right (a miss counts as its cap plus one), how often a pick among the group
  was right, and whether the variants a person rated highest are the ones it
  guessed soonest (Spearman's rho over the variants that have both);
- every other judge the same way under "Not to be used", apart;
- each attempt that grabbed, and each why.

## Limits

- The store keeps no versions, so a rebuilt front reads a body edited since as
  it reads now.
- A behavior attempt has fixture tools only: no live app, account or subagent.
- Running a round asks models and spends on them; `--cap` bounds it.
- The test suite and the landing flow run no trials.
