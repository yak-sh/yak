#!/usr/bin/env -S deno run -A
// Deploy only a changed bundle or configuration, then wait for its queue
// canary to be grouped, as a probe that is no bug, in a Tracker object that
// runs this bundle: objects move to a new version minutes after the Worker,
// and the deploy is confirmed only once they have.
// A canary the tracker says failed, or one still missing after ten minutes, is
// reported to the tracker and fails the build. The new version stays live:
// whether to roll back or fix forward is an agent's call, never this script's.
//
// Workers Builds runs one build per push and they finish in any order, so a
// build deploys unless a newer commit is already live, as the yak
// Worker's deploy door decides it (@yaks/cloudflare/guard `superseded`).
import { canaryHeaders } from './auth.ts'
import { root, run } from './wrangler.ts'
import { type Seen, seen, superseded } from '@yaks/cloudflare/guard'

/** The tracker's answer that this build's canary failed, not still on its way. */
export class Failed extends Error {}
export type Hooks = {
  current: () => Promise<{ hash?: string }>
  /** This build's commit and the commits live now. */
  seen: () => Promise<Seen>
  deploy: (hash: string) => Promise<void>
  /** Whether the canary arrived; throws {@link Failed} when it failed. */
  canary: () => Promise<boolean>
  /** Tell the tracker this build's canary did not arrive. */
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
      if (error instanceof Failed) return false
      // An unavailable tracker is asked again.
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
  throw Error('tracker canary missing; reported, and this build stays live')
}
// A fresh receipt proves this publication reached grouping, not an older one.
export let canary = (
  url: string,
  hash: string,
  secret: string,
  send: typeof fetch = fetch,
  timeout: (ms: number) => AbortSignal = AbortSignal.timeout,
  now: () => number = Date.now,
) => {
  let eid: string | undefined
  let nonce = crypto.randomUUID()
  let at: string | undefined
  let next = -Infinity
  let door = (path: string) => {
    let address = new URL(path, url)
    address.searchParams.set('scope', 'platform')
    address.searchParams.set('hash', hash)
    return address
  }
  return {
    arrived: async (): Promise<boolean> => {
      if (now() >= next) {
        at ??= new Date(now()).toISOString()
        next = now() + 30_000
        let publication = door('/canary')
        publication.searchParams.set('nonce', nonce)
        publication.searchParams.set('at', at)
        let response = await send(publication, {
          method: 'POST',
          headers: await canaryHeaders(secret, hash, now()),
          signal: timeout(5000),
        })
        if (response.ok) eid = (await response.json()).eid
      }
      if (!eid) return false
      let probe = door('/canary')
      probe.searchParams.set('eid', eid)
      let response = await send(probe, {
        headers: await canaryHeaders(secret, hash, now()),
        signal: timeout(5000),
      })
      if (!response.ok) return false
      let answer = await response.json()
      if (answer.failed) throw new Failed('tracker canary failed')
      return answer.arrived === true
    },
    // The tracker reads why itself; the build says only which canary.
    report: async () => {
      let missing = door('/canary/missing')
      missing.searchParams.set('nonce', nonce)
      let response = await send(missing, {
        method: 'POST',
        headers: await canaryHeaders(secret, hash, now()),
        signal: timeout(30_000),
      })
      if (!response.ok) {
        throw Error(
          `tracker canary missing, and reporting it failed: ${response.status}`,
        )
      }
    },
  }
}
let command = async (...args: string[]) => {
  let process = new Deno.Command('deno', {
    args: ['run', '-A', `${root}/wrangler.ts`, ...args],
    stdout: 'piped',
    stderr: 'inherit',
  }).output()
  let out = await process
  if (!out.success) throw Error(`tracker wrangler ${args[0]} failed`)
  return JSON.parse(new TextDecoder().decode(out.stdout))
}
if (import.meta.main) {
  let url = Deno.env.get('TRACKER_URL')
  if (!url) throw Error('build needs TRACKER_URL')
  let scratch = await Deno.makeTempDir({ prefix: 'tracker-bundle-' })
  try {
    if (await run(['deploy', '--dry-run', '--outdir', scratch])) Deno.exit(1)
    let hash = await fingerprint(
      await Deno.readFile(`${scratch}/index.js`),
      await Deno.readFile(`${root}/wrangler.toml`),
    )
    let secret = Array.from(
      crypto.getRandomValues(new Uint8Array(32)),
      (b) => b.toString(16).padStart(2, '0'),
    ).join('')
    let secrets = `${scratch}/canary.json`
    await Deno.writeTextFile(
      secrets,
      JSON.stringify({ CANARY_SECRET: secret }),
      { mode: 0o600 },
    )
    let probe = canary(url, hash, secret)
    let head = new TextDecoder().decode(
      (await new Deno.Command('git', {
        args: ['rev-parse', 'HEAD'],
        cwd: root,
        stdout: 'piped',
      }).output()).stdout,
    ).trim()
    // The bundle and commit the version live now was deployed from, as the
    // message each deploy gives it says. The version keeps the whole message;
    // a deployment's copy can be cut short.
    let serving = async () => {
      let all = await command('deployments', 'list', '--json')
      let latest =
        all.sort((a: { created_on: string }, b: { created_on: string }) =>
          b.created_on.localeCompare(a.created_on)
        )[0]
      let version = latest?.versions?.find((v: { percentage: number }) =>
        v.percentage == 100
      )?.version_id
      if (!version) return {}
      let detail = await command('versions', 'view', version, '--json')
      let message: string = detail.annotations?.['workers/message'] ?? ''
      return {
        hash: message.match(/tracker-bundle:([0-9a-f]{64})/)?.[1],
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
          `tracker ${saw.head.slice(0, 8)}: live ${
            saw.live.map((l) => l.sha.slice(0, 8) + (l.ahead ? ' (ahead)' : ''))
              .join(' ') || '(unread)'
          }`,
        )
        return saw
      },
      deploy: async (hash) => {
        if (
          await run([
            'deploy',
            '--var',
            `BUNDLE_HASH:${hash}`,
            '--secrets-file',
            secrets,
            '--message',
            `${head} tracker-bundle:${hash}`,
          ])
        ) {
          throw Error('tracker deploy failed')
        }
      },
      canary: probe.arrived,
      report: probe.report,
      note: console.log,
      now: Date.now,
      wait: () => new Promise((done) => setTimeout(done, 30_000)),
    })
  } finally {
    await Deno.remove(scratch, { recursive: true })
  }
}
