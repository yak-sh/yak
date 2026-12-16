import { equal, test } from '@yaks/testing'
import { agentLinks, agentPage } from './agent-page.ts'
import { shareable } from './kept.ts'

let read = (path: string, accept = '*/*', method = 'GET') =>
  new Request('https://ada.yaks.app' + path, { method, headers: { accept } })

test('a page serves the preferred explicit format and defaults to HTML', () => {
  let path = '/demos/tour'
  let as = (accept: string) => agentPage(read(path, accept), path)
  equal(as('text/markdown, text/html'), 'markdown')
  equal(as('text/markdown;q=0.5, Application/JSON'), 'json')
  equal(as('text/html, application/json;q=0.9, */*'), null)
  equal(as('text/markdown;q=0, */*'), null)
  equal(as('*/*'), null)
  equal(agentPage(read(path, 'application/json', 'POST'), path), null)
  for (let asset of ['/client.js', '/data.json', '/api/query', '/_web/data']) {
    equal(agentPage(read(asset, 'application/json'), asset), null)
  }
})

test('a guide bypasses cached HTML at a root or a mounted app', () => {
  for (let mount of ['/', '/recipes/']) {
    for (let page of ['', 'demos/tour', 'help.html']) {
      equal(shareable(read(mount + page, 'text/html')), true)
      equal(shareable(read(mount + page, 'text/markdown')), false)
      equal(shareable(read(mount + page, 'application/json', 'HEAD')), false)
    }
    for (let file of ['llms.txt', 'llms.json']) {
      equal(shareable(read(mount + file + '?guide=1')), false)
    }
    equal(shareable(read(mount + 'api/query', 'application/json')), true)
    equal(shareable(read(mount + 'paint.json', 'application/json')), true)
  }
})

test('an app never shares a sandbox page credential in the guide links', () => {
  let root = 'https://ada.yaks.app/recipes/'
  equal(agentLinks(root + '~secret/'), agentLinks(root))
})
