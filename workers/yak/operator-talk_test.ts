// The chat page's conversation mounted over what the server drew
// (operator-talk-browser.ts), on a linkedom page: it changes nothing it was not told
// to, draws a step's lines from the entries its frame sends as the server
// draws them, a reply being written as a settled one, Stop at once, and a
// whole read that leaves out the person's words keeps them.
import { equal, test, tick } from '@yaks/testing'
import { act } from '@yaks/react/testing'
import type { Bundle } from '@yaks/graph'
import { type ChatMark, chatMarks } from '@yaks/operator/operator-replies'
import { parseHTML } from 'linkedom'
import { stub } from '@std/testing/mock'
import { markup } from '@yaks/html'
import { panelView } from '@yaks/operator/operator-panel-view'
import { toolEid } from '@yaks/tools/result'
import { namer } from '@yaks/session/conversation-data'
import { inputOf } from '@yaks/session/intake'
import { TAKE } from '@yaks/ux/conversation'
import {
  conversationSearch,
  frame,
  helperFrame,
  talk,
  talkRead,
} from '@yaks/operator/operator-view'
import { lines, type Seen, wire } from '@yaks/operator/operator-draw'
import {
  mountTalk,
  type Talking,
} from '@yaks/operator/operator-conversation-browser'
import type { TalkRead } from '@yaks/operator/operator-conversation'
import { pageGraph } from '@yaks/dashboard/page-graph'
import { operatorVocab } from './operator-store.ts'
import { pageDocs } from '@yaks/operator/page-words'
import type { Lines, OpenedFold } from '@yaks/operator/operator-draw'

let task = { entity: { eid: 'task-1' } } as Bundle
let at = '2026-11-13T12:00:00.000Z'
let entry = (eid: string, seq: number, comps: object): Bundle => ({
  entity: { eid },
  entry: { session: 'session-1', seq },
  created: { at },
  ...comps,
})
let names = namer({})
let docs = pageDocs(operatorVocab.docs)
let asked = entry('asked', 1, { content: { body: 'Find the recipe' } })
let call = entry('call', 2, { call: { to: 'read', args: { path: 'soup' } } })
let result = entry('result', 3, {
  result: { call: 'call' },
  content: { body: 'Lentil soup' },
})
let answer = entry('answer', 4, {
  output: {},
  content: { body: 'It is the **lentil** soup.' },
})
// An outside agent's chat, which the page is sent closed and reads as its fold
// opens.
let told = entry('told', 1, {
  notice: { child: 'chat' },
  delivery: { child: 'chat', outcome: 'settled', through: 'base' },
  content: { body: 'Closed.' },
})
let threads = { told: { session: 'chat', who: 'An outside agent' } }
let chatted = () => {
  let said = [entry('base', 1, { output: {}, content: { body: 'Base' } })]
  return {
    told: { ...threads.told, lines: wire(lines(said, names), said) },
  }
}
let words = (n: number) =>
  Array.from(
    { length: n },
    (_, i) => entry(`said-${i}`, i + 1, { content: { body: `Line ${i}` } }),
  )

// An element as HTML, its attributes in one order whoever wrote them: the
// server's string and the page's own drawing put them in different orders.
let canon = (e: Element): string =>
  `<${e.localName}${
    [...e.attributes].map((a) => ` ${a.name}="${a.value}"`).sort().join('')
  }>${
    [...e.childNodes].map((n) =>
      n.nodeType == 1 ? canon(n as Element) : n.textContent
    ).join('')
  }</${e.localName}>`

// A page drawn by the server, its last `take` lines, mounted, and what it
// shows.
let page = (
  entries: Bundle[],
  older?: (before: string) => Promise<string | TalkRead>,
  take?: number,
  unfold?: (fold: OpenedFold, signal: AbortSignal) => Promise<Lines | null>,
  tab: 'new' | 'same' = 'new',
  chat?: Record<string, ChatMark>,
  // Threads drawn only beside an app, as the Operator's own page draws them,
  // or only that app's, as its panel inside the app draws them.
  beside: boolean | 'inside' = false,
  opened?: {
    hash: string
    query: NonNullable<Parameters<typeof mountTalk>[0]['query']>
  },
  // A pane its lines fill, read far from its top, so nothing earlier is
  // brought to fill it.
  filled = false,
) => {
  let find = chat && conversationSearch()
  let { document, Event } = parseHTML(
    `<html><body><header>${markup(find?.search)}</header><main id="content">${
      markup(find?.results)
    }<div data-conversation>${
      talk(task, entries, names, { chat, threads }, { take, more: !!older })
    }</div></main></body></html>`,
  )
  let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
  if (opened) {
    Object.defineProperty(document, 'defaultView', {
      value: Object.create(document.defaultView!, {
        location: { value: { hash: opened.hash } },
      }),
    })
  }
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
  })
  let box = document.querySelector('[data-conversation]') as HTMLElement
  let drawn = box.innerHTML
  let errors: string[] = [], retries: string[] = []
  // Each page its own tab unless said: what another held is not in its graph.
  if (tab == 'new') pageGraph([], 'ada').close()
  let shown: Talking = mountTalk({
    box,
    words: docs,
    person: 'ada',
    query: opened?.query ?? (() => Promise.resolve([])),
    older,
    unfold,
    retry: (request) => Promise.resolve(void retries.push(request)),
    onError: (e) => void errors.push(e.message),
    clock: () => at,
    ...filled
      ? {
        pane: () =>
          Object.defineProperty(
            Object.assign(document.createElement('div'), {
              clientHeight: 500,
              scrollHeight: 10000,
            }),
            'scrollTop',
            { get: () => 5000, set: () => {} },
          ),
      }
      : {},
    ...chat
      ? {
        threaded: beside === true
          ? { root: task.entity.eid, enabled: false }
          : {
            root: task.entity.eid,
            app: { slug: 'recipes', title: 'Recipe Box' },
            onlyApp: beside == 'inside',
          },
      }
      : {},
  })
  return {
    box,
    drawn,
    talk: shown,
    Event,
    errors,
    retries,
    rows: () =>
      [...box.querySelector('.Transcript_Lines')!.children].map(canon),
    [Symbol.dispose]: () => {
      if (prior) Object.defineProperty(globalThis, 'document', prior)
      else Reflect.deleteProperty(globalThis, 'document')
    },
  }
}
let rowsOf = (html: string) =>
  [
    ...parseHTML(`<main>${html}</main>`).document.querySelector(
      '.Transcript_Lines',
    )!.children,
  ].map(canon)

// A drawing with its running durations blank. Each counts up by the wall clock,
// which the server's drawing and the mounted page read at two moments, so its
// words can differ between the two.
let still = (html: string) =>
  html.replace(/(<time [^>]*data-lasting=""[^>]*>)[^<]*/g, '$1')

