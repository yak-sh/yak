// Names are looked up in the page's own graph, so whatever the store sends
// about an alias answers the next lookup.
import { aliasDoc } from '@yaks/alias'
import { pair } from '../../packages/sync/testing.ts'
import { keyDoc, keyKeywords } from '@yaks/key'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { seedBeasts } from './beasts_fixture.ts'
import { aliasOf, named } from './names.ts'
import { connect } from './net.ts'
import type { Bundle } from './net.ts'
import provenance from '../../packages/provenance/vocab.json' with {
  type: 'json',
}
import core from '../../packages/kernel/vocab.json' with { type: 'json' }
import words from './vocab.json' with { type: 'json' }

let vocab = loadVocab([words, core, provenance, keyDoc, aliasDoc], [
  keyKeywords,
])

test('a name the store adds, changes or drops answers the next lookup', async () => {
  let socket = pair().client
  let page = connect(new URL('https://example.test/vale/api/'), vocab, {
    connect: () => socket,
    fetch: () => Response.json([]),
    timer: () => {},
  })
  try {
    let opening = page.designs([{ name: 'alias', also: ['key'] }])
    socket.emit('open')
    let asks = socket.sent as { id: string; subscribe?: string }[]
    let { id } = asks.find((a) => a.subscribe?.includes('.alias'))!
    let tell = (bundles: Bundle[], gone: string[] = []) =>
      socket.emit('message', JSON.stringify({ id, bundles, gone }))
    let key = (eid: string, of: string, value: string) => ({
      entity: { eid },
      alias: {},
      key: { of, value },
    })

    tell([{ entity: { eid: 'boar' }, alias: { name: 'beast:boar' } }])
    await opening
    equal([named('beast:boar'), aliasOf('boar')], ['boar', 'beast:boar'])
    equal([named('beast:pig'), aliasOf('pig')], [undefined, undefined])

    // A further name is a key beside it; its own name is still the one said.
    tell([key('k1', 'boar', 'woods:pig'), key('k2', 'wolf', 'beast:wolf')])
    equal([named('woods:pig'), aliasOf('boar')], ['boar', 'beast:boar'])
    equal([named('beast:wolf'), aliasOf('wolf')], ['wolf', 'beast:wolf'])

    tell([{ entity: { eid: 'boar' }, alias: { name: 'beast:hog' } }])
    equal([named('beast:boar'), named('beast:hog')], [undefined, 'boar'])

    // A dropped key frees its name for another entity.
    tell([], ['k2'])
    equal([named('beast:wolf'), aliasOf('wolf')], [undefined, undefined])
    tell([key('k3', 'direwolf', 'beast:wolf')])
    equal(named('beast:wolf'), 'direwolf')
  } finally {
    page.close()
    seedBeasts()
  }
})
