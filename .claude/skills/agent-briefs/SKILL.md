---
name: agent-briefs
description: >
  Use when delegating work, filing an agent task, sending a running agent more
  input, stopping or rebriefing one, or reviewing its report. Covers
  Agent/SendMessage, codex exec, session_spawn and yak session new. Native
  session operation is native-sessions; owner-facing proposals are design-docs.
---

# Briefing an agent

You're about to hand a piece of work to another mind and take it back later. A
fresh agent arrives knowing the persona, the skills its work triggers and your
brief, and nothing else. Whatever the brief says, it builds; whatever the brief
leaves out, it guesses. So when delegated work comes back wrong, the cause is
usually upstream: today's behavior written as the requirement, a full run asked
for where a pilot was meant, the owner's words paraphrased until they meant
something else. The brief is the part of the work you do yourself, and it
deserves the care of the work.

This sits inside the persona's way of working: the locus keeps the knowing and
the recording and hands off the doing (M-33551). `native-sessions` completes it
for an agent running in our own harness, `testing` and `end-to-end-checks` are
how the agent will prove what it did, and what every agent in an area should
know belongs in that area's skill (`skill-writing`), not in a longer brief.

## A brief is a prompt

The owner, on prompting: "agents are so bad at prompting. you gotta put vibes no
policeis!", and "the goal of prompting is to *give more freedom and autonomy to
agents*, while keeping explicit guardrails where needed" (M-58). Briefs are
where we prompt most, so it's truest here. Hand an agent a list of orders and it
does exactly what they name, right up to the edge where they're wrong. Hand it
what should be true, why the owner wants it, and what good looks like, and it
makes the calls neither of you foresaw. It is usually the same model as you and
already knows the craft you're tempted to explain: name what to attend to ("use
good game design principles"), not the book.

So write a brief the way you'd hand work to a sharp colleague over a desk:
here's what should be true when you're done, here's why it matters to him,
here's where things are, here's how you'll know it works, here's what I need
back. Say how the result should feel (instant, calm, obvious to a stranger), not
only what it must pass. Commands, ids and syntax stay exact; the judgment around
them rides on the why, and a "never" in your brief usually has a reason under it
that would serve the agent better.

## Which agent

- **A fork** inherits the conversation through the current request. Fork by
  default when handing off work while the conversation fits comfortably, and
  never brief the fork. Jeff: "why do you explain to a fork how to do a task?
  it's yourself..." Use a fresh agent when the conversation is very long or
  the work needs a different model (M-33551).
- **A fresh agent** starts from the persona alone and needs the whole brief.
- **A native session** (`yak session new`, our own harness, on a GPT model)
  takes the whole brief plus what `native-sessions` adds. Pass `--work T-…` (or
  a project id) so its common persona and repository skill scope come from graph
  context. Its graph catalogue matches skill descriptions to the work and
  `skill_read` loads a body, so the skills find their own way in: a pasted body
  is a copy that goes stale, and naming SKILL.md files points it at what you
  guessed it needs rather than what the work turns out to need.
- **None of them**, for the knowing and the recording (M-33551). Read the code,
  file the task, save the memory yourself; then hand off the work.

## What a brief carries

**The task as the spec.** File it first: the outcome and the pointers, short
(M-14370), steps as a numbered list, and his words linked with `from`. The task
body is the brief.
Edit it there, then start the run with `session_spawn` with
`{task: "T-…", provider: "codex"}` (or `provider: "claude"`). The agent is given the task and nothing else: its title and body, the words it cites, what it requires and what those came to, and its newest comments. So the task must stand on its own. A follow-up is a comment on it, which reaches the running agent. The task outlives your context,
and it's where the next agent, and the owner, look (M-3715).

**His words, linked where he said them**, wherever they set the direction. A
paraphrase can only hold less than what he said, and each relay drifts it
further (M-31946). Mark the message he typed as a memory (`memory_save` with
`said` and `feedback`, which marks his entry and never copies it), then pass its
id as `from: ["M-…"]` to `task_new`, `design_new`, `comment_new`,
`session_spawn` or `session_send`. That writes a `cites` edge to his entry, and
the brief or knock the agent receives renders his words whole, with when and
where he said them. The graph holds them once; don't paste them into the body
as well.

