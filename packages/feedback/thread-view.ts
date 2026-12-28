/** A support thread drawn on a page of its own: a card a message, what the
 * visitor saw, and the box that adds to it. It works with no script, so it
 * draws every message, and its box is a form the page's address takes.
 * @module */
import { createElement as h, type ReactNode } from 'react'
import { Button, Card, Composer, ErrorNotice, Form, Time } from '@yaks/ui/parts'
import { markdown } from '@yaks/ui/prose'
import type { Page } from './page.ts'
import { forApp } from './routing.ts'
import { type Fix, type Message, named, team, type Thread } from './thread.ts'

/** Who reads the thread, whether they may answer it as the app, and why
 * their last words were not taken. */
export type Reading = { me: string; answers?: boolean; error?: string }

// Who said a message, to the one reading it.
let speaker = (
  t: Thread,
  m: Pick<Message, 'from' | 'person'>,
  me: string,
): string =>
  m.from == 'platform'
    ? team(t)
    : m.person && m.person == me
    ? 'You'
    : forApp(t)
    ? 'Visitor'
    : 'Someone in its space'

// A commit links to its page, by its title, and says how far it has got. A
// fix with nothing to say of itself is left out.
let told = (fixes: Fix[]) => fixes.filter((f) => f.title || f.href || f.where)
let fixed = (f: Fix): ReactNode => [
  f.href ? h('a', { key: f.eid, href: f.href }, named(f)) : named(f),
  f.where ? ` (${f.where})` : '',
]

// One message: who said it and when, its words, and the fix it links.
let message = (
  t: Thread,
  m: Pick<Message, 'eid' | 'from' | 'person' | 'at' | 'words' | 'fixes'>,
  me: string,
) =>
  h(
    Card,
    {
      key: m.eid,
      title: speaker(t, m, me),
      subtitle: m.at ? h(Time, { at: m.at }) : null,
    },
    h('div', { className: 'Support_Words' }, markdown(m.words)),
    told(m.fixes).length
      ? h(
        'p',
        { className: 'Support_Fix' },
        'Fix: ',
        ...told(m.fixes).flatMap((f, i) => [i ? ', ' : '', fixed(f)]),
      )
      : null,
  )

let saw = (page: Page): ReactNode =>
  h(
    'details',
    { className: 'Support_Page', 'data-private': '' },
    h('summary', null, 'What the visitor saw'),
    page.screenshot
      ? h(
        'a',
        { href: page.screenshot },
        h('img', {
          src: page.screenshot,
          alt: 'Screenshot sent with the feedback',
          loading: 'lazy',
        }),
      )
      : null,
    h('ol', null, page.trail.map((step, i) => h('li', { key: i }, step))),
  )

let box = (t: Thread, { me, answers }: Reading) =>
  h(
    Composer,
    { as: 'form', method: 'post' },
    h(Composer.Field, {
      lines: true,
      name: 'text',
      placeholder: 'Write a reply…',
      required: true,
      'aria-label': 'Add to the thread',
    }),
    h(
      Composer.Send,
      { type: 'submit', ...answers ? { name: 'act', value: 'reply' } : {} },
      answers ? 'Reply as support' : 'Send',
    ),
    answers
      ? h(
        Form.Actions,
        null,
        h(
          Button,
          { type: 'submit', name: 'act', value: 'complete' },
          'Reply and resolve',
        ),
        t.person == me
          ? h(Button, { type: 'submit' }, 'Add as yourself')
          : null,
      )
      : null,
  )

/** The thread as its reader sees it: what opened it, each message after it,
 * how it ended, and the box that adds to it. */
export let threadView = (t: Thread, reading: Reading): ReactNode =>
  h(
    'div',
    { className: 'Support', 'data-replay-block': '' },
    message(t, {
      eid: t.eid,
      from: 'person',
      person: t.person,
      at: t.at,
      words: t.words,
      fixes: [],
    }, reading.me),
    t.page && (t.page.screenshot || t.page.trail.length) ? saw(t.page) : null,
    t.messages.map((m) => message(t, m, reading.me)),
    t.completed
      ? h(
        'p',
        { className: 'Support_Meta' },
        'Marked done',
        t.completed.at
          ? [' · ', h(Time, { key: 'at', at: t.completed.at })]
          : null,
      )
      : null,
    reading.error ? h(ErrorNotice, null, reading.error) : null,
    box(t, reading),
  )
