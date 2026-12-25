import { equal, test } from '@yaks/testing'
import { jump } from '@yaks/ux/jump'
import { parseHTML } from 'linkedom'
import { renderToStaticMarkup } from 'react-dom/server'
import { directoryDestinations } from './directory-jump.ts'
import { pageLinks } from './jump-browser.ts'
import { link } from '@yaks/dashboard/places'
import { aboutPath } from './side-parts.ts'
import {
  DIARY,
  holder,
  page,
  roster,
  SPACE,
  watched,
} from '../member/people_fixture_test.ts'

let host = { APEX: 'example.org' }
let apps = [{ ...DIARY, version: 1 }]
let editor = { role: 'editor' as const, space: SPACE, apps }
let owner = { ...editor, role: 'owner' as const }
let people = roster(
  holder('bo', 'editor'),
  holder('eli', 'viewer', 'invite'),
  holder('cy', 'viewer', 'grant', DIARY.eid),
  holder('cy', 'reader', 'grant', DIARY.eid),
)

test('each person opens the corresponding row, including invites and grouped app roles', () => {
  let hits = directoryDestinations(host, [owner], people, []).filter((r) =>
    r.group.startsWith('People')
  )
  let { document } = page(watched({ holders: people }))
  equal(
    hits.map(({ href }) =>
      document.getElementById(href.split('#')[1])?.querySelector('.Rows_Name')
        ?.textContent
    ),
    ['ada', 'bo', 'eli', 'cy'],
  )
  equal(hits.find((r) => r.keywords?.includes('eli@example.com'))?.title, 'eli')
})

test('a friend opens their conversation and pending requests reveal no conversation', () => {
  let friends = ['friend', 'suggested', 'asked', 'asking'].map((standing) => ({
    name: standing,
    person: standing,
    standing,
  }))
  equal(directoryDestinations(host, [], [], friends).map((r) => r.href), [
    '/manage/account/friends#pane=friends/friend',
  ])
})

test('shared apps keep their deployment, data editor and the permitted menu links', () => {
  let links = (role: 'guest' | 'viewer' | 'editor') =>
    directoryDestinations(
      host,
      [{ ...editor, role }],
      people,
      [],
    ).map((r) => r.href)
  let root = 'https://gift.example.org/diary/'
  equal(
    directoryDestinations(host, [owner], [], [])[0].subtitle,
    'Gift shop',
  )
  equal(links('guest'), [root, root + '_web/data'])
  equal(links('viewer'), [root, root + '_web/data', '/gift/tasks'])
  equal(links('editor'), [
    root,
    '/gift/operator?app=diary#app',
    root + '_web/data',
    '/gift/versions/diary/1',
  ])
  let draft = { ...owner, apps: [{ ...DIARY, version: null }] }
  let hit = directoryDestinations(host, [draft], [], []).find((r) =>
    r.title == 'Diary'
  )
  equal(hit?.href, '/gift/operator?app=diary#app')
  equal(hit?.subtitle, 'Draft in Gift shop')
})

test('an app on the sidebar has a single search result until the query names an action', async () => {
  let app = { ...apps[0], title: 'Garden diary' }
  let side = renderToStaticMarkup(link({
    app,
    href: aboutPath(SPACE.slug, app.slug, 'chat'),
    label: app.title,
    icon: [],
  }))
  let { document } = parseHTML(`<nav class="Sidebar">${side}</nav>
    <nav class="Contents"><a href="#garden">Garden overview</a></nav>`)
  let place = { ...owner, apps: [app] }
  let search = jump([
    { list: () => pageLinks(document) },
    { list: () => directoryDestinations(host, [place], [], []) },
  ])()
  let hits = async (q: string) => {
    let links: string[] = []
    await search(q, new AbortController().signal, (rows) => {
      links = rows.map((r) => r.href)
    })
    return links
  }
  let root = 'https://gift.example.org/diary/'
  equal(await hits('garden diary'), [root, '#garden'])
  equal(await hits('garden'), ['#garden', root])
  equal(await hits(''), ['#garden', root])
  equal(await hits('diary edit'), ['/gift/operator?app=diary#app', root])
  equal(await hits('edit data garden'), [root + '_web/data', '#garden', root])
  equal(await hits('Visits diary'), ['/manage/gift/visits#visits-diary', root])
  equal(await hits('diary version 1'), ['/gift/versions/diary/1', root])
  equal(await hits('"version 1" diary'), ['/gift/versions/diary/1'])
})
