import { parseHTML } from 'linkedom'
import { mint } from '@yaks/graph'
import { act, actNow } from '@yaks/react/testing'
import { cleanup, clock, equal, lend, ok, test } from '@yaks/testing'
import { bindFeedback } from './browser.ts'
import type { Recipient } from './routing.ts'

let screenshot = 'data:image/jpeg;base64,/9j/2Q=='
let trail = ['page: /menu', 'click: Save']
let setup = async (api = '', to?: Recipient) => {
  let { document, Event } = parseHTML(
    '<html><body><section></section></body></html>',
  )
  let pane = document.querySelector('section')!
  cleanup(lend('document', document))
  cleanup(lend('window', document.defaultView))
  let time = clock()
  let calls: unknown[][] = []
  let thread = mint()
  let receipt = 'yak_feedback_private'
  let answer = {
    thread,
    words: 'Save is stuck',
    messages: [{ message: thread, from: 'platform', words: 'Received' }],
  }
  let responses: Response[] = [Response.json({ ...answer, receipt })]
  let support = bindFeedback({
    api,
    to,
    pane,
    capture: () => Promise.resolve({ trail, screenshot }),
    clock: time,
    request: (url, init) => {
      calls.push([String(url), JSON.parse(String(init?.body))])
      return Promise.resolve(responses.shift() ?? Response.json(answer))
    },
  })
  cleanup(() => act(support.close))
  await act(support.open)
  let field = () => pane.querySelector('textarea')!
  let send = (text: string) => {
    actNow(() => {
      field().value = text
      field().dispatchEvent(new Event('input', { bubbles: true }))
    })
    return act(() =>
      void pane.querySelector('form')!.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      )
    )
  }
  return { pane, calls, receipt, support, time, field, send, answer, responses }
}

test('feedback previews the page, sends it to the app and follows replies in the same private thread', async () => {
  let p = await setup('/menu/', {
    app: 'Menu',
    space: 'Locust Grove',
    operator: 'Nova',
  })
  ok(p.pane.textContent!.includes('Feedback about Menu'))
  ok(p.pane.textContent!.includes('goes to Nova, Locust Grove’s Operator.'))
  equal(p.pane.querySelector('img')?.getAttribute('src'), screenshot)
  ok(p.pane.textContent!.includes('click: Save'))
  await p.send('Save is stuck')
  equal(p.calls, [['/menu/api/feedback', {
    text: 'Save is stuck',
    trail,
    screenshot,
  }]])
  ok(p.pane.textContent!.includes('Received'))
  ok(p.pane.textContent!.includes('Nova'))
  equal(p.field().value, '')
  p.answer.messages.push({
    message: mint(),
    from: 'platform',
    words: 'Testing the fix',
  })
  await p.time.advance(5000)
  ok(p.pane.textContent!.includes('Testing the fix'))
  await p.send('Only on phones')
  equal(p.calls.slice(1), [
    ['/menu/api/feedback', { thread: p.receipt }],
    ['/menu/api/feedback', { thread: p.receipt, text: 'Only on phones' }],
  ])
  p.support.close()
  equal(p.time.pending(), 0)
  p.answer.messages.push({
    message: mint(),
    from: 'platform',
    words: 'Fixed on phones',
  })
  p.responses.push(
    Response.json({ ...p.answer, completed: { at: null, by: null } }),
  )
  await act(p.support.open)
  ok(p.pane.textContent!.includes('Fixed on phones'))
  ok(p.pane.textContent!.includes('Marked complete.'))
  equal(p.time.pending(), 0)
})

test('context can be excluded and a refused message survives closing the pane', async () => {
  let p = await setup()
  ok(p.pane.textContent!.includes('Feedback about yaks.app'))
  ok(p.pane.textContent!.includes('goes to the yaks.app team.'))
  p.responses.unshift(Response.json({ error: 'Try later.' }, { status: 429 }))
  for (let option of p.pane.querySelectorAll('input')) {
    option.checked = false
    actNow(() => option.click())
  }
  await p.send('Private page')
  equal(p.calls, [['/api/feedback', { text: 'Private page' }]])
  ok(p.pane.textContent!.includes('Try later.'))
  p.support.close()
  await act(p.support.open)
  equal(p.field().value, 'Private page')
})