// Each path run once as the file loads, so a case times its own act.
{
  using warm = page([asked, call])
  warm.talk.typed('Hello')
  warm.talk.heard(frame('task-1', [asked, call, result], names, 2).operator)
  warm.talk.read(talk(task, [asked, call, result, answer], names))
  canon(warm.box)
}

test('mounted over what the server drew, it changes nothing', () => {
  using p = page([asked, call])
  equal(still(p.box.innerHTML), still(p.drawn))
  equal(p.talk.task(), 'task-1')
  equal(p.talk.working(), true)
})

test('mounted over every line a read from an earlier one drew, it changes nothing', () => {
  using p = page(words(TAKE + 2), undefined, TAKE + 2)
  equal(still(p.box.innerHTML), still(p.drawn))
})

test('mounted over what the server drew in the side panel, it changes nothing', () => {
  let { document } = parseHTML(
    `<html><body>${
      markup(panelView({
        empty: '',
        chat: '',
        conversation: talk(task, [asked, call], names),
        composer: null,
      }))
    }</body></html>`,
  )
  let box = document.querySelector('[data-conversation]') as HTMLElement
  let drawn = box.innerHTML
  let reported: unknown[] = []
  let report = stub(globalThis, 'reportError', (e) => void reported.push(e))
  try {
    pageGraph([], 'ada').close()
    mountTalk({ box, words: docs, person: 'ada', clock: () => at })
  } finally {
    report.restore()
  }
  equal(
    { html: still(box.innerHTML), reported },
    { html: still(drawn), reported: [] },
  )
})

test("a visitor's first build is said as its stages, with no step, context or name of ours", () => {
  let tool = (eid: string, seq: number, name: string, args = {}) =>
    entry(eid, seq, { call: { to: toolEid(name), args } })
  let ask = entry('ask', 2, {
    ask: {},
    using: {},
    sending: { instructions: 'You are an Operator.' },
  })
  let made = tool('made', 3, 'app_new', { slug: 'hello-from-fern' })
  let ok = entry('ok', 4, { result: { call: 'made' } })
  let look = tool('look', 5, 'app_preview', { app: 'hello-from-fern' })
  let { document } = parseHTML(
    `<html><body><div data-conversation>${
      talk(task, [asked, ask, made, ok], names, { called: 'Thistle' })
    }</div></body></html>`,
  )
  let box = document.querySelector('[data-conversation]') as HTMLElement
  pageGraph([], 'ada').close()
  let shown = mountTalk({
    box,
    words: docs,
    person: 'ada',
    clock: () => at,
    threaded: { root: 'task-1' },
    visitor: true,
  })
  let stages = () =>
    [...box.querySelectorAll('[data-making] .Transcript_StepText')].map((s) =>
      s.textContent
    )
  equal(stages(), ['Read what you asked for', 'Starting your app…'])
  let all = [asked, ask, made, ok, look]
  shown.heard(frame('task-1', all, names, 4).operator)
  equal(stages(), [
    'Read what you asked for',
    'Started your app',
    'Trying your app out…',
  ])
  // A read that starts partway through the turn keeps the stages before it.
  shown.read(
    talkRead(task, [look], names, {}, { drawn: lines([look], names) }),
  )
  equal(stages(), [
    'Read what you asked for',
    'Started your app',
    'Trying your app out…',
  ])
  equal(/context|hello-from-fern/i.test(box.textContent!), false)
  // Once it answers, its words stand alone.
  let done = entry('done', 6, {
    output: {},
    content: { body: 'Your page is live.' },
  })
  shown.heard(
    frame(
      'task-1',
      [...all, entry('seen', 5.5, { result: { call: 'look' } }), done],
      names,
      5,
    ).operator,
  )
  equal(stages(), [])
  equal(box.querySelectorAll('.Transcript_Row').length, 2)
  shown.close()
})

test("a visitor's build handed to a fork shows the fork's stages until the fork ends", () => {
  let fork = entry('fork', 2, { call: { to: toolEid('fork'), args: {} } })
  let forked = entry('forked', 3, { result: { call: 'fork' } })
  let quiet = entry('quiet', 4, {
    output: {},
    content: { body: '(listening)' },
  })
  let { document } = parseHTML(
    `<html><body><div data-conversation>${
      talk(task, [asked, fork], names)
    }</div></body></html>`,
  )
  let box = document.querySelector('[data-conversation]') as HTMLElement
  pageGraph([], 'ada').close()
  let shown = mountTalk({
    box,
    words: docs,
    person: 'ada',
    clock: () => at,
    threaded: { root: 'task-1' },
    visitor: true,
  })
  let stages = () =>
    [...box.querySelectorAll('[data-making] .Transcript_StepText')].map((s) =>
      s.textContent
    )
  let turn = [asked, fork, forked, quiet]
  // What the fork's step tells the conversation that started it.
  let child = (tool: string, running: boolean) => {
    let work = [{
      id: 'work',
      at,
      label: 'Creating the app hello-from-fern…',
      ...running ? { running: true as const } : {},
    }]
    let helper = { session: 'child', call: 'fork', entries: [], work }
    let made = {
      ...entry(`child-${tool}`, 1, { call: { to: toolEid(tool), args: {} } }),
      entry: { session: 'child', seq: 1 },
    }
    shown.heard(
      helperFrame(
        'task-1',
        { ...helper, entries: [made] },
        [fork],
        names,
        0,
        { helpers: [helper] },
        turn,
      ).operator,
    )
  }
  child('app_new', true)
  shown.heard(frame('task-1', turn, names, 2).operator)
  child('app_files', true)
  equal(stages(), [
    'Read what you asked for',
    'Worked out how to make it',
    'Started your app',
    'Building your app…',
  ])
  equal(/hello-from-fern/.test(box.textContent!), false)
  child('app_files', false)
  equal(stages(), [])
  shown.close()
})

test('the panel closes from a kit button, and only where nothing else closes it', () => {
  let close = (closable?: boolean) =>
    parseHTML(markup(panelView({
      empty: '',
      chat: '',
      conversation: '',
      composer: null,
      ...closable == null ? {} : { closable },
    }))).document.querySelector('[data-panel-close]')?.classList.contains(
      'quiet',
    ) ?? null
  equal([close(), close(false)], [false, null])
})

test("a step's lines are drawn from the entries its frame sends, as the server draws them", () => {
  using p = page([asked, call])
  let all = [asked, call, result, answer]
  p.talk.heard(frame('task-1', all, names, 2).operator)
  equal(p.rows(), rowsOf(talk(task, all, names)))
  equal(p.talk.working(), false)
})

