// The public directory's serving copy (index.ts `PublicDirectory`), one
// object beside the directory that holds what it last published.
import { Durable, type State } from '@yaks/durable-object/object'
import { driver } from '@yaks/durable-object/sql'
import { single } from '@yaks/sqlite/beside'
import { caught } from '@yaks/workerd/defects'
import type { Env } from './env.ts'
import {
  ServingCopy,
  type ServingCopyState,
  ServingCopyUnavailable,
  type Standing,
} from '@yaks/platform/serving-copy'
import {
  type RegionalLease,
  RegionalServingCopy,
} from '@yaks/platform/regional-serving-copy'
import { regionalStorage } from '@yaks/platform/regional-route-storage'

// What a cold or fenced copy answers a read: nothing, for the directory to.
let unavailable = <T>(read: () => T): T | null => {
  try {
    return read()
  } catch (e) {
    if (e instanceof ServingCopyUnavailable) return null
    throw e
  }
}

// Independent of yak/platform: only a missed directory deadline reads here.
// An object that holds no graph: each RPC method is an entry of its own, over
// the copy in its memory, whose ceiling is its one row of SQL.
export class PublicDirectoryStore extends Durable {
  #made?: ServingCopy
  #regional?: RegionalServingCopy
  constructor(ctx: State, private readonly env: Pick<Env, 'CLOCK'>) {
    super(ctx, {
      report: (e, entry) => caught(e, { request: `public directory ${entry}` }),
    })
  }
  // The copy, made at the first entry that reaches it: its ceiling read, its
  // table made once an instance.
  get #copy(): ServingCopy {
    return this.#made ??= this.#open()
  }
  #open() {
    // The one row the copy keeps: its ceiling.
    let row = single(driver(this.ctx.storage), 'copy')
    return new ServingCopy({
      clock: this.env.CLOCK,
      persistence: {
        read: () => {
          row.raise()
          let body = row.read()
          if (body == null) return undefined
          // A row saved before the ceiling holds the last fence granted.
          let saved = JSON.parse(body) as
            | ServingCopyState
            | { revision: number }
          return 'ceiling' in saved ? saved : { ceiling: saved.revision }
        },
        write: (state) => row.write(JSON.stringify(state)),
      },
    })
  }
  // An entry named `entry`, over the copy.
  #at<T>(entry: string, work: (copy: ServingCopy) => T): Promise<T> {
    return this.enter(entry, () => work(this.#copy))
  }
  valid(revision: number) {
    return this.#at('valid', (c) => c.valid(revision))
  }
  current(revision: number) {
    return this.#at('current', (c) => c.current(revision))
  }
  publish(revision: number, key: string, body: string) {
    return this.#at('publish', (c) => c.publish(revision, key, body))
  }
  publishes(answers: [number, string, string][]) {
    return this.#at('publishes', (c) => c.publishes(answers))
  }
  read(key: string) {
    return this.#at('read', (c) => unavailable(() => c.read(key)))
  }
  begin(committed?: number, standing?: Standing) {
    return this.#at('begin', (c) => c.begin(committed, standing))
  }
  revision() {
    return this.#at('revision', (c) => c.revision)
  }
  finish(revision: number) {
    return this.#at('finish', (c) => c.finish(revision))
  }
  settle(revision: number, committed: number) {
    return this.#at('settle', (c) => c.settle(revision, committed))
  }
  put(revision: number, key: string, body: string) {
    return this.#at('put', (c) => c.put(revision, key, body))
  }
  kept(key: string) {
    return this.#at('kept', (c) => c.kept(key))
  }
  get(key: string) {
    return this.#at('get', (c) => unavailable(() => c.get(key)))
  }

  get #routes(): RegionalServingCopy {
    return this.#regional ??= new RegionalServingCopy({
      persistence: regionalStorage({
        query: driver(this.ctx.storage).query,
        tx: (work) => this.ctx.storage.transactionSync(work),
      }),
      clock: this.env.CLOCK,
    })
  }
  regionalRead(key: string) {
    return this.enter(
      'regionalRead',
      () => unavailable(() => this.#routes.read(key)),
    )
  }
  regionalPublish(lease: RegionalLease, key: string, body: string) {
    return this.enter(
      'regionalPublish',
      () => this.#routes.publish(lease, key, body),
    )
  }
  regionalInvalidate(epoch: number) {
    return this.enter(
      'regionalInvalidate',
      () => this.#routes.invalidate(epoch),
    )
  }
}