**What should be true, not how it is today.** The code in front of you is the
loudest voice in the room, and it isn't his. "Per tab", "add only" and "as it
works now" get built to preserve exactly what he may want gone. Before a
constraint goes in, ask whether it came from him or from the code; if you can't
say, check his words (M-37958).

**A brief never designs.** For a data model or any design, it cites his words
(`from`), the outcome he wants, and pointers to what exists; the agent
researches and designs the components, properties and names (`vocabulary`,
`design-docs`). Your own off-the-cuff model in a brief is one he has to
contradict, and every correction sends you back to the agent with a paraphrase
that can drift. His words: "let's not do data-modeling just off-the-cuff like
that in briefs. let the agents research and design the data-model. that's their
job".

**Guardrails only where a mistake can't be undone**: one shape after the change
(M-17871), no yaks app brought down, fail closed, a package boundary it mustn't
cross. The persona and the skills carry the rest, and repeating them buries what
matters. When a run comes back wrong, find the line of the brief (or the skill)
that produced it and delete or widen it before you add another.

**Pointers, not copies**: the task, the design, shas, files, memory ids. A
pointer stays true; a pasted excerpt goes stale.

**How it will know it works.** Run `deno task test` without paths on the
finished change, in seconds (`testing`), then land. The dependency graph selects
affected files without running unchanged consumers. There is no pre-land gate, no browser tests
and no waiting for main's CI or a deploy: CI files a bug after a red run.
Whatever it runs to check starts no other process: no probe server, no Chrome,
no benchmark driving a server (M-132169, 18bc9a78). An end-to-end check runs in
its own process (`end-to-end-checks`). A live check reads the rows the change
wrote as a test account in `checks`. An app change is checked in its draft
preview before release. A build Jeff will open goes in `yourname`
(`end-to-end-checks`).

**Tests worth having.** The behavior a new test must catch, or no new test at
all. "Add a test" alone gets one that restates the code (M-39441).

**The loop**: `session spawn` creates the session and claims the task, starts
the CLI in a checkout of its own off main, and imports its transcript. The agent
runs the affected tests, lands with `land` (check affected behavior again
when land returns because newer work changed the same files), closes the task and
runs `restart` when it changed the server. The system puts its final report on the task, releases
the claim when it ends, and tells the spawning session through the delivery
`yak session listen` reads. A run parked on a dependency keeps its claim. Landed
worktrees are removed; dirty or unlanded work stays available. A task has one
writer at a time. A second agent in the same task finds the first one's process
and kills it as a stray writer, which is how five Codex runs on T-63462 died of
SIGTERM beside a native session already working it. Give a running session’s
task to that session; `session spawn` takes the claim atomically, so an occupied
task refuses before a second run starts.

The harness's own `spawn` works the same way: it takes the `task`, claims it for the helper, and keeps the helper's report on it. Several helpers are several tasks, with `requires` where one waits for another. A task id written only inside another task's words claims nothing, which is how two routers once started fixers on the same bugs. Leave a
claim in place unless its session has ended and nothing is waiting to resume it.
When you disagree with how another agent finished a task or resolved its bug,
comment on the task with your evidence; its owner decides, and the work isn't
reopened under them.

**What comes back.** Ask for a few lines on what changed, checks and
measurements, relevant operating costs, decisions only he can make, and
follow-ups the agent filed.

**Money.** A run that spends money or a subscription starts as a pilot small
enough for the owner to look at, with a stated cap, and stops there until he has
looked. He gets to see what it buys before it buys a lot.

**Switching something on.** Turning on a delivery (mail, a notice, a webhook, a
scheduled job) also delivers everything already owed: a store that has been
collecting for a week sends the week, at once, to whoever it names. The agent
sees a configuration change; the owner sees his inbox fill. So the brief says
what happens to the backlog (marked as seen, or sent) and what the recipient
gets in the first minute.

Write a fresh agent’s brief in the task body:

```text
Work T-123: `graph_show` with `ids: ["T-123"]` is the spec, with the owner’s words.

<what should be true when you're done, and why it matters to him; how it should
feel; the constraints that bite; pointers>

You'll know it works when <how, checked in your own process>. Run the tests
your change could break, and start no servers and no Chrome. Land with `land`,
close T-123. Report in a few lines, including the landed sha: <what
you need back>.
```

