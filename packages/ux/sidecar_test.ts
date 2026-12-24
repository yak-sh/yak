import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { item, Sidecar, yak } from '@yaks/ui/Sidecar'
import { bindSidecar, type SidecarState, step } from './sidecar.ts'
import {
  prepareSidecarFold,
  type SaveFold,
  type SidecarFold,
  sidecarFoldAttrs,
  sidecarFoldScript,
} from './sidecar-fold.ts'

let at = (s: Partial<SidecarState> = {}): SidecarState => ({
  tucked: false,
  ...s,
})

test('a tab opens its pane and shuts it; another tab takes its place', () => {
  equal(step(at(), { type: 'tab', name: 'friends' }).open, 'friends')
  equal(
    step(at({ open: 'friends' }), { type: 'tab', name: 'friends' }).open,
    undefined,
  )
  equal(
    step(at({ open: 'friends' }), { type: 'tab', name: 'setup' }).open,
    'setup',
  )
})

test('the yak folds the tabs, shutting an open pane, and unfolds them', () => {
  equal(step(at(), { type: 'yak' }), at({ tucked: true }))
  equal(step(at({ open: 'chat' }), { type: 'yak' }), at({ tucked: true }))
  equal(step(at({ tucked: true }), { type: 'yak' }), at())
})

test('scrolling folds the tabs only while nothing is open', () => {
  let down = { type: 'scroll', down: true } as const
  equal(step(at(), down).tucked, true)
  equal(step(at({ open: 'chat' }), down).tucked, false)
  equal(step(at({ open: 'edit' }), down).tucked, false)
  equal(
    step(at({ tucked: true }), { type: 'scroll', down: false }).tucked,
    false,
  )
})

let page = (fold?: SidecarFold, send?: SaveFold) => {
  let tabs = [
    { name: 'setup', label: 'Finish setting up', face: 'S' },
    { name: 'friends', label: 'Friends', face: 'F' },
    { name: 'invite', label: 'Add a friend', face: 'G', pane: 'friends' },
    { name: 'edit', label: 'Edit', face: 'E' },
  ]
  let { document } = parseHTML(
    `<html><body><p id=page>Page</p>${
      renderToStaticMarkup(
        h(
          Sidecar,
          fold ? sidecarFoldAttrs('ada', fold, '/fold') : null,
          h(
            Sidecar.Panes,
            null,
            h(Sidecar.Pane, { 'data-pane': 'setup' }, 'Steps'),
            h(Sidecar.Pane, {
              'data-pane': 'edit',
              'data-keep-open': '',
            }, 'Edit words'),
            h(
              Sidecar.Pane,
              { 'data-pane': 'friends invite' },
              h(Sidecar.Head, { title: 'People' }),
              'People',
            ),
          ),
          h(
            Sidecar.Bar,
            null,
            h(Sidecar.Pill, null, tabs.map((t) => item(t))),
            yak('/yak.webp'),
          ),
        ),
      )
    }</body></html>`,
  )
  let root = document.querySelector<HTMLElement>('.Sidecar')!
  let press = (sel: string) =>
    document.querySelector<HTMLElement>(sel)!.dispatchEvent(
      new document.defaultView!.Event('click', { bubbles: true }),
    )
  let shown = () =>
    [...document.querySelectorAll<HTMLElement>('.Sidecar_Pane')]
      .filter((p) => !p.hidden).map((p) => p.dataset.pane!.split(' ')[0])
  return { document, root, press, shown, bound: bindSidecar(root, send) }
}

test('Close returns focus to the tab that opened a shared pane, without scrolling', () => {
  let { root, press, shown, bound } = page()
  let calls: (FocusOptions | undefined)[] = []
  root.querySelector<HTMLElement>('[data-item=invite]')!.focus = (o) =>
    calls.push(o)
  press('[data-item=invite]')
  press('[data-tip="Close"] svg')
  equal(shown(), [])
  equal(calls, [{ preventScroll: true }])
  bound.stop()
})

