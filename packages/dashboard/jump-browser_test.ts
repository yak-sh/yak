import { equal, test } from '@yaks/testing'
import { ranked } from '@yaks/ux/jump'
import { destinationKey } from './jump-browser.ts'

test('the sidebar and account share one All updates result, with the archive separate', () => {
  let base = new URL('https://yaks.app/jeff')
  let key = (href: string) => destinationKey(href, base)
  let sidebar = {
    title: 'All updates',
    href: '/updates?in=jeff',
    group: 'Page',
  }
  let page = { ...sidebar, href: '/updates', subtitle: 'Your account' }
  let archive = {
    ...page,
    title: 'Archived updates',
    href: '/updates?dismissed',
  }
  equal(ranked('updates', [sidebar, page, archive], { key }), [page, archive])
  equal(key('https://yaks.app/updates?in=other'), key(page.href))
  equal(key('/jeff/updates?q=query#u-item'), '/jeff/updates#u-item')
})