Start it with `session_spawn`. It runs in the native harness, on whichever
subscription has room:

```text
session_spawn({title: "<outcome>", project: "Task Graph", body: "<brief>", tier: "small"})
```

That files the task and starts its agent in one write, and answers with both
ids; a refused start files nothing. A task that already exists is started by id:

```text
session_spawn({task: "T-123", tier: "small"})
```

Ask by tier, never by a provider's model (M-37542): `frontier` designs and
writes a plan in steps a small model can build from; `small` builds each step,
even in large work; one run on `strong` reviews the result and lands it. Copy,
CSS and moving a control skip the review. Work with no plan, such as a bug whose
cause is unknown, runs on `strong`. The session that designed never builds.

`provider: "claude"` or `provider: "codex"` holds it to
one subscription, still in the native harness; `model` names one model, for a
trial or when Jeff named it, and `effort` its reasoning setting. Effort is paid
for on every request: on 2026-12-23 Sonnet 5.6 wrote about 13,700 tokens a
request at `max` and 1,970 at its default. The default suits most work; `max` is
for a problem a lower effort has fallen short on. An outside agent's own CLI
runs only when named as its provider (`claude-code`, `codex-cli`). The CLI equivalents are
`task_new`, `task_update` and `yak session spawn T-123`. `session_peek`
reads progress and `session_wait` reads its ending; no reply file, shell
background job or manual checkout is needed. The brief belongs on the task even
when supplied from a file.

## A bug the owner hits while playing

He's in the app, finds something broken, and wants it gone before he's done
playing: "i'm expecting instant fixes and deploys while i'm playing" (M-63541).
What fights that is the pull to batch. Hand a new bug to a session already at
work and it queues behind everything that session holds, which is how a one-line
fix comes to take hours. So each bug he reports gets its own session at once,
`--effort medium`, with a brief of a few lines: the task as the spec, ship now,
the tests it could break, land, deploy, check errors. Two bugs share a session
only when they're one change in one place.

## A running agent

- **An addition that keeps its purpose**: `session_send` it with `from` naming
  the memory on his words, which the session receives whole. A subagent of your
  own has no graph delivery, so SendMessage it his words as he said them, and
  record them on the task with `comment_new` and `from`.
- **A reframe**, where the owner changed what the work is for: the old brief is
  still in the agent's history, and a redirect doesn't unsay it (M-33551). Stop
  it (TaskStop) and start a fresh agent whose brief carries only the new
  framing, telling it if the stopped one may have left work on main.
- **Overlap**: when another agent landed first in the same files, the running
  one rebases onto that work and builds on it rather than undoing it.
- **An agent asking for something**: pass on only what still needs Jeff's
  answer after checking his words (M-4492).

## When it reports

You're the one who tells the owner, so read before you relay: a report is a
pointer, not the truth (M-37958).

- Check it landed, `git merge-base --is-ancestor <sha> main`, and run the live
  check it claims wherever you can run it yourself.
- Read the shape of the change, `git show --stat <sha>`, not only its words. A
  report names what it's proud of ("shipped tiles", "a cache"), and the shape
  hides inside: generated or binary files committed, data stored on the server,
  a new dependency, a new place something lives. Hold that shape against what
  the owner asked for; one he never asked for goes back to him before you call
  it done. Shipped tiles were 400 PNGs served from yaks.app, where he had asked
  for the page to chart each region once.
- Before filing or relaying a decision, search Jeff's entries, quoted memories
  and the parent task or design (M-4492). Cite direction he already gave and
  send the agent back to the work. Use the UI kits while Jeff judges the
  result (T-3037). Decide your own defaults and trade-offs.
- File what it found as tasks, one thing each. An agent’s own idea goes into
  `task_new` with `proposed: true` and waits for acceptance. Jeff’s ideas,
  bugs and customer requests are work at once; send those follow-ups to the
  agent that holds the context rather than a new one.
- Tell the owner what changed for him, in plain words, and only what he needs to
  act on.

When this skill is wrong or missing something, fix it in the same change.
