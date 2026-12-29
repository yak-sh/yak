#!/usr/bin/env -S deno run -A
// Send files this box holds nowhere else to storage at another company,
// encrypted here first, with restic:
//
//   bin/offsite.ts <directory>                      copy, then drop old copies
//   bin/offsite.ts <directory> <restic command>...  snapshots, restore, check
//
// The directory says what to copy and belongs to whoever owns the files:
//   repository  restic's address for the copy, one line
//   paths       what to copy, one path a line
//   excludes    what to leave out, as restic's --exclude-file reads it
//   gather      optional: run first, to fetch files from other machines
//
// bin/backup copies the graph; this copies what is not in it. The storage key
// can list, read, write and hide, but not delete: dropping an old copy hides
// its files, and the bucket's own rule deletes them later. So a broken run or
// a stolen key can be undone until then.
//
// Away from the box, export the three names in KEYS to restore.
import { configPath, read } from '../packages/cli/config.ts'
import { ran } from '../packages/cli/receipt.ts'
import { reporter, revision } from '../packages/cli/report.ts'
import { vaultOf } from '../packages/cli/vault.ts'
import { reveal } from '@yaks/secrets'
import { fileURLToPath } from 'node:url'

/** The name restic reads each key by, and the name the vault keeps it under. */
let KEYS = {
  AWS_ACCESS_KEY_ID: 'OFFSITE_KEY_ID',
  AWS_SECRET_ACCESS_KEY: 'OFFSITE_APPLICATION_KEY',
  RESTIC_PASSWORD: 'OFFSITE_PASSWORD',
}

// KiB a second. It paces the disk reads behind the upload too.
let RATE = Deno.env.get('YAK_OFFSITE_RATE') || '20480'

/// steps('/o')[0].slice(0, 3) -> ['backup', '--files-from', '/o/paths']
/// steps('/o').map((s) => s[0]) -> ['backup', 'forget']
/** The restic commands of one night. */
export let steps = (dir: string): string[][] => [
  [
    'backup',
    '--files-from',
    `${dir}/paths`,
    '--exclude-file',
    `${dir}/excludes`,
  ],
  [
    'forget',
    '--keep-daily=7',
    '--keep-weekly=4',
    '--keep-monthly=12',
    // One history however the list of paths changes.
    '--group-by=host',
    '--prune',
  ],
]

let capped = fileURLToPath(new URL('./capped', import.meta.url))

let run = async (command: string, args: string[], env = {}) => {
  let child = new Deno.Command(command, {
    args,
    env,
    stdin: 'null',
    stdout: 'inherit',
    stderr: 'piped',
  }).spawn()
  let decoder = new TextDecoder(), said = ''
  for await (let chunk of child.stderr) {
    await Deno.stderr.write(chunk)
    said = (said + decoder.decode(chunk, { stream: true })).slice(-4096)
  }
  let { code } = await child.status
  if (code) throw new Error(`exit ${code}: ${said.trim()}`)
}

let keys = async (): Promise<Record<string, string>> => {
  let data = Deno.env.get('YAK_DATA') || `${Deno.env.get('HOME')}/.yak`
  let vault = vaultOf(`${data}/yak.db`)
  let pairs = Object.entries(KEYS).map(async ([as, name]) => {
    let value = await reveal(vault, name, { env: (key) => Deno.env.get(key) })
    if (!value) {
      throw new Error(`neither the vault nor the environment has ${name}`)
    }
    return [as, value]
  })
  return Object.fromEntries(await Promise.all(pairs))
}

let exists = (path: string) =>
  Deno.stat(path).then(() => true, (error) => {
    if (error instanceof Deno.errors.NotFound) return false
    throw error
  })

if (import.meta.main) {
  let [given, ...asked] = Deno.args
  if (!given) {
    console.error('usage: bin/offsite.ts <directory> [restic command]...')
    Deno.exit(2)
  }
  let failed: string[] = [], began = new Date()
  // One step's failure is told at the end and stops no other: a machine that
  // can't be reached must not cost this box its copy.
  let tried = async (step: string, act: () => Promise<unknown>) => {
    try {
      await act()
    } catch (error) {
      failed.push(`${step}: ${(error as Error).message}`)
    }
  }
  await tried('setup', async () => {
    let dir = await Deno.realPath(given)
    let env = {
      ...await keys(),
      RESTIC_REPOSITORY: (await Deno.readTextFile(`${dir}/repository`)).trim(),
    }
    let restic = (args: string[]) =>
      run(capped, [
        'nice',
        '-n15',
        'restic',
        '--retry-lock=1h',
        `--limit-upload=${RATE}`,
        ...args,
      ], env)
    if (asked.length) return await restic(asked)
    if (await exists(`${dir}/gather`)) {
      await tried('gather', () => run(`${dir}/gather`, []))
    }
    for (let step of steps(dir)) await tried(step[0], () => restic(step))
  })
  let why = failed.length && `offsite copy failed: ${failed.join('; ')}`
  if (why) console.error(why)
  // A command a person typed is theirs to read: no tracker bug, no receipt.
  if (!asked.length) {
    try {
      let path = configPath()
      let config = path ? read(path) : {}
      let report = reporter(config, undefined, await revision(), {
        command: 'offsite',
      })
      let told = { during: { kind: 'backup' }, tags: { job: 'offsite' } }
      if (why) await report(new Error(why), told)
      await ran(config, 'offsite', why ? 'failed' : 'complete', began)
        .catch((error) => report(error, told))
    } catch (lost) {
      console.error('offsite: reporting failed —', lost)
    }
  }
  if (why) Deno.exit(1)
}
