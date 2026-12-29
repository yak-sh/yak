// The one door to a Worker's Wrangler. A deploy goes live in order: the
// Workers it binds, the hosts of its Durable Objects, itself, then the Workers
// that bind it. Everything is prepared at once beside a look at what serves,
// and a build behind a newer live commit puts nothing live (./guard). Any
// other command runs as Wrangler's own.
import * as io from '@yaks/file/io'
import * as system from '@yaks/process/system'
import { command as spawnCommand } from '@yaks/process/command'
import { once } from '@yaks/fp'
import { openAsBlob } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parse, stringify } from 'smol-toml'
import {
  assetFiles,
  bundled,
  fronted,
  preparedConfig,
  scratch,
  serviceBound,
} from './bundle.ts'
import { DOWN } from './builds.ts'
import { consumed, consuming, detach } from './consumers.ts'
import {
  commits,
  credentials,
  environment,
  envs,
  type Reads,
  reads,
  script,
  shaIn,
} from './deployed.ts'
import type { Door, Owners } from './door.ts'
import { guard, seen } from './guard.ts'
import { early, preflight, settled, timed, together } from './lanes.ts'
import { bucket } from './r2.ts'
import {
  executor,
  hostStep,
  mainStep,
  prepareSibling,
  runWrangler,
  siblings,
  uploadSibling,
} from './siblings.ts'
import { keepMaps } from './source-maps.ts'
import { workers } from './staged-worker.ts'
import {
  applying,
  bare,
  deploying,
  descendants,
  forwarded,
  postDeployProbe,
  runStep,
  stagedDeploy,
  stillFailing,
  UPDATE_MODE,
  updateMode,
  without,
} from './steps.ts'
import { contents, inputsOf, shipped } from './upload.ts'
import {
  command,
  DEPLOY_ATTEMPTS,
  logged,
  noted,
  retried,
  type StepResult,
  versionMessage,
  withoutPins,
  WRANGLER,
} from './wrangler.ts'

export type { Assets, Door, Hosts, Owners, Probe } from './door.ts'

type Headers = () => Promise<Record<string, string>>

let named = (args: string[]) => environment(envs(args))
let toml = (door: Door) => io.readTextFileSync(join(door.root, 'wrangler.toml'))
let configOf = (args: string[]) => args[args.indexOf('-c') + 1]

// Which hosts own the main Worker's objects, and the object bindings the
// serving version has (`bound`), which a host may bind.
let servingObjects = async (
  door: Door,
  args: string[],
  headers: Headers,
): Promise<{ owners: Owners; bound: string[] }> => {
  let none = { owners: {}, bound: [] }
  if (!bare(args) || args.includes('--dry-run')) return none
  let { account, name } = script(toml(door), named(args))
  if (!account || !name) return none
  let api = workers(account, await headers(), { patient: true })
  let bindings = await api.bindings(name).catch((error) => {
    if (error?.status == 404) return []
    throw error
  })
  let objects = bindings.filter((binding) => binding.namespace_id)
  if (!objects.length) return none
  return {
    owners: door.hosts.owners(name, await api.namespaces(), bindings),
    bound: objects.map((binding) => binding.name),
  }
}

/// contained('[[containers]]\nimage="a"') -> true
/// contained('[[containers]]\nimage="a"\n[env.s]\nname="w"', 's') -> false
/** Whether a config's Worker runs containers in an environment, whose images
 * only `wrangler deploy` rolls out. As in Wrangler, an environment inherits
 * none. */
export let contained = (toml: string, env?: string): boolean => {
  type Contained = { containers?: unknown[] }
  let config = parse(toml) as Contained & { env?: Record<string, Contained> }
  return !!(env ? config.env?.[env] : config)?.containers?.length
}

type Buckets = { r2_buckets?: { binding: string; bucket_name: string }[] }

