import type { RegionalAnswer } from './regional-door.ts'
// The public directory's serving copy (index.ts `PublicDirectory`), one
// object beside the directory that holds what it last published.
import { Durable, type State } from './object.ts'
import { driver } from './sql.ts'
import { single } from '@yaks/sqlite/beside'
import type { Spec } from './object.ts'
import type { Clock } from '@yaks/fp'
import {
  ServingCopy,
  type ServingCopyState,
  ServingCopyUnavailable,
  type Standing,
} from './serving-copy.ts'
import {
  type RegionalLease,
  RegionalServingCopy,
} from './regional-serving-copy.ts'
import { regionalStorage } from './regional-route-storage.ts'

// How long a directory entry may stay open before it is named in the logs.
let OPEN = 5000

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
export type PublicDirectoryOptions = { clock?: Clock; report?: Spec['report'] }

export class PublicDirectoryStore extends Durable {
  #made?: ServingCopy
  #regional?: RegionalServingCopy
  constructor(
    ctx: State,
    private readonly options: PublicDirectoryOptions = {},
  ) {
    super(ctx, { report: options.report ?? (() => {}) })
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
      clock: this.options.clock,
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
    // An entry still open after OPEN ms is named while it waits, since the
    // Workers Logs line for a stalled call carries no method (T-11101).
    let open = setTimeout(
      () => console.info('public directory entry open', { entry, after: OPEN }),
      OPEN,
    )
    return this.enter(entry, () => work(this.#copy)).finally(() =>
      clearTimeout(open)
    )
  }
  valid(revision: number): Promise<boolean> {
    return this.#at('valid', (c) => c.valid(revision))
  }
  current(revision: number): Promise<boolean> {
    return this.#at('current', (c) => c.current(revision))
  }
  publish(revision: number, key: string, body: string): Promise<boolean> {
    return this.#at('publish', (c) => c.publish(revision, key, body))
  }
  publishes(answers: [number, string, string][]): Promise<boolean[]> {
    return this.#at('publishes', (c) => c.publishes(answers))
  }
  read(key: string): Promise<{ revision: number; body: string } | null> {
    return this.#at('read', (c) => unavailable(() => c.read(key)))
  }
  begin(committed?: number, standing?: Standing): Promise<number> {
    return this.#at('begin', (c) => c.begin(committed, standing))
  }
  revision(): Promise<number> {
    return this.#at('revision', (c) => c.revision)
  }
  finish(revision: number): Promise<boolean> {
    return this.#at('finish', (c) => c.finish(revision))
  }
  settle(revision: number, committed: number): Promise<boolean> {
    return this.#at('settle', (c) => c.settle(revision, committed))
  }
  put(revision: number, key: string, body: string): Promise<boolean> {
    return this.#at('put', (c) => c.put(revision, key, body))
  }
  kept(key: string): Promise<{ revision: number; body: string } | null> {
    return this.#at('kept', (c) => c.kept(key))
  }
  get(key: string): Promise<string | null> {
    return this.#at('get', (c) => unavailable(() => c.get(key)))
  }

  get #routes(): RegionalServingCopy {
    return this.#regional ??= new RegionalServingCopy({
      persistence: regionalStorage({
        query: driver(this.ctx.storage).query,
        tx: (work) => this.ctx.storage.transactionSync(work),
      }),
      clock: this.options.clock,
    })
  }
  regionalRead(key: string): Promise<RegionalAnswer | null> {
    return this.enter(
      'regionalRead',
      () => unavailable(() => this.#routes.read(key)),
    )
  }
  regionalPublish(
    lease: RegionalLease,
    key: string,
    body: string,
  ): Promise<boolean> {
    return this.enter(
      'regionalPublish',
      () => this.#routes.publish(lease, key, body),
    )
  }
  regionalInvalidate(epoch: number): Promise<void> {
    return this.enter(
      'regionalInvalidate',
      () => this.#routes.invalidate(epoch),
    )
  }
}
