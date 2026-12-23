// The app role tools' declarations, plugin `yak/app-roles`'s.
import type { VocabDoc } from '@yaks/vocab'
import rolesJson from './vocab/app-roles.vocab.json' with { type: 'json' }

export let docs: VocabDoc[] = [rolesJson as VocabDoc]
