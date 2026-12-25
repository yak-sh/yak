// Whose a model call on an app's transcript is, read from the transcript's
// creator: what the space's budget and a visitor's share are charged.
import type { Bundle } from '@yaks/graph'
import { grantEid } from '@yaks/platform/app-authority'
import { equal, test } from '@yaks/testing'
import { whoseOf } from '@yaks/platform/app-whose'

// Ada its owner and Bo a stranger, each with the grant the store keeps of
// the level vouched for them, and the transcripts each wrote: from a browser
// nobody signed in at, by the app's own automation, and by the app itself.
let rows: Bundle[] = [
  { entity: { eid: grantEid('vale', 'ada') }, grant: { access: 'owner' } },
  { entity: { eid: grantEid('vale', 'bo') }, grant: { access: 'viewer' } },
  { entity: { eid: 'hers' }, session: {}, created: { by: 'ada' } },
  { entity: { eid: 'his' }, session: {}, created: { by: 'bo' } },
  { entity: { eid: 'tab' }, session: {}, created: { via: 'browser' } },
  { entity: { eid: 'tab2' }, session: {}, created: { via: 'browser' } },
  { entity: { eid: 'scheduled' }, session: {} },
  { entity: { eid: 'own' }, session: {}, created: { by: 'vale' } },
]
let whose = (models: string | undefined, transcript?: string) =>
  whoseOf({
    app: 'vale',
    manifest: () => (models ? { models } : {}),
    graph: {
      get: (eids) => rows.filter((b) => eids.includes(b.entity.eid)),
    },
  }, transcript)

test("a call is a visitor's only where the app opens its models to them", async () => {
  let open = async (transcript?: string) => await whose('open', transcript)
  equal(await open('hers'), { person: 'ada' })
  equal(await open('his'), { visitor: 'bo', person: 'bo' })
  // One browser is one visitor, however many transcripts it starts.
  equal(await open('tab'), { visitor: 'browser' })
  equal(await open('tab2'), { visitor: 'browser' })
  for (let transcript of ['scheduled', 'own', undefined]) {
    equal(await open(transcript), {})
  }
  equal(await whose(undefined, 'his'), { person: 'bo' })
  equal(await whose(undefined, 'tab'), {})
})
