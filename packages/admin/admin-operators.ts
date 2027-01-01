/**
 * A space's Operator as the platform's admin inspects it: every person's
 * conversation with it and the work each started, one conversation drawn as
 * its own chat app draws it, and the Sessions page, which lists them across
 * the most recently active spaces. Each is read when asked, from the space's
 * Builder object, which lets the admin in by the platform's administrative
 * vouch.
 *
 * @module
 */
import { createElement as h, Fragment } from 'react'
import { raw } from '@yaks/html/raw'
import { possessive } from '@yaks/text'
import { Card, Group } from '@yaks/ui/parts'
import { NAMES } from '@yaks/ui/navigate'
import { detailRow, empty, listCard } from '@yaks/dashboard/page-parts'
import { type Directory, spaceOf } from '@yaks/directory/directory'
import { type Listed, listed } from '@yaks/operator/operator-view'
import { column } from '@yaks/operator/talk-page'
import type { Row } from '@yaks/platform/directory-row'
import type { Space } from '@yaks/platform/directory-types'
import { ADMIN } from '@yaks/platform/routes'
import type { Spending } from '@yaks/spend/ledger'
import { caught } from '@yaks/workerd/defects'
import { desk } from './admin-desk.ts'
import {
  NAME,
  NEWEST,
  type Reading,
  rowsRefine,
} from './admin-directory-view.ts'
import { tested } from './admin-entities.ts'
import type { AdminHost } from './admin-host.ts'
import { vouch } from './admin-inspect.ts'
import { OPERATORS, receipted } from './admin-spending.ts'
import { activeSpaces } from './census.ts'

/** What these pages ask of a space's Operator. */
export type Operators<E> = Pick<
  AdminHost<E>,
  'operatorWork' | 'operatorSpending' | 'conversation'
>

// The orders of a list of conversations: the latest to change opens it.
let ORDERS = [
  { key: 'latest', label: 'Latest', by: '-updated.at' },
  NEWEST,
  NAME,
]

// What a space's Operator worked on, or what kept it from being read.
let worked = <E>(host: Operators<E>, env: E, space: Space, person: string) =>
  host.operatorWork(env, space, vouch(person)).catch((e): Error => {
    caught(e, { request: 'admin operator work' })
    return e instanceof Error ? e : new Error(String(e))
  })

/** What a space's Operator spent, with what the directory's receipts settle,
 * or what kept it from being read. */
export let spendingRead = async <E>(
  host: Operators<E>,
  dir: Pick<Directory, 'read'>,
  env: E,
  space: Space,
  person: string,
  open?: string,
): Promise<Spending | Error> => {
  try {
    return await receipted(
      (q) => dir.read(q),
      await host.operatorSpending(env, space, vouch(person), open),
    )
  } catch (e) {
    caught(e, { request: 'admin operator spending' })
    return e instanceof Error ? e : new Error(String(e))
  }
}
let failed = (e: Error) => empty(`The Operator could not be read: ${e.message}`)

// A space's Operator, inspected: every person's conversation with it and the
// work each started, or, with `open`, one of them drawn as its chat app
// draws it. Each is read when asked, so a reload shows what has happened.
export let operatorPage = async <E>(
  host: Operators<E>,
  d: Reading,
  env: E,
  r: Row,
  person: string,
  open: string,
): Promise<Response> => {
  let space = spaceOf(r)
  let home = `${ADMIN}/${r.entity.eid}/operator`
  let back = (to: string, said: string) =>
    h('a', {
      className: 'Head_Address',
      href: `${to}${tested(d)}`,
      [NAMES]: said,
    }, said)
  if (!open) {
    let items = await worked(host, env, space, person)
    return desk(
      d,
      {
        title: `${possessive(space.operator)} conversations`,
        search: !(items instanceof Error) && items.length > 0 &&
          rowsRefine({
            list: 'conversations',
            label: 'Filter conversations',
            orders: ORDERS,
          }),
      },
      'spaces',
      items instanceof Error ? failed(items) : items.length
        ? h(
          Card,
          { as: 'div' },
          raw(listed(items, (w) => `${home}/${w.open}`)),
        )
        : empty('Nobody has talked to this Operator yet'),
      back(`${ADMIN}/${r.entity.eid}`, space.slug),
    )
  }
  // Read and drawn as the chat app reads and draws it.
  let talked = await host.conversation(
    env,
    space,
    vouch(person),
    open,
    { everyone: true, opens: home },
  ).catch((e) => {
    caught(e, { request: 'admin operator conversation' })
    return e instanceof Error ? e : new Error(String(e))
  })
  let found = !(talked instanceof Error) && !!talked.html
  return desk(
    d,
    talked instanceof Error || !talked.title
      ? 'Not a conversation'
      : talked.title,
    'spaces',
    talked instanceof Error
      ? failed(talked)
      : found
      ? column(talked.html)
      : empty('This Operator has no conversation with that id'),
    back(home, `${possessive(space.operator)} conversations`),
    talked instanceof Error || found ? 200 : 404,
  )
}

// How many spaces the Sessions page asks, and how many sessions it shows.
let SPACES = 30
let SESSIONS = 100

// Every person's sessions with the Operator in the most recently active
// spaces, newest first, each saying its space and opening on its page, then
// the spaces whose Operator could not be read.
export let sessionsPage = async <E>(
  host: Operators<E>,
  d: Reading,
  dir: Pick<Directory, 'read'>,
  env: E,
  person: string,
): Promise<Response> => {
  let spaces = await activeSpaces(dir, d.tests, SPACES, OPERATORS)
  let asked = await Promise.all(spaces.map(async (r) => ({
    r,
    items: await worked(host, env, spaceOf(r), person),
  })))
  let all = asked
    .flatMap(({ r, items }) =>
      items instanceof Error ? [] : items.map((w) => ({
        ...w,
        where: r.space!.slug,
        space: r.entity.eid,
      }))
    )
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, SESSIONS)
  let unread = asked.filter((a) => a.items instanceof Error)
  return desk(
    d,
    {
      title: 'Sessions',
      search: rowsRefine({
        list: 'sessions',
        label: 'Filter sessions',
        orders: ORDERS,
      }),
    },
    'sessions',
    h(
      Fragment,
      null,
      all.length
        ? h(
          Card,
          { as: 'div' },
          raw(listed<Listed & { space: string }>(
            all,
            (w) => `${ADMIN}/${w.space}/operator/${w.open}`,
          )),
        )
        : empty('Nobody has talked to an Operator yet'),
      unread.length
        ? h(
          Fragment,
          null,
          h(Group, null, 'Could not be read'),
          listCard(unread.map(({ r, items }) =>
            detailRow(r.space!.slug, (items as Error).message)
          )),
        )
        : null,
    ),
  )
}
