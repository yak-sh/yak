import { test } from '@yaks/testing'
import { assert, assertStringIncludes } from '@std/assert'
import { markup } from '@yaks/html'
import { appsView } from '@yaks/dashboard/space-apps-view'

test('Apps renders no badge, action or dialog when an old row carries diagnostics', () => {
  let app = {
    eid: 'a1',
    slug: 'chores',
    title: 'Chores',
    errors: [{ said: 'chores is not a function', times: 2 }],
  }
  let page = markup(appsView({
    person: 'ada',
    space: { eid: 's1', slug: 'fixme' },
    host: 'fixme.yaks.app',
    agent: 'https://yaks.app/agent',
    sift: { q: '', sort: '' },
  }, { apps: [app], agents: 1 }))
  assertStringIncludes(page, 'Chores')
  assert(!/1 error|fix-chores|chores is not a function/.test(page))
})
