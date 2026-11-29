import { test, tick, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { signal } from '@preact/signals-core'
import { parseHTML } from 'linkedom'
import { type Bundle, type Comp, graph, signed } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernel, kernelDoc, kernelKeywords } from '@yaks/kernel'
import { desk, draftDoc, drafts } from '@yaks/draft'
import { docDoc } from '@yaks/doc'
import { taskDoc } from './comp.ts'
import { tasks } from './plugin.ts'
import { answerPlace, DecisionForm } from './DecisionForm.ts'

let question: Bundle = {
  entity: { eid: 'ask' },
  task: {},
  decision: {
    question: 'Which **route**?',
    choices: [
      { label: 'Train', description: 'Arrive *earlier*' },
      { label: 'Bus', description: 'Spend less' },
    ],
    recommended: 'Train',
  },
}

let form = async () => {
  let vocab = loadVocab([kernelDoc, taskDoc, draftDoc, docDoc], [
    kernelKeywords,
  ])
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: [kernel(), tasks(), drafts()],
  })
  await g.apply([question, {
    entity: { eid: 'reader' },
    doc: { title: 'Reader' },
  }])
  let words = desk({
    mutate: (b) => g.apply(signed(b, { by: 'reader' })),
    watch: () => signal([]),
  }, { by: () => 'reader', pace: 0 })
  let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
  let { document } = parseHTML('<main></main>')
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
  })
  let root = document.querySelector('main')!
  let mount = (e = question, more = {}) =>
    render(
      h(DecisionForm, {
        e,
        drafts: words,
        apply: (b) => g.apply(signed(b, { by: 'reader' })),
        name: () => 'Reader',
        blocking: true,
        ...more,
      }),
      root,
    )
  let row = () => (g.get(['ask']) as Bundle[])[0]
  let field = () => root.querySelector('textarea')!
  let type = (text: string) => {
    let field = root.querySelector('textarea')!
    field.value = text
    field.dispatchEvent(
      new document.defaultView!.Event('input', { bubbles: true }),
    )
  }
  let free = () => {
    render(null, root)
    words.close()
    if (prior) Object.defineProperty(globalThis, 'document', prior)
    else delete (globalThis as { document?: unknown }).document
  }
  mount()
  let submit = () =>
    root.querySelector('form')!.dispatchEvent(
      new document.defaultView!.Event('submit', {
        bubbles: true,
        cancelable: true,
      }),
    )
  return { root, words, mount, row, field, type, submit, free }
}

test('rapid activations submit only one answer while the receipt is pending', async () => {
  let f = await form()
  let receipt = Promise.withResolvers<void>()
  let sent: Bundle[][] = []
  try {
    f.mount(question, {
      apply: (bundles: Bundle[]) => {
        sent.push(bundles)
        return receipt.promise
      },
    })
    let train = f.root.querySelector('button')!
    train.click()
    train.click()
    assertEquals(sent.map(([b]) => (b.decided as Comp).choice), ['Train'])
  } finally {
    receipt.resolve()
    await receipt.promise
    f.free()
  }
})

test('the decision form shows recommendations, answers as its reader, and keeps unused drafts', async () => {
  let f = await form()
  try {
    assertEquals(f.root.textContent?.includes('Trainrecommended'), true)
    assertEquals(f.root.textContent?.includes('Arrive earlier'), true)
    f.type('Walk together')
    render(null, f.root)
    f.mount()
    assertEquals(f.field().value, 'Walk together')
    f.root.querySelectorAll('button')[1].click()
    await until(() => !!f.row().decided)
    assertEquals((f.row().decided as Comp).choice, 'Bus')
    assertEquals((f.row().decided as Comp).by, 'reader')
    assertEquals(f.words.text(answerPlace('ask')), 'Walk together')
    f.mount(f.row())
    assertEquals(
      f.root.textContent?.includes('Answered: Bus · by Reader'),
      true,
    )
    assertEquals(f.field().getAttribute('aria-label'), 'Your saved draft')
    assertEquals(f.field().value, 'Walk together')
  } finally {
    f.free()
  }
})

test('a custom answer spends its draft with the answer, while a refused answer keeps it', async () => {
  let f = await form()
  try {
    f.type(' Walk\ntogether ')
    await tick()
    f.mount()
    f.submit()
    await until(() => !!f.row().decided)
    assertEquals((f.row().decided as Comp).choice, 'Walk\ntogether')
    assertEquals((f.row().completed as Comp).by, 'reader')
    await until(() => f.words.text(answerPlace('ask')) == '')
    f.type('Another answer')
    await tick()
    f.mount()
    f.submit()
    await until(() => f.words.text(answerPlace('ask')) == 'Another answer')
    assertEquals((f.row().decided as Comp).choice, 'Walk\ntogether')
  } finally {
    f.free()
  }
})

test('a decision renders its Markdown, and Enter sends an answer of several lines', async () => {
  let f = await form()
  try {
    assertEquals(f.root.querySelector('strong')?.textContent, 'route')
    assertEquals(f.root.querySelector('em')?.textContent, 'earlier')
    let press = (shiftKey: boolean) =>
      f.field().dispatchEvent(
        Object.assign(
          new document.defaultView!.Event('keydown', {
            bubbles: true,
            cancelable: true,
          }),
          { key: 'Enter', shiftKey },
        ),
      )
    f.type('Walk\nand talk')
    await tick()
    f.mount()
    press(true)
    assertEquals(f.row().decided, undefined)
    press(false)
    await until(() => !!f.row().decided)
    assertEquals((f.row().decided as Comp).choice, 'Walk\nand talk')
  } finally {
    f.free()
  }
})

test('choices that show something stand side by side, each over its button', async () => {
  let f = await form()
  try {
    f.mount(question, {
      shown: new Map([['Bus', ['sketch']]]),
      show: (eid: string) => h('img', { alt: eid }),
    })
    let figures = [...f.root.querySelectorAll('.Gallery_Figure')]
    assertEquals(figures.length, 2)
    assertEquals(figures[0].querySelector('.Gallery_Stage'), null)
    let bus = figures[1]
    assertEquals(bus.querySelector('img')?.getAttribute('alt'), 'sketch')
    assertEquals(bus.textContent?.includes('Spend less'), true)
    bus.querySelector('button')!.click()
    await until(() => !!f.row().decided)
    assertEquals((f.row().decided as Comp).choice, 'Bus')
  } finally {
    f.free()
  }
})
