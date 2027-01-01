---
name: wakes
description: "Scheduling (yaks.app). Scheduling, timers and recurring jobs as data: a `wake` on any entity records when it is due, the app's own store wakes itself at that moment and stamps `fired`, and a rule the app declares decides what the firing does. Recurrence with durations, cron expressions and time zones; pausing and resuming; scheduling a command to run later; an idle game world advancing offline every five minutes, catching up a missed stretch in one firing, and pausing while nobody is playing; an app's worker telling the space's Operator what falls due, once a key; where a firing runs and its time and CPU limits; why there is no Cron Trigger, no `scheduled()` and no queue."
---

# Scheduling

The map is at <https://yaks.app/docs.md>. This page covers scheduling in full:
the row that records when something is due, what happens when it fires, and the
rule that decides what the firing does.

An app has no cron and no long-running worker. Instead it has a component: any
entity in its store can carry a `wake`, and the store wakes itself when that
wake is due.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [The wake component](the-wake-component.md)
- [When a wake fires](when-a-wake-fires.md)
- [Rules that act on a firing](rules-that-act-on-a-firing.md)
- [Recurring wakes: every](recurring-wakes-every.md)
- [Pausing, resuming and stopping](pausing-resuming-and-stopping.md)
- [Snoozing](snoozing.md)
- [Scheduling a command](scheduling-a-command.md)
- [Advancing an idle game world offline](advancing-an-idle-game-world-offline.md):
  Conditional schedules with while
- [The Operator's wake-ups](the-operators-wake-ups.md)
- [Background task review](background-task-review.md)
- [The Operator's subscriptions](the-operators-subscriptions.md): Deliver rows
  to a linked machine; Subscription notifications
- [An app telling the Operator](an-app-telling-the-operator.md)
- [Where a firing runs, and its limits](where-a-firing-runs-and-its-limits.md)
- [Cron Triggers and queues are not supported](cron-triggers-and-queues-are-not-supported.md)
