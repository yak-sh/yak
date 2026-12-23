import './Entity.tsx'
import { bundlesOf, changesOf } from '../wire.ts'
import { domainBundle } from '../domain-host.tsx'
import '../domain-host.tsx'
// Human-facing instruments use graph ids; browser clients keep their short
// handles.
import { test } from '@yaks/testing'
import { tick, until } from '../testing.ts'
import { assertEquals } from '@std/assert'
import { cache, ent, useRoute } from '../live.ts'
import { act } from '@yaks/react/testing'
import { drafts } from '@yaks/draft/input'
import { createElement as h } from 'react'
import { derivedEid } from '@yaks/graph'
import { mount } from './mount.ts'
import { FullBody } from './views/Show.tsx'
import { front } from './fields.tsx'
import {
  Branches,
  byline,
  commentPlace,
  Composer,
  composerBundles,
  prompt,
  viaName,
} from '@yaks/kernel/Comments'

let composerChanges = (...args: Parameters<typeof composerBundles>) =>
  changesOf(composerBundles(...args)).filter((c) => c.name != 'entity')

test('viaName names a session by its chip id, never its harness uuid', () => {
  cache.value = {
    session: {
      entity: { eid: 'session', num: 31, prefix: 'S' },
      session: { eid: 'session', id: 'raw-session-uuid' },
    },
    client: {
      entity: { eid: 'client', num: 7 },
      client: { eid: 'client', user_agent: '', ip: '' },
    },
  }
  assertEquals(viaName('session'), 'S-31')
  assertEquals(viaName('client'), 'web-7')
  assertEquals(viaName(), 'anon')
  cache.value = {}
})

test('graph-native prose is one ordered input entry', () => {
  assertEquals(composerChanges('session', 'keep going', true, 'input'), [
    { eid: 'input', name: 'entry', comp: { session: 'session' } },
    { eid: 'input', name: 'content', comp: { body: 'keep going' } },
  ])
  assertEquals(
    composerChanges('session', 'continue here', true, 'switch', {
      provider: 'openai',
      model: 'sol',
    }),
    [
      { eid: 'switch', name: 'entry', comp: { session: 'session' } },
      { eid: 'switch', name: 'content', comp: { body: 'continue here' } },
      {
        eid: 'switch',
        name: 'using',
        comp: { provider: 'openai', model: 'sol' },
      },
    ],
  )
  assertEquals(
    composerChanges('session', ':fix T-1', true, 'command').map((c) => c.name),
    ['doc', 'comment'],
  )
})

test('words commented on a session also knock it', () => {
  cache.value = {
    held: { entity: { eid: 'held' }, session: { eid: 'held', id: 'held' } },
  }
  let names = (target: string, body: string) =>
    composerChanges(target, body, false, 'said').map((c) => c.name)
  assertEquals(names('held', 'why that one?'), ['doc', 'comment', 'knock'])
  assertEquals(names('held', ':fix T-1'), ['doc', 'comment'])
  assertEquals(names('page', 'why?'), ['doc', 'comment'])
  cache.value = {}
})

test('byline reads actor and instrument from the created stamp', () => {
  cache.value = {
    actor: {
      entity: { eid: 'actor', num: 2, prefix: 'U' },
      doc: { eid: 'actor', title: 'jeff', body: '' },
      person: { eid: 'actor' },
    },
    session: {
      entity: { eid: 'session', num: 31, prefix: 'S' },
      session: { eid: 'session', id: 'raw-session-uuid' },
    },
    comment: {
      entity: { eid: 'comment', num: 9, prefix: 'C' },
      created: { eid: 'comment', at: '', by: 'actor', via: 'session' },
      comment: { eid: 'comment', target: 'target' },
    },
  }
  assertEquals(byline(domainBundle(ent('comment'))), 'jeff · via S-31')
  cache.value = {}
})

test('composer names an unnamed session by its chip id', () => {
  cache.value = {
    session: {
      entity: { eid: 'session', num: 31, prefix: 'S' },
      session: { eid: 'session', id: 'raw-session-uuid', status: 'settled' },
    },
  }
  assertEquals(
    prompt(domainBundle(ent('session'))),
    'send to S-31… (resumes the session)',
  )
  cache.value = {}
})

test('composer greets a session by the persona it wears', () => {
  cache.value = {
    session: {
      entity: { eid: 'session', num: 31, prefix: 'S' },
      session: { eid: 'session', id: 'raw', status: 'settled', persona: 'n' },
    },
    n: {
      entity: { eid: 'n', num: 8, prefix: 'N' },
      persona: { eid: 'n' },
      doc: { eid: 'n', title: 'Oracle of yak herding', body: '' },
    },
  }
  assertEquals(
    prompt(domainBundle(ent('session')), true),
    'send to Oracle of yak herding…',
  )
  cache.value = {}
})