// The page graph keeps each step's entries beside the conversation's one
// row (packages/operator/operator-talk_test.ts), and draws every line from
// them, however many steps came.
test("each step's entries stay in the page graph, every line drawn from them", async () => {
  using p = page([asked])
  let steps = Array.from(
    { length: 12 },
    (_, i) =>
      entry(`step-${i}`, 10 + i, {
        output: {},
        content: { body: `Step ${i}.` },
      }),
  )
  for (let b of steps) {
    let id = b.entity.eid
    p.talk.heard({
      task: 'task-1',
      lines: {
        lines: [{ id, uses: [id] }],
        entries: [b],
        helpers: [],
        offers: {},
        tools: {},
      },
      now: '',
    })
  }
  let held = await pageGraph(docs, 'ada').graph.read('.entry&*')
  equal(
    steps.every((b) => held.some((h) => h.entity.eid == b.entity.eid)),
    true,
  )
  let text = p.box.textContent!
  equal(steps.filter((_, i) => !text.includes(`Step ${i}.`)), [])
})

test('recognized voice text updates one caller bubble and the final line takes its place', () => {
  using p = page([asked])
  let c = {
    line: 'voice-input',
    task: 'task-1',
    call: 'voice',
    via: 'browser',
    text: 'Move my',
  }
  let bubble = () => p.box.querySelector('#row-voice-input .Transcript_Bubble')
  p.talk.hearing([c])
  equal(bubble()?.textContent, 'Move my')
  let provisional = p.box.querySelector('#row-voice-input')
  p.talk.hearing([{ ...c, text: 'Move my booking' }])
  equal(bubble()?.textContent, 'Move my booking')
  let final = entry(c.line, 2, {
    voice_call: { call: c.call, via: c.via },
    content: { body: 'Move my booking, please.' },
    channel: { name: 'browser' },
    notice: {},
  })
  p.talk.heard({
    ...frame('task-1', [asked, final], names, 1).operator,
    caption: c.line,
  })
  p.talk.hearing([])
  equal(bubble()?.textContent, 'Move my booking, please.')
  equal(p.box.querySelectorAll('#row-voice-input').length, 1)
  equal(p.box.querySelector('#row-voice-input') === provisional, true)
})

test('a call that comes after the page was drawn keeps the line where it began', () => {
  using p = page([asked])
  let began = entry('began', 2, {
    voice_call: { call: 'voice', via: 'browser', began: true },
    content: { body: 'They began a voice call in chat.' },
    channel: { name: 'browser' },
    notice: {},
  })
  p.talk.heard(
    frame('task-1', [asked, began], names, 1, {
      calls: { began: { via: 'Voice', seconds: 5, notes: [] } },
    }).operator,
  )
  equal(
    p.box.querySelector('#row-began')?.textContent?.includes(
      'Voice call, under a minute',
    ),
    true,
  )
})

test('words that go on with a turn grow its bubble while the Operator talks, and stay in it once kept', () => {
  using p = page([asked])
  let spoke = (
    eid: string,
    seq: number,
    text: string,
    start: number,
    said = false,
  ) =>
    entry(eid, seq, {
      voice_call: {
        call: 'voice',
        via: 'browser',
        parts: [{ text, start, end: start + 500 }],
      },
      content: { body: text.trim() },
      ...said ? {} : { channel: { name: 'browser' } },
      notice: said ? { own: true } : {},
    })
  let first = spoke('turn', 2, ' Move my booking', 1000)
  let over = spoke('over', 3, ' Sure.', 1400, true)
  let rest = spoke('rest', 4, ' to Friday', 3000)
  p.talk.heard(frame('task-1', [asked, first, over], names, 1).operator)
  let bubbles = () =>
    [...p.box.querySelectorAll('.Transcript_Bubble')].map((b) => b.textContent)
      .slice(1)
  let row = p.box.querySelector('#row-turn')
  equal(bubbles(), ['Move my booking'])
  let caption = {
    line: 'rest',
    task: 'task-1',
    call: 'voice',
    via: 'browser',
    start: 3000,
  }
  p.talk.hearing([{ ...caption, text: ' to' }])
  equal(bubbles(), ['Move my booking to'])
  p.talk.hearing([{ ...caption, text: ' to Friday' }])
  equal(bubbles(), ['Move my booking to Friday'])
  p.talk.heard({
    ...frame('task-1', [asked, first, over, rest], names, 3).operator,
    caption: 'rest',
  })
  p.talk.hearing([])
  equal(bubbles(), ['Move my booking to Friday'])
  equal(p.box.querySelector('#row-turn') === row, true)
  // Words after a long quiet are another turn.
  p.talk.hearing([{ ...caption, line: 'later', start: 9000, text: 'Thanks' }])
  equal(bubbles(), ['Move my booking to Friday', 'Thanks'])
})

test('the activity fold shows a tool in flight and stays open when the result arrives', () => {
  using p = page([asked, call, result])
  let again = entry('again', 4, {
    call: { to: 'read', args: { path: 'stew' } },
  })
  let all = [asked, call, result, again]
  p.talk.heard(frame('task-1', all, names, 3).operator)
  equal(p.rows(), rowsOf(talk(task, all, names)))
  equal(p.rows().length, 2)
  let fold = () => p.box.querySelector('.More-running')
  equal(
    p.box.querySelector('.Transcript_Live')?.textContent,
    names('read', { path: 'stew' }).doing,
  )
  p.box.querySelector('.More-running > summary')?.dispatchEvent(
    new p.box.ownerDocument.defaultView!.Event('click', {
      bubbles: true,
      cancelable: true,
    }),
  )
  let opened = fold()!
  equal(opened.hasAttribute('open'), true)
  // The step under way says what it is doing; no line says it again.
  equal(p.box.querySelector('[data-now]'), null)
  equal(talk(task, all, names).includes('data-now'), false)
  let finished = [
    ...all,
    entry('again-result', 5, { result: { call: 'again' } }),
  ]
  p.talk.heard(frame('task-1', finished, names, 4).operator)
  equal(p.box.querySelector('.More[open]'), opened)
  equal(
    opened.querySelector('#row-again .Transcript_StepText')?.textContent,
    names('read', { path: 'stew' }).done,
  )
  // Between calls it says only that it is thinking: the step above already
  // says what it did, and the turn's time sits beside the words.
  equal(p.box.querySelector('[data-now]')?.textContent, 'Thinking…')
})

