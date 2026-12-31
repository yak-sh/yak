// The supervisor stays outside the backup's timeout and data directory. It
// hands the child the R2 key pair from the box's vault, and reports a failed
// exit through the same spool as other box processes, without opening either
// graph. Every night's end posts a receipt, so one that never starts is
// noticed. A restore is a person's: it runs unbounded, and its failure is theirs
// to read, not a tracker bug.
import { configPath, read } from '../packages/cli/config.ts'
import { ran } from '../packages/cli/receipt.ts'
import { reporter, revision } from '../packages/cli/report.ts'
import { vaultOf } from '../packages/cli/vault.ts'
import { reveal } from '@yaks/secrets'
import { fileURLToPath } from 'node:url'

let script = fileURLToPath(new URL('./backup', import.meta.url))
let capped = fileURLToPath(new URL('./capped', import.meta.url))
let restoring = Deno.args[0] == 'restore'
let data = Deno.env.get('YAK_DATA') || `${Deno.env.get('HOME')}/.yak`

// Only the script's fixed stage names and elapsed times go to the tracker.
// Keep paths, remote names and arbitrary output in the host journal.
let stage = [
  /^(?:tools|upkeep|staging|optimize|images|write counts|list nights|trash nights|expire trash)$/,
  /^(?:measure|stage|stream|check|verify copy|upload|verify upload) (?:yak|tracker)\.db$/,
  /^(?:pack|upload|verify upload) files$/,
]
let lap = [
  /^(?:stage|quick_check|count|verify copy|prepare|stream and check) (?:yak|tracker)\.db [0-9]{1,10}s$/,
  /^(?:upload|tar files|images) [0-9]{1,10}s$/,
]
let recent: string[] = []
let partial = ''
let progressFrom = (chunk: string) => {
  let lines = chunk.split('\n')
  let last = lines.pop()!
  // Cap even an unterminated line; an overlong line cannot be a marker.
  if (!lines.length) {
    partial = (partial + last).slice(0, 128)
    return
  }
  lines[0] = partial + lines[0]
  partial = last.slice(0, 128)
  for (let line of lines) {
    if (!line.startsWith('backup: ')) continue
    let text = line.slice('backup: '.length)
    let matches = text.startsWith('begin ')
      ? stage.some((pattern) => pattern.test(text.slice('begin '.length)))
      : lap.some((pattern) => pattern.test(text))
    if (!matches) continue
    recent.push(text)
    if (recent.length > 12) recent.shift()
  }
}

let diagnostic = ''
let code = 1
let elapsed = 0
let started = new Date()
try {
  // The values pass through this process into the child's environment and
  // nowhere else. A name the vault lacks falls to an exported variable of the
  // same name (reveal), which is how a restore away from the box takes them.
  let env: Record<string, string> = { YAK_BACKUP_BOUND: '1' }
  let vault = vaultOf(`${data}/yak.db`)
  let pair = ['YAK_BACKUP_R2_ACCESS_KEY_ID', 'YAK_BACKUP_R2_SECRET_ACCESS_KEY']
  for (let name of pair) {
    let value = await reveal(vault, name, { env: (key) => Deno.env.get(key) })
    if (value) env[name] = value
  }
  let unit = `yak-backup-${Deno.pid}.scope`
  let began = performance.now()
  let child = new Deno.Command(restoring ? script : 'timeout', {
    args: restoring ? Deno.args : [
      '-k',
      '30',
      Deno.env.get('YAK_BACKUP_TIMEOUT') || '8100',
      capped,
      `--unit=${unit}`,
      'env',
      `YAK_CAPPED_PARENT=${unit}`,
      script,
      ...Deno.args,
    ],
    env,
    stdin: 'null',
    stdout: restoring ? 'inherit' : 'piped',
    stderr: 'piped',
  }).spawn()
  let forward = (
    from: ReadableStream<Uint8Array>,
    to: WritableStream<Uint8Array>,
    keep: (text: string) => void,
  ) => {
    let decoder = new TextDecoder()
    return from.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          keep(decoder.decode(chunk, { stream: true }))
          controller.enqueue(chunk)
        },
      }),
    ).pipeTo(to, { preventClose: true }).then(() => keep(decoder.decode()))
  }
  let [status] = await Promise.all([
    child.status.then((status) => {
      // Measure the child, not the time to finish forwarding the logs.
      elapsed = Math.floor((performance.now() - began) / 1000)
      return status
    }),
    forward(child.stderr, Deno.stderr.writable, (text) => {
      diagnostic = (diagnostic + text).slice(-8192)
    }),
    restoring
      ? undefined
      : forward(child.stdout, Deno.stdout.writable, progressFrom),
  ])
  code = status.code
} catch (error) {
  diagnostic = String(error)
}

if (!restoring) {
  try {
    let path = configPath()
    let config = path ? read(path) : {}
    let report = reporter(config, undefined, await revision(), {
      command: 'backup',
    })
    let during = { kind: 'backup' }
    if (code != 0) {
      await report(
        new Error(`backup failed (exit ${code}): ${diagnostic.trim()}`),
        {
          during,
          tags: {
            job: 'backup',
            exit_code: code,
            elapsed_seconds: elapsed,
            ...recent.length ? { backup_progress: recent.join('\n') } : {},
          },
        },
      )
    }
    await ran(config, 'graph', code == 0 ? 'complete' : 'failed', started)
      .catch((error) => report(error, { during, tags: { job: 'backup' } }))
  } catch (error) {
    // Reporting must never turn a failed backup into a successful cron job.
    console.error('backup: reporting failed —', error)
  }
}
Deno.exit(code)