test('a reply composer keeps its thread and its own draft place', () => {
  assertEquals(
    composerChanges('task', 'answer', false, 'reply', undefined, 'ask'),
    [
      { eid: 'reply', name: 'doc', comp: { title: '', body: 'answer' } },
      {
        eid: 'reply',
        name: 'comment',
        comp: { target: 'task', reply_to: 'ask' },
      },
    ],
  )
  assertEquals(commentPlace('task', false, 'ask'), 'task.reply:ask')
  assertEquals(commentPlace('task'), 'task.comment')
})

test('a thread shows answers under their question, not under unrelated notes', () => {
  cache.value = {
    task: {
      entity: { eid: 'task', num: 1, prefix: 'T' },
      task: { eid: 'task' },
    },
    ask: {
      entity: { eid: 'ask', num: 2, prefix: 'C' },
      comment: { eid: 'ask', target: 'task' },
      doc: { eid: 'ask', title: '', body: 'Which one?' },
    },
    other: {
      entity: { eid: 'other', num: 3, prefix: 'C' },
      comment: { eid: 'other', target: 'task' },
      doc: { eid: 'other', title: '', body: 'Independent update' },
    },
    answer: {
      entity: { eid: 'answer', num: 4, prefix: 'C' },
      comment: { eid: 'answer', target: 'task', reply_to: 'ask' },
      doc: { eid: 'answer', title: '', body: 'First one' },
    },
  }
  let { root, free } = mount(h(Branches, {
    rows: ['answer', 'other', 'ask'].map(ent).map(domainBundle),
  }))
  try {
    let children = root.querySelector('.Notes_Children')!
    assertEquals(children.textContent!.includes('First one'), true)
    assertEquals(children.textContent!.includes('Independent update'), false)
    assertEquals(
      root.textContent!.indexOf('First one') <
        root.textContent!.indexOf('Independent update'),
      true,
    )
    root.querySelector('button')!.click()
    assertEquals(front.ent(derivedEid('commentBox|ask'))?.commentBox, {
      open: true,
    })
  } finally {
    free()
    cache.value = {}
  }
})

test('a note names its writer and instrument on one line of plain links', () => {
  cache.value = {
    jeff: {
      entity: { eid: 'jeff', num: 2 },
      doc: { eid: 'jeff', title: 'Jeff', body: '' },
    },
    run: {
      entity: { eid: 'run', num: 3, prefix: 'S' },
      session: { eid: 'run', id: 'run', status: 'settled' },
    },
    said: {
      entity: { eid: 'said', num: 4, prefix: 'C' },
      comment: { eid: 'said', target: 'task' },
      doc: { eid: 'said', title: '', body: 'Lined up' },
      created: { eid: 'said', by: 'jeff', via: 'run' },
    },
  }
  let { root, free } = mount(
    h(Branches, { rows: [domainBundle(ent('said'))] }),
  )
  try {
    let who = [...root.querySelectorAll('.Notes_Who')]
    assertEquals(who.map((w) => w.textContent!.includes('Jeff')), [
      true,
      false,
    ])
    assertEquals(who[1].textContent!.startsWith('· via '), true)
    assertEquals(
      root.querySelector('a a, a div, .Notes_Who [role=textbox]'),
      null,
    )
  } finally {
    free()
    cache.value = {}
  }
})

