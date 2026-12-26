// What a host lends the channels a space's Operator hears and answers on: its
// directory, chat bots, mailboxes, phones and stores.
import type { Merges } from '@yaks/release/draft-merge'
import type { Ledger } from '@yaks/billing/model-spend'
import type { Bucket } from '@yaks/blob'
import type { ChatHost } from '@yaks/chat/host'
import type { Extractor } from '@yaks/documents/document-index'
import type { Clock } from '@yaks/fp'
import type { Graph } from '@yaks/graph'
import type { TextReceipt } from '@yaks/host'
import type { Glance } from '@yaks/notify/whereabouts'
import type { Directory } from '@yaks/platform/directory-client'
import type { Meta, Space } from '@yaks/platform/directory-types'
import type { Host } from '@yaks/platform/host'
import type { Across } from './operator-handoff-door.ts'
import type { Line } from './operator-line.ts'
import type { Timing } from './operator-measure.ts'
import type { Request } from './operator-receive.ts'
import type { OperatorStore } from './operator-store.ts'

/** What the channels read of a deploy's env. */
export type ChannelsEnv = Host & Timing & {
  BLOBS: Bucket
  CLOCK?: Clock
  OPERATOR_GATHER_MS?: number
  BUILD_START_INTERVAL_MS?: number
}

/** What a host lends the Operator's channels. */
export type ChannelsHost = {
  env: ChannelsEnv
  directory: () => Directory
  /** the directory's store */
  meta: () => Meta
  chat: ChatHost
  ledger: () => Ledger
  /** who a safety report is written to */
  owner: string
  /** what is said before a first message that is a site's address */
  rebuilding: string
  /** why the space has no room for more bytes, '' when it has */
  full: (
    space: Space,
    writes: { key: string; bytes: number }[],
  ) => Promise<string>
  extractor: (
    space: Space,
    body: ArrayBuffer,
    name: string,
    mime?: string,
  ) => Extractor
  /** a picture as the vision model takes it, converted where it must be */
  legible: (
    bytes: Uint8Array<ArrayBuffer>,
  ) => Promise<{ bytes: Uint8Array<ArrayBuffer>; mime: string } | undefined>
  /** where a person is now, as `space`'s Operator sees them */
  seen: (person: string, space: string) => Promise<Glance | undefined>
  /** whether a person's role in an app opens its Operator */
  contentAccess: (
    space: string,
    app: string,
    person: string,
  ) => Promise<boolean>
  /** the space's active mailbox, as `from` where that is chosen */
  operatorFrom: (
    space: string,
    from?: string,
  ) => Promise<{ from: string; connection: string } | undefined>
  /** whether `address` is at an attached domain mail can leave from */
  verified: (address: string) => Promise<boolean>
  operatorAddress: (space: Space) => Promise<string>
  signingIn: (number: string, text: string) => Promise<string>
  lineFor: (space: Space, from: string, via?: string) => Promise<Line>
  answerText: (
    space: Space,
    request: Request,
    text: string,
    options?: {
      sent?: import('@yaks/graph').Bundle
      introduced?: boolean
      whole?: string
    },
  ) => Promise<TextReceipt>
  /** count a text's cost on the space's month, whatever its budget says */
  counted: (space: Space, cost: number) => Promise<unknown>
  /** those of `numbers` that `line` may not text unasked */
  unagreed: (
    g: Pick<Graph, 'get'>,
    line: string,
    numbers: string[],
  ) => Promise<string[]>
  /** point a person's own number where its row says */
  pointed: (g: Graph, connection: string, was?: string) => Promise<unknown>
  /** say an answer on the call it was asked on, else text or keep it */
  voiced: (
    request: Request,
    text: string,
    texted: () => Promise<{ id?: string }>,
  ) => Promise<{ id?: string; sent?: string; via?: string }>
  decisionAnswered: (g: Graph, eid: string) => Promise<void>
  merges: () => Promise<Merges>
  alert: (
    store: OperatorStore,
    eid: string,
    defer: (ms: number) => Promise<void>,
  ) => Promise<void>
  unalert: (
    store: OperatorStore,
    person: string | undefined,
    eid: string,
  ) => Promise<void>
  /** how another space's Operator is reached */
  across: () => Promise<Across>
}
