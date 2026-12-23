// What a hosted tracker's store speaks: its plugins, in order, and the
// `./vocab` facet of each, imported here because a Worker resolves no module
// at run time.
import type { VocabFacet } from '@yaks/host'
import type { Config } from '@yaks/host/config'
import * as kernel from '@yaks/kernel/vocab'
import * as archetype from '@yaks/archetype/vocab'
import * as provenance from '@yaks/provenance/vocab'
import * as tools from '@yaks/tools/vocab'
import * as api from '@yaks/api/vocab'
import * as doc from '@yaks/doc/vocab'
import * as mail from '@yaks/mail/vocab'
import * as wake from '@yaks/wake/vocab'
import * as effects from '@yaks/effects/vocab'
import * as tracker from '../vocab.ts'
import * as timing from '@yaks/timing/vocab'

export let config: Config = {
  plugins: [
    '@yaks/kernel',
    '@yaks/archetype',
    '@yaks/provenance',
    '@yaks/tools',
    '@yaks/api',
    '@yaks/doc',
    '@yaks/mail',
    '@yaks/wake',
    '@yaks/effects',
    '@yaks/tracker',
    '@yaks/timing',
  ],
}

export let facets: Record<string, VocabFacet> = {
  '@yaks/kernel': kernel,
  '@yaks/archetype': archetype,
  '@yaks/provenance': provenance,
  '@yaks/tools': tools,
  '@yaks/api': api,
  '@yaks/doc': doc,
  '@yaks/mail': mail,
  '@yaks/wake': wake,
  '@yaks/effects': effects,
  '@yaks/tracker': tracker,
  '@yaks/timing': timing,
}