// How long the turn has run sits beside what it says, counted up by the
// page's own clock; a screen reader hears the words and not the time.
test('the words say what the turn is doing, and how long it has been at it', () => {
  using p = page([asked, call, result])
  let since = () =>
    p.box.querySelector('[data-task]')?.getAttribute('data-turn-since')
  let time = () => p.box.querySelector('[data-since] time.Time')
  equal(since(), at)
  equal(time()?.getAttribute('datetime'), at)
  equal(time()?.hasAttribute('data-lasting'), true)
  equal(
    p.box.querySelector('[data-since]')?.getAttribute('aria-hidden'),
    'true',
  )
  equal(p.box.querySelector('[data-now]') != null, true)
  let later = entry('thinking', 4, {
    content: { body: 'And my places' },
    using: {},
    created: { at: '2026-11-13T12:00:09.000Z' },
  })
  p.talk.heard(frame('task-1', [asked, call, result, later], names, 3).operator)
  equal(since(), '2026-11-13T12:00:09.000Z')
  equal(time()?.getAttribute('datetime'), '2026-11-13T12:00:09.000Z')
})

test('a step under way says what the Operator is doing, until one says it is done', () => {
  using p = page([asked, answer])
  let doing = () =>
    p.box.querySelector('[data-task]')?.getAttribute('data-doing') ?? null
  let none = { lines: [], entries: [], helpers: [], offers: {}, tools: {} }
  p.talk.heard({
    task: 'task-1',
    lines: none,
    now: 'Thinking…',
    doing: 'thinking',
  })
  equal([doing(), p.talk.doing(), p.talk.working()], [
    'thinking',
    'thinking',
    true,
  ])
  p.talk.heard({ task: 'task-1', lines: none, now: '' })
  equal(p.talk.working(), false)
})

test('a reply as it is written is drawn as a settled reply, until its step lands', () => {
  using p = page([asked])
  p.talk.typed('It is the ')
  p.talk.typed('It is the **lentil** soup.')
  let typed = p.box.querySelector('.Transcript_Activity .Transcript_Row')!
  equal(typed.querySelector('.Transcript_Reply strong')?.textContent, 'lentil')
  equal(typed.querySelector('[aria-label="Entry actions"]') != null, true)
  equal(typed.querySelector('time'), null)
  // The reply being written says what it is doing; no line says it again.
  equal(p.box.querySelector('[data-now]'), null)
  p.talk.heard(frame('task-1', [asked, answer], names, 1).operator)
  equal(p.rows(), rowsOf(talk(task, [asked, answer], names)))
})

test('a helper update keeps the parent reply visible until its own final frame', () => {
  let chat = {
    asked: { app: 'recipes' },
    answer: { app: 'recipes', to: 'asked' },
  }
  using p = page(
    [asked],
    undefined,
    undefined,
    undefined,
    'new',
    chat,
    'inside',
  )
  p.talk.typed('It is the **lentil** soup.', chat.answer)
  p.talk.heard({
    task: 'task-1',
    lines: { lines: [], entries: [], helpers: [], offers: {}, tools: {} },
    now: 'Thinking…',
    doing: 'thinking',
    writing: true,
  })
  equal(p.box.querySelector('.Transcript_Reply strong')?.textContent, 'lentil')
  equal(p.box.querySelector('[data-now]'), null)
  p.talk.heard(frame('task-1', [asked, answer], names, 1, { chat }).operator)
  equal(p.box.querySelectorAll('.Transcript_Reply strong').length, 1)
  equal(p.box.querySelector('#row-answer strong')?.textContent, 'lentil')
})

test('Stop takes effect at once, and is put back when it fails', () => {
  using p = page([asked, call])
  let undo = p.talk.stopped()
  equal(p.box.querySelector('[data-now]')?.textContent, 'Stopped.')
  equal(p.box.querySelector('[data-pending]'), null)
  undo()
  equal(p.box.querySelector('[data-pending]') != null, true)
})

test("the person's words are drawn the moment they are sent, until the store's line for them comes", () => {
  using p = page([asked, answer])
  p.talk.sent('request-1', 'And the bread?')
  let mine = entry(inputOf('request-1'), 5, {
    content: { body: 'And the bread?' },
  })
  // Words no session has taken yet have no place in its order.
  let unsaid = { ...mine, entry: { session: 'session-1' } }
  equal(p.rows(), rowsOf(talk(task, [asked, answer, unsaid], names)))
  equal(p.box.querySelector('[data-now]')?.textContent, 'Sending…')
  equal(p.talk.read(talk(task, [asked, answer], names)), [])
  equal(p.rows().length, 3)
  p.talk.heard(frame('task-1', [asked, answer, mine], names, 2).operator)
  equal(p.rows(), rowsOf(talk(task, [asked, answer, mine], names)))
  equal(p.box.querySelector('[data-now]')?.textContent, 'Thinking…')
})

test("a person's reply carries the chosen quote through send, live delivery and reload, even outside a thread", async () => {
  let request = 'follow-up'
  let target = { id: 'answer', text: 'lentil' }
  let ask = entry(inputOf(request), 6, {
    intake: { item: request, source: '' },
    content: { body: 'Which kind?' },
  })
  let record = entry(request, 0, {
    operator_request: { channel: 'chat' },
    operator_reply: { to: target.id, quote: target.text },
  })
  let aside = entry('other', 5, { content: { body: 'I found the bread.' } })
  let previous = [asked, answer, aside]
  let lines = [...previous, ask]
  let chat = await chatMarks({
    get: (ids) => ids.includes(request) ? [record] : [],
  }, lines)
  let saved = talk(task, lines, names, { chat, called: 'Wren' })
  using p = page(previous)
  let quote = () => {
    let row = p.box.querySelector('#row-' + ask.entity.eid)!
    let link = row.querySelector('a.Transcript_Quote-mine')!
    equal(link.getAttribute('href'), '#row-answer')
    equal([...link.children].map((e) => e.textContent), ['Wren', 'lentil'])
    equal(row.querySelector('.Transcript_Bubble')?.textContent, 'Which kind?')
  }
  p.talk.read(talk(task, previous, names, { called: 'Wren' }))
  p.talk.sent(request, 'Which kind?', [], [], target)
  quote()
  p.talk.heard(
    frame('task-1', lines, names, 5, { chat, called: 'Wren' }).operator,
  )
  quote()
  p.talk.read(saved)
  quote()
  equal(
    parseHTML(saved).document.querySelector('.Transcript_Sender')?.textContent,
    'Wren',
  )
})

test('replying to the latest message omits the preview even after a step', () => {
  using p = page([asked, answer, {
    ...call,
    entry: { session: 'session-1', seq: 5 },
  }])
  p.talk.sent('request', 'Thanks!', [], [], { id: 'answer', text: 'lentil' })
  equal(p.box.querySelector('.Transcript_Quote'), null)
})

test('a send that failed takes its words back off', () => {
  using p = page([asked, answer])
  let back = p.talk.sent('request-1', '', ['soup.pdf'])
  equal(p.rows().length, 3)
  equal(p.rows()[2].includes('Attached: soup.pdf'), true)
  back()
  equal(p.rows(), rowsOf(talk(task, [asked, answer], names)))
})

