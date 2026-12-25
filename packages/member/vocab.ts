// The component definitions and nothing else, exported as
// `@yaks/member/vocab`. It imports no storage, no SQL and no runtime code, so a
// browser tab that loads this vocabulary loads nothing else with it.

import type { VocabDoc } from '@yaks/vocab'
import { memberDoc } from './comp.ts'
import rolesJson from './app-roles.vocab.json' with { type: 'json' }
import spaceJson from './space.vocab.json' with { type: 'json' }
import manifest from './package.json' with { type: 'json' }

export { memberDoc }

/** What this package is: its manifest's description, the one place it is
 * written, which a host stamps on each document here. */
export let description: string = manifest.description

/** Every vocabulary document this plugin contributes. */
export let docs: VocabDoc[] = [memberDoc]

/** The tools that work across a person's spaces and on one app's roles
 * (./tools.ts), taken by name: they need the reach a host lends. */
export let named: VocabDoc[] = [
  spaceJson as VocabDoc,
  rolesJson as VocabDoc,
]

export { memberKeywords } from './keywords.ts'
import { memberKeywords } from './keywords.ts'
export let keywords = [memberKeywords]
