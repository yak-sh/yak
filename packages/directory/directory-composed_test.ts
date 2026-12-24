// The packaged directory config opens on the local stack without Worker bindings.
import { compose, facet } from '@yaks/cli/host'
import { mint } from '@yaks/graph'
import { equal, test, throws } from '@yaks/testing'
import { resolved } from '@yaks/platform/facets'
import { directoryConfig } from './directory-config.ts'
import { localDirectory, openDirectory } from './directory-local.ts'
import { bare, lends } from '@yaks/platform/lent'
import { PLATFORM_STORE } from '@yaks/platform/names'

let person = mint(), other = mint(), app = mint(), unrelated = mint()
let space: string
let root = await Deno.makeTempDir()
let db = `${root}/directory.db`
let seeded = await compose(
  {
    ...directoryConfig,
    db,
    duties: false,
  },
  ['graph'],
  resolved(facet),
  {
    options: lends(bare(PLATFORM_STORE, {})),
    process: false,
  },
)
try {
  let directory = localDirectory(seeded.graph)
  await directory.stamp({
    entities: [{
      entity: { eid: person },
      person: {},
      email: { address: 'ada@example.test' },
    }],
  })
  space = (await directory.own(person, 'ada')).eid
  await directory.stamp({
    entities: [
      { entity: { eid: other }, space: { slug: 'unrelated' } },
      {
        entity: { eid: app },
        app: { space, slug: 'books', access: 'private' },
      },
      {
        entity: { eid: unrelated },
        app: { space: other, slug: 'hidden', access: 'private' },
      },
    ],
  })
} finally {
  await seeded.close()
}

test('the configured person reaches their own space and app on a reopened directory', async () => {
  try {
    await throws(
      () => openDirectory({ db, person: mint() }),
      'The configured person does not exist in this directory',
    )
    let opened = await openDirectory({ db, person })
    try {
      equal(opened.person, person)
      equal([...await opened.directory.sitting(opened.person)], [[
        space,
        'owner',
      ]])
      equal(
        (await opened.directory.reachable(opened.person)).map((entry) => [
          entry.space.eid,
          entry.app.eid,
          entry.role,
        ]),
        [[space, app, 'owner']],
      )
    } finally {
      await opened.host.close()
    }
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})
