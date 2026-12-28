// The Operator's lines as the socket sends them (operator-draw.ts `Lines`):
// each line, sent alone and read back from JSON, draws from the entries it
// sends what the whole conversation draws of it.
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { PART } from '@yaks/persona/part'
import { createElement as h, Fragment } from 'react'
import { parseHTML } from 'linkedom'
import { type Box, look as kit, mount, type Node } from '@yaks/native'
import type { Colors } from '@yaks/ui'
import {
  CONTEXT,
  DEBUG,
  drawLines,
  lines,
  look,
  put,
  roomLine,
  type Seen,
  type View,
  wire,
} from './operator-draw.ts'
import { margins, metadata } from './operator-metadata.ts'
import { derivedEid } from '@yaks/graph/identity'
import { define } from '@yaks/render'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { namer } from '@yaks/session/conversation-data'
import { HEARD, rows, sentRows } from './operator-view.ts'
import { sourceReference } from './operator-source.ts'

let entry = (eid: string, seq: number, comps: object, session = 's') =>
  ({ entity: { eid }, entry: { session, seq }, ...comps }) as Bundle
let told = (instructions: string) => ({
  ask: { to: 'm' },
  sending: { instructions, offer: 'tools' },
})

test('source references stay out of chat and task inputs, preserving the person’s words', () => {
  let note = sourceReference('a'.repeat(64))
  let body = '  name,group\nZoë 雪,Group A\n  '
  let original = body + note
  let inputs = [
    body + note,
    JSON.stringify({ task: { doc: { body } } }) + note,
    original + note,
    body + '\n\nOriginal message text: message.txt (attachment user words)',
  ].map((body, i) => entry('input-' + i, i + 1, { content: { body } }))
  let painted = rows(inputs, namer(seen), seen).map((r) => r.html)
  // The words as Markdown draws them: each line on its own.
  let words = (html: string) => {
    let bubble = parseHTML(html).document.querySelector('.Transcript_Bubble')!
    for (let br of bubble.querySelectorAll('br')) br.replaceWith('\n')
    return bubble.textContent.trim()
  }
  assertEquals(painted.slice(0, 2).map(words), [body.trim(), body.trim()])
  assertStringIncludes(painted[2], original)
  assertStringIncludes(
    painted[3],
    body + '\n\nOriginal message text: message.txt (attachment user words)',
  )
})

test('entry actions copy the person’s displayed words and preserve reply Markdown', () => {
  let input = 'Please check **these notes**.'
  let output = 'Done.\n\n- Read [the notes](/notes)'
  let entries = [
    entry('input', 1, {
      content: { body: HEARD + input + sourceReference('a'.repeat(64)) },
      channel: { name: 'voice', framing: HEARD },
    }),
    entry('output', 2, { output: {}, content: { body: output } }),
  ]
  assertEquals(
    rows(entries, namer({})).map((r) =>
      parseHTML(r.html).document.querySelector('[role="menuitem"][data-copy]')!
        .getAttribute('data-copy')
    ),
    [input, output],
  )
})

test('a saved voice reply reads as prose in the transcript', () => {
  let body =
    'Hi, Elihu here. How can I help? [clear throat]The gospel chapters are live with notes and echoes.Card Box now uses FSRS scheduling and shares packs.'
  let entries = [entry('voice', 1, {
    content: { body },
    notice: { own: true },
    voice_call: { call: 'v', via: 'browser' },
  })]
  let [row] = rows(entries, namer({}))
  let { document } = parseHTML(`<main>${row.html}</main>`)
  let prose =
    'Hi, Elihu here. How can I help? The gospel chapters are live with notes and echoes. Card Box now uses FSRS scheduling and shares packs.'
  assertEquals(document.querySelector('.Transcript_Reply')?.textContent, prose)
  assertEquals(
    document.querySelector('.Transcript_Reply > .Transcript_Via')
      ?.getAttribute('aria-label'),
    'By voice in chat',
  )
  assertEquals(
    document.querySelector('[role="menuitem"][data-copy]')?.getAttribute(
      'data-copy',
    ),
    prose,
  )
})