let bucketOf = async (
  door: Door,
  env: string | undefined,
  headers: Headers,
) => {
  let text = toml(door)
  let config = parse(text) as Buckets & { env?: Record<string, Buckets> }
  let from = env ? config.env?.[env] : config
  let name = from?.r2_buckets?.find(({ binding }) =>
    binding == door.assets.bucket
  )?.bucket_name
  let { account } = script(text, env)
  if (!name || !account) {
    throw new Error(`wrangler.toml names no ${door.assets.bucket} bucket`)
  }
  return bucket({ CF_ACCOUNT: account }, name, await headers(), {
    patient: true,
  })
}

/** Keep the browser modules a release's pages may still need after it leaves,
 * and what the door keeps beside them.
 * A module is named by its bytes, so one already kept stays as it is: only the
 * missing are put, since each call spends the account API's rate limit, which
 * builds landing minutes apart share. */
let archiveModules = async (door: Door, args: string[], headers: Headers) => {
  let { dir, under, modules, key, beside } = door.assets
  let folder = join(door.root, dir, under)
  let blobs = await bucketOf(door, named(args), headers)
  let kept = await blobs.keys(key(`/${under}/`))
  let files = assetFiles(folder)
    .filter((file) => modules.test(`/${under}/${file}`))
    .map((file) => [key(`/${under}/${file}`), join(folder, file)])
    .filter(([at]) => !kept.has(at))
  let root = join(door.root, dir)
  for (let [at, file] of Object.entries(await beside?.(root) ?? {})) {
    if (!(await blobs.keys(at)).has(at)) files.push([at, join(root, file)])
  }
  await settled(
    Array.from({ length: 8 }, async () => {
      for (let file; (file = files.pop());) {
        let [at, path] = file
        await blobs.put(at, await openAsBlob(path))
      }
    }),
  )
}

/** Keep the source maps of the bundle in `output`, which the Worker `name`
 * is deployed with, under the commit the deploy's message leads with.
 * Cloudflare answers only the newest upload's maps, so an older version's
 * frames are read through these (./source-maps). Every environment's are kept
 * in production's bucket, where one reader finds them, and an environment's
 * as what differs from production's Worker `like` it. A deploy whose maps
 * could not be kept still goes live: the failure is said in its log, and a
 * reader of that version's frames is told no maps were kept. */
let keepSourceMaps = async (
  door: Door,
  argv: string[],
  output: string,
  name: string,
  headers: Headers,
  like?: string,
) => {
  let sha = shaIn(argv[argv.indexOf('--message') + 1])
  if (!sha || argv.includes('--dry-run')) return
  try {
    let blobs = await bucketOf(door, undefined, headers)
    let kept = await keepMaps(blobs, name, sha, output, door.repo, like)
    console.log(`Source maps: kept ${kept} modules' for ${name} at ${sha}`)
  } catch (error) {
    console.error(
      `Source maps: not kept for ${name} at ${sha}: ${
        (error as Error).message
      }`,
    )
  }
}

type Host = { kind: string; output: string }

let drop = (hosts: Host[]) => {
  for (let { output } of hosts) io.removeSync(output, { recursive: true })
}

/** A host's modules, bundled beside the main Worker's. */
let hostModules = async (door: Door, kind: string): Promise<Host> => {
  let output = scratch(door.root, kind.toLowerCase() + '-')
  try {
    await timed(`${kind} modules`, () =>
      door.bundle(
        `${kind} modules`,
        output,
        join(output, 'metafile.json'),
        door.hosts.entry(kind),
      ))
    return { kind, output }
  } catch (error) {
    drop([{ kind, output }])
    throw error
  }
}

/** Every host's modules, or none left behind when one fails. */
let allHosts = async (door: Door, kinds: string[]): Promise<Host[]> => {
  let lanes = await Promise.allSettled(
    kinds.map((kind) => hostModules(door, kind)),
  )
  let made = lanes.flatMap((l) => l.status == 'fulfilled' ? [l.value] : [])
  let failed = lanes.find((l) => l.status == 'rejected')
  if (!failed) return made
  drop(made)
  throw failed.reason
}

type Built = {
  args: string[]
  output?: string
  executor?: string
  owners: Owners
  bound: string[]
  hosts: Host[]
  remove: () => void
}

