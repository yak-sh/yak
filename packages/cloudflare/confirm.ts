// Deploy only a changed bundle or configuration, then wait for a canary the
// Worker itself answers for: its Durable Objects move to a new version minutes
// after the Worker, and the deploy is confirmed only once they have.
// A canary that failed, or one still missing after ten minutes, is reported and
// fails the build. The new version stays live: whether to roll back or fix
// forward is an agent's call, never this module's.
//
// Workers Builds runs one build per push and they finish in any order, so a
// build deploys unless a newer commit is already live (./guard.ts
// `superseded`).
import { command } from '@yaks/process/command'
import * as io from '@yaks/file/io'
import { type Seen, seen, superseded } from './guard.ts'
import { wrangling } from './wrangler.ts'

export type Hooks = {
  current: () => Promise<{ hash?: string }>
  /** This build's commit and the commits live now. */
  seen: () => Promise<Seen>
  deploy: (hash: string) => Promise<void>
  /** Whether the canary arrived; throws what `failed` knows when it failed. */
  canary: () => Promise<boolean>
  /** Whether what `canary` threw says it failed, not that it is on its way. */
  failed: (error: unknown) => boolean
  /** Say that this build's canary did not arrive. */
  report: () => Promise<void>
  /** A line for the build's log. */
  note: (line: string) => void
  now: () => number
  wait: () => Promise<void>
}
let confirmed = async (hooks: Hooks) => {
  let until = hooks.now() + 600_000
  do {
    try {
      if (await hooks.canary()) return true
    } catch (error) {
      if (hooks.failed(error)) return false
      // A Worker that could not answer is asked again.
    }
    await hooks.wait()
  } while (hooks.now() < until)
  return false
}
/** What a deployment is: its bundle and the wrangler.toml it deploys with,
 * so a changed var deploys as surely as changed code. */
export let fingerprint = async (...parts: Uint8Array[]): Promise<string> => {
  let all = new Uint8Array(parts.reduce((n, p) => n + 8 + p.length, 0))
  let at = 0
  for (let part of parts) {
    new DataView(all.buffer).setBigUint64(at, BigInt(part.length))
    all.set(part, at + 8)
    at += 8 + part.length
  }
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', all)),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')
}
export let deploy = async (hash: string, hooks: Hooks): Promise<boolean> => {
  if ((await hooks.current()).hash == hash) return false
  let why = superseded(await hooks.seen())
  if (why) return hooks.note(`not deploying: ${why}`), false
  await hooks.deploy(hash)
  if (await confirmed(hooks)) return true
  // A newer commit's build that deployed meanwhile owns the Worker and its
  // objects, so this canary could never arrive; that build answers for itself.
  // Its bundle can equal this one's, so the commit tells, never the hash.
  if ((await hooks.seen()).live.some((live) => live.ahead)) return false
  await hooks.report()
  throw Error('canary missing; reported, and this build stays live')
}

/** A Worker whose deploys are confirmed. */
export type Confirming = {
  /** the directory of its wrangler.toml, whose `main` is index.ts */
  root: string
  /** what the build's log calls it; its versions' messages carry their
   * bundle's hash after `<name>-bundle:` */
  name: string
  /** this build's canary, given the bundle's hash and the secret the version
   * is deployed with as CANARY_SECRET */
  canary: (hash: string, secret: string) => {
    arrived: Hooks['canary']
    report: Hooks['report']
  }
  failed: Hooks['failed']
}

let decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

/** Deploy the Worker at `root` and confirm it, answering its exit code. */
export let confirm = async (
  { root, name, canary, failed }: Confirming,
): Promise<number> => {
  let execute = wrangling(root)
  let run = async (args: string[]) => (await execute(args).spawn().status).code
  let read = async (...args: string[]) => {
    let out = await execute(args, true).output()
    if (!out.success) {
      throw Error(`${name} wrangler ${args[0]} failed: ${decode(out.stderr)}`)
    }
    return JSON.parse(decode(out.stdout))
  }
  let scratch = await io.makeTempDir({ prefix: `${name}-bundle-` })
  try {
    let bundled = await run(['deploy', '--dry-run', '--outdir', scratch])
    if (bundled) return bundled
    let hash = await fingerprint(
      await io.readFile(`${scratch}/index.js`),
      await io.readFile(`${root}/wrangler.toml`),
    )
    let secret = Array.from(
      crypto.getRandomValues(new Uint8Array(32)),
      (b) => b.toString(16).padStart(2, '0'),
    ).join('')
    let secrets = `${scratch}/canary.json`
    await io.writeTextFile(
      secrets,
      JSON.stringify({ CANARY_SECRET: secret }),
      { mode: 0o600 },
    )
    let probe = canary(hash, secret)
    let commit = await command('git', {
      args: ['rev-parse', 'HEAD'],
      cwd: root,
      stdout: 'piped',
      stderr: 'inherit',
    }).output()
    if (!commit.success) throw Error('cannot identify the deployed commit')
    let head = decode(commit.stdout).trim()
    // The bundle and commit the version live now was deployed from, as the
    // message each deploy gives it says. The version keeps the whole message;
    // a deployment's copy can be cut short.
    let serving = async (): Promise<{ hash?: string; commit?: string }> => {
      let all = await read('deployments', 'list', '--json')
      let latest =
        all.sort((a: { created_on: string }, b: { created_on: string }) =>
          b.created_on.localeCompare(a.created_on)
        )[0]
      let version = latest?.versions?.find((v: { percentage: number }) =>
        v.percentage == 100
      )?.version_id
      if (!version) return {}
      let detail = await read('versions', 'view', version, '--json')
      let message: string = detail.annotations?.['workers/message'] ?? ''
      return {
        hash: message.match(new RegExp(`${name}-bundle:([0-9a-f]{64})`))?.[1],
        commit: message.match(/^[0-9a-f]{40}\b/)?.[0],
      }
    }
    await deploy(hash, {
      current: serving,
      seen: async () => {
        let saw = await seen(
          root,
          serving().then(({ commit }) => commit ? [commit] : []),
        )
        console.log(
          `${name} ${saw.head.slice(0, 8)}: live ${
            saw.live.map((l) => l.sha.slice(0, 8) + (l.ahead ? ' (ahead)' : ''))
              .join(' ') || '(unread)'
          }`,
        )
        return saw
      },
      deploy: async (hash) => {
        let code = await run([
          'deploy',
          '--var',
          `BUNDLE_HASH:${hash}`,
          '--secrets-file',
          secrets,
          '--message',
          `${head} ${name}-bundle:${hash}`,
        ])
        if (code) throw Error(`${name} deploy failed`)
      },
      canary: probe.arrived,
      failed,
      report: probe.report,
      note: console.log,
      now: Date.now,
      wait: () => new Promise((done) => setTimeout(done, 30_000)),
    })
    return 0
  } finally {
    await io.remove(scratch, { recursive: true })
  }
}