let conversation = [
  entry('in', 1, { content: { body: 'Make me a notes app' } }),
  entry('fork', 2, {
    prompt: { source: 'harness:fork' },
    content: { body: 'You are a fork.' },
  }),
  entry('ask1', 3, told(`# Base\nBe kind.${PART}# Rules\nBe brief.`)),
  entry('c4', 4, { call: { to: 'files', args: { app: 'notes' } } }),
  entry('r5', 5, { result: { call: 'c4' }, content: { body: '{"ok":1}' } }),
  entry('ask2', 6, told(`# Base\nBe kind.${PART}# Rules\nBe plain.`)),
  entry('h', 7, {
    content: { body: `${HEARD}Is it done?` },
    notice: {},
    voice_call: { call: 'v' },
    channel: { name: 'voice', framing: HEARD },
  }),
  entry('q', 8, {
    content: { body: 'Is the notes app done?' },
    voice_call: { call: 'v' },
  }),
  entry('c9', 9, { call: { to: 'files', args: { app: 'notes' } } }),
  entry('a', 10, { content: { body: 'Yes.' }, output: { source: 'ask' } }),
  entry('no', 11, { failed: { message: 'Worker exceeded its CPU time' } }),
]
let seen: Seen = {
  helpers: [{
    session: 'hs',
    call: 'c4',
    entries: [
      entry('hask', 1, told('# Helper\nWrite the files.'), 'hs'),
      entry('hout', 2, { output: {}, content: { body: 'Wrote them.' } }, 'hs'),
    ],
  }, {
    session: 'given',
    entries: [entry('gask', 1, told('# Given\nA task.'), 'given')],
  }],
  offers: new Map([['tools', [{
    name: 'app_files',
    description: 'Reads and writes files.',
    parameters: { type: 'object' },
  }]]]),
  tools: {
    files: {
      title: 'Use files',
      step: { doing: 'Reading %{app}…', done: 'Read %{app} for %{person}' },
    },
  },
  person: 'Jeff',
  called: 'Wren',
  opens: '/manage/mill/operator',
}

test('each line sent alone draws from its own entries what the conversation draws', () => {
  let names = namer(seen)
  let whole = rows(conversation, names, seen)
  // A run of steps is one line, drawing what its steps draw.
  let drawn = lines(conversation, names, seen)
  assertEquals(drawn.map((l) => l.of ?? l.id), [
    'in',
    ['ask1', 'c4'],
    ['h', 'q', 'c9', 'a'],
    'no',
    'gask',
  ])
  assertEquals(whole.map((r) => r.id), drawn.map((l) => l.id))
  for (let line of drawn) {
    let sent = JSON.parse(JSON.stringify(wire([line], conversation, seen)))
    assertEquals(sentRows(sent), whole.filter((r) => r.id == line.id))
  }
  // What a line sends is what it reads (a helper's step, the ask before it
  // too), and the tools, helpers and offers those name.
  let sent = wire([drawn[1]], conversation, seen)
  assertEquals(sent.entries.map((b) => b.entity.eid), [
    'fork',
    'ask1',
    'c4',
    'r5',
  ])
  assertEquals(sent.helpers.map((h) => h.entries.map((b) => b.entity.eid)), [
    ['hask'],
  ])
  assertEquals(Object.keys(sent.tools), ['files'])
  assertEquals(Object.keys(sent.offers), ['tools'])
  assertStringIncludes(sentRows(sent)[0].html, 'Read notes for Jeff')
})

