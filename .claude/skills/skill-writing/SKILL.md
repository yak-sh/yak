---
name: skill-writing
description: >
  Use when editing persona instructions, creating, editing, reviewing, renaming,
  splitting or merging skills, fixing skill triggers, recording durable lessons,
  or deciding where knowledge belongs. One agent’s brief is agent-briefs; prose
  guides are writing-documentation.
---

# Writing skills

A skill is a note to a colleague who just walked in mid-task: sharp, capable,
already carrying the persona, and about to act on whatever you hand them. It
lives at `.claude/skills/<name>/SKILL.md`, with scripts beside it when a
workflow needs them. Its name and description ride along in every agent's
context, and the body loads only when the description matches the moment. So a
skill can take as long as teaching takes, and costs nothing until it's needed.

The owner, verbatim:

- "for now at least, i really want to lean into skills. for documentation,
  workflows, tasks, etc etc."
- "skills can also work well just for documentation. the auto-trigger is kinda
  what we were searching for with memories"
- "agents are so bad at prompting. you gotta put vibes no policeis!"
- "the goal of prompting is to *give more freedom and autonomy to agents*,
  while keeping explicit guardrails where needed. agents tend to write prompts
  that *limit* and *constrain*. This is the opposite of the freehand
  philosophy." (M-58)
- "we always want skills to do at least these three things: capture any
  principles. capture what tools we have available. and set the vibe and
  attitude, the posture and orientation. we don't want to set policies to
  control behavior"
- "this actually reminds me of the design patterns book by Christopher
  Alexander", and then "yes, let's lean in, both explicitly in skill-writing
  and vibe-like in the others"

## Vibes, not policies

The reader is a frontier model. It already knows how to optimize Preact, shape
a schema or write a test. What it can't know is what we believe here, what
we've already built, and how good work in this area feels. So every skill
carries at least those three things:

- **The principles.** What we hold true in this area, and why: the ideas that
  still guide the reader when the case in front of them is one nobody wrote
  down.
- **The tools we have.** The packages, parts, commands and scripts already
  built for this work, and what each is for. A reader who knows the shelf
  reaches for what's on it instead of building another.
- **The vibe.** The attitude, posture and orientation good work here comes
  from: what we care about, what we're proud of, what makes us wince.

What a skill doesn't carry is policy, rules written to control behavior. A
rule teaches exactly the cases it names, and it gets obeyed right at the edge
where it's wrong. A sense of what we're going for travels to cases nobody
imagined. Put these side by side:

> A part that re-renders when nothing it shows has changed is a bug.

> We want screens that feel instant and light, the way a great native app does.
> Build with the instincts of a frontend engineer who cares how it feels in the
> hand.

The first gets you a test that counts renders. The second gets you someone who
notices.

So write the way you'd talk a sharp new teammate into an area over coffee: what
it's like, what tends to trip people up and why, what good looks like, where the
taste lies (M-6994). Commands and literal syntax are worth giving exactly. The
judgment around them rides on the why. When a sentence starts to sound like a
sign on a fence, there's usually a reason underneath it that's worth saying
instead. And skip what any good engineer already knows: generic advice buries
the parts that are ours.

