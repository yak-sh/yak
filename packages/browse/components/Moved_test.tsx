/** @jsxImportSource react */
// An entity that moved to another store shows where it went, at its own page
// and in a list.
import { test } from '@yaks/testing'
import '../testing.ts'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { createElement as h } from 'react'
import { cache, ent } from '../live.ts'
import { mount } from './mount.ts'

await import('./Entity.tsx')
let { resolve } = await import('./registry.ts')

let eid = 'a3f19c02-4b00-4000-8000-000000000001'

test('a moved entity links to where it went', () => {
  try {
    cache.value = {
      [eid]: {
        entity: { eid, prefix: 'T', num: 123 },
        moved: {
          eid,
          host: 'yaks.app',
          space: 'jeff',
          app: 'recipes',
          num: 45,
        },
      },
    }
    let e = ent(eid)
    // The page an entity opens on (`Full`) and a row of a list.
    for (let view of ['Full', 'Tile']) {
      let { Render } = resolve(e, view)
      let { root, free } = mount(h(Render, { e }))
      try {
        let link = root.querySelector('a[href^="https://yaks.app"]')!
        assertEquals(
          link.getAttribute('href'),
          `https://yaks.app/manage/jeff/tasks?item=${eid}`,
        )
        assertStringIncludes(link.textContent!, 'T-45@yaks.app (jeff/recipes)')
      } finally {
        free()
      }
    }
  } finally {
    cache.value = {}
  }
})
