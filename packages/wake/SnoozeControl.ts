/**
 * The Snooze control: a menu of the times offered (./snooze.ts `SNOOZES`)
 * and a day to pick, or, on what is already snoozed, one Unsnooze button.
 * A page that handles presses gives `onSnooze` and `onUnsnooze`. A form
 * instead posts the press as `until` (the choice) and `date`.
 *
 * @module
 */

import { createElement as h, type ReactNode } from 'react'
import { Button, Field, Menu } from '@yaks/ui/parts'
import { type Snooze as Choice, SNOOZES } from './snooze.ts'

export type SnoozeProps = {
  /** it is set aside now, so the control brings it back */
  snoozed?: boolean
  onSnooze?: (choice: Choice, date?: string) => void
  onUnsnooze?: () => void
}

// A pick closes the menu it was made in.
let close = (el: Element) => el.closest('details')?.removeAttribute('open')

export let Snooze = (
  { snoozed, onSnooze, onUnsnooze }: SnoozeProps,
): ReactNode => {
  let type = onSnooze || onUnsnooze ? 'button' : 'submit'
  if (snoozed) {
    return h(Button, { type, onClick: onUnsnooze }, 'Unsnooze')
  }
  let pick = (choice: Choice, label: string) =>
    h(Menu.Item, {
      key: choice,
      type,
      name: 'until',
      value: choice,
      onClick: onSnooze &&
        ((e: { currentTarget: HTMLElement }) => {
          let date = e.currentTarget.parentElement
            ?.querySelector<HTMLInputElement>('input[name=date]')?.value
          if (choice == 'date' && !date) return
          close(e.currentTarget)
          onSnooze(choice, date)
        }),
    }, label)
  return h(
    Menu.Fold,
    { mod: 'fit', className: 'Snooze' },
    h(Menu.Summary, null, 'Snooze'),
    h(
      Menu,
      { mod: 'below' },
      pick('later', SNOOZES.later),
      pick('tomorrow', SNOOZES.tomorrow),
      pick('week', SNOOZES.week),
      h(Menu.Rule, null),
      h(Field, {
        type: 'date',
        name: 'date',
        'aria-label': 'Snooze until this date',
      }),
      pick('date', 'Snooze until this date'),
    ),
  )
}
