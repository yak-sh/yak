// The platform admin's reads of every tracker, the platform's and each
// space's (./platform.vocab.json). Each only reads, and only through the
// tracker its host lends for one admin's view (`tracker`): composed in a store
// other people's turns also run over, they refuse whoever is lent none.
import type { Bundle } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { said } from '@yaks/tools'
import { refuse, rejected } from '@yaks/tools/arguments'
import { errors } from './errors.ts'
import { bugsIn, everywhere } from './everywhere.ts'
import type { Reached } from './remote.ts'
import { read } from './routes.ts'

/** What the host lends: the tracker an admin's view reads. */
export type PlatformOptions = { tracker?: () => Reached }

let text = (v: unknown) => typeof v == 'string' ? v.trim() : ''

export let runs = (_host: unknown, options: PlatformOptions = {}): Runs => {
  let reached = () => {
    if (!options.tracker) {
      throw refuse('access', 'only the platform’s admin reads its trackers')
    }
    let { remote, fetch } = options.tracker()
    return { at: { remote }, go: fetch }
  }
  return {
    admin_errors: async (call: Bundle) => {
      let { at, go } = reached(), args = argsOf(call)
      return [said(
        call,
        await errors(text(args.since) || undefined, at, {
          fetch: go,
          resolved: args.resolved === true,
        }),
      )]
    },
    bug_list: async (call: Bundle) => {
      let { at, go } = reached(), args = argsOf(call)
      let query = text(args.query) || '.bug.status=open'
      let { rows, unread } = await everywhere(
        at,
        (scope) => bugsIn(at, scope, query, Number(args.limit ?? 50), go),
        go,
      )
      return [said(
        call,
        JSON.stringify({ rows, ...unread.length ? { unread } : {} }),
      )]
    },
    bug_show: async (call: Bundle) => {
      let { at, go } = reached(), args = argsOf(call)
      let params = new URLSearchParams({
        bug: text(args.bug),
        limit: String(args.limit ?? 5),
      })
      for (let key of ['after', 'scope']) {
        if (text(args[key])) params.set(key, text(args[key]))
      }
      let got = await read(at, 'bugs', params, undefined, go)
      if (!got.ok) throw rejected(got.status, got.error)
      return [said(call, JSON.stringify(got.value))]
    },
  }
}