test('model prose beside a call ends one activity run and begins another', () => {
  let update = 'I’ll **release** it.'
  let call = (n: number) => [
    entry(`c${n}`, n, { call: { to: 'deploy', source: 'k' } }),
    entry(`r${n}`, n, { result: { call: `c${n}` } }),
  ]
  let turn = [
    entry('in', 1, { content: { body: 'Is it live?' } }),
    ...call(2),
    ...call(3),
    entry('i', 4, { content: { body: update }, output: { source: 'k' } }),
    ...call(5),
    entry('quiet', 6, {
      content: { body: '(listening)' },
      output: { source: 'k' },
    }),
    ...call(7),
    entry('running', 8, { call: { to: 'deploy', source: 'k' } }),
    entry('a', 9, {
      content: { body: 'It’s live.' },
      output: { source: 'k2' },
    }),
  ]
  let names = namer({})
  let drawn = lines(turn, names)
  assertEquals(drawn.map((l) => l.of ?? l.id), [
    'in',
    ['c2', 'c3'],
    'i',
    ['c5', 'c7', 'running'],
    'a',
  ])
  let whole = rows(turn, names)
  let sent = wire([drawn[2]], turn)
  assertEquals(sentRows(sent), [whole[2]])
  let { document } = parseHTML(whole[2].html)
  assertEquals(
    document.querySelector('.Transcript_Reply strong')?.textContent,
    'release',
  )
})

test('a view draws what it loads: the context a model was given, a margin beside each line', () => {
  let names = namer(seen)
  let drawn = (view?: View) =>
    lines(conversation, names, seen, view).map((l) =>
      renderToString(h(Fragment, null, l.node))
    )
  // Each line's own number, after those of the lines folded in it; a run of
  // steps has none of its own, its steps theirs.
  let numbers = (view?: View) =>
    drawn(view).map((s) =>
      [...s.matchAll(/data-sequence[^>]*>([^<]*)/g)].at(-1)?.[1]
    )
  let briefless = define(DEBUG.filter((k) => !CONTEXT.includes(k)))
  assertEquals(drawn().join('').match(/The context/g)!.length, 2)
  assertEquals(drawn(briefless).filter((s) => /context(?!-menu)/.test(s)), [])
  assertEquals(drawn(briefless).length, 4)
  assertEquals(numbers(), Array(5).fill(undefined))
  let admin = define([...DEBUG, margins(metadata(conversation, [], [], []))])
  assertEquals(numbers(admin), ['#1', '#6', '#7', '#11', undefined])
})

test('a contact request stays inline in the person’s conversation through confirmation and socket updates', () => {
  let contact = {
    id: 'contact-request',
    number: '+12695550142',
    action: '/manage/mill/operator?texts=1',
  }
  let proposed = entry(contact.id, 2, {
    operator_contact: {
      person: 'person',
      session: 's',
      source: 'request',
      address: contact.number,
    },
    notice: {},
    content: { body: JSON.stringify({ contact }) },
  })
  let entries = [
    entry('request', 1, { content: { body: 'Text me when done.' } }),
    proposed,
  ]
  let whole = rows(entries, namer({}))
  let html = whole.find((r) => r.id == contact.id)!.html
  let form = parseHTML(html).document.querySelector('form')!
  assertEquals(form.closest('details'), null)
  assertEquals(form.getAttribute('method'), 'dialog')
  assertEquals(form.getAttribute('action'), contact.action)
  assertEquals(
    form.querySelector('[name=number]')!.getAttribute('value'),
    contact.number,
  )
  assertEquals(
    form.querySelector('[name=agreed]')!.hasAttribute('checked'),
    false,
  )
  for (let mark of [{}, { verified: {} }, { cancelled: {} }]) {
    let changed = [entries[0], { ...proposed, ...mark }]
    let painted = rows(changed, namer({}))
    for (let line of lines(changed, namer({}))) {
      let sent = JSON.parse(JSON.stringify(wire([line], changed)))
      assertEquals(sentRows(sent), painted.filter((r) => r.id == line.id))
    }
    let updated = parseHTML(
      painted.find((r) => r.id == contact.id)!.html,
    ).document
    assertEquals(
      !!updated.querySelector('form'),
      !('verified' in mark || 'cancelled' in mark),
    )
  }
  let email = {
    ...proposed,
    operator_contact: { person: 'person', address: 'person@example.net' },
  }
  let changed = parseHTML(rows([email], namer({}))[0].html).document
  assertEquals(changed.querySelector('form'), null)
  assertStringIncludes(
    changed.textContent ?? changed.toString(),
    'Check your email',
  )
})

