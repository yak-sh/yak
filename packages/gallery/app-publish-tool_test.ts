import { equal, match, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { publish } from './app-publish-tool.ts'

type Args = Parameters<typeof publish>

let space = { eid: 's1', slug: 'ada' }
let offer = async (
  app: Record<string, unknown>,
  args: Record<string, unknown> = {},
  taken: string | null = null,
) => {
  let stamped: Record<string, unknown>[] = []
  let held = {
    eid: 'a1',
    slug: 'recipes',
    version: 1,
    access: 'private',
    ...app,
  }
  let said = await publish(
    {
      app: () => Promise.resolve({ space, app: held, who: { role: 'owner' } }),
      admin: () => Promise.resolve(false),
    } as unknown as Args[0],
    {
      site: {},
      directory: {
        offered: () =>
          Promise.resolve(
            taken
              ? { app: { eid: taken, slug: 'theirs' }, space: { slug: 'bo' } }
              : null,
          ),
        stamp: (body: { entities: Record<string, unknown>[] }) =>
          Promise.resolve(void stamped.push(...body.entities)),
      },
    } as unknown as Args[1],
    { demo: false, ...args },
  )
  let { name } = stamped[0].published as { name: string }
  return { name, text: said.text ?? '', stamped }
}
await offer({})

test('an offer takes the app slug, keeps its name, and moves only when named', async () => {
  equal((await offer({})).name, 'recipes')
  let again = { published: { name: 'box', version: 1 } }
  equal((await offer(again)).name, 'box')
  let moved = await offer(again, { name: 'cards' })
  equal(moved.name, 'cards')
  equal(moved.text.includes('it was offered as box'), true)
})

test('a name another app holds, and an app never deployed, are refused', async () => {
  await assertRejects(
    () => offer({}, {}, 'a2'),
    Error,
    'published by bo/theirs',
  )
  await assertRejects(
    () => offer({ version: 0 }),
    Error,
    'has never been deployed',
  )
})

test('gallery: false takes an offer out of review or out of the listing', async () => {
  for (let gallery of [{ askedAt: '2026-01-01' }, { listedAt: '2026-01-01' }]) {
    let published = { name: 'recipes', version: 1 }
    let { stamped } = await offer({ published, gallery }, { gallery: false })
    match(stamped[0], { gallery: null, code_review: null })
  }
})