let writing = () => {
  let { document, root, bound, press } = page()
  let pane = root.querySelector<HTMLElement>('[data-pane=setup]')!
  pane.dataset.firstField = '#write'
  pane.innerHTML = '<input type=search><textarea id=write></textarea>'
  let field = pane.querySelector('textarea')!
  let calls: (FocusOptions | undefined)[] = []
  field.focus = (options) => calls.push(options)
  return {
    pane,
    field,
    calls,
    bound,
    document,
    toggle: () => press('[data-item=setup]'),
  }
}

let settled = () => new Promise((resolve) => setTimeout(resolve, 0))

test('a pane waits for entry before focusing the named field without scrolling', async () => {
  let { pane, calls, bound, toggle } = writing()
  let motion = Promise.withResolvers<void>()
  Object.assign(pane, { getAnimations: () => [{ finished: motion.promise }] })
  toggle()
  equal(calls, [])
  motion.resolve()
  await settled()
  equal(calls, [{ preventScroll: true }])
  bound.stop()
})

test('closing during entry cancels focus even when the animation finishes', async () => {
  let { pane, calls, bound, toggle } = writing()
  let motion = Promise.withResolvers<void>()
  Object.assign(pane, { getAnimations: () => [{ finished: motion.promise }] })
  toggle()
  toggle()
  motion.resolve()
  await settled()
  equal(calls, [])
  bound.stop()
})

test('a delayed field waits for the entrance its arrival starts', async () => {
  let { pane, field, calls, bound, toggle } = writing()
  field.remove()
  toggle()
  let motion = Promise.withResolvers<void>()
  Object.assign(pane, { getAnimations: () => [{ finished: motion.promise }] })
  pane.append(field)
  await settled()
  equal(calls, [])
  motion.resolve()
  await settled()
  equal(calls, [{ preventScroll: true }])
  bound.stop()
})

test('a delayed field takes focus just once and only for the current opening', async () => {
  let { pane, field, calls, bound, toggle } = writing()
  field.remove()
  toggle()
  toggle()
  pane.append(field)
  await settled()
  equal(calls, [])
  field.remove()
  toggle()
  pane.append(field)
  await settled()
  pane.append('Reply received')
  await settled()
  equal(calls, [{ preventScroll: true }])
  bound.stop()
})

test('a framed pane takes the focus into its frame, then asks the frame for its field', async () => {
  let { pane, field, bound, toggle, document } = writing()
  let frame = document.createElement('iframe')
  frame.setAttribute('data-pane-ready', '')
  pane.dataset.firstField = 'iframe[data-pane-ready]'
  field.replaceWith(frame)
  let calls: string[] = []
  frame.focus = () => calls.push('focus')
  frame.addEventListener('sidecar-focus', () => calls.push('sidecar-focus'))
  toggle()
  await settled()
  equal(calls, ['focus', 'sidecar-focus'])
  bound.stop()
})

test('a restored pane or a person choosing another field cancels automatic focus', async () => {
  let { pane, field, calls, bound, toggle, document } = writing()
  bound.move({ type: 'open', name: 'setup', focus: false })
  toggle()
  field.remove()
  toggle()
  pane.querySelector('input')!.dispatchEvent(
    new document.defaultView!.Event('focusin', { bubbles: true }),
  )
  pane.append(field)
  await settled()
  equal(calls, [])
  bound.stop()
})

test('a saved fold survives scrolling and temporarily opened panes', () => {
  let { root, bound, shown } = page({ tucked: true, at: 1 })
  try {
    equal(root.hasAttribute('data-tucked'), true)
    equal(root.querySelector('[data-item=setup]')?.hasAttribute('inert'), true)
    bound.move({ type: 'scroll', down: false })
    equal(bound.state().tucked, true)
    bound.move({ type: 'open', name: 'friends' })
    equal(shown(), ['friends'])
    equal(bound.state().tucked, false)
    bound.move({ type: 'close' })
    equal(bound.state().tucked, true)
    bound.move({ type: 'open', name: 'edit' })
    equal(bound.state().tucked, false)
    bound.move({ type: 'close' })
    equal(bound.state().tucked, true)
  } finally {
    bound.stop()
  }
})

