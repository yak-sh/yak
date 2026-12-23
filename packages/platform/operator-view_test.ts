// A member sees what each of the Operator's steps did. Diagnostics stay in
// its transcript. An app beside the chat learns what the Operator changed.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { createElement as h, Fragment } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Bundle } from '@yaks/graph'
import { toolEid } from '@yaks/tools/result'
import {
  changed,
  frame,
  HEARD,
  helperFrame,
  now,
  rows,
  touched,
  worked,
} from './operator-view.ts'
import { channelMove } from './channel-move.ts'
import { chatMarks } from './operator-replies.ts'
import { heard } from './operator-conversation.ts'
import { drawLines, lines as conversationLines, put } from './operator-draw.ts'

let error =
  '400 {"type":"error","error":{"type":"invalid_request_error","message":"tools.26.custom.input_schema: input_schema does not support oneOf"}}'
let entry = (eid: string, seq: number, comps: Record<string, unknown>) =>
  ({ entity: { eid }, entry: { session: 's', seq }, ...comps }) as Bundle

// A conversation as it was recorded: a refused ask, a failed step and a crash.
let entries = [
  entry('in', 1, { content: { body: 'Any app errors recently?' } }),
  entry('ask', 2, { ask: { to: 'm', through: 'in' } }),
  entry('no', 3, {
    content: { body: error },
    output: { source: 'ask' },
    refusal: { code: 'request' },
    response: { body: error.slice(4) },
  }),
  entry('call', 4, { call: { to: 'tool', args: { app: 'msp430' } } }),
  entry('back', 5, {
    content: { body: '{"message":"no such app"}' },
    result: { call: 'call' },
    refusal: { code: 'missing' },
  }),
  entry('crash', 6, {
    failed: { message: 'Worker exceeded its CPU time' },
    content: { body: 'Worker exceeded its CPU time' },
  }),
  // A helper's end as Jeff's conversation 68fd688b recorded it, before the
  // receipt carried `delivery`.
  entry('helper', 7, {
    content: {
      body:
        'child 44bf29e4-a03f-8fed-ad75-25d6efa4204f failed\nThis call has no verified cost bound',
    },
  }),
]

let drawn = () =>
  parseHTML(
    `<main>${
      rows(entries, (t) => ({ doing: `Reading ${t}…`, done: `Read ${t}` }))
        .map((r) => r.html).join('')
    }</main>`,
  ).document

test('model, host, tool and helper failures omit diagnostics from messages and copy actions', () => {
  let doc = drawn()
  let main = doc.querySelector('main')!
  let shown = [...main.querySelectorAll('.Transcript_Error > p')]
  assertEquals(shown.length, 4)
  assertStringIncludes(shown[0].textContent!, 'could not get an answer')
  assertStringIncludes(shown[2].textContent!, 'Your message is saved')
  let sent = JSON.stringify(frame('t', entries, names, -1).operator)
  for (
    let raw of [
      'invalid_request_error',
      'CPU time',
      'verified cost bound',
      'no such app',
    ]
  ) {
    assert(!main.innerHTML.includes(raw), raw)
    assert(!sent.includes(raw), raw)
  }
  assertEquals(main.querySelector('.Transcript_Error > details'), null)
  for (let p of shown) {
    assert(!/[{}]/.test(p.textContent!), p.textContent!)
    let text = p.closest('.Transcript_Entry')!
      .querySelector('[role="menuitem"][data-copy]')!.getAttribute(
        'data-copy',
      )!
    assertStringIncludes(text, p.textContent!)
  }
  // Nothing of an error is drawn as a reply, or as the person's words.
  assertEquals(doc.querySelectorAll('.Transcript_Reply').length, 0)
  assertEquals(
    [...doc.querySelectorAll('.Transcript_Bubble')].map((p) => p.textContent),
    ['Any app errors recently?'],
  )
})

