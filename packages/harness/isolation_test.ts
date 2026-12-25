import { memory } from './memory.ts'
import { test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { local } from './local.ts'

test('agent rejects a spread harness', async () => {
  let h = memory()
  try {
    await assertRejects(
      // @ts-expect-error A Harness belongs under h, including when spread.
      () => local({ ...h, name: 'fake', tools: [] }),
      TypeError,
      'Pass the harness as local({ h: hosted(host) })',
    )
  } finally {
    h.close()
  }
})
