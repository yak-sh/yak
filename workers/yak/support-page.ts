import { SAYS } from '@yaks/feedback/hosted'
import { canAnswer, forApp } from '@yaks/feedback/routing'
// A support thread's page (support.ts), at `/support/<thread>`, the link the
// feedback tool answers with and the person's Updates lead to
// (support-reply.ts): what was told yaks.app, every answer after it with the
// fix it links, and how it stands, and a box to add to it.
//
// Read and written signed in, through the same operations the feedback tool
// uses: `read`, the one access decision `opens`, and `adding`, which keeps
// the words with the letter Shep is owed. A thread nobody here may read
// answers exactly what a thread that does not exist answers, so an id says
// nothing about anybody's thread, a thread said signed out included.
import { createElement as h } from 'react'
import { Button, Card, Field, Form, Time } from '@yaks/ui/parts'
import { bound, type Env } from './env.ts'
import * as dirPart from './directory.ts'
import { directory } from './directory.ts'
import { meta } from './speaks.ts'
import { sessionAt, titling, vouched } from './session.ts'
import { lost, page, said as notice } from './pages.ts'
import { opening } from '@yaks/session/conversation'
import { markdown } from '@yaks/session/prose'
import { Host, type Options } from '@yaks/markdown'
import { listingOf } from './operator-lists.ts'
import { admin } from './tool.ts'
import {
  adding,
  answer as respond,
  asking,
  type Fix,
  lately,
  type Message,
  named,
  opens,
  read,
  SUPPORT,
  type Thread,
} from './support.ts'

export let PATH = SUPPORT

/** How a thread stands, in a sentence. */
let team = (t: Thread) => forApp(t) ? 'App support' : 'yaks.app'

export let standing = (t: Thread) =>
  t.completed
    ? `${team(t)} closed the support request.`
    : t.messages.some((m) => m.from == 'platform')
    ? `${team(t)} replied. The support request is still open.`
    : `Waiting for an answer from ${team(t)}.`

// Who said one message, to `me` reading it.
let speaker = (t: Thread, m: Pick<Message, 'from' | 'person'>, me: string) =>
  m.from == 'platform'
    ? team(t)
    : m.person && m.person == me
    ? 'You'
    : forApp(t)
    ? 'Visitor'
    : 'Someone in its space'

// A fix as the person reads it: a commit links to its page in the public
// repository, by its title; anything else is its title alone, and a fix
// with nothing kept of it its id (support.ts `fixOf`).
let fixed = (f: Fix) =>
  f.href
    ? h('a', { href: f.href }, named(f))
    : f.title ?? h('code', null, f.eid)

// One message: who said it and when, its words, and the fix it links.
let message = (
  t: Thread,
  m: Pick<Message, 'from' | 'person' | 'at' | 'words' | 'fixes'>,
  me: string,
) =>
  h(
    Card,
    {
      title: speaker(t, m, me),
      subtitle: m.at ? h(Time, { at: m.at }) : null,
    },
    h('div', { className: 'Support_Words' }, markdown(m.words)),
    m.fixes.length
      ? h(
        'p',
        { className: 'Support_Fix' },
        'Fix: ',
        m.fixes.map((f, i) => [i ? ', ' : '', fixed(f)]),
      )
      : null,
  )

/** The thread as `me` reads it: what opened it, each message after it, how
 * it ended, and the box that adds to it. */