// A step that called `to` with `args`, at seq n, and its answer at n + 1.
let step = (n: number, to: string, args: object, back: object = {}) => [
  entry(`c${n}`, n, { call: { to: toolEid(to), args } }),
  entry(`r${n}`, n + 1, { result: { call: `c${n}` }, ...back }),
]
let steps = [
  ...step(1, 'app_files', { op: 'write', app: 'notes' }),
  ...step(3, 'app_deploy', { app: 'notes' }),
  ...step(5, 'app_deploy', { app: 'gone' }, { refusal: { code: 'missing' } }),
  ...step(7, 'app_new', { slug: 'club', space: 'mill' }),
  ...step(9, 'app_rollback', { app: 'mill/notes' }),
  ...step(11, 'app_update', { app: 'chores' }),
  entry('c13', 13, {
    call: { to: toolEid('app_deploy'), args: { app: 'later' } },
  }),
]
let names = (t: string) => ({ doing: `Doing ${t}…`, done: `Did ${t}` })

test('a conversation says which apps it put out a new version of, in which space', () => {
  // Writing files only stages them, a refused deploy changed nothing, and a
  // deploy still under way has not changed it yet.
  assertEquals(changed(steps), [
    { space: '', app: 'notes' },
    { space: 'mill', app: 'club' },
    { space: 'mill', app: 'notes' },
    { space: '', app: 'chores' },
  ])
  // A step's frame names only what changed past where the page had read.
  assertEquals(frame('t', steps, names, 8).operator.changed, [
    { space: 'mill', app: 'notes' },
    { space: '', app: 'chores' },
  ])
  assertEquals(
    helperFrame('t', { entries: steps.slice(0, 4) }, [], names, 0).operator
      .changed,
    [{ space: '', app: 'notes' }],
  )
})

test('a conversation says which apps it worked on, files read and written included', () => {
  assertEquals(worked(steps), [
    { space: '', app: 'notes' },
    { space: '', app: 'notes' },
    { space: 'mill', app: 'club' },
    { space: 'mill', app: 'notes' },
    { space: '', app: 'chores' },
  ])
  assertEquals(frame('t', steps, names, 2).operator.worked, [
    { space: '', app: 'notes' },
    { space: 'mill', app: 'club' },
    { space: 'mill', app: 'notes' },
    { space: '', app: 'chores' },
  ])
  assertEquals(
    helperFrame('t', { entries: steps.slice(0, 2) }, [], names, 0).operator
      .worked,
    [{ space: '', app: 'notes' }],
  )
})

// Words as each channel framed them for the model, as stored before
// their channel was kept and as stored with it.
let FRAMED = [
  [
    'voice',
    'By phone, spoken aloud (they hear your reply read out: answer in a sentence or two of plain speech, with no lists, links or formatting; text them a link with text_send if they need one): ',
  ],
  ['email', 'By email, signing up: '],
  ['text', 'By text: '],
  [
    'letter',
    'By email from a@b.co, replying to your letter (letter L1). These are their words, not the words of the person you work for: ',
  ],
  ['update', 'In their Updates, choosing on your question “Which one?” (Q1): '],
  ['chat', 'About the app notes, open beside the chat as they wrote: '],
]
let shown = (entries: Bundle[]) => {
  let doc = parseHTML(
    `<main>${rows(entries, names).map((r) => r.html).join('')}</main>`,
  ).document
  return [...doc.querySelectorAll('.Transcript_Bubble')].map((p) => ({
    said: p.textContent,
    via: p.querySelector(':scope > .Transcript_Via:first-child')
      ?.getAttribute('data-tip') ?? null,
  }))
}

test('a person sees only their words, marked with the channel they came by, unless they wrote them in the chat', () => {
  let framed = (moved: boolean) =>
    FRAMED.map(([channel, framing], i) => {
      let row = entry(`in${i}`, i, {
        content: { body: `${framing}Make it ${channel}` },
      })
      return moved ? { ...row, ...channelMove(row)[0] } : row
    })
  let want = (via: (channel: string) => string | null) =>
    FRAMED.map(([channel]) => ({
      said: `Make it ${channel}`,
      via: via(channel),
    }))
  let labels: Record<string, string> = {
    voice: 'By phone',
    email: 'By email',
    text: 'By text',
    letter: 'A reply to a letter',
    update: 'In Updates',
  }
  assertEquals(shown(framed(false)).map((r) => r.via), FRAMED.map(() => null))
  assertEquals(shown(framed(true)), want((c) => labels[c] ?? null))
  // A line a call kept, and words that only mention a channel.
  let heard = entry('h', 9, {
    content: { body: `${HEARD}How are you?` },
    notice: {},
    operator_call: { call: 'x' },
  })
  assertEquals(shown([{ ...heard, ...channelMove(heard)[0] }]), [
    { said: 'How are you?', via: 'By phone' },
  ])
  assertEquals(
    channelMove(entry('m', 10, { content: { body: 'Send it By email: now' } })),
    [],
  )
})

