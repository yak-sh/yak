// Membership vocabulary for a directory that grants levels on a space and
// named roles on its apps. Published directories already use these identities
// in archetypes; the ordinary app-store vocabulary keeps its own identities.
import type { VocabDoc } from '@yaks/vocab'
import { memberDoc } from './comp.ts'
import document from './directory-words.json' with { type: 'json' }

let hosted = document.$defs
let base = memberDoc.$defs!
let reference = (
  word: 'member' | 'grant',
  name: string,
  identity: { $id: string },
) => ({ ...base[word].properties![name], ...identity })

/** The roster, grants and invitation words for a directory. The host puts
 * these words in its existing directory vocabulary namespace. */
export let directoryMembership: NonNullable<VocabDoc['$defs']> = {
  ...hosted,
  member: {
    ...base.member,
    ...hosted.member,
    properties: {
      ...hosted.member.properties,
      space: reference('member', 'space', hosted.member.properties.space),
      person: reference('member', 'person', hosted.member.properties.person),
    },
  },
  grant: {
    ...base.grant,
    ...hosted.grant,
    properties: {
      ...hosted.grant.properties,
      app: reference('grant', 'app', hosted.grant.properties.app),
      person: {
        ...reference('grant', 'person', hosted.grant.properties.person),
        description: 'the person holding the role',
      },
    },
  },
}