test('a picture sent with the words keeps its size at once, shows once made, and stays as the store draws the line', () => {
  using p = page([asked, answer])
  let shot = { name: 'Page.jpg', mime: 'image/jpeg', width: 540, height: 405 }
  let image = () => {
    let img = parseHTML(p.rows()[2]).document.querySelector('img')!
    return ['width', 'height', 'src'].map((name) => img.getAttribute(name))
  }
  p.talk.sent('request-1', 'Fix this', [], [shot])
  equal(image(), ['540', '405', null])
  p.talk.sent('request-1', 'Fix this', [], [{ ...shot, src: 'blob:page' }])
  equal(image(), ['540', '405', 'blob:page'])
  let shown = p.box.querySelector('img')
  let mine = entry(inputOf('request-1'), 5, { content: { body: 'Fix this' } })
  let files = {
    [inputOf('request-1')]: {
      message: 'request-1',
      files: [{ name: 'Page.jpg', mime: 'image/jpeg' }],
    },
  }
  p.talk.read(talk(task, [asked, answer, mine], names, { files }))
  equal(image(), ['540', '405', 'blob:page'])
  equal(p.box.querySelector('img'), shown)
  p.talk.heard(frame('task-1', [asked, answer, mine], names, 2).operator)
  equal(image(), ['540', '405', 'blob:page'])
})

test('the files a line came with stay as later frames draw it again', () => {
  using p = page([asked, answer])
  let mine = entry(inputOf('request-1'), 5, { content: { body: 'Fix this' } })
  let files = {
    [inputOf('request-1')]: {
      message: 'request-1',
      files: [{ name: 'Page.jpg', mime: 'image/jpeg' }],
    },
  }
  let src = () =>
    p.box.querySelector(`#row-${inputOf('request-1')} img`)?.getAttribute(
      'src',
    )
  p.talk.heard(
    frame('task-1', [asked, answer, mine], names, 2, { files }).operator,
  )
  equal(src(), '?attachment=request-1&file=0')
  p.talk.heard(frame('task-1', [asked, answer, mine], names, 2).operator)
  equal(src(), '?attachment=request-1&file=0')
})

test("a whole read keeps the person's words the page showed, and says it left them out", () => {
  using p = page([asked, call])
  let missing = p.talk.read(talk(task, [call, result], names, {}, { from: 0 }))
  equal(missing, ['asked'])
  equal(p.rows().length, 2)
  equal(p.rows()[0], rowsOf(talk(task, [asked], names))[0])
})

// The store's answers to a page's earlier reads (`?talk=…&before=`): the
// newest `n` of `all` before the sequence asked for, every line drawn, and
// the sequences asked for.
let store = (all: Bundle[], n: number) => {
  let asked: string[] = []
  let older = (before: string) => {
    asked.push(before)
    let read = all.filter((b) =>
      (b.entry as { seq: number }).seq < Number(before)
    )
      .slice(-n)
    return Promise.resolve(
      talk(task, read, names, { threads }, {
        take: n,
        more: read[0] != all[0],
      }),
    )
  }
  return { asked, older }
}

test('earlier lines are read a window at a time before the earliest the page holds, until it holds them all', async () => {
  let all = words(9), earlier = store(all, 3)
  using p = page(all.slice(-2), earlier.older)
  await act(() => tick())
  equal(earlier.asked, ['8', '5', '2'])
  equal(p.rows(), rowsOf(talk(task, all, names, {}, { take: 9 })))
  equal(p.talk.from(), '7')
  equal(p.box.querySelector('[data-task] > button'), null)
})

test('a read again reads from where the page began, and keeps the earlier lines it holds', async () => {
  let all = words(10), earlier = store(all, 4)
  using p = page(all.slice(4, 9), earlier.older)
  await act(() => tick())
  p.talk.read(
    talk(task, all.slice(4), names, {}, { take: 6, more: true }),
  )
  equal(p.talk.from(), '4')
  equal(p.rows(), rowsOf(talk(task, all, names, {}, { take: 10 })))
})

test('an earlier read that fails is reported, and what the page holds stands', async () => {
  using p = page(
    words(2).slice(-1),
    () => Promise.reject(new Error('offline')),
  )
  await act(() => tick())
  p.talk.close()
  equal(p.errors, ['offline'])
  equal(p.rows().length, 1)
})

test("the person's words a step sent are kept when a whole read leaves them out", () => {
  let more = entry('more', 3, { content: { body: 'And the bread' } })
  using p = page([asked, call])
  p.talk.heard(frame('task-1', [asked, call, more], names, 2).operator)
  equal(p.talk.read(talk(task, [asked, call], names)), ['more'])
  equal(p.rows(), rowsOf(talk(task, [asked, call, more], names)))
})

test('a read of the newest lines keeps the earlier ones the page holds, and misses none', () => {
  using p = page(words(5))
  equal(p.talk.read(talk(task, words(6), names, {}, { take: 2 })), [])
  equal(p.rows(), rowsOf(talk(task, words(6), names)))
  equal(p.box.querySelector('[data-task] > button'), null)
})

test("a read of the newest lines and an app's older exchanges keeps the lines between them, and misses none", () => {
  let all = words(10), app = all[0]
  using p = page([app, ...all.slice(5, 8)])
  let read = [app, ...all.slice(7)]
  equal(p.talk.read(talk(task, read, names, {}, { more: true, from: 7 })), [])
  equal(p.rows(), rowsOf(talk(task, [app, ...all.slice(5)], names)))
})

// A page whose first line is an outside agent's chat, and that line's fold as
// the person presses it: what it shows, and what the page asked for.
let telling = (fails = 0, tab: 'new' | 'same' = 'new', fetches = true) => {
  let all = [told, entry('said', 2, { content: { body: 'Hello' } })]
  let asked: string[] = []
  let reads: AbortSignal[] = []
  let answers: (() => void)[] = []
  let p = page(
    all,
    undefined,
    undefined,
    fetches
      ? ({ line }, signal) => {
        asked.push(line)
        reads.push(signal)
        let { lines } =
          frame('task-1', all, names, 0, { threads: chatted() }).operator
        let one = { ...lines, lines: lines.lines.filter((l) => l.id == line) }
        let failsThisRead = asked.length <= fails
        return new Promise((done, fail) =>
          answers.push(() =>
            failsThisRead ? fail(new Error('offline')) : done(one)
          )
        )
      }
      : undefined,
    tab,
  )
  let fold = () => p.box.querySelector('#row-told [data-lazy]')!
  let press = (at: Element) =>
    at.dispatchEvent(new p.Event('click', { bubbles: true, cancelable: true }))
  return {
    p,
    asked,
    reads,
    press: () => press(fold().querySelector('summary')!),
    retry: () => press(fold().querySelector('.More_Body button')!),
    retryPending: () =>
      fold().querySelector('[data-yak-loading]')!.dispatchEvent(
        new p.Event('yak-loading-retry', { bubbles: true, cancelable: true }),
      ),
    // the fetches asked for answered, and the page's drawing after them
    answer: async () => {
      answers.splice(0).forEach((a) => a())
      await new Promise((done) => setTimeout(done, 0))
    },
    // what it shows: none of what a fold closed inside it holds
    shown: () => {
      let body = fold().querySelector('.More_Body')!.cloneNode(true) as Element
      for (let b of body.querySelectorAll('details:not([open]) > .More_Body')) {
        b.remove()
      }
      return {
        open: fold().hasAttribute('open'),
        says: (body.querySelector('.Transcript_Reply') ?? body).textContent!
          .trim(),
      }
    },
  }
}