/** The main Worker bundled, and its hosts beside it: each bundle is a process
 * of its own, and in turn they added half a minute to a deploy. */
let built = async (
  door: Door,
  argv: string[],
  { owners, bound }: { owners: Owners; bound: string[] },
  read: Reads,
): Promise<Built> => {
  let { name } = script(toml(door), named(argv))
  let [bundling, serving, hosting] = await Promise.allSettled([
    bundled(
      door,
      argv,
      (output, meta) =>
        timed('Worker modules', () =>
          door.bundle(
            'Worker modules',
            output,
            meta,
            'index.ts',
            Object.keys(owners),
          )),
      owners,
    ),
    argv.some((a) => /^(-c|--config)(=|$)/.test(a))
      ? undefined
      : executor(door, argv, read.deployments),
    allHosts(door, name ? door.hosts.kinds(name, owners) : []),
  ])
  let hosts = hosting.status == 'fulfilled' ? hosting.value : []
  let undo = [() => drop(hosts)]
  let remove = () => undo.toReversed().forEach((f) => f())
  try {
    if (bundling.status == 'rejected') throw bundling.reason
    undo.push(bundling.value.remove)
    if (hosting.status == 'rejected') throw hosting.reason
    if (serving.status == 'rejected') throw serving.reason
    let service = serviceBound(door, bundling.value.args, serving.value)
    undo.push(service.remove)
    let dev = fronted(door, service.args)
    undo.push(dev.remove)
    return {
      args: dev.args,
      output: bundling.value.output,
      executor: serving.value,
      owners,
      bound,
      hosts,
      remove,
    }
  } catch (error) {
    remove()
    throw error
  }
}

/** Deploy a host's bundled modules, unless what serves has the same. */
let uploadHost = async (
  door: Door,
  { kind, output }: Host,
  argv: string[],
  { owners, bound, executor }: Built,
  { read, headers, run, update, mapping }: {
    read: Reads
    headers: Headers
    run: (args: string[], unpinned?: boolean) => Promise<number>
    update: string[]
    /** Told of the source maps being kept, which its deploy does not await. */
    mapping: (maps: Promise<unknown>) => void
  },
) => {
  let env = named(argv), text = toml(door)
  let { name } = script(text, env)
  let config = door.hosts.config(parse(text), env, name!, kind, owners, bound)
  if (executor && !env) {
    config.services.push({ binding: door.executor.binding, service: executor })
  }
  let entry = join(output, door.hosts.entry(kind).replace(/\.ts$/, '.js'))
  let digest = inputsOf(stringify(config), [], contents(output, shipped))
  let file = preparedConfig(join(door.root, 'wrangler.toml'), config, {
    entry,
    output,
  })
  try {
    let first = env &&
      door.hosts.config(
        parse(text),
        undefined,
        script(text).name!,
        kind,
        owners,
        bound,
      ).name
    mapping(keepSourceMaps(door, argv, output, config.name, headers, first))
    let step = await hostStep(read, relative(door.root, file), {
      digest,
      commit: argv[argv.indexOf('--message') + 1]?.slice(0, 40),
    }, update)
    return step ? await run(step, true) : 0
  } finally {
    io.removeSync(file)
  }
}

/** A process under this door for each Wrangler step, its output passed on as
 * it comes. A signal to the door reaches them too: otherwise a stopped `tail`
 * leaves Wrangler streaming and its reader waiting on a pipe that never
 * closes. */