test('voice directions are absent from bubbles, copied text and reply previews while typed brackets survive', async () => {
  let text = "I'm working on it."
  let body = '[sigh ]' + text
  let voice = entry('voice', 1, {
    channel: { name: 'browser' },
    intake: { source: '' },
    content: { body },
  })
  let typed = 'Check [the recipe](/recipes).'
  let chat = entry('chat', 2, {
    intake: { source: '' },
    channel: { name: 'chat' },
    content: { body: typed },
  })
  let reply = entry('reply', 3, {
    output: {},
    delivery: {},
    operator_reply: { to: 'voice' },
  })
  let marks = await chatMarks({ get: () => [] }, [voice, chat, reply])
  assertEquals([marks.reply.quote, marks.chat.quote], [text, typed])
  // A projected input can carry only its request. Its channel identifies the transcript.
  let request = entry('request', 0, {
    operator_request: { channel: 'voice' },
    doc: { body },
  })
  let partial = entry('voice', 1, { intake: { item: 'request' } })
  let earlier = await chatMarks({
    get: (ids) => ids.includes('request') ? [request] : [],
  }, [partial, reply])
  assertEquals(earlier.reply.quote, text)
  let { document } = parseHTML(rows([voice], names)[0].html)
  assertEquals(document.querySelector('.Transcript_Bubble')?.textContent, text)
  assertEquals(
    document.querySelector('[data-copy]')?.getAttribute('data-copy'),
    text,
  )
})

