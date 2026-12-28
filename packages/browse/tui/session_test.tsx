/** @jsxImportSource react */
import { domainBundle } from '../domain-host.tsx'
import '../domain-host.tsx'
// A graph-native Session's durable bodies must PAINT in the terminal: Markdown
// is drawn as nodes the fake DOM holds, the same ones the web holds. This
// mounts the session's page through the fake DOM and asserts the bodies
// paint, while the control-char boundary still neutralizes anything a body
// tries to speak.
import { test } from '@yaks/testing'
import '../testing.ts' // learns the vocabulary
import { terminal } from './doc.ts'
import { render } from '@yaks/react/draw'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { ansi, TElement } from '@yaks/tui'
import { interaction } from '@yaks/tui/interaction'
import { act } from '@yaks/react/testing'
import '../components/Entity.tsx'
import { Session } from '../components/views/Session.tsx'
import { ux } from '../components/registry.ts'
import { Ux } from '@yaks/ux'
import { asked, PAGE } from '@yaks/session/talk'
import { parseQuery, resolveRefs } from '../query.ts'
import { pane } from './testing.ts'
import { Branches } from '@yaks/kernel/Comments'
import {
  cache,
  ent,
  findEid,
  landSub,
  querySubscription,
  resetSignals,
  useRoute,
} from '../live.ts'
import { tick } from '../testing.ts'

terminal()

type Comps = Record<string, Record<string, unknown>>

// The session's page as the terminal would receive it: every line, status
// included, so a body on the last line is never mistaken for chrome.
let painted = async (
  entries: Comps[],
  check?: (root: TElement, out: () => string) => Promise<void>,
) => {
  let off = useRoute(() => {})
  let eid = 'terminal-session'
  cache.value = {
    [eid]: {
      entity: { eid, num: 7200, prefix: 'S' },
      session: { eid, id: eid, status: 'settled' },
    },
  }
  resetSignals()
  let root = new TElement('root')
  let at = root as unknown as Parameters<typeof render>[1]
  try {
    render(
      <Ux host={ux}>
        <Session e={ent(eid)} />
      </Ux>,
      at,
    )
    await tick()
    let q = asked(eid, PAGE)
    landSub({
      sub: querySubscription(resolveRefs(parseQuery(q), findEid), q)!.sub,
      replace: true,
      changes: entries.flatMap((comps, i) =>
        Object.entries({ entry: { session: eid, seq: i + 1 }, ...comps })
          .map(([name, comp]) => ({ eid: `line-${i + 1}`, name, comp }))
      ),
    })
    await tick()
    let out = () => {
      let { lines, status } = pane(root)
      return [...lines, status].map(ansi).join('\n')
    }
    await check?.(root, out)
    return out()
  } finally {
    render(null, at)
    useRoute(off)
    cache.value = {}
    resetSignals()
  }
}

let asks = (body: string): Comps => ({ content: { body } })
let says = (body: string): Comps => ({ content: { body }, output: {} })

test('a session paints its conversation in the terminal', async () => {
  let out = await painted([
    asks('run the tests'),
    { call: { to: 'gone', args: { command: 'deno task test' } } },
    { result: { call: 'line-2' }, content: { body: 'ok' } },
    says('done — **all** green'),
  ])
  assertStringIncludes(out, 'run the tests')
  assertStringIncludes(out, 'Used a tool: deno task test')
  assertStringIncludes(out, 'done —')
  assertStringIncludes(out, 'all') // the **bold** word, dressed not dropped
  assertStringIncludes(out, 'green')
  assertEquals(out.indexOf('run the tests') < out.indexOf('done —'), true)
})

test('Enter and Space open and close the event at its number in the terminal', async () => {
  await painted([says('The map is ready.')], async (root, out) => {
    let mark = root.querySelector('[aria-label="Show raw event 1"]')!
    let keys = interaction(root, () => {})
    keys.focus(mark)
    await act(() => void keys.press({ name: 'enter' }))
    assertEquals(mark.attr('aria-expanded'), 'true')
    assertStringIncludes(out(), '"body": "The map is ready."')
    await act(() => void keys.press({ name: 'char', text: ' ' }))
    assertEquals(mark.attr('aria-expanded'), 'false')
    assertEquals(out().includes('"body"'), false)
  })
})

test('a Session body cannot speak ANSI to the terminal', async () => {
  // A body carrying an OSC 52 clipboard write must reach the terminal defanged:
  // the escape stripped, only the inert text left.
  let out = await painted([says('oops \x1b]52;c;QQ==\x07 done')])
  assertEquals(out.includes('\x1b]52'), false)
  assertStringIncludes(out, ']52;c;QQ==')
  assertStringIncludes(out, 'done')
})

test('comment replies paint as nested branches in the terminal', () => {
  cache.value = {
    ask: {
      entity: { eid: 'ask', num: 1 },
      comment: { eid: 'ask', target: 'task' },
      doc: { eid: 'ask', title: '', body: 'Choose one' },
    },
    other: {
      entity: { eid: 'other', num: 2 },
      comment: { eid: 'other', target: 'task' },
      doc: { eid: 'other', title: '', body: 'Separate update' },
    },
    answer: {
      entity: { eid: 'answer', num: 3 },
      comment: { eid: 'answer', target: 'task', reply_to: 'ask' },
      doc: { eid: 'answer', title: '', body: 'First one' },
    },
  }
  let root = new TElement('root')
  try {
    render(
      <Branches rows={['ask', 'other', 'answer'].map(ent).map(domainBundle)} />,
      root as unknown as Parameters<typeof render>[1],
    )
    let { lines, status } = pane(root)
    let plain = [...lines, status].map((line) =>
      line.map((s) => s.text).join('')
    )
    assertEquals(plain.some((line) => line.startsWith('  First one')), true)
    let out = plain.join('\n')
    assertEquals(
      out.indexOf('First one') < out.indexOf('Separate update'),
      true,
    )
  } finally {
    render(null, root as unknown as Parameters<typeof render>[1])
    cache.value = {}
  }
})
