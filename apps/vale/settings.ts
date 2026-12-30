// What a player sets on the menu: `steering`, `loudness` and `graphics`. A
// person signed in wears them on their own entity in the store, so they follow
// them to every device. Anyone else's are the same components on one page-only
// row (`local{}`), which the client's vault keeps in this browser.
//
// The rows are the only copy: the menu writes them, and the sound, the hands
// and the renderer read them here.
import type { Client, Watch } from '@yaks/client'
import { derivedEid } from '@yaks/graph/identity'
import { comp } from './bundle.ts'
import type { Me } from './net.ts'
import { stored } from './stored.ts'

export type Kept = {
  steering: { swapped: boolean; strafe: boolean; hide_cursor: boolean }
  loudness: {
    muted: boolean
    music_muted: boolean
    music: number
    effects: number
    voice: number
  }
  /** `voxel` is absent until the player picks one; `look` is 'willow' for
   * Willow Row (willow-row.ts), and anything else the look everyone has */
  graphics: { frames: number; voxel?: number; look?: string }
}
type Kind = keyof Kept

let UNSET: Kept = {
  steering: { swapped: false, strafe: false, hide_cursor: true },
  loudness: {
    muted: false,
    music_muted: false,
    music: 0.6,
    effects: 1,
    voice: 1,
  },
  graphics: { frames: 60 },
}
let KINDS = Object.keys(UNSET) as Kind[]

let rowOf = (eid: string) =>
  `.entity.eid=${JSON.stringify(eid)}` +
  KINDS.map((kind) => `&?${kind}`).join('')

/** The row a browser's own settings are on. */
export let BROWSER = derivedEid('mossvale|settings')

// The settings a browser kept in localStorage before they were rows. They are
// read into the browser's row once, and never written again.
let flag = (key: string) => {
  let was = stored.get(key)
  return was == null ? undefined : was == '1'
}
let level = (name: string) => {
  let was = stored.get(`mossvale.${name}.level`)
  let n = Number(was)
  return was == null || !Number.isFinite(n)
    ? undefined
    : Math.max(0, Math.min(1, n))
}
let before = () => {
  let old = {
    steering: {
      swapped: flag('mossvale.drag.swap'),
      strafe: flag('mossvale.keys.strafe'),
      hide_cursor: flag('mossvale.drag.hideCursor'),
    },
    loudness: {
      muted: flag('mossvale.quiet'),
      music_muted: flag('mossvale.music.muted'),
      music: level('music'),
      effects: level('effects'),
      voice: level('voice'),
    },
    graphics: {
      frames: stored.get('mossvale.frames') == '30' ? 30 : undefined,
    },
  }
  return Object.fromEntries(
    Object.entries(old).flatMap(([kind, props]) => {
      let set = Object.entries(props).filter(([, v]) => v !== undefined)
      return set.length ? [[kind, Object.fromEntries(set)]] : []
    }),
  )
}

export type Preferences = ReturnType<typeof preferences>

export let preferences = (
  c: Client,
  report: (error: unknown) => void = (e) =>
    console.warn('mossvale settings:', e),
) => {
  let person: string | null = null
  let heard: Watch | null = null
  let held = (eid: string, kind: Kind) => {
    let row = c.peek(eid)
    return row?.[kind] ? comp(row, kind) : null
  }
  let get = <K extends Kind>(kind: K): Kept[K] => ({
    ...UNSET[kind],
    ...person && held(person, kind) || held(BROWSER, kind),
  })
  /** Whether what was set has been kept, by the store or by this browser. */
  let write = async (
    eid: string,
    comps: Partial<Record<Kind, object>>,
  ): Promise<boolean> => {
    try {
      await c.mutate([{
        entity: { eid },
        ...eid == BROWSER ? { local: {} } : {},
        ...comps,
      }])
      return true
    } catch (error) {
      report(error)
      return false
    }
  }
  return {
    get,
    set: <K extends Kind>(kind: K, patch: Partial<Kept[K]>) =>
      write(person ?? BROWSER, { [kind]: patch }),
    /** Read what this player set. A person with nothing of a kind yet takes
     * what they set in this browser before they signed in. */
    open: async (me: Pick<Me, 'person' | 'writes'>): Promise<void> => {
      // A browser that refuses storage still plays, on settings for the visit.
      await c.ready.catch(report)
      if (!c.peek(BROWSER)) {
        let old = before()
        if (Object.keys(old).length) await write(BROWSER, old)
      }
      let theirs = me.person && me.writes ? me.person : null
      // Heard from this page's own graph, where a change shows at once.
      let hear = (eid: string) => heard = c.watch(rowOf(eid), { remote: false })
      if (!theirs) return void hear(BROWSER)
      let rows = c.watch(rowOf(theirs))
      await new Promise<void>((done) => {
        let off = () => {}
        let look = () => {
          if (!rows.ready && !rows.refused) return
          off()
          done()
        }
        off = rows.subscribe(look)
        look()
      })
      // Unread settings are never written over: this visit's stay in the
      // browser.
      if (rows.refused) {
        report(rows.refused)
        rows.close()
        return void hear(BROWSER)
      }
      person = theirs
      hear(theirs)
      let carried = Object.fromEntries(
        KINDS.flatMap((kind) => {
          let mine = held(BROWSER, kind)
          return mine && !held(theirs, kind) ? [[kind, mine]] : []
        }),
      )
      if (Object.keys(carried).length) void write(theirs, carried)
    },
    /** Hear the settings now, and whenever they change here or on another
     * device. */
    follow: (hear: () => void): () => void => {
      hear()
      return heard?.subscribe(hear) ?? (() => {})
    },
  }
}
