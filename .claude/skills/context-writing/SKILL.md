---
name: context-writing
description: >
  Use before writing or fixing anything another agent will read: a persona, a
  role at a door, a prompt, a task or brief for an agent, a message to a running
  one, a skill, a memory agents carry, a tool's description, an Operator's
  instructions. Also when an agent did something wrong and you're about to add a
  line so it won't again. Starting and checking a run is agent-briefs; a skill's
  form is skill-writing.
---

# Writing what an agent reads

The agent reading this is as capable as you, and has none of what you know. Give
it that, and it works out what you would have told it to do, including in the
cases you didn't think of.

## What it holds

- **Goal**: who it serves, what they came for, what good looks like.
- **Surroundings**: who it's with and how that's known, what it can see and do,
  who reads what it writes, what has been said and tried.
- **Words**: the things it will meet and what each is, a line apiece.
- **What can't be undone**, or is somebody else's to decide, and why.

How it does the work is its own. Steps, lines to say, a way of talking, or an
answer for each situation is you thinking for it ahead of time, with less to go
on than it will have.

## Its shape

A collection, not an essay. Each entry is one fact or one goal, stands alone, and
can be changed or taken out without touching the rest. What many agents need is
kept once and pointed at.

A topic is how the graph keeps a thing once: `[[Name]]` in any text links it,
`yak topic find` finds it, and opening it gives the whole. A text then needs only
the line:

> - [[Operator]]: the agent that manages a [[Space]]
> - [[Space]]: a person's or an organization's place on yaks.app, with its apps,
>   people and plan

## When an agent got it wrong

Ask what it didn't know. One told a donor the wrong total for the year:

> Always double-check totals, and read them back before you answer.

> Pledges and gifts are separate rows. What someone gave is the gifts.

The second answers every question like it. If a line it was given led it there,
take that line out. If a tool misled it, fix the tool.

## Passing on what somebody said

Their words, what's there today, and what they want from it. The design you
thought of on hearing them is a guess, and the next agent will take it for the
request.

## How much

The fewest words that get the behavior. Where an agent would do the same without
a line, leave it out. `yak trial` shows which lines those are
(packages/trial/README.md), and a correction somebody made is the best case there
is. Ask the agents who read your words what they couldn't see: they rarely say so
unasked.

When this skill is wrong or missing something, fix it in the same change.
