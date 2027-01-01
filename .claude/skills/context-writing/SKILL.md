---
name: context-writing
description: >
  Use when writing or fixing what another agent will read: “write the
  persona”, “fix its instructions”, “write the brief”, a role, prompt, task,
  skill, tool description or memory. Also when asked to document a subject in
  the graph so agents can find and reuse it. Context is the goal, facts and
  stakes; starting or checking an agent run is agent-briefs, and a skill's
  form is skill-writing.
---

# Writing what an agent reads

The reader can decide how to work. It cannot know the goal, facts or stakes you
don't give it.

- **Purpose**: who it serves, what they came for, and what will be true when
  they've got it.
- **Facts**: what the reader can see and do, how it knows who it's with, and who
  sees what it writes. When the same agent takes on a new role or channel, keep
  the stated abilities and access limits explicit; add what changes. A reason
  someone comes is not the same as an ability the agent has.
- **Stakes**: what can't be undone, or belongs to somebody else to decide, and
  why.

Some things really are rigid: a legal wording, a price, a key. Say those as
rules, beside the goal each one serves:

> Keep people's accounts and data secure. Keys stay out of chat.

The rule settles the case it names, and the goal covers the ones it doesn't. A
rule is also right where the goal and the facts were given and didn't get the
behavior. Before you take out a rule somebody wrote, find out what it was for.

What counts as done is part of the goal. How to show it is the reader's judgment
too. “The bakery gets what it needs to fill the order” says what must hold.
“Start by placing an order, then …” takes over the work. Don't turn pointers
into assignments or copy instructions the reader already wears. For a brief,
keep the person's exact words with the goal; your first thought about a design
isn't their request.

## Where it lives

A collection, not an essay: each entry stands alone. For graph documentation,
use the subject's topic. If it already exists, put the fact there; if not, a
short definition can be the cover of a subtopic. An unattached document doesn't
show up when the next agent opens that subject. Elsewhere a line pointing to
`[[Name]]` is enough:

> - [[Operator]]: the agent that manages a [[Space]]

## After a mistake

“Pledges and gifts are separate rows. What someone gave is the gifts.” That
gives the reader the missing fact. “Always double-check totals” doesn't. If a
line led it wrong, take it out. If a tool misled it, fix the tool.

Keep the fewest words that get the behavior. A correction makes a good case for
`yak trial` (packages/trial/README.md).

When this skill is wrong or missing something, fix it in the same change.
