/** Disclosure behavior is controlled by page bundles, in browsers and terminals. */
import { equal, test } from '@yaks/testing'
import { client } from '@yaks/client'
import { type Bundle } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { createElement as h } from 'react'
import { render } from '@yaks/react/draw'
import { renderToStaticMarkup as renderToString } from 'react-dom/server'
import { parseHTML } from 'linkedom'
import {
  disclosed,
  Disclosure,
  disclosureAt,
  DisclosureMark,
  type DisclosureProps,
  isOpen,
} from './Disclosure.ts'
import { docs } from './vocab.ts'

let { document } = parseHTML('<html><body><main></main></body></html>')
let page = () => {
  let prior = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    value: document,
    configurable: true,
  })
  let root = document.querySelector('main')!
  let sent: Bundle[] = []
  let draw = (e: Bundle, more: Partial<DisclosureProps> = {}) =>
    render(
      h(
        'div',
        {},
        h(DisclosureMark, { e, onChange: (b) => sent.push(b) }, '☎'),
        h(Disclosure, {
          e,
          summary: 'Completed',
          mod: 'quiet',
          onChange: (b) => sent.push(b),
          ...more,
        }, h('p', {}, 'Saved the village')),
      ),
      root,
    )
  return {
    root,
    sent,
    draw,
    open: () => root.querySelector('details')!.hasAttribute('open'),
    held: () => !!root.querySelector('details p'),
    press: (q: string) => (root.querySelector(q) as HTMLElement).click(),
    [Symbol.dispose]: () => {
      render(null, root)
      if (prior) Object.defineProperty(globalThis, 'document', prior)
      else Reflect.deleteProperty(globalThis, 'document')
    },
  }
}

let at = (open?: boolean): Bundle => ({
  entity: { eid: disclosureAt('journal') },
  ...(open === undefined ? {} : { Disclosure: { open } }),
})

test('a disclosure is the kit fold, open only as its supplied state says, and its summary and mark each ask for the other', () => {
  for (let open of [undefined, false, true]) {
    using p = page()
    let e = at(open)
    p.draw(e)
    equal(p.open(), open === true)
    equal(p.held(), true, 'closed, it still holds what it opens on')
    equal(p.root.querySelector('summary')!.textContent, 'Completed')
    equal(p.root.querySelector('details.More-quiet') != null, true)
    let mark = p.root.querySelector('button.More_Mark')!
    equal(mark.getAttribute('aria-expanded'), String(open === true))
    equal(
      p.root.ownerDocument.getElementById(mark.getAttribute('aria-controls')!)
        ?.textContent,
      'Saved the village',
    )
    p.press('summary')
    p.press('button.More_Mark')
    equal(p.sent, [disclosed(e, open !== true), disclosed(e, open !== true)])
    equal(p.open(), open === true, 'only the supplied state changes it')
  }
  equal(isOpen(), false)
})

test('a lazy disclosure draws what it holds only while open', () => {
  using p = page()
  p.draw(at(false), { lazy: true })
  equal(p.held(), false)
  p.draw(at(true), { lazy: true })
  equal(p.held(), true)
})

test('drawn on a server, a closed disclosure is a details that opens with no script', () => {
  let { document } = parseHTML(
    renderToString(
      h(Disclosure, { e: at(), summary: 'Completed' }, h('p', {}, 'Saved')),
    ),
  )
  let fold = document.querySelector('details')!
  equal(fold.hasAttribute('open'), false)
  equal(fold.querySelector('summary')?.textContent, 'Completed')
  equal(fold.querySelector('.More_Body p')?.textContent, 'Saved')
})

test('the page graph keeps disclosure state across remounts and apart by owner', async () => {
  using p = page()
  let front = client(loadVocab(docs), [], { vault: false, wireVault: false })
  let eid = disclosureAt('journal/meadow')
  try {
    p.draw({ entity: { eid } })
    p.press('summary')
    await front.mutate(p.sent)
    render(null, p.root)
    p.draw(front.ent(eid)!)
    equal(p.open(), true)
    p.draw({ entity: { eid: disclosureAt('journal/forest') } })
    equal(p.open(), false)
    p.draw(front.ent(eid)!)
    p.press('summary')
    await front.mutate([p.sent.at(-1)!])
    render(null, p.root)
    p.draw(front.ent(eid)!)
    equal(p.open(), false)
  } finally {
    front.close()
  }
})
