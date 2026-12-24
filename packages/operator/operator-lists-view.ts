import type { ReactNode } from 'react'
/**
 * The lists a person's MCP servers offer, as a space's Operator page draws
 * them: those that wait on them in their Updates, the others beside their
 * conversation. The server draws those that are in as a page is drawn, and
 * the browser the rest as they come.
 *
 * @module
 */
import { askAnchor } from '@yaks/notify/alerts'
import { short } from '@yaks/id'
import { createElement as h, type ReactNode as Node } from 'react'
import { Badge, Button, Card, Empty, Form, More, Rows } from '@yaks/ui/parts'
import { answerBox } from '@yaks/dashboard/updates-view'
import type { Ask, Listed } from './operator-lists.ts'

/** How many show before the rest wait behind one press. */
export let SHOWN = 10

// A form that answers `a` as the person, coming back to `back`.
let answering = (
  a: Ask,
  action: string,
  server: string,
  back: string,
  ...body: Node[]
) =>
  h(
    Rows.Form,
    { method: 'post', action },
    h(Form.Hidden, { name: 'server', value: server }),
    h(Form.Hidden, { name: 'ask', value: a.eid }),
    h(Form.Hidden, { name: 'back', value: back }),
    ...body,
  )

// One row: what it is and what it asks, each a line, then its choices,
// "Other", a box whose words answer it as theirs, and a way to write about
// it, which fills the message box. A choice comes back to `back`, the page it
// was pressed on. A row that waits on the person is where an alert about it
// opens.
let row = (
  a: Ask,
  action: string,
  server: string,
  back: string,
  waits: boolean,
) =>
  h(
    Rows.Item,
    {
      as: 'li',
      className: 'Asks_Item',
      ...waits ? { id: askAnchor(a.eid) } : {},
    },
    h(
      Rows.Main,
      null,
      // a line for what it is and a line for what it asks, each cut where
      // it runs out of room, its title saying the rest
      h(Rows.Name, { mod: 'line', title: a.title }, a.title),
      a.ask && a.ask != a.title
        ? h(Rows.Meta, { mod: 'line', title: a.ask }, a.ask)
        : null,
    ),
    h(
      Rows.Actions,
      null,
      a.choices.length
        ? answering(
          a,
          action,
          server,
          back,
          a.choices.map((c, i) =>
            h(Button, {
              mod: !i && 'go',
              name: 'choice',
              value: c.label,
              'data-tip': c.description || undefined,
            }, c.label)
          ),
        )
        : null,
      a.choices.length
        ? h(
          More,
          { className: 'Asks_Other' },
          h(More.Summary, {}, 'Other'),
          h(
            More.Body,
            {},
            answering(a, action, server, back, answerBox()),
          ),
        )
        : null,
      h(Button, {
        type: 'button',
        'data-say': `About “${a.title}” (${short(a.eid)}): `,
      }, 'Reply'),
    ),
  )

/**
 * One list under its title: the first `SHOWN` rows, the rest folded under
 * one line that says how many, or the lines it said, or that their machine
 * did not answer; null where it holds nothing. `action` is where a choice is
 * sent, and `back` the page it returns to.
 */
export let listOf = (listed: Listed, action: string, back: string): Node => {
  let { asks, lines, off, server, title, waits } = listed
  let more = asks.length - SHOWN
  let rows = (some: Ask[]) =>
    h(
      Rows,
      { as: 'ul', className: 'Asks' },
      some.map((a) => row(a, action, server, back, waits)),
    )
  let card = (...body: Node[]) =>
    h(
      Card,
      {
        className: 'Talk_List',
        title,
        titleAs: 'h3',
        // A plain count: the side's bell says they wait.
        status: waits ? h(Badge, { mod: 'quiet' }, asks.length) : null,
      },
      ...body,
    )
  return off
    ? h(
      Empty,
      { className: 'Talk_List' },
      h('p', null, `Your machine is off, so ${title} can’t be read now.`),
      h('p', { className: 'Talk_List_Why' }, off),
    )
    : asks.length
    ? card(
      rows(asks.slice(0, SHOWN)),
      more > 0
        ? h(
          More,
          null,
          h(More.Summary, null, `${more} more`),
          h(More.Body, null, rows(asks.slice(SHOWN))),
        )
        : null,
    )
    : lines.length
    ? card(
      h(
        Rows,
        { as: 'ul', className: 'Asks' },
        lines.map((l) =>
          h(
            Rows.Item,
            { as: 'li' },
            h(Rows.Name, { mod: 'line', title: l }, l),
          )
        ),
      ),
    )
    : null
}

/** The lists that wait on the person, or the others, each that holds
 * something. `action` and `back` are {@link listOf}'s. */
export let listsOf = (
  lists: Listed[],
  waits: boolean,
  action: string,
  back: string,
): Node[] =>
  lists.filter((l) => l.waits == waits)
    .map((l) => listOf(l, action, back))
    .filter((node) => node != null)

/** Which lists a slot holds: those that wait on the person, or the others. */
export let PART = 'data-operator-lists'

/** The attribute saying what a slot's lists are read and drawn for. */
export let SLOT = 'data-lists-slot'

/** What a slot's lists are read and drawn for. */
export type Slot = {
  person: string
  space: string
  action: string
  back: string
}

/** Where lists not in as the page was drawn go once they are
 * (./operator-lists-browser.ts). It says nothing while they are read. */
export let ListsSlot = ({ part, slot }: {
  part: 'waits' | 'other'
  slot: Slot
}): ReactNode => h('div', { [PART]: part, [SLOT]: JSON.stringify(slot) })

/** What stands where the lists that wait could not be read. */
export let Unread = (): ReactNode =>
  h(
    'p',
    null,
    'Operator lists could not be loaded. Reload the page to try again.',
  )
