import { equal, test } from '@yaks/testing'
import { sideTree } from '@yaks/dashboard/side-tree'
import { aboutPath, switchPage } from '@yaks/dashboard/space-switch'
import { chatPath, managePath, talkPath } from '@yaks/platform/routes'
import { going, placed, updateIn } from './going.ts'

let there = (href: string) => `https://yaks.app${href}`

test('a pressed link opens the conversation, an app, or its web page, in its space', () => {
  for (let space of ['ada', 'yak']) {
    equal(going(chatPath(space)), { space, chat: true })
    equal(going(aboutPath(space, 'box')), { space, app: 'box' })
    let updates = talkPath('updates', space)
    equal(going(updates), { space, url: there(updates) })
  }
  equal(going('https://ada.yaks.app/'), { url: 'https://ada.yaks.app/' })
})

test('a space picked keeps the page shown, in that space', () => {
  let pick = (at: string) => going(switchPage({ href: at }, { slug: 'club' }))
  equal(pick(chatPath('ada')), { space: 'club', chat: true })
  for (
    let at of [
      talkPath('tasks', 'ada'),
      talkPath('updates'),
      managePath('profile'),
    ]
  ) equal(pick(at).space, 'club')
})

test('the page shown is the one lit in the sidebar', () => {
  let here = { slug: 'ada', title: 'Ada', owner: true, own: true }
  let lit = (href: string) => {
    let { space, footer, personal } = sideTree(
      {},
      { spaces: [here, { ...here, slug: 'club' }] },
      { here, space: 'space-ada', ...placed(href) },
    )
    return [...space.sections, ...footer, ...personal ? [personal] : []]
      .flatMap((s) => s.items.flatMap((i) => [i, ...i.items ?? []]))
      .filter((i) => i.current).map((i) => i.label)
  }
  equal(lit(chatPath('ada')), ['Dashboard', 'Operator'].slice(1))
  equal(lit(talkPath('tasks', 'ada')), ['Tasks'])
  equal(lit(managePath('people', 'ada')), ['People'])
  equal(lit(managePath('profile')), ['Your account'])
  equal(lit(talkPath('updates')), ['All updates'])
})

test('every space’s Updates are a tab here, and their history a web page', () => {
  let updates = talkPath('updates')
  equal(going(`${updates}?in=ada`), { space: 'ada', updates: true })
  let archive = `${updates}?dismissed`
  equal(going(archive), { space: undefined, url: there(archive) })
})

test('a notification about an update names it, and one from a conversation names none', () => {
  let updates = there(talkPath('updates', 'ada'))
  equal(updateIn(`${updates}#ask-e1`), 'e1')
  equal(updateIn(updates), '')
  equal(updateIn(there(chatPath('ada'))), undefined)
})
