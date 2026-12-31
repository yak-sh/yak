import { type Clock, locks, system } from '@yaks/fp'
import type { Credential, SignInState } from './site.ts'

export type Mode = 'agent' | 'signing-in' | 'challenge' | 'person' | 'closed'
export type Status = { mode: Mode; yours: boolean }

export type Pointer =
  | { kind: 'move' | 'down' | 'up'; x: number; y: number }
  | { kind: 'wheel'; x: number; y: number; dx: number; dy: number }

export type Input =
  | Pointer
  | { kind: 'text'; text: string }
  | { kind: 'key'; key: string }

export type Action =
  | { kind: 'observe' }
  | { kind: 'navigate'; path: string }
  | { kind: 'click' | 'hover'; target: number }
  | { kind: 'type'; target: number; text: string }
  | { kind: 'key'; key: string }
  | { kind: 'wheel'; dx: number; dy: number }
  | { kind: 'tab'; tab?: number }
  | { kind: 'closeTab' }
  | { kind: 'extension'; path?: string }
  | { kind: 'dialog'; accept: boolean }
  | { kind: 'wait'; target: number }
  /** The file a link targets, or with none the page itself as a PDF. */
  | { kind: 'download'; target?: number }

/** A file a page offered, its bytes in base64. */
export type Download = { name: string; type: string; base64: string }

export type Observation = {
  text: string
  targets: { id: number; text: string }[]
  tabs: { id: number; active: boolean }[]
  dialog: boolean
  image?: string
  file?: Download
  /** The address the site sent the person back to, which the browser did not
   * open (Site `returns`): an OAuth sign-in's callback with its code. */
  returned?: string
}

export type BrowserNext = 'connection' | 'verify' | 'status' | 'restart'

export type SignIn =
  | 'signed-in'
  | 'challenge'
  | 'failed'
  /** `refused` where the website said the credential itself is wrong */
  | { failed: string; next?: BrowserNext; refused?: true }
export type Frame = { jpeg: Uint8Array; width: number; height: number }

export type Driver = {
  readonly waitingForSignIn?: boolean
  act(action: Action): Promise<Observation>
  signIn(find: () => Promise<Credential | undefined>): Promise<SignIn>
  /** Type an emailed or texted code into the waiting verification step. */
  verify(code: string): Promise<SignIn>
  restore(state: SignInState): Promise<boolean>
  clean(): Promise<SignInState | undefined>
  input(input: Input): Promise<void>
  watch(frame: (frame: Frame) => void): Promise<() => Promise<void>>
  /** Check the session and return true if it was replaced. */
  maintain?(heartbeat?: boolean, failed?: unknown): Promise<boolean>
  close(): Promise<void>
}

export type Viewer = {
  status(status: Status): void
  frame(frame: Frame): void
}

export type Run = {
  get mode(): Mode
  act(action: Action): Promise<Observation>
  signIn(): Promise<Mode>
  verify(code: string): Promise<Mode>
  restore(state: SignInState): Promise<boolean>
  join(id: string, viewer: Viewer): Promise<boolean>
  leave(id: string): Promise<void>
  take(id: string): Promise<boolean>
  handBack(id: string): Promise<boolean>
  input(id: string, input: Input): Promise<boolean>
  maintain(): Promise<void>
  close(): Promise<void>
}

export class BrowserActionError extends Error {
  constructor(message: string, public next?: BrowserNext) {
    super(message)
  }
}

export class BrowserPaused extends BrowserActionError {
  constructor(mode: Exclude<Mode, 'agent'> | 'private-page' = 'private-page') {
    super(
      {
        'signing-in':
          'Signing in. The vault sign-in is in progress. Wait and check browser_act with action status.',
        challenge:
          'Waiting for verification. Ask the person to take over in the Operator, complete the verification step and hand the browser back. Check status before continuing.',
        person:
          'Under human control. Wait for the person to hand the browser back in the Operator. Check status before continuing.',
        closed: 'Browser closed. Start a new browser if you still need one.',
        'private-page':
          'Private page. The current page is outside the pilot’s readable pages. Ask the person to take over in the Operator and return to a supported page, or close the run.',
      }[mode],
      mode == 'challenge'
        ? 'verify'
        : mode == 'closed'
        ? 'restart'
        : mode == 'person' || mode == 'signing-in'
        ? 'status'
        : undefined,
    )
  }
}

