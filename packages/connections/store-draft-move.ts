// The credential draft move (./credential-draft-move.ts) over the store that
// holds the directory: how far it got, whether any is left, and its next pass.
import type { Graph } from '@yaks/graph'
import type { Driver } from '@yaks/sql'
import {
  CREDENTIAL_DRAFT_MOVE,
  type CredentialDraftMove,
  moveCredentialDrafts,
} from './credential-draft-move.ts'
import { vaulted, vaultOf } from './vault.ts'

/** What a store object lends the move of its credential drafts. */
export type StoreDraftMoveHost = {
  /** whether the store is the directory, the one store that keeps drafts */
  directory: () => boolean
  env: () => Parameters<typeof vaultOf>[0]
  graph: () => Graph
  sql: () => Driver
  /** the move's stamp in the store's memory */
  read: () => string | null
  write: (stamp: string) => void
  now: () => number
  /** when the next pass may run */
  soon: () => number
}

/** One store's move of its credential drafts. */
export type StoreDraftMove = {
  /** whether any draft is left to move */
  owed: () => boolean
  /** takes one pass, answering when the next is owed */
  work: () => Promise<number | null>
  /** where the move stands, for a sweep to read; nothing for an app's store */
  standings: () => {
    mark: typeof CREDENTIAL_DRAFT_MOVE
    live: boolean
    moved?: number
    at?: string
    done?: string
  }[]
}

/** The draft move of the store `host` lends. */
export let storeDraftMove = (host: StoreDraftMoveHost): StoreDraftMove => {
  let stamp = (): CredentialDraftMove & { at?: string } =>
    JSON.parse(host.read() ?? '{}')
  let owed = () => host.directory() && vaulted(host.env()) && !stamp().done
  return {
    owed,
    work: async () => {
      if (!owed()) return null
      let moved = await moveCredentialDrafts(
        host.graph(),
        host.sql(),
        vaultOf(host.env()),
        stamp(),
      )
      host.write(
        JSON.stringify({ ...moved, at: new Date(host.now()).toISOString() }),
      )
      return moved.done ? null : host.soon()
    },
    standings: () => {
      if (!host.directory()) return []
      let { moved, at, done } = stamp()
      return [{
        mark: CREDENTIAL_DRAFT_MOVE,
        live: vaulted(host.env()),
        moved,
        at,
        done: done ? at : undefined,
      }]
    },
  }
}