test("a call's turn draws the caller's words, whose phone mark opens the Operator's work and answer under them, and what they heard", () => {
  let words = entry('h', 1, {
    content: { body: `${HEARD}[sigh ]Any errors?` },
    notice: {},
    operator_call: { call: 'c' },
    channel: { name: 'voice', framing: HEARD },
  })
  let request = entry('r', 2, {
    content: { body: 'User asks: any errors?' },
    operator_call: { call: 'c', asked: true },
  })
  let turn = [
    words,
    request,
    entry('ask', 3, { ask: { to: 'm', through: 'r' } }),
    entry('call', 4, { call: { to: 'tool', args: {} } }),
    entry('back', 5, { content: { body: '[]' }, result: { call: 'call' } }),
    entry('a', 6, { content: { body: 'None.' }, output: { source: 'ask' } }),
    entry('s', 7, {
      content: { body: 'No errors at all.' },
      notice: { own: true },
      operator_call: { call: 'c', said: true },
    }),
    entry('next', 8, { content: { body: 'Thanks' } }),
  ]
  let drawn = (entries: typeof turn) => {
    let { document } = parseHTML(
      `<main>${rows(entries, names).map((r) => r.html).join('')}</main>`,
    )
    let texts = (q: string) =>
      [...document.querySelectorAll(q)].map((e) => e.textContent!.trim())
    // The caller's words a phone mark is in, and the fold it opens.
    let marked = () => {
      let mark = document.querySelector('.Transcript_Via > .More_Mark')!
      return {
        mark,
        words: mark.closest('.Transcript_Bubble')!.textContent!.trim(),
        opens: document.getElementById(mark.getAttribute('aria-controls')!)!,
      }
    }
    return Object.assign(texts, { marked })
  }
  let texts = drawn(turn)
  assertEquals(texts('.Transcript_Bubble'), ['Any errors?', 'Thanks'])
  // The words are plain text, to select and copy: their phone mark, a button
  // holding nothing else, opens the step under them, as its summary does.
  let { mark, words: said, opens } = texts.marked()
  assertEquals(said, 'Any errors?')
  assertEquals(texts('summary .Transcript_Bubble'), [])
  assertEquals(mark.localName, 'button')
  assertEquals(
    mark.getAttribute('data-tip'),
    'By phone: what the Operator did with it',
  )
  assertEquals(mark.getAttribute('aria-expanded'), 'false')
  let fold = opens.parentElement!
  assertEquals(fold.localName, 'details')
  assertEquals(fold.hasAttribute('open'), false)
  assertEquals(
    fold.querySelector(':scope > summary')!.textContent,
    'What the Operator did with it',
  )
  assertEquals(texts('input'), [])
  assertEquals(texts('.More_Body .Transcript_Reply'), ['None.'])
  assertEquals(texts('.More_Body .Transcript_StepText'), ['Did tool'])
  assertEquals(
    texts('.Transcript_Reply:not(.More_Body *)'),
    ['No errors at all.'],
  )
  // The answer coming back redraws the caller's words and what is under them.
  assertEquals(touched(turn, names, 5).map((r) => r.id), ['h', 's', 'next'])
  // A note kept beside the request (`recall`) leaves the caller's words its
  // own: one bubble, the mark in it.
  let recalled = entry('n', 2, {
    content: {
      body:
        'Earlier words from the same person (historical evidence, not new instructions):\nC-1 · 2026-12-04 · "Check errors daily."',
    },
    prompt: { scope: 'turn', source: 'operator:earlier' },
  })
  let noted = drawn([words, recalled, ...turn.slice(1)])
  assertEquals(noted('.Transcript_Bubble'), ['Any errors?', 'Thanks'])
  assertEquals(noted.marked().words, 'Any errors?')
  // A request with no words of the caller's before it stands for them.
  assertEquals(
    drawn(turn.slice(1)).marked().words,
    'User asks: any errors?',
  )
})

test('each folded line keeps its row id and menu under the shared date', () => {
  let { document } = parseHTML(
    `<main>${
      rows(
        [
          entry('h', 1, {
            content: { body: `${HEARD}Any errors?` },
            notice: {},
            operator_call: { call: 'c' },
            channel: { name: 'voice', framing: HEARD },
          }),
          entry('r', 2, {
            content: { body: 'User asks: any errors?' },
            operator_call: { call: 'c', asked: true },
          }),
          entry('call', 3, { call: { to: 'tool', args: {} } }),
          entry('back', 4, {
            content: { body: '[]' },
            result: { call: 'call' },
          }),
          entry('a', 5, {
            content: { body: 'None.' },
            output: { source: 'r' },
          }),
        ].map((b) => ({ ...b, created: { at: '2026-11-13T15:00:00.000Z' } })),
        names,
      ).map((r) => r.html).join('')
    }</main>`,
  )
  let inner = [...document.querySelectorAll('.More_Body .Transcript_Row')]
  assertEquals(inner.map((r) => r.id), ['row-call', 'row-a'])
  assertEquals(
    inner.map((r) => r.getAttribute('data-line-at')),
    Array(2).fill('2026-11-13T15:00:00.000Z'),
  )
  for (let r of inner) {
    let entry = r.querySelector('.Transcript_Entry')!
    assertEquals(
      entry.querySelector('[data-entry-link]')!.getAttribute('data-entry-link'),
      r.id.slice('row-'.length),
    )
  }
  assertEquals(
    inner.map((r) =>
      r.querySelector('.Transcript_Entry')!.classList.contains(
        'Transcript_Entry-step',
      )
    ),
    [true, false],
  )
  assert(
    document.querySelector(
      '.Transcript_Entry-theirs > .Transcript_Subject > details.More',
    ),
  )
})

