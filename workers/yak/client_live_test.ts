// Two independently mounted views read the same test app through its app
// client. Only the browser's WebSocket upgrade is supplied by the fixture.
import type { Comp } from '@yaks/graph'
import { store } from '@yaks/store/client'
import { render } from '@yaks/react/draw'
import { act } from '@yaks/react/testing'
import { equal, lend, test, until } from '@yaks/testing'
import { useRows } from '@yaks/ux'
import { parseHTML } from 'linkedom'
import { createElement as h } from 'react'
import { installPair, made } from '../../packages/workerd/testing.ts'
import * as apps from './apps.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, as } from '../../packages/identity/testing.ts'

test('kit views show the same app changes across tabs without a refresh', async () => {
  await using runtime = platform()
  let { env } = runtime
  let { app } = await seeded(env)
  let object = runtime.object(app.store!)
  let cookie = await as(ADA)
  let undo = installPair()
  let { document } = parseHTML('<main id="one"></main><main id="two"></main>')
  let back = lend('document', document)
  let root = (name: string) => document.querySelector(`#${name}`)!
  let httpReads = 0
  let connect = (url: URL) => {
    let browser = Object.assign(new EventTarget(), {
      readyState: 0,
      send: (_data: string) => {},
      close: () => {
        browser.readyState = 3
      },
    })
    void apps.fetch(
      visit(url.pathname + url.search, {
        headers: { cookie, upgrade: 'websocket' },
      }),
      env,
    ).then((res) => {
      equal(res.status, 101)
      let worker = made.at(-1)![1]
      worker.send = (data) => {
        if (browser.readyState == 1) {
          browser.dispatchEvent(new MessageEvent('message', { data }))
        }
      }
      browser.send = (data) =>
        runtime.hold(object.webSocketMessage(worker, data))
      browser.close = () => {
        browser.readyState = 3
        runtime.hold(object.webSocketClose(worker))
      }
      browser.readyState = 1
      browser.dispatchEvent(new Event('open'))
    })
    return browser
  }
  let tab = () =>
    store('https://ada.yaks.app/cookbook/api/', {
      connect,
      events: new EventTarget(),
      fetch: async (url: URL, init: RequestInit = {}) => {
        if (url.pathname.endsWith('/query')) httpReads++
        let headers = new Headers(init.headers)
        headers.set('cookie', cookie)
        return await apps.fetch(
          visit(url.pathname + url.search, {
            ...init,
            headers,
          }),
          env,
        )
      },
    })
  let one = tab(), two = tab()
  let view = (front: typeof one) => () => {
    let rows = useRows(front, '.doc&?created')
    return h(
      'ul',
      {},
      rows.map((row) =>
        h('li', { key: row.entity.eid }, String((row.doc as Comp)?.title))
      ),
    )
  }
  let show = async (name: string, front: typeof one) => {
    await act(() => render(h(view(front)), root(name)))
    let watch = front.watch('.doc&?created')
    await until(() => watch.ready)
    watch.close()
  }
  let matched = (title: string) =>
    until(() =>
      root('one').textContent == title && root('two').textContent == title
    )
  try {
    await show('one', one)
    await show('two', two)
    await until(() => made.length === 2)
    let firstReads = httpReads
    let saved = await one.apply({ doc: { title: 'Lemon cake' } })
    let { eid } = saved.bundles[0].entity
    await matched('Lemon cake')
    await two.apply({ entity: { eid }, doc: { title: 'Lime cake' } })
    await matched('Lime cake')
    await one.apply({ entity: { eid }, $delete: true })
    await matched('')
    equal(httpReads, firstReads)
  } finally {
    await act(() => {
      render(null, root('one'))
      render(null, root('two'))
    })
    one.close()
    two.close()
    back()
    undo()
  }
})
