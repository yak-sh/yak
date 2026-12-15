/** The semantic and syntax inks that Linen and Clover share. */
import type { Colors } from './theme.ts'

export let inks = (scheme: 'light' | 'dark', text: string, accent?: string) => {
  let day = scheme === 'light'
  let hues: Colors['hues'] = day
    ? ['#4c773e', '#b84a00', '#1f5fbf', '#c4231c', '#b52a6a', '#33493c']
    : ['#a7c080', '#ffa057', '#8cc0ff', '#ff6b5e', '#ff8cc0', '#f1e6d8']
  let [positive, active, info, negative, special] = hues
  accent ??= positive
  return {
    dim: day ? '#c9b19c' : '#785b47',
    fn: day ? info : '#fffbf5',
    text,
    accent,
    hues,
    positive,
    active,
    info,
    negative,
    special,
    heading: text,
    link: accent,
    who: accent,
    number: active,
    caution: active,
    type: active,
    literal: negative,
    keyword: negative,
    string: positive,
    time: info,
    attr: special,
  }
}
