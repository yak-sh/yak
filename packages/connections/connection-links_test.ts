import { equal, test } from '@yaks/testing'
import { connections, shown } from './connections_fixture_test.ts'
import { chosen, holds } from './connections-view.ts'
import { connectionLinks } from './connection-links.ts'

let SPACE = { slug: 'ada', title: 'Ada' }

test('connections resolve to the right account or server without exposing server URLs', () => {
  let c = connections({
    list: [{ ...shown('mail'), account: 'one' }, {
      ...shown('mail'),
      eid: 'mail-two',
      account: 'two',
    }, shown('notes')],
    services: [{ name: 'Assistant', connectedAt: 2 }],
    mcp: {
      servers: [{
        id: 'notes',
        name: 'Notes',
        connection: 'c-notes',
        url: 'https://secret.test/access',
        apps: [],
        enabled: true,
        trashed: false,
        everyone: false,
        status: 'open',
      }],
    },
  })
  let hits = connectionLinks(SPACE, c)
  equal(
    hits.map(({ href }) => {
      let key = decodeURIComponent(href.split('#')[1])
      return holds(c, key) && chosen(c, key).key
    }),
    ['c-mail', 'mail-two', 'service:Assistant', 'mcp:notes'],
  )
  equal(JSON.stringify(hits).includes('secret.test'), false)
})