test('the yak alone saves the choice, in the order it was made', async () => {
  let sent: [string, string, boolean][] = []
  let answers: ((fold: SidecarFold) => void)[] = []
  let send: SaveFold = (path, person, tucked) => {
    sent.push([path, person, tucked])
    return new Promise((done) => answers.push(done))
  }
  let { bound, press } = page({ tucked: false }, send)
  try {
    bound.move({ type: 'scroll', down: true })
    bound.move({ type: 'scroll', down: false })
    bound.move({ type: 'tuck' })
    equal(sent, [])
    press('.Sidecar_Yak')
    press('.Sidecar_Yak')
    equal(sent, [['/fold', 'ada', false]])
    equal(bound.state().tucked, true)
    answers[0]({ tucked: false, at: 1 })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    equal(sent, [['/fold', 'ada', false], ['/fold', 'ada', true]])
    answers[1]({ tucked: true, at: 2 })
  } finally {
    bound.stop()
  }
})

test('the choice is saved at the page’s own host, whatever its base names', async () => {
  let was = { fetch: globalThis.fetch, location: globalThis.location }
  let asked: string[] = []
  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: new URL('https://ada.yaks.app/home/games'),
  })
  globalThis.fetch = (to) => {
    asked.push(String(to))
    return Promise.resolve(Response.json({ tucked: true, at: 2 }))
  }
  let { bound, press } = page({ tucked: false })
  try {
    press('.Sidecar_Yak')
    await settled()
    equal(asked, ['https://ada.yaks.app/fold'])
  } finally {
    bound.stop()
    globalThis.fetch = was.fetch
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      value: was.location,
    })
  }
})

test('a sidecar mounts folded and a kept picture hides stale open tabs', () => {
  let { document } = parseHTML(`<html><body>
    <template id=hosted><div class=Sidecar><div class=Sidecar_Bar>
      <template data-sidecar-yak><button class=Sidecar_Yak></button></template>
      <button class=Sidecar_Item></button>
    </div></div></template>
    <script data-sidecar-person=ada data-sidecar-fold=true data-sidecar-at=2
      data-sidecar-save=/fold></script>
  </body></html>`)
  let hosted = document.querySelector<HTMLTemplateElement>('#hosted')!.content
  let tag = document.querySelector('script')!
  let root = hosted.querySelector('.Sidecar')!
  prepareSidecarFold(hosted, tag)
  equal(root.isConnected, false)
  equal(root.hasAttribute('data-tucked'), true)
  equal(
    root.querySelector('.Sidecar_Yak')?.getAttribute('aria-expanded'),
    'false',
  )
  document.body.appendChild(hosted)
  root.setAttribute('data-sidecar-fold', 'false')
  let beforePaint = new Function('document', 'window', sidecarFoldScript())
  beforePaint(document, document.defaultView)
  equal(root.hasAttribute('data-tucked'), false)
  document.documentElement.setAttribute('data-kept', '')
  beforePaint(document, document.defaultView)
  equal(root.hasAttribute('data-tucked'), true)
})

test('pressing tabs shows one pane at a time, selected in the pill', () => {
  let { root, press, shown } = page()
  equal(shown(), [])
  press('[data-item=friends]')
  equal([root.getAttribute('data-open'), shown()], ['friends', ['friends']])
  equal(
    root.querySelector('[data-item=friends]')!.getAttribute('aria-selected'),
    'true',
  )
  press('[data-item=setup]')
  equal([
    root.getAttribute('data-open'),
    shown(),
    root.getAttribute('data-slide'),
  ], [
    'setup',
    ['setup'],
    'left',
  ])
  press('.Sidecar_Yak')
  equal([
    root.getAttribute('data-open'),
    shown(),
    root.hasAttribute('data-tucked'),
  ], [
    null,
    [],
    true,
  ])
})