test('shared comment send line keeps drafts, sends by submit or Enter once and leaves Shift+Enter alone', async () => {
  let eid = 'dddddddd-3333-4333-8333-dddddddddddd'
  cache.value = {
    [eid]: {
      entity: { eid, num: 19 },
      doc: { eid, title: 'Comment target' },
      task: { eid },
    },
  }
  let sent: import('../types.ts').Change[] = []
  let revision = 0
  let restore = useRoute((frame) => {
    if (
      frame && typeof frame == 'object' && 'apply' in frame &&
      Array.isArray(frame.apply)
    ) {
      sent.push(...frame.apply)
      let rows = bundlesOf(frame.apply)
      for (let b of rows) {
        if (b.draft && typeof b.draft == 'object') {
          b.draft = { ...b.draft, rev: ++revision }
        }
      }
      return Response.json(rows)
    }
  })
  let seen = mount(h(Composer, { eid }))
  let input = () => seen.root.querySelector('textarea') as HTMLTextAreaElement
  let type = (words: string) => {
    input().value = words
    input().dispatchEvent(
      new (input().ownerDocument.defaultView!.Event)('input', {
        bubbles: true,
      }),
    )
  }
  try {
    assertEquals(seen.root.querySelector('form')?.contains(input()), true)
    assertEquals(seen.root.querySelector('button')?.disabled, true)
    await act(() => type('Draft kept across remount'))
    seen.free()
    seen = mount(h(Composer, { eid }))
    assertEquals(input().value, 'Draft kept across remount')
    await act(() => {
      seen.root.querySelector('form')!.dispatchEvent(
        new (input().ownerDocument.defaultView!.Event)('submit', {
          bubbles: true,
          cancelable: true,
        }),
      )
    })
    await tick()
    assertEquals(
      sent.filter((c) => c.name == 'comment').length,
      1,
      JSON.stringify(sent),
    )
    assertEquals(drafts.text(commentPlace(eid)), '', JSON.stringify(sent))
    await act(() => type('Second words'))
    let key = (shift: boolean) =>
      Object.assign(
        new (input().ownerDocument.defaultView!.Event)('keydown', {
          bubbles: true,
          cancelable: true,
        }),
        { key: 'Enter', shiftKey: shift },
      )
    let newline = key(true)
    await act(() => {
      input().dispatchEvent(newline)
    })
    assertEquals(newline.defaultPrevented, false)
    assertEquals(sent.filter((c) => c.name == 'comment').length, 1)
    await act(() => {
      input().dispatchEvent(key(false))
    })
    await tick()
    assertEquals(sent.filter((c) => c.name == 'comment').length, 2)
    assertEquals(input().value, '')
  } finally {
    useRoute(restore)
    seen.free()
    cache.value = {}
  }
})

test('a file pasted on a composer is kept and linked in its draft', async () => {
  let eid = 'eeeeeeee-4444-4444-8444-eeeeeeeeeeee'
  let url = `/blob/${'a'.repeat(64)}/rep`
  cache.value = {
    [eid]: { entity: { eid, num: 20 }, doc: { eid, title: 'T' } },
  }
  let route = useRoute(() => {})
  let prior = globalThis.fetch
  globalThis.fetch = () =>
    Promise.resolve(Response.json({
      eid: 'a'.repeat(64),
      attachment: 'use',
      url,
      mime: 'image/png',
      bytes: 3,
    }))
  let seen = mount(h(Composer, { eid }))
  try {
    let form = seen.root.querySelector('form')!
    let paste = Object.assign(
      new (form.ownerDocument.defaultView!.Event)('paste', { bubbles: true }),
      {
        clipboardData: {
          files: [new File(['png'], 'cat.png', { type: 'image/png' })],
        },
      },
    )
    await act(() => {
      seen.root.querySelector('textarea')!.dispatchEvent(paste)
    })
    await until(() => !!drafts.text(commentPlace(eid)))
    assertEquals(drafts.text(commentPlace(eid)), `![cat.png](${url})\n`)
  } finally {
    seen.free()
    globalThis.fetch = prior
    useRoute(route)
    cache.value = {}
  }
})

test('a file pasted on a task body is kept and linked at its end', async () => {
  let eid = 'ffffffff-5555-4555-8555-ffffffffffff'
  let url = `/blob/${'b'.repeat(64)}/rep`
  cache.value = {
    [eid]: {
      entity: { eid, num: 21 },
      doc: { eid, title: 'Sign it', body: 'The form.' },
    },
  }
  let route = useRoute(() => {})
  let prior = globalThis.fetch
  globalThis.fetch = () =>
    Promise.resolve(Response.json({
      eid: 'b'.repeat(64),
      attachment: 'use',
      url,
      mime: 'application/pdf',
      bytes: 3,
    }))
  let seen = mount(h(FullBody, { e: ent(eid) }))
  try {
    let paste = Object.assign(
      new (seen.root.ownerDocument.defaultView!.Event)('paste', {
        bubbles: true,
      }),
      {
        clipboardData: {
          files: [new File(['pdf'], 'form.pdf', { type: 'application/pdf' })],
        },
      },
    )
    await act(() => {
      seen.root.querySelector('.Show_Body')!.dispatchEvent(paste)
    })
    await until(() => ent(eid).doc?.body != 'The form.')
    assertEquals(ent(eid).doc?.body, `The form.\n[form.pdf](${url})\n`)
    assertEquals(ent(eid).doc?.title, 'Sign it')
  } finally {
    seen.free()
    globalThis.fetch = prior
    useRoute(route)
    cache.value = {}
  }
})
