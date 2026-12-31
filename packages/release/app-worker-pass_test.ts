// What an app's worker is told of a visitor who came in by a pass, and what the
// grant it comes back with holds.
import type { Who } from '@yaks/platform/caller'
import { GRANT } from '@yaks/platform/routes'
import { equal, test } from '@yaks/testing'
import { granted, granting } from './app-worker-grant.ts'
import { introduce } from './app-worker-run.ts'

let app = { slug: 'party', eid: 'app' }
let told = (who: Who) => {
  let headers = new Headers()
  introduce(headers, app, who)
  return [headers.get('x-yak-role'), headers.get('x-yak-passes')]
}

test('a worker hears the pass, and a role only where somebody holds one', () => {
  equal(told({ person: null, role: 'viewer', passes: ['p'] }), [null, 'p'])
  equal(told({ person: 'a', role: 'owner', holds: ['p'] }), ['owner', 'p'])
  equal(told({ person: 'a', role: 'viewer' }), ['viewer', null])
})

test('a worker acts for a pass holder by the pass, never as a viewer', async () => {
  let who: Who = { person: null, role: 'viewer', passes: ['p'], via: 'b' }
  let req = new Request('http://app', {
    headers: { [GRANT]: await granting('secret', 'store', who) },
  })
  let back = await granted(req, 'secret', 'store')
  equal([back?.role, back?.passes], [null, ['p']])
})