test('a pane two tabs share stays open as the capsule moves between them', () => {
  let { document, root, press, shown } = page()
  let pane = document.querySelector<HTMLElement>('[data-pane~=invite]')!
  equal(
    document.querySelector('[data-item=invite]')!.getAttribute('aria-controls'),
    document.querySelector('[data-item=friends]')!.getAttribute(
      'aria-controls',
    ),
  )
  press('[data-item=invite]')
  equal([root.getAttribute('data-open'), shown()], ['invite', ['friends']])
  press('[data-item=friends]')
  equal(
    [root.getAttribute('data-open'), shown(), pane.hasAttribute('data-going')],
    ['friends', ['friends'], false],
  )
  equal(
    root.querySelector('[data-item=friends] .Sidecar_Capsule') != null,
    true,
  )
  press('[data-item=setup]')
  equal(shown(), ['setup'])
  press('[data-item=setup]')
  equal(shown(), [])
})

test('editing keeps the selected pane open while the person works on the page', () => {
  let { document, root, press, shown } = page()
  press('[data-item=edit]')
  document.getElementById('page')!.dispatchEvent(
    new document.defaultView!.Event('pointerdown', { bubbles: true }),
  )
  let pencil = root.querySelector('[data-item=edit]')!
  equal(shown(), ['edit'])
  equal(pencil.getAttribute('aria-selected'), 'true')
  equal(!!pencil.querySelector('.Sidecar_Capsule'), true)
  press('[data-item=friends]')
  equal(shown(), ['friends'])
  equal(pencil.getAttribute('aria-selected'), 'false')
  press('[data-item=edit]')
  document.dispatchEvent(
    Object.assign(new document.defaultView!.Event('keydown'), {
      key: 'Escape',
    }),
  )
  equal(shown(), [])
})

test('a tab with no pane asks the page', () => {
  let { root, press } = page()
  root.querySelector('[data-pane=setup]')!.remove()
  let asked: string[] = []
  root.addEventListener('sidecar-press', (e) => {
    asked.push((e as CustomEvent).detail.name)
  })
  press('[data-item=setup]')
  equal(asked, ['setup'])
})

test('a press inside a closed shadow root stays inside its open pane', () => {
  let { document, press, shown } = page()
  press('[data-item=friends]')
  let pane = document.querySelector<HTMLElement>('[data-pane~=friends]')!
  let click = new document.defaultView!.Event('pointerdown', { bubbles: true })
  // At the document a closed root exposes only its outer host.
  pane.addEventListener('pointerdown', () => {
    Object.defineProperty(click, 'target', { value: document.body })
    Object.defineProperty(click, 'composedPath', {
      value: () => [document.body],
    })
  })
  pane.dispatchEvent(click)
  equal(shown(), ['friends'])
})

test('a press elsewhere on the page shuts the open pane', () => {
  let { document, root, press, shown } = page()
  press('[data-item=friends]')
  document.getElementById('page')!.dispatchEvent(
    new document.defaultView!.Event('pointerdown', { bubbles: true }),
  )
  equal([root.getAttribute('data-open'), shown()], [null, []])
})

test('tucked, the yak says how many wait on the tabs', () => {
  let { document, press } = page()
  let tab = document.querySelector('[data-item=friends]')!
  tab.insertAdjacentHTML('beforeend', '<span class="Badge">2</span>')
  press('.Sidecar_Yak')
  let mark = document.querySelector<HTMLElement>('.Sidecar_Yak > .Badge')!
  equal([mark.textContent, mark.hidden], ['2', false])
})
