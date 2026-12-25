import { test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { runs } from './gallery-tools.ts'

let tools = runs(
  { admin: () => Promise.resolve(false) } as unknown as Parameters<
    typeof runs
  >[0],
  { gallery: {} } as Parameters<typeof runs>[1],
  () => [],
)

test('gallery review and code review are the platform admin’s', async () => {
  for (let name of ['gallery_review', 'gallery_code_review']) {
    await assertRejects(
      async () =>
        await tools[name](
          { entity: { eid: '$c' }, call: { args: {} } },
          {} as never,
        ),
      Error,
      'platform admin',
    )
  }
})