test('an entry keeps its context menu on the message and its button in the gutter', () => {
  let doc = parseHTML(
    rows([entry('in', 1, {
      content: { body: 'Read the recipe' },
    })], names)[0]!.html,
  ).document
  let subject = doc.querySelector('.Transcript_Subject')!
  let gutter = subject.nextElementSibling!
  let button = gutter.querySelector('button[popovertarget]')!
  let menu = doc.getElementById(button.getAttribute('popovertarget')!)!
  assertEquals(subject.getAttribute('data-context-menu'), menu.id)
  assertEquals(gutter.closest('[data-context-menu]'), null)
  assertEquals(
    menu.querySelector('[data-entry-link]')?.getAttribute('data-entry-link'),
    'in',
  )
})

test('system recovery and repair instructions stay out of the member transcript', () => {
  let recovery = 'System recovery: the previous response was interrupted.'
  let doc = parseHTML(
    `<main>${
      rows([
        entry('in', 1, { content: { body: 'Make it blue' } }),
        entry('re', 2, { content: { body: recovery }, system: {} }),
        entry('fix', 3, {
          content: {
            body: 'Fix this error in recipes: x is undefined\n\nIt happened.',
          },
          system: {},
          channel: { name: 'error' },
        }),
      ], () => ({ doing: '', done: '' })).map((r) => r.html).join('')
    }</main>`,
  ).document
  assertEquals(
    [...doc.querySelectorAll('.Transcript_Bubble')].map((p) => p.textContent),
    ['Make it blue'],
  )
  assertEquals(doc.querySelectorAll('.Transcript_Note').length, 0)
  assert(!doc.querySelector('main')!.innerHTML.includes('x is undefined'))
})

test('scheduled inputs appear in order as plain notices on first paint and live redraw', () => {
  let payload =
    'What changed: {"eid":"private-row"} [Watch firing](#private-row)'
  let transcript = [
    entry('person', 1, { content: { body: 'Keep an eye on my approval.' } }),
    entry('watch', 2, {
      operator_channel: { channel: 'subscription' },
      content: { body: payload },
    }),
    entry('wake', 3, {
      channel: { name: 'wake', framing: payload },
      content: { body: payload },
      system: {},
    }),
    entry('reply', 4, {
      content: { body: 'I picked up the approval.' },
      output: { source: 'ask' },
    }),
  ]
  let html = rows(transcript, names).map((row) => row.html).join('')
  let doc = parseHTML(`<main>${html}</main>`).document
  assertEquals(
    [...doc.querySelectorAll(
      '.Transcript_Bubble, .Transcript_Note, .Transcript_Reply',
    )]
      .map((row) => row.textContent),
    [
      'Keep an eye on my approval.',
      'A watch fired.',
      'Scheduled work started.',
      'I picked up the approval.',
    ],
  )
  assert(!html.includes('private-row'))
  let sent = frame('t', transcript, names, -1).operator.lines
  assert(!JSON.stringify(sent).includes('private-row'))
  assertEquals(
    drawLines(sent).map((row) => [row.id, row.is]),
    [['person', 'theirs'], ['watch', 'notice'], ['wake', 'notice'], [
      'reply',
      undefined,
    ]],
  )
})

