// The command that serves one child stack of a config, for the plugin that runs
// children as processes (@yaks/host `Host.serves`): this checkout's own `yak
// serve`, on the child's config and a Unix socket.
import * as system from '@yaks/process/system'
import { dirname, resolve } from 'node:path'
import { childPath } from './config.ts'
import { launching } from './release.ts'
import { FLAGS } from './runtime.ts'

// What a child is given of this process's environment: what a program needs to
// run at all, and which code it runs. Never the rest, which holds the parent's
// keys and names the session that asked.
let NAMES =
  /^(HOME|PATH|USER|LANG|TZ|TMPDIR|DENO_DIR|NODE_EXTRA_CA_CERTS|XDG_(CACHE|CONFIG|DATA|RUNTIME)_(HOME|DIR)|YAK_RUNTIME_\w+|YAK_SQLITE_PATH)$/

/// passed({ HOME: '/h', YAK_RUNTIME_COMMIT: 'a', API_KEY: 'k' }) -> { HOME: '/h', YAK_RUNTIME_COMMIT: 'a' }
export let passed = (env: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.entries(env).filter(([name]) => NAMES.test(name)))

/** The command that runs this checkout's own `yak` on the config at `path`,
 * for a process that answers on `socket`. */
export let yak = async (path: string, socket: string, args: string[]): Promise<{
  command: string
  args: string[]
  env: Record<string, string>
}> => ({
  command: system.execPath(),
  args: [
    'run',
    ...FLAGS,
    '--config',
    await launching(() => Promise.resolve(dirname(socket))),
    new URL('./yak.ts', import.meta.url).href,
    '--config',
    path,
    ...args,
  ],
  env: passed(system.env.toObject()),
})

/** Serve the children of the config at `path`. */
export let serves =
  (path: string) =>
  (kind: string, name: string, socket: string): ReturnType<typeof yak> =>
    yak(childPath(resolve(path), kind, name), socket, [
      'serve',
      '--socket',
      socket,
    ])
