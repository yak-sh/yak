// Voices by the languages a person speaks: which speak theirs, those first,
// and the one for someone who picked none. Pure, so a page orders its voices
// with it in the browser as the server does.
import type { Voice } from './mod.ts'

// How near a voice's language is to the language tag `tag`: 0 where they
// are the same or either names no region, 1 where only their regions
// differ, and 2 where their languages do. A voice naming no language is
// English, as every provider's here is first.
let nearness = (voice: Voice, tag: string) => {
  let [lang, region] = (voice.language ?? 'en').toLowerCase().split('-')
  let [want, where] = tag.toLowerCase().split('-')
  if (lang != want) return 2
  return !region || !where || region == where ? 0 : 1
}

/** Whether `voice` speaks the language of `tag`, a BCP 47 tag. */
export let speaksIn = (voice: Voice, tag: string): boolean =>
  nearness(voice, tag) < 2

/**
 * `voices` with those in a person's `languages` first (BCP 47 tags, the one
 * they prefer first), each language's own region before its others, and
 * otherwise in the order given.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { byLanguage } from '@yaks/speech/voices'
 * let voices = [
 *   { id: 'cedar', name: 'Cedar', about: '', language: 'en' },
 *   { id: 'lino', name: 'Lino', about: '', language: 'es-ES' },
 *   { id: 'compas', name: 'Compás', about: '', language: 'es-AR' },
 * ]
 * equal(byLanguage(voices, ['es-AR', 'en']).map((v) => v.id), ['compas', 'lino', 'cedar'])
 * equal(byLanguage(voices, []).map((v) => v.id), ['cedar', 'lino', 'compas'])
 * ```
 */
export let byLanguage = <V extends Voice>(
  voices: V[],
  languages: readonly string[],
): V[] => {
  let rank = (v: Voice) =>
    languages.reduce((best, tag, i) => {
      let n = nearness(v, tag)
      return n < 2 ? Math.min(best, i * 2 + n) : best
    }, languages.length * 2)
  return voices.toSorted((a, b) => rank(a) - rank(b))
}

/** The voice for someone who picked none: `current` where it speaks the
 * first of their `languages`, else the first of `voices` that does, else
 * `current`. */
export let inTheirLanguage = <V extends Voice>(
  voices: V[],
  current: V,
  languages: readonly string[],
): V => {
  let [first] = languages
  if (!first || speaksIn(current, first)) return current
  return byLanguage(voices.filter((v) => speaksIn(v, first)), languages)[0] ??
    current
}