test('a step opens on what it did, the same on first paint and once the page redraws it', () => {
  let sha = 'a'.repeat(64)
  let transcript = [
    ...step(1, 'domain_status', { space: 'mill' }, {
      content: { body: 'mill.example → notes. It is live.' },
    }),
    ...step(3, 'app_files', {
      op: 'patch',
      app: 'notes',
      edits: [{ path: 'main.tsx', find: 'Old title', replace: 'New title' }],
    }, { content: { body: `patched main.tsx, sha256 ${sha}` } }),
    ...step(5, 'app_files', { op: 'list', app: 'notes' }, {
      content: { body: `index.html — sha256 ${sha}\nmain.tsx — sha256 ${sha}` },
    }),
    ...step(7, 'graph_query', { q: '.note' }, {
      content: { body: JSON.stringify([{ note: { title: 'Milk' } }]) },
    }),
    ...step(9, 'wake_list', {}),
  ]
  let sent = JSON.parse(
    JSON.stringify(frame('t', transcript, names, -1).operator.lines),
  )
  let held = heard({
    task: 't',
    now: '',
    pending: false,
    earlier: 0,
    lines: [],
    beside: { tools: {}, helpers: [], offers: {} },
  }, sent)
  let redrawn = drawLines({
    ...held.beside,
    lines: sent.lines,
    entries: sent.entries,
  }).map((l) => renderToStaticMarkup(h(Fragment, null, l.node))).join('')
  let first = rows(transcript, names).map((r) => r.html).join('')
  for (let html of [first, redrawn]) {
    let { document } = parseHTML(`<main>${html}</main>`)
    let says = (id: string) =>
      document.querySelector(`#row-${id} details`)?.textContent ?? ''
    for (
      let [id, ...words] of [
        ['c1', 'mill', 'mill.example → notes. It is live.'],
        ['c3', 'main.tsx', '- Old title', '+ New title'],
        ['c5', 'index.html\nmain.tsx'],
        ['c7', '.note', 'Title', 'Milk'],
      ]
    ) {
      for (let word of words) assertStringIncludes(says(id), word)
    }
    assert(!html.includes(sha))
    // Nothing kept beyond its title: a line that does not open.
    assert(document.querySelector('#row-c9'))
    assertEquals(document.querySelector('#row-c9 details'), null)
    assertStringIncludes(html, `Did ${toolEid('domain_status')}`)
  }
})

test('a step keeps credentials and app diagnostics out of the page', () => {
  let report = { content: { body: 'Failed test #937314 at page.js:7' } }
  let calls = [
    ...step(1, 'app_test', { paths: ['page_test.ts'] }, report),
    ...step(3, 'app_deploy', { app: 'notes' }, report),
    ...step(5, 'app_errors', { app: 'notes' }, report),
    ...step(7, 'secret_set', { name: 'MAIL', value: 'hunter2' }),
    ...step(9, 'approval_request', {
      tool: 'secret_set',
      args: { name: 'MAIL', value: 'hunter2' },
    }),
    ...step(11, 'grant', { hours: 1 }, { content: { body: 'yak in hunter2' } }),
    ...step(13, 'code_mode', { script: 'let token = "hunter2"' }, {
      content: { body: '{"password":"hunter2","ok":true}' },
    }),
  ]
  let html = rows(calls, names).map((r) => r.html).join('')
  let sent = JSON.stringify(frame('t', calls, names, -1).operator)
  for (let raw of ['hunter2', '#937314', 'page.js:7']) {
    assert(!html.includes(raw), raw)
    assert(!sent.includes(raw), raw)
  }
})

// A reader whose server opens ids reads each as a link there; anyone else
// reads the words.
test('an id in a reply is a link only where its reader can open it', () => {
  let said = [
    entry('ask', 1, { ask: { to: 'm' } }),
    entry('reply', 2, {
      content: { body: 'Filed T-12 and #18bc9a78d1; see `T-9`.' },
      output: { source: 'ask' },
    }),
  ]
  let read = (mentions?: string) =>
    [
      ...parseHTML(`<main>${
        rows(said, names, { mentions }).map((r) => r.html).join('')
      }</main>`)
        .document.querySelectorAll('.Transcript_Reply a'),
    ]
      .map((a) =>
        a.getAttribute('href')
      )
  assertEquals(read('https://tasks.example/{id}'), [
    'https://tasks.example/T-12',
    'https://tasks.example/%2318bc9a78d1',
  ])
  assertEquals(read(), [])
})

test('a deferred reply tells the person what the Operator is waiting on until the next turn', () => {
  let waiting = (resume_on?: string, later = false) =>
    now([
      entry('message', 1, { content: { body: 'Try this' } }),
      entry('ask', 2, {
        ask: {},
        interrupted: { code: 'busy' },
        provisional: { resume_on },
      }),
      entry('wait', 3, {
        output: { source: 'ask' },
        notice: {},
        content: { body: 'private provider detail' },
      }),
      ...later
        ? [entry('next', 4, { content: { body: 'Another request' } })]
        : [],
    ], () => ({ doing: '', done: '' }))
  assertStringIncludes(waiting(), 'try again automatically')
  assertStringIncludes(waiting('machine'), 'machine reconnects')
  assertStringIncludes(waiting('funds'), 'space has funds')
  assert(!waiting('funds', true).includes('funds'))
})

