/** A support thread drawn on a page of its own: the conversation, what the
 * visitor saw, and the box that adds to it. It works with no script, so it
 * draws every message, and its box is a form the page's address takes.
 * @module */
import { createElement as h, type ReactElement, type ReactNode } from 'react'
import {
  Button,
  Composer,
  ErrorNotice,
  Form,
  More,
  Stack,
  Time,
  Transcript,
} from '@yaks/ui/parts'
import { markdown } from '@yaks/ui/prose'
import { Conversation } from '@yaks/ux/conversation'
import { line } from './line.ts'
import type { Page } from './page.ts'
import { forApp } from './routing.ts'
import { type Fix, type Message, named, team, type Thread } from './thread.ts'

/** Who reads the thread, whether they may answer it as the app, and why
 * their last words were not taken. */
export type Reading = { me: string; answers?: boolean; error?: string }

// Who said a message, unless the reader did.
let speaker = (
  t: Thread,
  m: Pick<Message, 'from' | 'person'>,
  me: string,
): string | undefined =>
  m.from == 'platform'
    ? team(t)
    : m.person && m.person == me
    ? undefined
    : forApp(t)
    ? 'Visitor'
    : 'Someone in its space'

// A commit links to its page, by its title. A fix with nothing to say of
// itself is left out.
let fixed = (fixes: Fix[]): ReactNode => {
  let told = fixes.filter((f) => f.title || f.href || f.where)
  return told.length
    ? h(
      Transcript.Meta,
      null,
      h(
        'span',
        null,
        'Fix: ',
        ...told.flatMap((f, i) => [
          i ? ', ' : '',
          f.href ? h('a', { key: f.eid, href: f.href }, named(f)) : named(f),
          f.where ? ` (${f.where})` : '',
        ]),
      ),
    )
    : null
}

let saw = (page: Page): ReactNode =>
  h(
    More,
    { 'data-private': '' },
    h(More.Summary, null, 'What the visitor saw'),
    h(
      More.Body,
      null,
      page.screenshot
        ? h(
          'a',
          { href: page.screenshot },
          h('img', {
            src: page.screenshot,
            alt: 'Screenshot sent with the feedback',
            loading: 'lazy',
            style: { maxWidth: '100%' },
          }),
        )
        : null,
      page.trail.length ? h(More.Value, null, page.trail.join('\n')) : null,
    ),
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

/** The thread as its reader sees it. */
export let threadView = (t: Thread, reading: Reading): ReactElement => {
  let opening = { from: 'person' as const, person: t.person }
  let lines = [
    line(
      t.eid,
      markdown(t.words),
      t.at,
      speaker(t, opening, reading.me),
      t.page && (t.page.screenshot || t.page.trail.length) ? saw(t.page) : null,
    ),
    ...t.messages.map((m) =>
      line(
        m.eid,
        markdown(m.words),
        m.at,
        speaker(t, m, reading.me),
        fixed(m.fixes),
      )
    ),
  ]
  return h(
    Stack,
    { 'data-replay-block': '' },
    h(Conversation, {
      role: 'log',
      'aria-label': t.title,
      e: { entity: { eid: t.eid }, Conversation: { take: lines.length } },
      onChange: () => {},
      lines,
      reserveActivity: false,
      now: t.completed
        ? h(
          'span',
          null,
          'Marked done',
          t.completed.at
            ? [' · ', h(Time, { key: 'at', at: t.completed.at })]
            : null,
        )
        : undefined,
    }),
    reading.error ? h(ErrorNotice, null, reading.error) : null,
    box(t, reading),
  )
}
