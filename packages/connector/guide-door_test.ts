import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { guideDoor, servingText } from './guide-door.ts'

test("a host reads the serving kernel's guide text through its door", async () => {
  let kernel = {
    fetch: (req: Request) =>
      guideDoor(
        req,
        (path) =>
          Promise.resolve(path == '/docs/design.md' ? 'new text' : undefined),
      )!,
  }
  assertEquals(await servingText(kernel, '/docs/design.md'), 'new text')
  assertEquals(await servingText(kernel, '/docs/gone.md'), undefined)
  // Static assets refuse the POST: the caller has its own text.
  let assets = {
    fetch: () => Promise.resolve(new Response(null, { status: 405 })),
  }
  assertEquals(await servingText(assets, '/docs/design.md'), undefined)
})
