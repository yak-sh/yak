/** @jsxImportSource react */
import { Snooze } from '@yaks/wake/SnoozeControl'
import { type Snooze as Choice, snoozeUntil } from '@yaks/wake/snooze'
import { settled } from '@yaks/task'
import { mutate } from '../live.ts'
import { type Ent, statusOf, vocab } from '../types.ts'

// A time on this person's own clock, written as the mark.
export let setAside = (eid: string, choice: Choice, date?: string) => {
  let zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  let until = snoozeUntil(choice, Date.now(), zone, date)
  if (!until) return
  mutate(
    { eid, name: 'resurfaced', comp: null },
    { eid, name: 'snoozed', comp: { until } },
  )
}

export let bringBack = (eid: string) =>
  mutate({ eid, name: 'snoozed', comp: null })

/** The Snooze button of a task still to be done. */
export let Snoozing = ({ e }: { e: Ent }) =>
  e.task && vocab.comp('snoozed') && !settled(statusOf(e))
    ? (
      <Snooze
        snoozed={!!e.snoozed}
        onSnooze={(choice, date) => setAside(e.eid, choice, date)}
        onUnsnooze={() => bringBack(e.eid)}
      />
    )
    : null