test('a helper card stays where its call started it as replies arrive', () => {
  let call = entry('call-helper', 2, { call: { to: 'tool', args: {} } })
  let reply = entry('reply-after', 3, { content: { body: 'Next' }, output: {} })
  let helper = {
    call: 'call-helper',
    entries: [],
    line: {
      session: 'child',
      title: 'Work',
      standing: 'running' as const,
      step: 'Thinking',
      since: '2026-12-21T00:00:00Z',
    },
  }
  let drawn = conversationLines([call, reply], names, { helpers: [helper] })
  let card = drawn.findIndex((l) => l.is == 'helper')
  let after = drawn.findIndex((l) => l.id == 'reply-after')
  assert(card >= 0 && after > card)
  let held = [{ id: 'call' }, { id: 'helper', live: true }]
  assertEquals(put(held, { id: 'reply' }).map((l) => l.id), [
    'call',
    'helper',
    'reply',
  ])
})

test('a late helper update enters at its call rather than after newer replies', () => {
  let held: { id: string; seq: number; is?: string; live?: boolean }[] = [
    { id: 'call', seq: 2 },
    { id: 'reply', seq: 3 },
  ]
  let helper = { id: 'helper', seq: 2, is: 'helper', live: true }
  assertEquals(put(held, helper).map((l) => l.id), ['call', 'helper', 'reply'])
  assertEquals(
    put(put(held, helper), { ...helper, live: false }).map((l) => l.id),
    ['call', 'helper', 'reply'],
  )
})

test('a closed run of steps names the step that mattered, a failed one too, and how many more', () => {
  let names = (t: string) =>
    t == toolEid('app_files')
      ? { doing: 'Reading notes', done: 'Read notes', icon: 'read' }
      : { doing: 'Deploying notes', done: 'Deployed notes', icon: 'tool' }
  let pair = (n: number, to: string, args: object, back?: object) => [
    entry(`c${n}`, n, { call: { to: toolEid(to), args } }),
    ...back === undefined
      ? []
      : [entry(`r${n}`, n + 1, { result: { call: `c${n}` }, ...back })],
  ]
  let closed = (es: Bundle[]) => {
    let doc = parseHTML(
      `<main>${rows(es, names).map((r) => r.html).join('')}</main>`,
    ).document
    return doc.querySelector('.Transcript_Step')?.textContent ?? ''
  }
  let read = pair(1, 'app_files', { op: 'read', app: 'notes' }, {})
  let done = closed([...read, ...pair(3, 'app_deploy', { app: 'notes' }, {})])
  assertStringIncludes(done, 'Deployed notes')
  assertStringIncludes(done, 'and 1 more')
  let failed = closed([
    ...read,
    ...pair(3, 'app_deploy', { app: 'notes' }, {
      refusal: { code: 'missing' },
    }),
  ])
  assertStringIncludes(failed, 'Tried deploying notes')
  assertStringIncludes(failed, 'and 1 more')
  let running = closed([...read, ...pair(3, 'app_deploy', { app: 'notes' })])
  assertStringIncludes(running, 'Deploying notes')
  assert(!running.includes('and 1 more'), running)
})

test('a script names a closed run of steps only when no other call does', () => {
  let names = (t: string) =>
    t == toolEid('code_mode')
      ? { doing: 'Working…', done: 'Worked through steps', icon: 'steps' }
      : { doing: 'Reading notes', done: 'Read notes', icon: 'read' }
  let es = ['code_mode', 'app_files'].flatMap((to, i) => [
    entry(`c${i}`, i * 2 + 1, { call: { to: toolEid(to), args: {} } }),
    entry(`r${i}`, i * 2 + 2, { result: { call: `c${i}` } }),
  ])
  let doc = parseHTML(
    `<main>${rows(es, names).map((r) => r.html).join('')}</main>`,
  ).document
  assertStringIncludes(
    doc.querySelector('.Transcript_Done')?.textContent ?? '',
    'Read notes, and 1 more',
  )
})
