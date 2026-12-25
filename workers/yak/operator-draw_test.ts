// The Operator's lines as the socket sends them (operator-draw.ts `Lines`):
// each line, sent alone and read back from JSON, draws from the entries it
// sends what the whole conversation draws of it.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { PART } from '@yaks/persona/part'
import { createElement as h, Fragment } from 'react'
import { parseHTML } from 'linkedom'
import { type Box, look as kit, mount, type Node } from '@yaks/native'
import type { Colors } from '@yaks/ui'
import { Running } from '@yaks/ui/parts'
import {
  CONTEXT,
  DEBUG,
  drawLines,
  type Line,
  lines,
  look,
  put,
  roomLine,
  type Seen,
  type View,
  wire,
} from '@yaks/operator/operator-draw'
import { margins, metadata } from '@yaks/operator/operator-metadata'
import { derivedEid } from '@yaks/graph/identity'
import { define } from '@yaks/render'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { namer } from '@yaks/session/conversation-data'
import { HEARD, rows } from '@yaks/operator/operator-view'
import { sentRows } from './operator-testing.ts'
import { sourceReference } from '@yaks/operator/operator-source'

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
    notice: {},
    operator_call: { call: 'v', via: 'browser', said: true },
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
    operator_call: { call: 'v' },
    channel: { name: 'voice', framing: HEARD },
  }),
  entry('q', 8, {
    content: { body: 'Is the notes app done?' },
    operator_call: { call: 'v', asked: true },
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
  assertEquals(drawn().join('').match(/The context/g)!.length, 3)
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

test('a helper’s row sits after the call that started it, live while it works, then says what it came to', () => {
  let work = (standing: 'running' | 'done') => ({
    session: 'yak',
    href: '/manage/mill/operator/yak',
    title: 'Building the yak generator',
    standing,
    step: standing == 'running' ? 'Writing files…' : '',
    since: '2026-11-20T05:00:00.000Z',
    ...standing == 'done'
      ? {
        until: '2026-11-20T05:09:00.000Z',
        recap: 'The [generator](https://mill.yaks.app/yak/) is *live*.',
      }
      : {},
  })
  let turn = [
    entry('in', 1, { content: { body: 'Make a yak generator' } }),
    entry('c2', 2, { call: { to: 'help', args: {} } }),
    entry('r3', 3, { result: { call: 'c2' }, content: { body: 'yak' } }),
    entry('a4', 4, { output: {}, content: { body: 'I’ll build it.' } }),
    entry('in5', 5, { content: { body: 'Thanks' } }),
  ]
  let drawing = (standing: 'running' | 'done') => {
    let at = {
      ...seen,
      helpers: [{
        session: 'yak',
        call: 'c2',
        entries: [],
        line: work(standing),
      }],
    }
    let drawn = lines(turn, namer(at), at)
    let row = drawn.find((l) => l.is == 'helper')!
    let html = (l: Line) => renderToString(h(Fragment, null, l.node))
    return { at, drawn, row, html }
  }
  let words = (s: string) =>
    parseHTML(`<!doctype html><html><body>${s}</body></html>`).document.body
      .textContent!
  let { at, drawn, row, html } = drawing('running')
  assertEquals(drawn.map((l) => l.is == 'helper' ? 'row' : l.id), [
    'in',
    'c2',
    'row',
    'a4',
    'in5',
  ])
  assertEquals(row.live, true)
  let text = words(html(row))
  for (let said of ['Building the yak generator', 'Writing files']) {
    assertStringIncludes(text, said)
  }
  assertStringIncludes(html(row), 'aria-label="Running"')
  assertStringIncludes(html(row), 'href="/manage/mill/operator/yak"')
  // The step that started it holds the same row, never the helper's id.
  let step = words(html(drawn[1]))
  assertStringIncludes(step, 'Building the yak generator')
  assertEquals(step.includes('What came back'), false)
  // Sent alone, it draws as the whole conversation draws it.
  let sent = JSON.parse(JSON.stringify(wire([row], turn, at)))
  assertEquals(
    sentRows(sent),
    rows(turn, namer(at), at).filter((r) => r.id == row.id),
  )
  assertEquals(sent.lines[0].live, true)
  let ended = drawing('done')
  assertEquals(ended.row.live, undefined)
  assertStringIncludes(
    ended.html(ended.row),
    'The <a href="https://mill.yaks.app/yak/" target="_blank" rel="noopener" class="Body_Link">generator</a> is <em class="Body_Emphasis">live</em>.',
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

test('a closed fold says the step under way, then the one that mattered and how many more, with the latest step for a turn still going', async () => {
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
  assertEquals(says(before.document), 'Running Tool 3')
  assertEquals(says(after.document), 'Running Tool 4')
  let done = draw(5, false)
  let part = (name: string) =>
    done.document.querySelector(`.More > summary .Transcript_${name}`)
      ?.textContent
  assertEquals(part('Done'), 'Finished Tool 0, and 4 more')
  assertEquals(part('Latest'), 'Finished Tool 4')
  // The native look has no stylesheet: its host says which row is running.
  let ink = new Proxy({}, { get: () => 'ink' }) as Colors
  let themed = kit(ink)
  let painted = async (running: boolean) => {
    let tree: Node | null = null
    let free = mount(
      h(Running.Provider, { value: running }, done.fold.node),
      { ...themed, classes: { ...themed.classes, ...look(ink) } },
      (n) => tree = n,
    )
    await new Promise((r) => setTimeout(r))
    free()
    return said(tree!).replace(/\|+/g, '|')
  }
  let [between, after4] = [await painted(true), await painted(false)]
  assertStringIncludes(between, 'Finished Tool 4')
  assert(!/Tool 0|more/.test(between), between)
  assertStringIncludes(after4, 'Finished Tool 0, and 4 more')
  assert(!after4.includes('Tool 4'), after4)
  assertEquals(
    done.document.querySelectorAll('.More_Body [id^="row-"]').length,
    5,
  )
})