let processes = (root: string, wrangler: string[]) => {
  let started = performance.now()
  let children = new Set<system.ChildProcess>()
  let stopped = new AbortController()
  // The whole subtree is signalled, deepest first. Through kill(1), not
  // system.kill: that needs the unrestricted run permission, and a door runs
  // with an allowlist.
  for (let signal of ['SIGINT', 'SIGTERM'] as const) {
    system.addSignalListener(signal, () => {
      stopped.abort()
      let pids = [...children].flatMap((child) => [
        ...descendants(child.pid),
        child.pid,
      ]).map(String)
      if (!pids.length) return
      spawnCommand('kill', {
        args: ['-s', signal.slice(3), ...pids],
        stderr: 'null',
      }).spawn()
    })
  }
  // env(1) execs wrangler in its own place, so the pid signalled is the same.
  let spawned = (argv: string[], unpinned = false): Promise<StepResult> => {
    console.log(
      `Wrangler ${command(argv)} ${
        argv.includes('-c') ? configOf(argv) : 'wrangler.toml'
      }: starting at ${((performance.now() - started) / 1000).toFixed(3)}s`,
    )
    let [cmd, ...args] = unpinned ? withoutPins(wrangler) : wrangler
    let capture = deploying(argv) || applying(argv) ||
      command(argv) == 'versions' && argv.includes('upload')
    // Every other command talks to the person at the terminal as wrangler
    // itself would: `secret put` reads the secret from stdin, and with none
    // it uploads an empty one and says "Success".
    let go = async (env?: Record<string, string>): Promise<StepResult> => {
      let child = spawnCommand(cmd, {
        args: [...args, ...argv],
        cwd: root,
        stdin: capture ? 'null' : 'inherit',
        ...(env
          ? { env, stdout: 'piped' as const, stderr: 'piped' as const }
          : {}),
      }).spawn()
      children.add(child)
      try {
        let [status, stdout, stderr] = await settled<unknown>([
          child.status,
          env ? forwarded(child.stdout, system.stdout) : Promise.resolve(''),
          env ? forwarded(child.stderr, system.stderr) : Promise.resolve(''),
        ]) as [system.CommandStatus, string, string]
        return { code: status.code, output: `${stdout}\n${stderr}` }
      } finally {
        children.delete(child)
      }
    }
    return capture ? logged(go) : go()
  }
  return { spawned, signal: stopped.signal }
}