/** One input lane per run. Ownership is checked in the lane immediately
 * before an input goes to the driver. Each viewer may have one pending input. */
export let browserRun = (
  driver: Driver,
  {
    credential,
    tried,
    remember,
    report,
    time = system,
    reconnect = 20_000,
    resumed = false,
    interrupted = () => false,
  }: {
    credential: () => Promise<Credential | undefined>
    remember?: (state: SignInState) => Promise<void>
    report: (stage: string, error?: unknown) => void
    time?: Clock
    reconnect?: number
    resumed?: boolean
    /** hears whether the website took the saved credential, or why not */
    tried?: (took: boolean, reason?: string) => Promise<void>
    interrupted?: (error: unknown) => boolean
  },
): Run => {
  let lane = locks()
  let run = <T>(work: () => Promise<T>) => lane('browser', work)
  let viewers = new Map<string, Viewer>()
  let pending = new Set<string>()
  let mode: Mode = driver.waitingForSignIn ? 'challenge' : 'agent'
  let owner: string | undefined
  let privateControl = false
  let needsObservation = resumed
  let stop: (() => Promise<void>) | undefined
  let cancel = () => {}
  let needed = () =>
    mode == 'agent' ? viewers.size > 0 : mode == 'person' &&
      !!owner && viewers.has(owner)

  let sync = async () => {
    if (!needed() && stop) {
      let end = stop
      stop = undefined
      await end()
    }
    if (needed() && !stop) {
      stop = await driver.watch((frame) => {
        if (mode == 'agent') {
          for (let view of viewers.values()) view.frame(frame)
        } else if (mode == 'person' && owner) {
          viewers.get(owner)?.frame(frame)
        }
      })
    }
  }
  let change = async (next: Mode, controlling?: string) => {
    mode = next
    owner = controlling
    for (let [id, view] of viewers) view.status({ mode, yours: owner == id })
    await sync()
  }
  let close = async () => {
    if (mode == 'closed') return
    cancel()
    try {
      await change('closed')
    } finally {
      viewers.clear()
      await driver.close()
    }
  }
  let recover = async (heartbeat = false, failed?: unknown) => {
    if (!await driver.maintain?.(heartbeat, failed)) return false
    needsObservation = true
    if (
      privateControl || mode == 'challenge' || mode == 'signing-in' ||
      driver.waitingForSignIn
    ) {
      privateControl = false
      await change(
        mode != 'signing-in' && driver.waitingForSignIn ? 'challenge' : 'agent',
      )
    }
    return true
  }
  let reconnected = () =>
    new BrowserActionError(
      'The browser reconnected. Observe the page before repeating an action.',
    )
  let failedClose = () =>
    close().catch((error) => {
      if (interrupted(error)) throw error
      report('closing the browser', error)
    })
  let guarded = async <T>(
    stage: string,
    work: () => Promise<T>,
    replay = false,
    onFailure?: BrowserActionError,
  ): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      if (error instanceof BrowserActionError || interrupted(error)) throw error
      let recovered = await recover(false, error).catch((error) => {
        if (interrupted(error)) throw error
        if (!(error instanceof BrowserActionError)) {
          report('reconnecting the browser', error)
        }
        return false
      })
      if (recovered) {
        if (replay) return await guarded(stage, work, false, onFailure)
        if (!onFailure) throw reconnected()
      }
      report(stage, error)
      await failedClose()
      throw onFailure ?? new BrowserActionError(
        'The browser closed after an operation failed. Start a new browser if you still need one.',
        'restart',
      )
    }
  }
  let ready = () => {
    if (mode != 'agent') throw new BrowserPaused(mode)
  }
  let clean = async () => {
    let cookies = await driver.clean()
    if (!cookies) return false
    await remember?.(cookies)
    privateControl = false
    return true
  }
  let signInFailed = new BrowserActionError(
    'The browser could not finish signing in. Open a new browser to sign in again.',
    'restart',
  )
  let detached = () => {
    cancel()
    cancel = time.after(reconnect, () => {
      void run(async () => {
        if (mode == 'person' && !owner) await close()
      }).catch((error) => report('closing a disconnected browser', error))
    })
  }

  return {
    get mode() {
      return mode
    },
    act: (action) =>
      run(async () => {
        let read = action.kind == 'observe'
        return await guarded(
          'acting on the browser',
          async () => {
            await recover()
            ready()
            if (needsObservation && !read) throw reconnected()
            let observed = await driver.act(action)
            needsObservation = false
            return observed
          },
          read,
        )
      }),
    signIn: () =>
      run(async () => {
        ready()
        return await guarded(
          'signing in',
          async () => {
            await change('signing-in')
            let result = await driver.signIn(credential)
            if (result == 'signed-in') await tried?.(true)
            if (typeof result == 'object' && result.refused) {
              await tried?.(false, result.failed)
            }
            if (typeof result == 'object') {
              await failedClose()
              throw new BrowserActionError(result.failed, result.next)
            }
            if (result == 'signed-in' && await clean()) await change('agent')
            else if (result == 'challenge') await change('challenge')
            else await close()
            return mode
          },
          true,
          signInFailed,
        )
      }),
    verify: (code) =>
      run(async () => {
        if (mode != 'challenge') {
          throw new BrowserActionError(
            'No verification step is waiting. Check status before sending a code.',
            'status',
          )
        }
        return await guarded(
          'verifying the sign-in',
          async () => {
            await change('signing-in')
            let result = await driver.verify(code)
            if (result == 'signed-in') await tried?.(true)
            if (typeof result == 'object') {
              await change('challenge')
              throw new BrowserActionError(result.failed, result.next)
            }
            if (result == 'signed-in' && await clean()) await change('agent')
            else if (result == 'challenge') await change('challenge')
            else await close()
            return mode
          },
          false,
          signInFailed,
        )
      }),
    restore: (cookies) =>
      run(async () => {
        ready()
        return await guarded(
          'restoring sign-in',
          async () => {
            await change('signing-in')
            let signedIn = await driver.restore(cookies)
            await change('agent')
            return signedIn
          },
          true,
          signInFailed,
        )
      }),
    join: (id, view) =>
      run(async () => {
        if (mode == 'closed') return false
        viewers.set(id, view)
        view.status({ mode, yours: owner == id })
        await guarded('starting the viewer', sync)
        return true
      }),
    leave: (id) =>
      run(async () => {
        viewers.delete(id)
        if (owner == id) {
          owner = undefined
          detached()
        }
        await guarded('stopping the viewer', sync)
      }),
    take: (id) =>
      run(async () => {
        if (owner || !viewers.has(id)) return false
        if (mode != 'agent' && mode != 'challenge' && mode != 'person') {
          return false
        }
        privateControl ||= mode == 'challenge'
        cancel()
        await guarded(
          'transferring browser control',
          () => change('person', id),
        )
        return true
      }),
    handBack: (id) =>
      run(async () => {
        if (mode != 'person' || owner != id) return false
        return await guarded('returning browser control', async () => {
          if (privateControl) {
            await change('signing-in')
            if (!await clean()) {
              await change('person', id)
              return false
            }
          }
          await change('agent')
          return true
        })
      }),
    input: async (id, input) => {
      if (pending.has(id) || owner != id || mode != 'person') return false
      pending.add(id)
      try {
        return await run(async () => {
          if (owner != id || mode != 'person') return false
          await guarded('sending browser input', () => driver.input(input))
          return true
        })
      } finally {
        pending.delete(id)
      }
    },
    maintain: () =>
      run(async () => {
        if (mode != 'closed') {
          await guarded('maintaining the browser', async () => {
            await recover(true)
          })
        }
      }),
    close: () => run(close),
  }
}
