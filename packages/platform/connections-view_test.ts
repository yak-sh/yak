import { equal, test } from '@yaks/testing'
import {
  askOf,
  connectionsPage,
  inspected,
  type McpServer,
  pageAsked,
} from './connections-page.ts'
import { holds } from './connections-view.ts'
import {
  connections,
  offered,
  page,
  shown,
  SPACE,
} from './connections_fixture_test.ts'

// What the dialog shows of `page`: its key, and the body's heading.
let dialog = (root: HTMLElement) => {
  let d = root.querySelector('dialog')!
  let body = d.querySelector('.Modal_Body:not([hidden])')
  return {
    open: d.hasAttribute('open'),
    key: d.getAttribute('data-modal-key'),
    title: body?.querySelector('h2')?.textContent ?? null,
    said: body?.querySelector('[role=status]')?.textContent ?? null,
  }
}

test('the dialog shows what the page was opened on, keeping every other body hidden in it', () => {
  let shut = page()
  equal(dialog(shut), { open: false, key: null, title: null, said: null })
  equal(shut.querySelectorAll('dialog .Modal_Body[hidden]').length, 4)
  equal(
    dialog(page(undefined, connections({ open: 'c-weather' }))).title,
    'weather',
  )
  equal(
    dialog(page(undefined, connections({ open: 'cal' }))).title,
    'Connect cal',
  )
})

test('a missing detail is reported beside the list on the server’s first paint', () => {
  let missing = page(undefined, connections({ open: 'nope' }))
  equal(dialog(missing).open, false)
  equal(missing.querySelector('dialog .Modal_Backdrop'), null)
  equal(
    missing.querySelector('[data-connections] .Notice[role=status]')
      ?.textContent,
    'This connection is not on this page: it was removed, or it belongs to another space.',
  )
})

test('a pending connection opens its own detail when the catalog also describes its service', () => {
  let read = page(
    undefined,
    connections({
      open: 'weather',
      list: [{ ...shown('weather', 'needed'), keyed: false }],
      asked: { ...offered('weather'), available: false },
    }),
  )
  equal(dialog(read).title, 'weather')
  equal(
    read.querySelector('dialog[open] button[value=signin]')?.textContent,
    'Connect',
  )
  equal(
    read.querySelectorAll('dialog .Modal_Body[data-modal-key=weather]').length,
    1,
  )
})

test('the page knows which connection details it has to ask for', () => {
  let c = connections()
  equal([holds(c, 'weather'), holds(c, 'c-weather'), holds(c, 'cal')], [
    true,
    true,
    true,
  ])
  equal(holds(c, 'hubspot'), false)
})

test('a line names its space and what the address asks, read back whatever they hold', () => {
  let asks = [
    '',
    askOf(new URLSearchParams('?q=crm&detail=a%22b&trash=1&other=x')),
    'q=a&b=c\\d',
  ]
  for (let ask of asks) {
    equal(pageAsked(connectionsPage(SPACE, ask)), { space: SPACE, ask })
  }
  equal(asks[1], 'q=crm&detail=a%22b&trash=1')
  equal(pageAsked('.operatorSettings.space=x'), undefined)
})

test('a free space at its connections is offered the Plus plan at checkout, and none below', () => {
  let offer = (held: number, tier: 'plus' | null = null) => {
    let card = page(undefined, connections({ plan: { tier, held } }))
      .querySelector('.Bill')
    let go = card?.querySelector<HTMLElement>('.Bill_Go')
    return card && [card.textContent, go?.dataset.door, go?.dataset.plan]
  }
  equal([offer(2), offer(4, 'plus')], [null, null])
  let [said, door, plan] = offer(4)!
  equal([door, plan], ['checkout', 'plus'])
  equal(
    said?.startsWith('ada is on the free plan, which is 3 connections'),
    true,
  )
  equal(said?.includes('adds $100 of building credit'), true)
})

test('an inspected page shows each MCP server by its origin, and no text on it holds a path or query', () => {
  let url = 'https://mcp.notes.test/k%20ey/mcp?key=s3cr3t'
  let server: McpServer = {
    id: 'm',
    name: 'Notes',
    url,
    enabled: true,
    trashed: false,
    everyone: false,
    status: 'broken',
    apps: [],
  }
  let c = inspected(connections({
    list: [{
      ...shown('weather'),
      failed: `401 from ${url}, ${decodeURI(url)}, /k%20ey/mcp?key=s3cr3t`,
    }],
    mcp: {
      servers: [server, {
        ...server,
        id: 'n',
        url: '/local/mcp?t=s3cr3t',
        machine: 'box',
      }],
    },
  }))
  equal(c.mcp!.servers.map((s) => s.url), ['https://mcp.notes.test', '/…'])
  equal(
    c.list[0].failed,
    '401 from https://mcp.notes.test, https://mcp.notes.test, /…',
  )
  equal(JSON.stringify(c).includes('s3cr3t'), false)
  equal(inspected(connections()), connections())
})
