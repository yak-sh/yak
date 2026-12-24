import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { CTAS } from '@yaks/platform/funnel'

test('each call to action a home page script adds is one the funnel counts', async () => {
  let sky = await Deno.readTextFile(new URL('./sky.js', import.meta.url))
  let names = [...sky.matchAll(/data-cta="([^"]+)"/g)].map((m) => m[1])
  assertEquals(names.length > 0, true)
  assertEquals(names.filter((name) => !CTAS.some((c) => c.name == name)), [])
})