test('a fold the server drew holding only Loading opens at once, its line fetched, and closes when pressed again', async () => {
  let t = telling()
  using _p = t.p
  equal(t.shown(), { open: false, says: 'Loading…' })
  t.press()
  equal(t.shown(), { open: true, says: 'Loading…' })
  await t.answer()
  equal(t.asked, ['told'])
  equal(t.shown(), { open: true, says: 'Base' })
  t.press()
  equal(t.shown().open, false)
  t.press()
  equal(t.shown(), { open: true, says: 'Base' })
  equal(t.asked, ['told'])
})

test('a conversation visited again in the same tab is drawn as the server drew it', async () => {
  let first = telling()
  first.press()
  await first.answer()
  equal(first.shown(), { open: true, says: 'Base' })
  first.p.talk.close()
  first.p[Symbol.dispose]()
  let again = telling(0, 'same')
  using _p = again.p
  equal(again.shown(), { open: false, says: 'Loading…' })
  again.press()
  await again.answer()
  equal(again.shown(), { open: true, says: 'Base' })
})

test('a fold nothing can fetch says it could not be opened, and the tracker hears', async () => {
  let t = telling(0, 'new', false)
  using _p = t.p
  t.press()
  await t.answer()
  equal(t.shown(), { open: true, says: 'This could not be opened.' })
  equal(t.p.errors, [
    'An opened fold of the conversation held only Loading and could not be fetched: this page fetches no folds',
  ])
})

test('a fold whose line could not be fetched says so, and its retry opens it', async () => {
  let t = telling(1)
  using _p = t.p
  t.press()
  await t.answer()
  equal(t.shown(), { open: true, says: 'This could not be opened. Try again' })
  equal(t.p.errors, ['offline'])
  t.retry()
  equal(t.shown(), { open: true, says: 'Loading…' })
  await t.answer()
  equal(t.shown(), { open: true, says: 'Base' })
  t.press()
  equal(t.shown().open, false)
})

test('retrying a stuck fold replaces its pending read and ignores its late failure', async () => {
  let t = telling(1)
  using _p = t.p
  t.press()
  equal(t.retryPending(), false)
  equal(t.asked, ['told', 'told'])
  equal(t.reads[0].aborted, true)
  await t.answer()
  equal(t.p.errors, [])
  equal(t.shown(), { open: true, says: 'Base' })
})

test('a reply under the words it answers quotes none, past its steps too', () => {
  let to = { to: 'asked', quote: 'Find the recipe', app: 'recipes' }
  for (let lines of [[asked, answer], [asked, call, result, answer]]) {
    using p = page(lines, undefined, undefined, undefined, 'new', {
      asked: { app: 'recipes' },
      answer: to,
    })
    equal(p.box.querySelector('#row-answer') != null, true)
    equal(p.box.querySelector('.Transcript_Quote'), null)
  }
})

test('the conversation shows every message, each named for its app, a thread’s earlier replies folded', () => {
  let lines = [
    asked,
    entry('aside', 2, { content: { body: 'Can I share the garden?' } }),
    entry('progress', 3, { output: {}, content: { body: 'I found it.' } }),
    answer,
  ]
  let origin = {
    title: 'Recipe Box',
    icon: 'https://ada.yaks.app/recipes/icon.png?display',
    href: 'https://yaks.app/ada?app=recipes',
  }
  let to = {
    to: asked.entity.eid,
    quote: 'Find the recipe',
    app: 'recipes',
    origin,
  }
  using p = page(lines, undefined, undefined, undefined, 'new', {
    asked: { app: 'recipes', origin },
    aside: { app: 'garden' },
    progress: to,
    answer: to,
  })
  let rows = [...p.box.querySelectorAll('[id^="row-"]')]
  equal(rows.some((row) => row.hasAttribute('data-folded')), true)
  equal(p.box.querySelector('#row-aside')?.hasAttribute('data-folded'), false)
  equal(p.box.querySelector('[aria-label="Conversation view"]'), null)
  let replies = [...p.box.querySelectorAll('summary')].find((s) =>
    s.textContent?.includes('2 replies')
  )?.closest('details')
  equal(replies?.hasAttribute('open'), false)
  let quote = p.box.querySelector('.Transcript_Quote')!
  equal(quote.closest('.Transcript_Row')?.id, 'row-answer')
  equal(quote.getAttribute('href'), '#row-asked')
  let label = p.box.querySelector('#row-asked .Transcript_Origin')!
  let link = label.querySelector('a')!
  equal(label.textContent, 'You, in Recipe Box')
  equal(link.getAttribute('href'), origin.href)
  equal(link.querySelector('img')?.getAttribute('src'), origin.icon)
  equal(p.box.querySelector('#row-aside .Transcript_Origin'), null)
})

test('opening a conversation match shows its message and leaves search', () => {
  using p = page([asked, answer], undefined, undefined, undefined, 'new', {
    asked: { app: 'garden' },
    answer: { app: 'recipes' },
  })
  let view = p.box.ownerDocument
  let field = view.querySelector<HTMLInputElement>('header input[type=search]')!
  field.value = 'recipe'
  field.dispatchEvent(new p.Event('input', { bubbles: true }))
  view.querySelector<HTMLAnchorElement>('#conversation-results a')!.click()
  equal([field.value, p.box.hidden], ['', false])
})

test('choosing an app threads the conversation without drawing a line again', () => {
  let to = { to: asked.entity.eid, quote: 'Find the recipe', app: 'recipes' }
  using p = page(
    [
      asked,
      entry('aside', 2, { content: { body: 'Can I share the garden?' } }),
      entry('progress', 3, { output: {}, content: { body: 'I found it.' } }),
      answer,
    ],
    undefined,
    undefined,
    undefined,
    'new',
    {
      asked: { app: 'recipes' },
      aside: { app: 'garden' },
      progress: to,
      answer: to,
    },
    true,
  )
  let rows = () => [...p.box.querySelectorAll('[id^="row-"]')]
  let drawn = rows()
  equal(p.box.querySelector('.Transcript_Quote'), null)
  act(() => p.talk.focus({ slug: 'recipes', title: 'Recipe Box' }))
  equal(p.box.querySelector('.Transcript_Quote') != null, true)
  equal(rows().length, drawn.length)
  equal(rows().every((row) => drawn.includes(row)), true)
})