export let view = (
  t: Thread,
  me: string,
  say?: string,
  no?: boolean,
  owner = false,
) =>
  h(
    'div',
    { className: 'Support', 'data-replay-block': '' },
    message(t, {
      from: 'person',
      person: t.person,
      at: t.at,
      words: t.words,
      fixes: [],
    }, me),
    t.page && (t.page.screenshot || t.page.trail.length > 0)
      ? h(
        'details',
        { className: 'Support_Page', 'data-private': '' },
        h('summary', null, 'What the visitor saw'),
        t.page.screenshot
          ? h(
            'a',
            { href: t.page.screenshot },
            h('img', {
              src: t.page.screenshot,
              alt: 'Screenshot sent with the feedback',
              loading: 'lazy',
            }),
          )
          : null,
        h('ol', null, t.page.trail.map((step) => h('li', null, step))),
      )
      : null,
    t.messages.map((m) => message(t, m, me)),
    t.completed
      ? h(
        'p',
        { className: 'Support_Meta' },
        'Marked done',
        t.completed.at ? [' · ', h(Time, { at: t.completed.at })] : null,
      )
      : null,
    notice(say, no),
    h(
      Form,
      { className: 'Support_Form', method: 'post' },
      h(Field, {
        className: 'Support_Input',
        lines: true,
        name: 'text',
        placeholder: 'Write a reply…',
        required: true,
        'aria-label': 'Add to the thread',
      }),
      owner
        ? h(
          'div',
          { className: 'Support_Actions' },
          h(
            Button,
            { mod: 'go', type: 'submit', name: 'act', value: 'reply' },
            'Reply as support',
          ),
          h(
            Button,
            { type: 'submit', name: 'act', value: 'complete' },
            'Reply and resolve',
          ),
          t.person == me
            ? h(Button, { type: 'submit' }, 'Add as yourself')
            : null,
        )
        : h(Button, { mod: 'go', type: 'submit' }, 'Send'),
    ),
  )

/** Where an id in a thread opens for `person`: for the platform's admin,
 * where their own server opens it (operator-draw.ts `opening`), since the ids
 * an answer names are the platform's work; for anyone else nowhere, and they
 * stay words. */
export let refsFor = async (
  env: Env,
  dir: dirPart.Directory,
  person: string,
): Promise<Options> => {
  if (!await admin({ dir, person })) return {}
  let meta = await dir.platform()
  return opening((await listingOf(env, person, meta?.eid ?? '')).mentions)
}

let drawn = async (
  env: Env,
  dir: dirPart.Directory,
  t: Thread,
  me: string,
  say?: string,
  status = 200,
) =>
  page(
    env,
    {
      title: t.title,
      lead: standing(t),
      status,
      headers: { 'cache-control': 'no-store' },
    },
    h(
      Host.Provider,
      { value: await refsFor(env, dir, me) },
      view(t, me, say, status != 200, await canAnswer(t, me, dir.role)),
    ),
  )

/** `/support/<thread>`: the thread to anybody it opens to, signed in; a
 * POST adds its words. */
export let answer = async (
  req: Request,
  env: Env,
  path: string,
): Promise<Response> => {
  let eid = path.slice(PATH.length + 1)
  if (!eid || eid.includes('/') || !['GET', 'POST'].includes(req.method)) {
    return lost(env)
  }
  let person = (await sessionAt(req, env))?.person
  if (!person) {
    return new Response(null, {
      status: 303,
      headers: { location: `/login?return=${encodeURIComponent(path)}` },
    })
  }
  let dir = directory(bound(env.DIRECTORY, dirPart.fetch, env))
  let store = meta(env)
  let t = await read(store, eid)
  if (!t || !await opens(t, asking(dir, person))) return lost(env)
  if (req.method != 'POST') return drawn(env, dir, t, person)
  let form = await req.formData()
  let words = String(form.get('text') ?? '').trim()
  if (!words) return drawn(env, dir, t, person, 'Say something to add.', 400)
  let act = form.get('act')
  if (act == 'reply' || act == 'complete') {
    if (!await canAnswer(t, person, dir.role)) return lost(env)
    await respond(store, t.eid, { words, complete: act == 'complete' }, {
      ...vouched({ person, role: null }),
      ...await titling(dir, person),
    })
    return new Response(null, { status: 303, headers: { location: path } })
  }
  let held = await lately(store, person)
  if (held >= SAYS) {
    return drawn(
      env,
      dir,
      t,
      person,
      `That is ${held} already this hour. Every one is kept and read; add the rest later.`,
      429,
    )
  }
  await adding(store, env, dir, t, { words, person }, {
    ...vouched({ person, role: null }),
    ...await titling(dir, person),
  })
  return new Response(null, { status: 303, headers: { location: path } })
}