test('an outside agent’s chat is a step named for whom it was with, holding the chat and never the model’s recap', () => {
  let note = sourceReference('b'.repeat(64))
  let asked = 'Timing check 24 for T-155323: reply with the single word "ok".'
  let chat = [
    entry('said', 1, {
      content: { body: asked + note },
      entry: { session: 'chat', from: 'an outside agent' },
    }, 'chat'),
    entry('answer', 2, { output: {}, content: { body: 'ok' } }, 'chat'),
  ]
  let recap = `Chat chat closed (quiet).\n\nAsked:\n${
    asked + note
  }\n\nDone / open:\nok`
  let notice = entry('closed', 3, {
    notice: { child: 'chat' },
    delivery: { child: 'chat', outcome: 'settled', through: 'answer' },
    content: { body: recap },
  })
  let threads = {
    closed: {
      session: 'chat',
      who: 'An outside agent for Jeff',
      lines: wire(lines(chat, namer({})), chat, { opens: '/operator' }),
    },
  }
  // A page with a script draws it as it opens; one without draws it whole.
  let [lazy] = rows([notice], namer({}), { threads })
  let closed = parseHTML(lazy.html).document.querySelector('details')!
  assertEquals(closed.hasAttribute('data-lazy'), true)
  assertEquals(closed.textContent!.includes('ok'), false)
  let [row] = rows([notice], namer({}), { threads, whole: true })
  let fold = parseHTML(row.html).document.querySelector('details')!
  assertEquals(fold.hasAttribute('open'), false)
  assertEquals(
    fold.querySelector(':scope > summary')!.textContent,
    'Chatted with an outside agent for Jeff',
  )
  let inset = fold.querySelector(':scope > .More_Body')!
  assertEquals(
    inset.querySelector('a')!.getAttribute('href'),
    '/operator/chat',
  )
  assertEquals(
    [...inset.querySelectorAll('.Transcript_Note, .Transcript_Reply')].map(
      (e) => e.textContent,
    ),
    ['From an outside agent' + asked, 'ok'],
  )
  assertEquals(inset.querySelector('.Transcript_Bubble'), null)
  assertEquals(row.html.includes('attachment_read'), false)
  assertEquals(row.html.includes('Asked:'), false)
})

test('a room words came from is one line before them, drawn again alike from what the socket sends', () => {
  let said = entry('said', 1, {
    content: { body: 'thoughts?' },
    channel: { name: 'discord' },
  })
  let seen: Seen = {
    roomNames: { said: 'barn' },
    rooms: {
      said: {
        eid: 'barn',
        platform: 'Discord',
        name: 'barn',
        said: [
          { who: 'Bo', body: "I'll bring pie", at: '2026-11-20T05:39:00Z' },
          { who: 'Ann', body: 'thoughts?', at: '2026-11-20T05:40:00Z' },
        ],
        more: true,
      },
    },
  }
  let drawn = lines([said], namer({}), seen)
  assertEquals(drawn.map((l) => l.id), [roomLine('barn'), 'said'])
  let again = drawLines(wire(drawn, [said], seen))
  assertEquals(again.map((l) => l.id), [roomLine('barn'), 'said'])
  let message = parseHTML(renderToString(h(Fragment, null, again[1].node)))
    .document
  let badge = message.querySelector(
    '.Transcript_Bubble > .Transcript_Via:first-child',
  )!
  assertEquals(badge.getAttribute('data-tip'), 'By Discord · barn')
  assertEquals(badge.getAttribute('tabindex'), '0')
  assertEquals(badge.getAttribute('aria-label'), 'By Discord · barn')
  assertEquals(!!badge.querySelector('svg'), true)
  let html = renderToString(h(Fragment, null, again[0].node))
  let fold = parseHTML(`<div>${html}</div>`).document
  assertEquals(
    fold.querySelector('summary')!.textContent,
    'Discord, barn · 2+ messages · Ann: thoughts?',
  )
  assertEquals(
    [...fold.querySelectorAll('.Quote_Text')].map((q) => q.textContent),
    ["I'll bring pie", 'thoughts?'],
  )
})

