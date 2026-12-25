// What an app's store owes outside itself that nobody waits on, and the worker
// that does it (@yaks/host `workers`): its directory told that it holds a form,
// whose guest writes it took and that an upload is served no more, its space's
// other apps told of a death, and a lapsed call closed at Realtime. The keys and
// the directory are its host's, so the worker asks.
import type { Config, Plug } from '@yaks/host/config'
import type { Bundle, Eid } from '@yaks/graph'
import { asked, type Ended } from '@yaks/workerd/ended'
import type { AppAbout } from './app-letters.ts'

/** The work a host does for the store of the app named. Each may be asked
 * twice. */
export type AppUpkeep = {
  /** the app holds a form */
  formed(app: Eid): Promise<Ended>
  /** a browser nobody is signed in on wrote in the app */
  registered(app: Eid, via: string): Promise<Ended>
  /** tell the space's other apps of these deaths */
  mourned(app: Eid, died: Eid[]): Promise<Ended>
  /** an upload of the app is served no more */
  withdrew(app: Eid): Promise<Ended>
  /** close the session of a lapsed `sfu` row */
  closed(row: Bundle): Promise<Ended>
}

/** What its host runs for it, over the store's door (@yaks/directory/relay):
 * the models, the payments provider, the uploads and the Operators are there. */
export let relayed: string[] = [
  'refund_sale',
  'decision_ask',
  'speech_hear',
  'document_extract',
  'metadata_extract',
]

/** The plugins whose effects it runs, as an app's store composes them. */
export let plugins: Plug[] = [
  { use: '@yaks/forms', words: ['form_held'] },
  '@yaks/rtc',
  { use: '@yaks/identity', words: ['register_writes'] },
  // Declared among an app store's own words, run by @yaks/directory's code.
  {
    use: '@yaks/platform',
    words: ['notify_deaths', 'delete_upload', ...relayed],
  },
]

/** What it has the code of. A store deploys first, so an effect is here, live,
 * before a store leaves it to this worker. */
export let able: Config['workers'] = { upkeep: { plugins } }

/** The worker that does it. */
export let workers: Config['workers'] = {
  upkeep: {
    plugins: plugins.map((plug) =>
      typeof plug == 'string' || !plug.words ? plug : {
        ...plug,
        words: plug.words.filter((word) => !relayed.includes(word)),
      }
    ),
  },
}

/** What each plugin is lent for the app store `of`, whose work goes through
 * `door`. A store that holds no app owes nobody. */
export let lent = (
  door: AppUpkeep,
  { app, preview }: Pick<AppAbout, 'app' | 'preview'>,
): Record<string, object> => {
  let on = (work: (app: Eid) => Promise<Ended>) =>
    app ? asked(() => work(app)) : Promise.resolve()
  // A preview holds its live app's id, and speaks for none of its rows.
  let live = (work: (app: Eid) => Promise<Ended>) =>
    preview ? Promise.resolve() : on(work)
  return {
    '@yaks/forms': { held: () => live((app) => door.formed(app)) },
    '@yaks/rtc': { close: (row: Bundle) => asked(() => door.closed(row)) },
    '@yaks/identity': {
      register: (via: string) => on((app) => door.registered(app, via)),
    },
    '@yaks/platform': {
      mourn: (died: Eid[]) => live((app) => door.mourned(app, died)),
      withdraw: () => live((app) => door.withdrew(app)),
    },
  }
}
