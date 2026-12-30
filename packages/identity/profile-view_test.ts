import { equal, ok, test } from '@yaks/testing'
import { pageDestinations } from '@yaks/dashboard/jump-pages'
import { parseHTML } from 'linkedom'
import { renderToStaticMarkup } from 'react-dom/server'
import { profileView } from './profile-view.ts'

let space = (slug: string) => ({
  slug,
  title: slug,
  owner: true,
  own: true,
  operator: 'Ash',
})
let spaces = [space('ada'), space('gallery')]

test("site search's Profile sections land on visible anchors", () => {
  let { document } = parseHTML(`<body>${
    renderToStaticMarkup(
      profileView(
        { person: 'ada', apex: 'yaks.app' },
        { name: 'Ada', email: 'ada@example.org', hidden: false },
        spaces,
        [],
        [],
      ),
    )
  }</body>`)
  let anchors = pageDestinations({
    spaces,
    admin: false,
    signedIn: true,
    shops: true,
  }).map((i) => new URL(i.href, 'https://yaks.app'))
    .filter((u) => u.pathname == '/manage/account/profile' && u.hash)
  ok(anchors.length)
  for (let { hash, href } of anchors) {
    let section = document.getElementById(hash.slice(1))
    ok(section && !section.closest('[hidden]'), href)
  }
})

test('Profile picture uses the shared avatar and keeps the initial as a fallback', () => {
  let picture = '/manage/account/profile?picture=example'
  let draw = (at?: string) =>
    parseHTML(`<body>${
      renderToStaticMarkup(profileView(
        { person: 'ada', apex: 'yaks.app' },
        { name: 'Ada', email: '', hidden: false, picture: at },
        [],
        [],
        [],
      ))
    }</body>`).document.querySelector('[data-picture-card]')!
  equal(
    draw(picture).querySelector('.Identity_Photo')?.getAttribute('src'),
    picture,
  )
  equal(draw(picture).querySelector('.Identity_Avatar')?.textContent, 'A')
  equal(draw().querySelector('.Identity_Avatar')?.textContent, 'A')
  ok(draw().querySelector('[data-picture-remove]')?.hasAttribute('hidden'))
})
