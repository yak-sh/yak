// The chat page's conversation mounted over what the server drew
// (operator-talk-browser.ts), on a linkedom page: it changes nothing it was not told
// to, draws a step's lines from the entries its frame sends as the server
// draws them, a reply being written as a settled one, Stop at once, and a
// whole read that leaves out the person's words keeps them.
import { equal, test, tick } from '@yaks/testing'
import { act } from '@yaks/react/testing'
import type { Bundle } from '@yaks/graph'
import type { ChatMark } from '@yaks/platform/operator-replies'
import { parseHTML } from 'linkedom'
import { stub } from '@std/testing/mock'
import { markup } from '@yaks/html'
import { panelView } from '@yaks/platform/operator-panel-view'
import { namer } from '@yaks/session/conversation'
import { inputOf } from '@yaks/session/intake'
import { TAKE } from '@yaks/ux/conversation'
import { conversationSearch, frame, talk } from '@yaks/platform/operator-view'
import {
  mountTalk,
  type Talking,
} from '@yaks/platform/operator-conversation-browser'
import { pageGraph } from '@yaks/platform/page-graph'
import { operatorVocab } from './operator-store.ts'
import { pageDocs } from './operator-words.ts'
import type { Lines, OpenedFold } from '@yaks/platform/operator-draw'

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
  older?: (before: string) => Promise<string>,
  take?: number,
  unfold?: (fold: OpenedFold, signal: AbortSignal) => Promise<Lines | null>,
  tab: 'new' | 'same' = 'new',
  chat?: Record<string, ChatMark>,
  // Threads drawn only beside an app, as the Operator's own page draws them.
  beside = false,
) => {
  let find = chat && conversationSearch()
  let { document, Event } = parseHTML(
    `<html><body><header>${markup(find?.search)}</header><main id="content">${
      markup(find?.results)
    }<div data-conversation>${
      talk(task, entries, names, { chat }, { take, more: !!older })
    }</div></main></body></html>`,
  )
  let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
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
    query: () => Promise.resolve([]),
    older,
    unfold,
    retry: (request) => Promise.resolve(void retries.push(request)),
    onError: (e) => void errors.push(e.message),
    clock: () => at,
    ...chat
      ? {
        threaded: beside ? { root: task.entity.eid, enabled: false } : {
          root: task.entity.eid,
          app: { slug: 'recipes', title: 'Recipe Box' },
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
  equal(p.box.innerHTML, p.drawn)
  equal(p.talk.task(), 'task-1')
  equal(p.talk.working(), true)
})

test('mounted over every line a read from an earlier one drew, it changes nothing', () => {
  using p = page(words(TAKE + 2), undefined, TAKE + 2)
  equal(p.box.innerHTML, p.drawn)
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
  equal({ html: box.innerHTML, reported }, { html: drawn, reported: [] })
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
// row (packages/platform/operator-talk_test.ts), and draws every line from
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
    operator_call: { call: c.call, via: c.via },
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

test('a tool in flight stays in the activity slot until its result joins the earlier step', () => {
  using p = page([asked, call, result])
  let again = entry('again', 4, {
    call: { to: 'read', args: { path: 'stew' } },
  })
  let all = [asked, call, result, again]
  p.talk.heard(frame('task-1', all, names, 3).operator)
  equal(p.rows(), rowsOf(talk(task, all, names)))
  equal(p.rows().length, 2)
  equal(p.box.querySelector('.Transcript_Activity #row-again') != null, true)
  // The step under way says what it is doing; no line says it again.
  equal(p.box.querySelector('[data-now]'), null)
  equal(talk(task, all, names).includes('data-now'), false)
  let finished = [
    ...all,
    entry('again-result', 5, { result: { call: 'again' } }),
  ]
  p.talk.heard(frame('task-1', finished, names, 4).operator)
  equal(p.rows(), rowsOf(talk(task, finished, names)))
  equal(p.box.querySelector('.Transcript_Activity #row-again'), null)
  equal(p.box.querySelector('[data-now]')?.textContent, 'Thinking…')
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
      talk(task, read, names, {}, { take: n, more: read[0] != all[0] }),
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

// A page whose first line is what the model was told, and that line's fold
// as the person presses it: what it shows, and what the page asked for.
let told = entry('told', 1, {
  ask: {},
  sending: { instructions: '# Base\nBe kind.' },
})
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
        let { lines } = frame('task-1', all, names, 0).operator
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
        says: body.textContent!.trim(),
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
    equal(p.box.querySelector('.OperatorReply_Quote'), null)
  }
})

test('the app view opens its replies and folds other messages in place', () => {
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
  let fold = (name: string) =>
    [...p.box.querySelectorAll('summary')].find((s) =>
      s.textContent?.includes(name)
    )?.closest('details')
  let others = fold('1 message about other things')!
  let aside = p.box.querySelector('#row-aside')!
  equal(others.hasAttribute('open'), false)
  equal(aside.hasAttribute('data-folded'), true)
  act(() => {
    others.open = true
    others.dispatchEvent(new p.Event('toggle'))
  })
  equal(others.hasAttribute('open'), true)
  equal(aside.hasAttribute('data-folded'), false)
  equal(fold('2 replies')?.hasAttribute('open'), true)
  equal(
    p.box.querySelector('#row-progress')?.hasAttribute('data-folded'),
    false,
  )
  let quoted = p.box.querySelector('.OperatorReply_Quote')
  equal(quoted?.getAttribute('href'), '#row-asked')
  equal(
    [quoted?.querySelector('.Quote_Text'), quoted?.querySelector('.Quote_By')]
      .map((e) => e?.textContent),
    ['Find the recipe', 'You'],
  )
  let all = Array.from(p.box.querySelectorAll('button')).find((button) =>
    button.textContent == 'All messages'
  )!
  let rows = () => [...p.box.querySelectorAll('[id^="row-"]')]
  let drawn = rows()
  act(() => void all.dispatchEvent(new p.Event('click', { bubbles: true })))
  equal(fold('1 message about other things'), undefined)
  // Each line keeps its row whichever view shows it.
  equal(rows().every((row, i) => row == drawn[i]), true)
  equal(rows().length, drawn.length)
  equal(fold('2 replies')?.hasAttribute('open'), false)
  equal(
    p.box.querySelector('#row-progress')?.hasAttribute('data-folded'),
    true,
  )
  let label = p.box.querySelector('#row-asked .Transcript_Origin')!
  let link = label.querySelector('a')!
  equal(label.textContent, 'You, in Recipe Box')
  equal(link.getAttribute('href'), origin.href)
  equal(link.querySelector('img')?.getAttribute('src'), origin.icon)
  equal(p.box.querySelector('#row-aside .Transcript_Origin'), null)
})

test('opening a conversation match beside an app reveals the folded message and leaves search', () => {
  using p = page([asked, answer], undefined, undefined, undefined, 'new', {
    asked: { app: 'garden' },
    answer: { app: 'recipes' },
  })
  let view = p.box.ownerDocument
  let field = view.querySelector<HTMLInputElement>('header input[type=search]')!
  let row = p.box.querySelector('#row-asked')!
  equal(row.hasAttribute('data-folded'), true)
  field.value = 'recipe'
  field.dispatchEvent(new p.Event('input', { bubbles: true }))
  view.querySelector<HTMLAnchorElement>('#conversation-results a')!.click()
  equal([field.value, row.hasAttribute('data-folded'), p.box.hidden], [
    '',
    false,
    false,
  ])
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
  equal(p.box.querySelector('.OperatorReply'), null)
  act(() => p.talk.focus({ slug: 'recipes', title: 'Recipe Box' }))
  equal(p.box.querySelector('.OperatorReply') != null, true)
  equal(p.box.querySelector('#row-aside')?.hasAttribute('data-folded'), true)
  equal(rows().length, drawn.length)
  equal(rows().every((row) => drawn.includes(row)), true)
})

test('steps and sourced notices share a fold that stays open as updates arrive', () => {
  let notice = entry('notice', 4, {
    system: {},
    channel: { name: 'support' },
    content: { body: 'A release is available.\n\n[Read more](/release).' },
  })
  let entries = [asked, call, result, notice]
  using p = page(entries)
  let list = p.box.querySelector('.Transcript_Lines')!
  let group = () => list.querySelector('details')!
  let divider = () => list.querySelectorAll('.Transcript_Divider')
  equal(group().querySelector('summary')?.textContent, '2 updates')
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
    'From Shep, who runs yaks.app',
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
  equal(group().querySelector('summary')?.textContent, '3 updates')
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
  equal(folds, [{ line: 'told', before: '2' }])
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