test('jumping to earlier words loads the original before the drawn lines', async () => {
  let aside = entry('aside', 3, { content: { body: 'And the soup?' } })
  let earlier = store(
    [asked, entry('old', 2, { content: { body: 'Bread?' } })],
    1,
  )
  using p = page(
    [aside, answer],
    earlier.older,
    undefined,
    undefined,
    'new',
    {
      aside: { app: 'garden' },
      answer: {
        app: 'recipes',
        to: 'asked',
        toSeq: 1,
        quote: 'Find the recipe',
      },
    },
    false,
    undefined,
    true,
  )
  await act(() => tick())
  equal(earlier.asked, [])
  p.box.querySelector<HTMLAnchorElement>('a.Transcript_Quote')!.click()
  await act(() => tick())
  equal(earlier.asked, ['3', '2'])
  equal(p.box.querySelector('#row-asked')?.hasAttribute('data-folded'), false)
  equal(p.box.querySelector('[data-yak-highlight]')?.id, 'row-asked')
})

test('a copied link and a quote without a sequence both find a message before the loaded window', async () => {
  let aside = entry('aside', 3, { content: { body: 'And the soup?' } })
  for (let hash of ['#row-asked', '']) {
    let earlier = store([
      asked,
      entry('old', 2, { content: { body: 'Bread?' } }),
    ], 1)
    let queries = 0
    using p = page(
      [aside, answer],
      earlier.older,
      undefined,
      undefined,
      'new',
      {
        aside: { app: 'garden' },
        answer: hash
          ? { app: 'recipes' }
          : { app: 'recipes', to: 'asked', quote: 'Find the recipe' },
      },
      false,
      {
        hash,
        query: () => {
          queries++
          return Promise.resolve([asked])
        },
      },
    )
    if (!hash) {
      p.box.querySelector<HTMLAnchorElement>('a.Transcript_Quote')!.click()
    }
    await act(() => tick())
    equal([queries, earlier.asked], [1, ['3', '2']])
    equal(p.box.querySelector('[data-yak-highlight]')?.id, 'row-asked')
    p.talk.close()
  }
})

test('earlier lines asked for while mounting wait for the page to hold it', async () => {
  let all = words(3), earlier = store(all, 3)
  // A link to a drawn line leaves the reader away from the newest, which the
  // mount says at once, and the caller's `older` reads what mounting returns.
  using p = page(
    all.slice(-1),
    (before) => (p.talk.task(), earlier.older(before)),
    undefined,
    undefined,
    'new',
    undefined,
    false,
    { hash: '#row-said-2', query: () => Promise.resolve([]) },
    true,
  )
  await act(() => tick())
  equal(p.errors, [])
})

test("a reply to a voice request points to the caller's words that contain it", async () => {
  let call = { call: 'voice-call', via: 'browser' }
  let channel = { name: 'browser' }
  let content = { body: 'Find the recipe' }
  let spoken = entry('heard', 1, {
    notice: {},
    voice_call: call,
    channel,
    content,
  })
  let request = entry('request', 2, {
    intake: { item: 'post' },
    voice_call: call,
    channel,
    content,
  })
  let earlier = store([
    spoken,
    request,
    entry('progress', 3, {
      output: {},
      content: { body: 'Looking into this.' },
    }),
  ], TAKE)
  let aside = entry('aside', 4, { content: { body: 'And the soup?' } })
  let reply = entry('reply', 5, {
    output: {},
    delivery: {},
    operator_reply: { to: 'request' },
    content: { body: 'Here is the recipe.' },
  })
  let chat = await chatMarks({
    get: (ids) => ids.includes('request') ? [request] : [],
  }, [aside, reply])
  using p = page([aside, reply], earlier.older, undefined, undefined, 'new', {
    ...chat,
    aside: { app: 'garden' },
  })
  let link = p.box.querySelector<HTMLAnchorElement>('a.Transcript_Quote')!
  equal(link.getAttribute('href'), '#row-request')
  link.click()
  await act(() => tick())
  equal(p.box.querySelector('[data-yak-highlight]')?.id, 'row-heard')
  p.talk.close()
})

test("a person's reply to their earlier words names them and opens the original outside the window", async () => {
  let original = { ...asked, intake: { item: 'first' } }
  let earlier = store([original], 1)
  let aside = entry('aside', 2, { content: { body: 'Another thought' } })
  let follow = entry('follow', 3, {
    intake: { item: 'reply' },
    content: { body: 'Before lunch.' },
  })
  let request = entry('reply', 0, {
    operator_request: { channel: 'chat', app: 'recipes' },
    operator_reply: { to: 'asked', quote: 'the recipe' },
  })
  let chat = await chatMarks({
    get: (ids) => [original, request].filter((b) => ids.includes(b.entity.eid)),
  }, [aside, follow])
  using p = page([aside, follow], earlier.older, undefined, undefined, 'new', {
    ...chat,
    aside: { app: 'garden' },
  })
  let link = p.box.querySelector<HTMLAnchorElement>('a.Transcript_Quote-mine')!
  equal(link.querySelector('.Transcript_Sender')?.textContent, 'You')
  link.click()
  await act(() => tick())
  equal(earlier.asked, ['2'])
  equal(p.box.querySelector('#row-asked')?.hasAttribute('data-folded'), false)
})

test('a missing original never reads past its own history window', async () => {
  let earlier = store(words(3), 1)
  using p = page(
    [words(4)[3], answer],
    earlier.older,
    undefined,
    undefined,
    'new',
    {
      'said-3': { app: 'garden' },
      answer: { app: 'recipes', to: 'gone', toSeq: 3, quote: 'Missing' },
    },
    false,
    undefined,
    true,
  )
  p.box.querySelector<HTMLAnchorElement>('a.Transcript_Quote')!.click()
  await act(() => tick())
  equal(earlier.asked, ['4'])
})

test('a quote opens the group named by the first row of the newly read window', async () => {
  let all = words(TAKE + 1)
  let original = all[1].entity.eid
  let older = () =>
    Promise.resolve(talk(task, all.slice(0, TAKE), names, {
      chat: { [original]: { app: 'garden' } },
    }))
  using p = page([all[TAKE], answer], older, undefined, undefined, 'new', {
    [all[TAKE].entity.eid]: { app: 'garden' },
    answer: { app: 'recipes', to: original, toSeq: 2, quote: 'Line 1' },
  })
  p.box.querySelector<HTMLAnchorElement>('a.Transcript_Quote')!.click()
  await act(() => tick())
  equal(
    p.box.querySelector('#row-' + original)?.hasAttribute('data-folded'),
    false,
  )
})

