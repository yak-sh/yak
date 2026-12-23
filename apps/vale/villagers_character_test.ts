import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { GIVERS } from './quests.ts'
import { aboutOf, born, characterOf, eidOf, persona } from './villagers.ts'
import { seedDesigns } from './designs_fixture.ts'
import characters from './seed/characters.json' with { type: 'json' }

test('each villager has a distinct story on their graph entity', () => {
  let rows = new Map(characters.map((row) => [row.entity.eid, row]))
  assertEquals(rows.size, GIVERS.length)
  for (let g of GIVERS) {
    let character = rows.get(eidOf(g.id))?.character
    assertEquals(typeof character?.story, 'string', g.name)
    assertEquals(character?.traits.length, 3, g.name)
  }
  assertEquals(
    new Set(characters.map((row) => row.character.story)).size,
    GIVERS.length,
  )
})

test('a new store is seeded with every villager, whole', () => {
  seedDesigns()
  assertEquals(
    characters.map(({ character: _, ...row }) => row),
    GIVERS.map(born),
  )
})

test('a villager speaks from graph character details', () => {
  let wren = GIVERS.find((g) => g.id == 'wren')!
  let row = characters.find((row) => row.entity.eid == eidOf(wren.id))!
  let words = persona(wren, {
    hero: { eid: 'hero', name: 'Tansy', lvl: 2 },
    talk: (id) => `ada-${id}`,
    people: new Map([[
      wren.id,
      { ...aboutOf(wren), ...characterOf(row.character) },
    ]]),
    holds: new Map(),
    bag: new Map(),
    dealt: [],
    quests: [],
    deeds: [],
    here: [],
  })
  assertStringIncludes(words, row.character.story)
  assertStringIncludes(words, row.character.traits.join(', '))
})