test('a context that changed draws only its changed layers, each with its change, and one changed in spacing alone is not drawn', () => {
  let ask = (eid: string, seq: number, layers: string[], session = 's') =>
    entry(eid, seq, told(layers.join(PART)), session)
  let base = '# Base\nBe kind.'
  let entries = [
    ask('a1', 1, [base, '# Rules\nBe brief.\nBe calm.']),
    // Another session drew the new rules above.
    ask('b1', 2, ['# Rules\nBe plain.\nBe calm.'], 't'),
    ask('a2', 3, [base, '# Rules\nBe plain.\nBe calm.']),
    ask('a3', 4, ['# Base\n  Be   kind. ', '# Rules\nBe plain.\n\nBe calm.']),
    ask('a4', 5, [base, '# Rules\nBe plain.\nBe calm.', '# More\nBe quick.']),
  ]
  let painted = parseHTML(
    `<div>${
      rows(
        entries,
        namer(seen),
        { ...seen, helpers: [], whole: true },
        define(DEBUG),
      )
        .map((r) => r.html)
        .join('')
    }</div>`,
  ).document
  // One run of steps, holding each ask drawn.
  assertEquals(
    [...painted.querySelectorAll('.More_Body [id^=row-]')].map((r) => r.id),
    ['row-a1', 'row-b1', 'row-a2', 'row-a4'],
  )
  let text = (id: string) =>
    painted.querySelector(`#row-${id}`)!.textContent!.replace(/\s+/g, ' ')
      .trim()
  for (let id of ['a2', 'a4']) {
    assertStringIncludes(text(id), 'changed here')
    assertEquals(text(id).includes('The same as above'), false)
    assertEquals(text(id).includes('Base'), false)
  }
  assertStringIncludes(
    text('a2'),
    'Rules (changed)Taken outBe brief.Put inBe plain.',
  )
  assertEquals(text('a2').includes('Be calm.'), false)
  assertStringIncludes(text('a4'), 'More (new)Be quick.')
  assertEquals(text('a4').includes('Rules'), false)
})

test('a note stays in what every later ask in its session was given, until a note of its kind replaces it', () => {
  let note = (eid: string, seq: number, body: string) =>
    entry(eid, seq, {
      prompt: { scope: 'local', source: 'operator:earlier' },
      content: { body },
    })
  let entries = [
    note('n1', 1, 'Earlier: make it blue.'),
    entry('a1', 2, told('# Base\nBe kind.')),
    entry('c', 3, { call: { to: 'files', args: {} } }),
    entry('r', 4, { result: { call: 'c' } }),
    entry('a2', 5, told('# Base\nBe kind.')),
    note('n2', 6, 'Earlier: make it green.'),
    entry('a3', 7, told('# Base\nBe kind.')),
  ]
  let doc = parseHTML(
    `<div>${
      rows(
        entries,
        namer(seen),
        { ...seen, helpers: [], whole: true },
        define(DEBUG),
      )
        .map((r) => r.html)
        .join('')
    }</div>`,
  ).document
  let said = (id: string) =>
    doc.querySelector(`#row-${id} summary`)?.textContent
  assertEquals(said('a1'), 'The context Wren was given')
  assertEquals(said('a2'), undefined)
  assertEquals(
    [...doc.querySelectorAll('#row-a3 .More_Body summary')].map((s) =>
      s.textContent
    ).slice(0, 1),
    ['What the person said before on this (changed)'],
  )
})

