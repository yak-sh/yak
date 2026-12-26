import { equal, test } from '@yaks/testing'
import { installing } from '@yaks/operator/talk-page'

test('an Operator keeps its space icon for installation, not as a yaks.app tab icon', async () => {
  let sha = 'a'.repeat(64)
  let icons = async (logo: unknown) => {
    let space = { slug: 'ada', title: 'Ada', operator: 'Jeeves', logo }
    let response = installing(space as never)
    let made = await response.json()
    return [
      made.short_name,
      made.icons.map((i: { src: string }) => i.src),
      response.headers.get('content-type'),
    ]
  }
  equal(await icons(null), [
    'Jeeves',
    ['/connector-512.png'],
    'application/manifest+json',
  ])
  equal(await icons({ sha, type: 'image/png' }), [
    'Jeeves',
    [`/manage/ada/logo/${sha}?size=icon`],
    'application/manifest+json',
  ])
})
