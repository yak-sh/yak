// ElevenLabs' sound effects as a provider a config names (@yaks/model
// `ProviderFacet`): `elevenlabs`, on the key its options give.
import type { Lent, Model } from '@yaks/model'
import { ELEVENLABS } from './elevenlabs.ts'
import { sounds } from './sounds.ts'

/** An ElevenLabs API key, resolved by the host's vault. */
export type Options = { key?: string }

/** Where the provider's models answer. */
export let hosts = (): string[] => [new URL(ELEVENLABS.api).hostname]

/** Whether the configuration supplies a key. */
export let available = (options: Options = {}): boolean => !!options.key

/** The ElevenLabs provider facet. */
export let providers = (
  lent: Lent,
  options: Options = {},
): Record<string, Model> => ({
  [ELEVENLABS.name]: sounds({ ...lent, key: () => options.key }),
})