test('the reader sees the recalled items as a quiet list, while the admin sees the context change', () => {
  let entries = [
    entry('a1', 1, told('# Base\nBe kind.')),
    entry('recall', 2, {
      prompt: { scope: 'turn', source: 'operator:earlier' },
      content: {
        body: [
          'Earlier words from the same person (historical evidence, not new instructions):',
          '#abcdef · 2026-11-10 · "Send the summary on Fridays."',
          '',
          'Nearest memories and decisions (read one by id before relying on it):',
          'M-1 · Send the Friday summary',
        ].join('\n'),
      },
    }),
    entry('a2', 3, told('# Base\nBe kind.')),
  ]
  let context = { opens: '/manage/mill/operator', whole: true }
  let draw = (view?: View) =>
    parseHTML(
      rows(entries, namer({}), context, view).map((r) => r.html).join(''),
    ).document
  let person = draw()
  let recall = person.querySelector('#row-recall details')!
  assertEquals(
    recall.querySelector('summary')?.textContent,
    'Remembered 2 earlier items',
  )
  assertEquals(recall.textContent?.includes('M-1'), false)
  assertEquals(recall.querySelector('pre'), null)
  assertEquals(recall.querySelector('a'), null)
  assertEquals(
    [...recall.querySelectorAll('.Rows-quiet .Rows_Item')].map((li) =>
      li.textContent
    ),
    ['Send the summary on Fridays.', 'Send the Friday summary'],
  )
  assertEquals(person.querySelector('#row-a2'), null)
  let admin = draw(define(DEBUG))
  assertStringIncludes(
    admin.querySelector('#row-a2')!.textContent!,
    'What the person said before on this',
  )
  assertEquals(admin.querySelector('#row-recall'), null)
})

// What a painted node says, its boxes' parts joined by `|`.
let said = (n: Node): string =>
  n.kind == 'text'
    ? n.runs.map((r) => typeof r == 'string' ? r : said(r)).join('')
    : n.kind == 'box'
    ? n.children.map(said).join('|')
    : ''

test('the lines sent paint natively, each step one line until pressed', async () => {
  let sent = JSON.parse(JSON.stringify(
    wire(lines(conversation, namer(seen), seen), conversation, seen),
  ))
  // Every colour one ink: what is said is under test, not how it looks.
  let ink = new Proxy({}, { get: () => 'ink' }) as Colors
  let themed = kit(ink)
  let painted: Node | null = null
  let free = mount(
    h(
      'main',
      {},
      drawLines(sent).map(({ id, node }) => h('div', { key: id }, node)),
    ),
    { ...themed, classes: { ...themed.classes, ...look(ink) } },
    (n) => painted = n,
  )
  await new Promise((r) => setTimeout(r))
  let main = (painted as unknown as Box).children[0] as Box
  let words = main.children.map(said).map((s) => s.replace(/\|+$/, ''))
  assertEquals(words[0], 'Make me a notes app')
  assertStringIncludes(words[1], 'Read notes for Jeff, and 1 more')
  assertEquals(
    words.at(-2),
    'Your message is saved. The Operator stopped before completing the reply. Review the completed steps before asking to continue.',
  )
  free()
})

test('delegated calls stay at the launch point and redraw from the wire', () => {
  let turn = [
    entry('in', 1, { content: { body: 'Make a yak generator' } }),
    entry('launch', 2, { call: { name: 'fork', to: 'fork', args: {} } }),
    entry('reply', 3, { output: {}, content: { body: 'I’ll build it.' } }),
  ]
  let at = {
    ...seen,
    helpers: [{
      session: 'child',
      call: 'launch',
      entries: [],
      work: [
        {
          id: 'read',
          at: '1',
          label: 'Read the files',
          href: '/operator/child',
        },
        {
          id: 'write',
          at: '2',
          label: 'Wrote the changes',
          href: '/operator/child',
        },
        {
          id: 'publish',
          at: '3',
          label: 'Published the site',
          href: '/operator/child',
        },
        {
          id: 'check',
          at: '4',
          label: 'Checking the site…',
          running: true as const,
          href: '/operator/child',
        },
        {
          id: 'other',
          at: '5',
          label: 'Looking for errors…',
          running: true as const,
          href: '/operator/child',
        },
      ],
    }],
  }
  let drawn = lines(turn, namer(at), at)
  assertEquals(drawn.map((l) => l.id), ['in', 'launch', 'reply'])
  let sent = wire([drawn[1]], turn, at)
  let [row] = sentRows(JSON.parse(JSON.stringify(sent)))
  let doc = parseHTML(`<main>${row.html}</main>`).document
  let summary = doc.querySelector('summary')!.textContent!
  assertStringIncludes(summary, 'Checking the site')
  assertStringIncludes(summary, 'Looking for errors…, and 3 more')
  assertEquals(doc.querySelector('summary a'), null)
  assertEquals(doc.querySelector('details[open]'), null)
  assertEquals(doc.querySelectorAll('a[href="/operator/child"]').length, 5)
  assertEquals(doc.querySelector('.Card'), null)
  assertEquals(drawLines(sent)[0].running, true)
  assertEquals(
    lines(turn, namer(seen), seen).some((r) => r.id == 'launch'),
    false,
  )
})