/** Run a Wrangler command through a Worker's door; answers its exit code. */
export let wrangle = async (door: Door, args: string[]): Promise<number> => {
  let began = new Date()
  let { root } = door
  let argv = [...args]
  let wrangler = WRANGLER
  let deploy = command(argv) == 'deploy'
  // Every read waits for the pinned Wrangler to be installed, then shares one
  // `wrangler auth token`.
  let headers = once(() => credentials(wrangler, root))
  let read = reads(root, headers)
  if (deploy) {
    // Versions carry their commit, so a reader need not infer it by time, and
    // when this door began.
    let commit = await spawnCommand('git', {
      args: ['log', '-1', '--format=%H %s'],
      cwd: root,
      stdout: 'piped',
      stderr: 'inherit',
    }).output()
    if (!commit.success) return commit.code
    let line = new TextDecoder().decode(commit.stdout).trim()
    argv.push('--message', versionMessage(line, began))
  }
  let at = named(argv)
  let { spawned, signal } = processes(root, wrangler)
  let made = door.prepare()
  let ready = early(made.dependencies)
  let prepared: Date | undefined
  early(made.main.then(() => prepared = new Date()))
  let look = deploy && !argv.includes('--dry-run')
    ? guard(() =>
      seen(root, ready.then(() => commits(read, 'wrangler.toml', envs(argv))))
    )
    : undefined
  // Detaching changes what serves, so the guard looks first: a newer commit
  // may consume a queue this one's config doesn't name.
  let release = async (args: string[]): Promise<string[]> => {
    if (!look || !await look.still()) return []
    let config = args.includes('-c') ? configOf(args) : 'wrangler.toml'
    let text = io.readTextFileSync(resolve(root, config)), env = named(args)
    let { account, name } = script(text, env)
    if (!account || !name) return []
    return await detach(
      { CF_ACCOUNT: account },
      name,
      consumed(text, env),
      await headers(),
    )
  }
  let sent = (args: string[], unpinned = false): Promise<StepResult> =>
    consuming(() => spawned(args, unpinned), () => release(args))
  let run = (args: string[], unpinned = false): Promise<number> =>
    runStep(args, (args) => sent(args, unpinned), {
      signal,
      allowed: async () => look ? await look.still() : true,
    })
  let serving = early(ready.then(() => servingObjects(door, argv, headers)))
  // The probe's answer goes to every Worker that owns objects: the main one,
  // and each object host.
  let mode = early(
    look
      ? serving.then(() => updateMode(door.probes[at ?? 'production']))
      : Promise.resolve([]),
  )
  // The main Worker goes live in a step of its own, the guard's look right
  // before it (`staged`), in the update mode the probe chose.
  let live: { version: string; warmed: Promise<boolean> } | undefined
  let warm = (version: string) => door.warm(at ?? 'production', version)
  let stage = (
    args: string[],
    ready: () => Promise<boolean>,
    { unpinned = false, whole, wentLive }: {
      unpinned?: boolean
      whole?: boolean
      wentLive?: (version: string) => void
    } = {},
  ) =>
    stagedDeploy(
      args,
      (args) =>
        retried(args, () => spawned(args, unpinned), {
          signal,
          attempts: DEPLOY_ATTEMPTS,
        }),
      (args) => run(args, unpinned),
      { declined: look!.declined, ready, whole, wentLive },
    )
  let promote = async (args: string[], ready: () => Promise<boolean>) => {
    let update = await mode
    if (update.length) args = [...without(UPDATE_MODE, args), ...update]
    return stage(args, ready, {
      wentLive: (version) => {
        live = { version, warmed: warm(version) }
      },
    })
  }
  let inspected = early(
    Promise.resolve().then(() => look ? look.first() : true),
  )
  let kept: string[] = []
  // Cloudflare refuses an upload that cannot start, so every Worker is uploaded
  // before any goes live: on 2026-12-27 yak-query's upload was refused after
  // the kernel had gone live with the same fault, and it answered 500 for
  // minutes. `runWrangler` then gives each its turn to go live.
  let beside = siblings(door, argv)
  let accepted = together(['main', ...beside.map(configOf)])
  let uploads = new Map(
    beside.map((args) => {
      let start = Promise.withResolvers<boolean>()
      let config = configOf(args)
      let ready = async () => {
        accepted.done(config, true)
        return await accepted.all && await start.promise
      }
      let work = preflight(
        () => Promise.all([ready, made.sibling(configOf(args))]),
        () => inspected,
        async () =>
          prepareSibling(door, args, {
            wrangler,
            read,
            owners: (await serving).owners,
          }),
        async (prepared) =>
          uploadSibling(
            door,
            await prepared,
            look
              ? (args, unpinned) =>
                stage(args, ready, {
                  unpinned,
                  whole: contained(
                    io.readTextFileSync(resolve(root, configOf(args))),
                    at,
                  ),
                })
              : run,
            { wrangler, keeps: (why) => kept.push(why) },
          ),
        () => made.all,
      )
      work.then(
        (code) => accepted.done(config, !code),
        () => accepted.done(config, false),
      )
      return [config, { start: start.resolve, work }] as const
    }),
  )
  // The hosts go live before the main Worker that hands them its objects; they
  // deploy together, while its step is chosen and its browser modules kept.
  let turn = Promise.withResolvers<boolean>()
  let going: Promise<number> | undefined
  // Nothing waits for source maps but the removal of the bundles they are in.
  let mapped: Promise<unknown>[] = []
  let hosted = async (it: Built): Promise<string[]> => {
    let bundledAt = new Date()
    let own = together(['main', ...it.hosts.map(({ kind }) => kind)])
    own.all.then((ok) => accepted.done('main', ok))
    let ready = async (name: string) => {
      own.done(name, true)
      return await own.all && await accepted.all
    }
    let lane = <T extends string[] | number>(name: string, work: Promise<T>) =>
      work.catch((error) => {
        own.done(name, false)
        throw error
      })
    let step = async () => {
      // The version says when its assets and bundles were ready, so a slow
      // deploy names its slow part (@yaks/admin catchup.ts `slow`).
      let marked = [...argv]
      let said = marked.indexOf('--message') + 1
      if (said && prepared) {
        marked[said] = noted(
          marked[said],
          `prepared:${prepared.toISOString()}`,
          `bundled:${bundledAt.toISOString()}`,
        )
      }
      let args = await mainStep(door, marked, it, read)
      let archived: Promise<unknown> | undefined
      // Its upload starts now, beside what is kept for it. It goes live at its
      // turn, after the hosts, and only once its browser modules are kept.
      if (look && deploying(args)) {
        going = early(
          promote(args, async () => {
            await archived
            return await ready('main') && await turn.promise
          }),
        )
        going.then(
          (code) => own.done('main', !code),
          () => own.done('main', false),
        )
      }
      if (
        it.output && command(args) == 'deploy' && !args.includes('--dry-run')
      ) {
        let { name } = script(toml(door), at)
        archived = early(timed(
          'Browser module archive',
          () => archiveModules(door, args, headers),
        ))
        mapped.push(early(keepSourceMaps(
          door,
          argv,
          it.output,
          name!,
          headers,
          at && script(toml(door)).name,
        )))
      }
      await archived
      if (!going) own.done('main', true)
      return args
    }
    let [args, ...codes] = await settled<string[] | number>([
      lane('main', step()),
      ...it.hosts.map((host) =>
        lane(
          host.kind,
          mode.then(async (update) => {
            let code = await uploadHost(door, host, argv, it, {
              read,
              headers,
              run: look
                ? (args, unpinned) =>
                  stage(args, () => ready(host.kind), { unpinned })
                : run,
              update,
              mapping: (maps) => mapped.push(early(maps)),
            })
            own.done(host.kind, !code)
            return code
          }),
        )
      ),
    ])
    it.hosts.forEach(({ kind }, i) => {
      if (codes[i]) {
        throw new Error(`${kind} deploy failed with code ${codes[i]}`)
      }
    })
    return args as string[]
  }
  let main = preflight(
    () => Promise.all([ready, made.main]),
    () => inspected,
    async () => built(door, argv, await serving, read),
    async (bundle) => {
      try {
        return await runWrangler(door, argv, (args, unpinned) => {
          if (!unpinned) {
            turn.resolve(true)
            return going ?? run(args)
          }
          let upload = uploads.get(configOf(args))!
          upload.start(true)
          return upload.work
        }, async () => {
          try {
            return await hosted(await bundle)
          } catch (error) {
            accepted.done('main', false)
            throw error
          }
        })
      } finally {
        // The bundles stay until the upload has ended and their maps are kept.
        turn.resolve(false)
        await going?.catch(() => {})
        await Promise.allSettled(mapped)
      }
    },
    () => made.all,
  )
  main.then(
    (code) => accepted.done('main', !code),
    () => accepted.done('main', false),
  )
  // A refusal or failure can leave uploads waiting for a turn. Release them,
  // and drain them before leaving the door.
  let finished = main.finally(() => {
    for (let upload of uploads.values()) upload.start(false)
  })
  let [code] = await settled([
    finished,
    ...[...uploads.values()].map((upload) => upload.work),
  ])
  // The first warm runs beside the triggers and the Workers after this one. If
  // it missed the version just put live, a refreshed binding gives it a second
  // chance.
  if (!code && live && !look?.declined() && !await live.warmed) {
    await warm(live.version)
  }
  // Cloudflare takes an upload whose lazily opened modules cannot load, so only
  // a request shows that a version works. The version stays live: whether to
  // roll back is an agent's decision, and this failure is what tells one.
  if (live && !look?.declined()) {
    let env = at ?? 'production'
    let probe = bare(argv) && door.held
      ? postDeployProbe(door, toml(door), at)
      : door.probes[env]
    let why = probe && await stillFailing(probe)
    if (why) throw new Error(`${env} ${DOWN} (${live.version}): ${why}`)
  }
  // Everything else is live. The door still fails, so the build is reported.
  if (!code && kept.length) throw new Error(kept.join('; '))
  return code
}
