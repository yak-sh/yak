// Every entity of an app store written before its privacy was kept, or
// reckoned under declarations a deploy has since changed, given the privacy
// it makes (@yaks/member privacy.ts), by the store mover. An entity written
// since is the rule's. Until none is left, the store is read by the
// declarations themselves, never by a privacy it lacks: the store finds that
// out for itself (@yaks/member personal.ts `stored`), so nothing here says the
// pass is done. Each set of declarations is named by its hash, so a deploy
// that changes them owes the pass again.
import { type Built, line as ql, sub } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { declarationsOf, type Personal, privacy } from './mod.ts'
import { type Config, given, used } from '@yaks/host/config'
import type { Vocab } from '@yaks/vocab'

/** One pass as the store mover runs it: the stale entities it finds, and the
 * patch that gives one its privacy. */
export type PrivacyRule = {
  mark: `yak/store/${string}`
  stores: 'app'
  live: 'apps'
  find: Built
  move: (row: Bundle, read?: (line: Built) => Bundle[]) => Bundle[]
}

/** The mark every privacy pass is named under, before its hash. */
export const PRIVACY_MARK = 'yak/store/privacy/2'

/** The passes for this vocabulary's declarations, as the store's `config`
 * configures @yaks/member, grouped into bounded reads
 * that seek each source index. They run
 * in every app store: copies of the production stores proved that each
 * reader sees by the privacy the pass writes what the declarations showed
 * them (T-156154). */
export let privacyRules = (vocab: Vocab, config: Config): PrivacyRule[] => {
  let member = config.plugins?.find((p) => used(p) == '@yaks/member')
  let options = (member ? given(member) : {}) as {
    personal?: Personal
    through?: Personal
  }
  let p = privacy(
    declarationsOf(vocab, options.personal, options.through),
  )
  // Read synchronously, as the mover does.
  let sync = (v: Bundle[] | Promise<Bundle[]>) => {
    if (v instanceof Promise) throw new Error('a store moves synchronously')
    return v
  }
  return p.stale.map((line, i) => ({
    mark: `${PRIVACY_MARK}/${p.hash}/${i}` as const,
    stores: 'app',
    live: 'apps',
    find: ql`${sub(line)}&*`,
    move: (row, read) => {
      if (!read) throw new Error('privacy reckoning reads its sources')
      return sync(p.reckon(
        (eids) =>
          eids.flatMap((eid) =>
            eid == row.entity.eid ? [row] : read(ql`.entity.eid=${eid}&*`)
          ),
        [row.entity.eid],
      ))
    },
  }))
}