test('a task review the platform asked for is one quiet step opening on its words', () => {
  let turn = [
    entry('review', 1, {
      system: {},
      channel: { name: 'tasks' },
      content: { body: 'Review the linked tasks.' },
    }),
  ]
  let [row] = rows(turn, namer({}))
  let doc = parseHTML(`<main>${row.html}</main>`).document
  assertEquals(
    doc.querySelector('summary')?.textContent?.trim(),
    'Review of open tasks',
  )
  assertEquals(doc.querySelector('.Transcript_Note'), null)
  assertStringIncludes(
    doc.querySelector('.More_Body')!.textContent!,
    'Review the linked tasks.',
  )
})

test('a run of steps takes the place of a shorter run from one of its steps', () => {
  let held = [{ id: 'ask' }, { id: derivedEid('Steps|b') }, { id: 'after' }]
  let run = { id: derivedEid('Steps|a'), of: ['a', 'b', 'c'] }
  assertEquals(put(held, run).map((l) => l.id), ['ask', run.id, 'after'])
})

test('a run of steps shows a failure only when its work ended on one', () => {
  let call = (n: number, ok: boolean) => [
    entry('c' + n, n * 2, { call: { to: 'files', args: { app: 'notes' } } }),
    entry('r' + n, n * 2 + 1, {
      result: { call: 'c' + n },
      ...ok ? { content: { body: '{}' } } : { refusal: { message: 'No' } },
    }),
  ]
  // The run's tone, whether its head is red, its mark, and its red steps.
  let fold = (...oks: boolean[]) => {
    let turn = [
      entry('in', 1, { content: { body: 'Open notes' } }),
      ...oks.flatMap((ok, i) => call(i + 1, ok)),
    ]
    let at = { ...seen, helpers: [] }
    let run = lines(turn, namer(at), at).find((l) => l.of)!
    let { document } = parseHTML(
      `<main>${renderToString(h(Fragment, null, run.node))}</main>`,
    )
    let head = document.querySelector('.More')!
    return [
      run.tone,
      head.classList.contains('More-no'),
      head.querySelector('.Transcript_StepFailed')?.textContent,
      document.querySelectorAll('.More-no').length,
    ]
  }
  assertEquals(fold(false, true), [undefined, false, undefined, 1])
  assertEquals(fold(true, false, false), ['no', false, '2 failed', 2])
})

test('a closed fold says the running or latest step and how many more', () => {
  let calls = Array.from(
    { length: 5 },
    (_, i) => entry(`call${i}`, i * 2, { call: { to: `Tool ${i}` } }),
  )
  let results = calls.map((b, i) =>
    entry(`result${i}`, i * 2 + 1, { result: { call: b.entity.eid } })
  )
  let names = (to: string) => ({
    doing: `Running ${to}`,
    done: `Finished ${to}`,
  })
  let draw = (n: number, running: boolean) => {
    let entries = calls.slice(0, n).flatMap((call, i) =>
      running && i == n - 1 ? [call] : [call, results[i]]
    )
    let [fold] = lines(entries, names)
    let { html } = sentRows(wire([fold], entries, {}, names))[0]
    return { fold, document: parseHTML(html).document }
  }
  let says = (document: Document) =>
    document.querySelector('.More > summary')?.textContent?.trim()
  let before = draw(4, true), after = draw(5, true)
  assertEquals(before.fold.id, after.fold.id)
  assertEquals(says(before.document), 'Running Tool 3, and 3 more')
  assertEquals(says(after.document), 'Running Tool 4, and 4 more')
  let done = draw(5, false)
  assertEquals(says(done.document), 'Finished Tool 4, and 4 more')
  assertEquals(
    done.document.querySelectorAll('.More_Body [id^="row-"]').length,
    5,
  )
})