The vibe is in what you say, not in how ornate the sentence is. Say the
attitude in plain, literal sentences, and give each section a heading that
names its subject. Agents imitate a skill's phrasing when they write a guide
page, a README or a comment, so a mannered sentence here spreads there
(M-33081; the owner's words on it are in `writing-documentation`).

## A pattern language

Christopher Alexander's *A Pattern Language* is the model for how a skill reads.
Each of his patterns sets a context, lets you feel the forces pulling against
each other in it, and resolves them with a "Therefore:", a way of building you
can carry into places he never saw. None of them is a rule. Each is a distilled
sense of what makes a place alive, what he called the quality without a name,
written for people who would build without him.

A skill is one of these:

- **Its context:** where the reader stands, and what this corner of the system
  is like.
- **Its forces:** what pulls against what here, the tensions that make the work
  hard. This is where the principles live.
- **Its therefore:** the posture that resolves those forces, and the tools that
  make it easy.
- **Its place in the language:** the larger skills it sits inside, and the
  smaller ones that complete it, named where they meet. Every pattern of his
  points up and down. Ours do it through pointers in the body and the
  boundaries in the descriptions, which is why one idea has one home.

Write it as prose that flows, not a form with those four headings. The shape
should be felt, not filled in.

## Where knowledge lives

Think about who needs it, and when.

- **The persona** carries what every agent needs in every task: the principles
  and the owner's standing direction (M-6995). Everyone pays for every word, so
  it stays lean.
- **A skill** carries one area, one workflow or one recurring task: the spirit
  and the specifics of one corner of the code, sitting beside it, so the commit
  that moves the code fixes the skill too.
- **A package README** is that package's reference, for anyone, including
  readers outside this repo. A skill points at it rather than retelling it.
- **A code comment** holds the invariant of one file or function. A fact about
  one app lives in that app, not in a platform skill.
- **The owner's words** stay verbatim where they were recorded (M-31946). A
  skill quotes them or points at them; it never paraphrases them into rules.
- **A task or a design** holds what's to be done. A skill says what is.
- **A topic** gathers all of these about one subject: `topic_add` with a topic and
  ids puts a skill, a memory, a design or the owner's words under it, so
  whoever opens the topic finds them (@yaks/topic). A new skill goes under its
  topic once it has an entity.

A preloaded memory that only one area needs is a skill waiting to happen.
Moving it changes the persona, so mention it to the owner first (M-31946).

## The description

An agent reaches for a skill from its description alone, mid-task, while
thinking about its work and not about skills. Agents under-reach, most of all
on work that looks simple. So write the description from inside the moment:
- the files they're in;
- the commands they're about to run;
- the symptom in front of them;
- the plain words of requests that never name the skill: "add a field", "make
  sure it works".

Say what it isn't for and which skill owns that, and let the neighbouring skill
say the same, so the boundary is drawn from both sides.

The frontmatter is just `name` and a folded `description: >`, under 1,024
characters (the spec's limit, not a target). Every description is loaded for
every task and read again on later turns. Keep it to the subject, the moments
that need it and the boundaries that prevent confusion. Teaching, tool lists
and examples belong in the body. A good gut check: imagine three requests
that need the skill without naming it, and see whether it catches each one.

## The name

The name is also the slash command. A skill that teaches gets a name that says
its subject (`query-grammar`, `end-to-end-checks`); short verbs are saved for
skills that do something (M-61646). A rename is a rename (M-17871): `git mv` the
folder, change `name:`, and update every mention in the other skills in the same
commit.

## The body

Open with how the area works: the picture everything else hangs on, so the
reader can reason about cases you never listed. Then the principles, the tools
and the feel, and what tends to go wrong and why.

A skill is trusted more than a guess, so it's worth the care of being true.
Whatever you name, you've run or opened: a wrong flag in a skill spreads to
everyone who reads it (M-37958). It describes the code as it is. Where that's a
bug, it names the task that fixes it rather than teaching the reader to live
with it, and what's designed but not built carries its id. It points at files
and ids rather than copying what will go stale (M-14370), and it leaves the
history to git (M-4404). The repo is public (M-17876), so nothing private.

It reads in one sitting. One that keeps growing is usually two skills, or has
reference material that wants a file of its own beside it.

## Scripts

When every agent in a workflow would otherwise write the same helper, write it
once in `scripts/` beside the skill, with its usage in its header. deno.json
excludes `.claude`, so run a script yourself before landing it.

## One home per idea

Each idea lives in one skill, and the others point at it. Split where an agent's
moment splits; merge what always fires together. Before landing a new skill or a
changed description, skim the other descriptions
(`head -n 22 .claude/skills/*/SKILL.md`) and grep for anything yours now teaches,
so nothing is taught twice.

## Writing one from a session

The session that learned an area, by building it or by being corrected, is the
one to write it down. Ideally that's a fork that still holds everything, not a
fresh agent handed a summary. Then read it back as the agent who will load it
cold: would they have found it? Would they come away with the principles, the
tools and the feel of the place, or just a list of orders?

When the owner corrects something, or an agent wearing a skill or a persona goes
wrong, the fix lives in the text that produced it. Find that sentence and delete
or widen it. Add one only where nothing there caused the miss, and then say what
good looks like, not what to avoid: a rule written for one case is how the next
case goes wrong (M-58, M-4404, M-14769).

An edit carries forward the choices and actions each line teaches. A concrete
example can settle a choice that the general rule leaves open. For instance,
a host-wide change with a tested rollback is reversible (M-4492). Keep that
distinction when you shorten the wording.

Compare the original and edited persona with `yak trial` when useful
(`packages/trial/README.md`, prompt-writing cases). Score the behavior that
prompted the edit and held-out cases for behavior it should preserve. Prefer
the shorter wording when it carries the same behavior. Keep the owner's words
in their source and distill the instructions agents wear (M-118).

Run `yak help --check <files>` on a skill or persona you wrote: it lists every
`yak <x>` the text shows whose `<x>` is not a command.

## Which agents load a skill

A skill here reaches Claude Code, native harness sessions and agents on the
box's MCP server; packages/harness/README.md has how each one finds and loads
it. The yaks.app connector's app-building skills are separate work (T-61610).

A skill is both a graph entity and its file, and the box keeps the two in step:
an edit to the entity is committed and landed on main, and an edit to the file
in the primary checkout is read into the graph (packages/persona/README.md).
An export that could not land is kept on a `skills-kept-<tree>` branch.

## The closing line

Every skill except `sharing` ends with the line below. Skills drift from the
code, and the agent who notices is the one holding the fix; the line is their
invitation. Nothing checks that a skill is followed (M-37840), so when one keeps
being missed, its words are what to change.

When this skill is wrong or missing something, fix it in the same change.
