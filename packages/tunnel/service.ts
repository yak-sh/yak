import { command as processCommand } from '@yaks/process/command'
// The machine's end of a tunnel, as a duty: the module a machine's `yak`
// imports at `@yaks/tunnel/service` to keep its tunnel up for as long as the
// process that holds the role is (M-39540: one process at a time runs a
// service).
//
// The connector runs `cloudflared` with the tunnel's token and nothing else:
// the tunnel is configured from the account (./cloudflare.ts), so the machine
// needs no config file, no open port and no public address. The token rides
// in the connector's environment (`TUNNEL_TOKEN`), never its arguments, so no
// process listing shows it. A connector that exits is started again after a
// pause that grows while it keeps failing; the role ending stops it.
//
// The token is a secret the config names (`{"secret": "TUNNEL_TOKEN"}`), read
// from the vault by whoever composed the host. A config with no token has
// no connector to run: a machine whose tunnel something else already runs
// leaves it out.
//
// Beside it, a machine linked to a space keeps a nightly copy of the space's
// export (./vault_export.ts).

import { sleep } from '@yaks/fp'
import {
  type Hosting,
  type Options as Platform,
  platformReady,
} from './effects.ts'
import {
  type Hosting as Keeping,
  nightly,
  type Options as Copying,
} from './vault_export.ts'

/** What a config file can set for this plugin. */
export type Options = Platform & Copying & {
  /** the tunnel's token; with none, there is nothing to run */
  token?: string
  /** the `cloudflared` to run (default: the one on PATH) */
  cloudflared?: string
  /** the first pause, in ms, before a failed connector is started again */
  pause?: number
  /** how the connector is started; a test passes its own */
  spawn?: Spawn
}

/** A started connector: when it ends, and how to end it. */
export type Running = {
  status: Promise<{ code: number }>
  kill: () => void
  logs?: ReadableStream<Uint8Array>
}

/** Start `cmd` with `args` and `env` added to the environment. */
export type Spawn = (
  cmd: string,
  args: string[],
  env: Record<string, string>,
) => Running

/** What the connector is started with: run the account-configured tunnel,
 * saying only warnings and failures. */
export let ARGS = ['tunnel', '--no-autoupdate', '--loglevel', 'warn', 'run']

/** The most the pause before a restart grows to. */
export let MOST = 60_000

/** `cloudflared` as a child of this process, its warnings on our stderr. */
export let spawned: Spawn = (cmd, args, env) => {
  let child = processCommand(cmd, {
    args,
    env,
    stdin: 'null',
    stdout: 'null',
    stderr: args.includes('json') ? 'piped' : 'inherit',
  }).spawn()
  return {
    status: child.status,
    ...args.includes('json') ? { logs: child.stderr } : {},
    kill: () => {
      try {
        child.kill('SIGTERM')
      } catch {
        // already gone
      }
    },
  }
}

let monitor = async (
  stream: ReadableStream<Uint8Array>,
  ready: (tunnel: string) => Promise<void>,
) => {
  let tunnel = '', tail = ''
  let decoder = new TextDecoder()
  for await (let bytes of stream) {
    let lines = (tail + decoder.decode(bytes, { stream: true })).split('\n')
    tail = lines.pop() ?? ''
    for (let line of lines) {
      let event: { message?: string; tunnelID?: string; level?: string }
      try {
        event = JSON.parse(line)
      } catch {
        // What it says before it logs, such as a flag it does not know.
        if (line.trim()) console.error(line)
        continue
      }
      if (event.tunnelID) tunnel = event.tunnelID
      if (event.level == 'warn' || event.level == 'error') {
        console.error(event.message)
      }
      if (tunnel && event.message == 'Registered tunnel connection') {
        await ready(tunnel)
      }
    }
  }
}

// The connector, kept up until the signal aborts.
let connector = async (
  options: Options,
  signal: AbortSignal,
  ready?: (tunnel: string) => Promise<void>,
) => {
  let { token, cloudflared = 'cloudflared', spawn = spawned, pause = 1_000 } =
    options
  if (!token) return
  let wait = pause
  while (!signal.aborted) {
    let started = Date.now()
    let args = ready
      ? [
        'tunnel',
        '--no-autoupdate',
        '--loglevel',
        'info',
        '--output',
        'json',
        'run',
      ]
      : ARGS
    let run = spawn(cloudflared, args, { TUNNEL_TOKEN: token })
    let stop = () => run.kill()
    signal.addEventListener('abort', stop, { once: true })
    let logs = ready && run.logs && monitor(run.logs, ready)
    let [{ code }] = await Promise.all([run.status, logs])
    signal.removeEventListener('abort', stop)
    if (signal.aborted) return
    console.error(`cloudflared exited ${code}; starting it again`)
    // A connector that stayed up a while failed for a new reason: start the
    // pause over rather than make it wait out an old backoff.
    if (Date.now() - started > MOST) wait = pause
    await sleep(wait, signal)
    wait = Math.min(wait * 2, MOST)
  }
}

/** Keep the tunnel up, and the linked space's export copied, until the signal
 * aborts; an already-aborted signal starts nothing. */
export let service = async (
  host: (Hosting & Keeping) | null,
  options: Options = {},
  signal: AbortSignal = AbortSignal.abort(),
): Promise<void> => {
  await Promise.all([
    connector(
      options,
      signal,
      host?.config?.person
        ? (tunnel) =>
          platformReady(host, options, tunnel).catch(async (error) => {
            if (host.report) await host.report(error)
            else console.error('Could not announce tunnel readiness', error)
          })
        : undefined,
    ),
    host && nightly(host, options, signal),
  ])
}