test('steps and sourced notices share a fold that stays open as updates arrive', () => {
  let notice = entry('notice', 4, {
    system: {},
    channel: { name: 'event' },
    content: { body: 'A release is available.\n\n[Read more](/release).' },
  })
  let entries = [asked, call, result, notice]
  using p = page(entries)
  let list = p.box.querySelector('.Transcript_Lines')!
  let group = () => list.querySelector('details')!
  let divider = () => list.querySelectorAll('.Transcript_Divider')
  equal(
    group().querySelector('summary .Transcript_Done')?.textContent,
    'Used a tool, and 1 more',
  )
  equal(group().hasAttribute('open'), false)
  equal(divider().length, 1)
  act(() =>
    void group().querySelector('summary')!.dispatchEvent(
      new p.Event('click', { bubbles: true, cancelable: true }),
    )
  )
  equal(group().hasAttribute('open'), true)
  equal(group().querySelector('.Transcript_Step .Glyph') != null, true)
  let note = group().querySelector('.Transcript_Note')!
  equal(
    note.querySelector('.Transcript_Source')?.textContent,
    'From yaks.app',
  )
  equal(note.querySelector('a')?.getAttribute('href'), '/release')
  let another = entry('another', 5, {
    system: {},
    content: { body: 'It is live.' },
  })
  let reply = {
    ...answer,
    entry: { ...answer.entry as object, seq: 6 },
    created: { at: '2027-09-01T12:00:00Z' },
  }
  p.talk.heard(
    frame('task-1', [...entries, another, reply], names, 4).operator,
  )
  equal(
    group().querySelector('summary .Transcript_Done')?.textContent,
    'Used a tool, and 2 more',
  )
  equal(group().hasAttribute('open'), true)
  equal(group().querySelectorAll('.Transcript_Note').length, 2)
  equal(divider().length, 2)
  equal(p.box.querySelector('#row-answer > .Transcript_Divider') != null, true)
})

test('a fold in an earlier line reads that line in the earlier lines it came in', async () => {
  let all = [told, entry('said', 2, { content: { body: 'Hello' } })]
  let folds: OpenedFold[] = []
  using p = page(all.slice(1), store(all, 1).older, undefined, (fold) => {
    folds.push(fold)
    return Promise.resolve(null)
  })
  await act(() => tick())
  p.box.querySelector('#row-told [data-lazy] summary')!.dispatchEvent(
    new p.Event('click', { bubbles: true, cancelable: true }),
  )
  equal(folds, [{ line: 'told', chat: 'chat', before: '2' }])
})

test('retry takes up a saved request once, without a new message', () => {
  using p = page([entry('input', 1, {
    content: { body: 'Find the recipe' },
    intake: {
      item: 'original',
      retry: true,
      progress: { state: 'failed', message: 'Saved.' },
    },
  })])
  let button = p.box.querySelector('[data-intake-retry]')!
  button.dispatchEvent(new p.Event('click', { bubbles: true }))
  button.dispatchEvent(new p.Event('click', { bubbles: true }))
  equal(p.retries, ['original'])
})

// The same read answered as data (`operatorReading`), as it crosses the wire.
let data = (
  entries: Bundle[],
  seen: Seen = {},
  window: { take?: number; more?: boolean; from?: number } = {},
): TalkRead =>
  JSON.parse(JSON.stringify(
    talkRead(task, entries, names, seen, {
      drawn: lines(entries, names, seen),
      ...window,
    }),
  ))

test('a read answered as data draws what the same read drawn as HTML does', () => {
  let all = [asked, call, result, answer]
  for (let entries of [all, all.slice(0, 2), words(6)]) {
    using p = page([asked])
    let missing = p.talk.read(data(entries))
    using q = page([asked])
    equal(missing, q.talk.read(talk(task, entries, names)))
    equal(p.rows(), q.rows())
    equal(p.talk.working(), q.talk.working())
    equal(p.talk.doing(), q.talk.doing())
    equal(p.talk.from(), q.talk.from())
  }
})

test('earlier lines answered as data go before those the page holds', async () => {
  let all = words(9), asks: string[] = []
  using p = page(all.slice(-2), (before) => {
    asks.push(before)
    let read = all.filter((b) =>
      (b.entry as { seq: number }).seq < Number(before)
    ).slice(-3)
    return Promise.resolve(data(read, {}, { take: 3, more: read[0] != all[0] }))
  })
  await act(() => tick())
  equal(asks, ['8', '5', '2'])
  equal(p.rows(), rowsOf(talk(task, all, names, {}, { take: 9 })))
})

test('what a model was sent is no line of the page, and is never sent to it', () => {
  let sent = entry('sent', 2, { ask: {}, sending: { offer: 'o1', told: 't1' } })
  let seen: Seen = {
    offers: new Map([['o1', [{
      name: 'secret_tool',
      description: 'Its long account',
      input_schema: {},
    }]]]) as unknown as Seen['offers'],
    instructions: new Map([['t1', 'Its long instructions']]),
  }
  let entries = [asked, sent, answer]
  let read = data(entries, seen)
  let said = JSON.stringify(read)
  equal(said.includes('Its long account'), false)
  equal(said.includes('Its long instructions'), false)
  equal(read.lines.map((l) => l.id), ['asked', 'answer'])
  using p = page([asked])
  p.talk.read(read)
  equal(p.rows(), rowsOf(talk(task, entries, names, seen)))
})

test('part of a run of steps the page holds joins it, never a second copy', () => {
  let note = (n: number) =>
    entry(`note${n}`, n, { system: {}, content: { body: `News ${n}.` } })
  let notes = [2, 3, 4, 5, 6].map(note)
  using p = page([asked, ...notes.slice(0, 3)])
  let shows = () => [
    p.box.querySelectorAll(
      '.Transcript_Lines:not([data-rows]) > .Transcript_Row',
    )
      .length,
    p.box.querySelector('summary .Transcript_Done')?.textContent,
  ]
  let hear = (from: number, to: number) =>
    p.talk.heard(frame('task-1', notes.slice(from, to), names, 0).operator)
  equal(shows(), [2, 'System update, and 2 more'])
  // Every step is in the run the server drew.
  hear(1, 3)
  equal(shows(), [2, 'System update, and 2 more'])
  // A new step: the part the page can draw stands in the run's place.
  hear(1, 4)
  equal(shows(), [2, 'System update, and 2 more'])
  // From then on the run grows from the entries the page holds.
  hear(3, 5)
  equal(shows(), [2, 'System update, and 3 more'])
})
