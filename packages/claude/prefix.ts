import {
  lstat,
  mkdtemp,
  open,
  readdir,
  rm,
  statfs,
  unlink,
} from 'node:fs/promises'
import process from 'node:process'
import { constants } from 'node:fs'
import {
  fingerprint,
  type Prefix,
  type PrefixAttempt,
  type Request,
} from '@yaks/model'

let root = '/dev/shm'
let stem = 'yak-claude-prefix-'
let limit = 8 * 1024 * 1024
let dead = (pid: number) => {
  try {
    process.kill(pid, 0)
    return false
  } catch (e) {
    return (e as NodeJS.ErrnoException).code == 'ESRCH'
  }
}
let erase = (dir: string) => rm(dir, { recursive: true, force: true })
let swept = 0
let sweep = async () => {
  for (let name of await readdir(root)) {
    let match = /^yak-claude-prefix-(\d+)-\w+$/.exec(name)
    if (!match || !dead(Number(match[1]))) continue
    let path = `${root}/${name}`
    if ((await lstat(path).catch(() => undefined))?.uid == process.getuid?.()) {
      await erase(path).catch(() => {})
    }
  }
}

/** Never use a disk directory or the recoverable trash. On an unclean exit
 * the RAM-only files are cleared on next instrumentation start or reboot. */
export let spool = async (): Promise<string | undefined> => {
  try {
    if ((await statfs(root)).type !== 0x01021994) return
    if (Date.now() - swept > 60_000) {
      swept = Date.now()
      await sweep().catch(() => {})
    }
    return await mkdtemp(`${root}/${stem}${process.pid}-`)
  } catch {
    return undefined
  }
}

export let captureEnvironment = (dir?: string): Record<string, string> => ({
  OTEL_LOG_RAW_API_BODIES: dir ? `file:${dir}` : '',
  ...dir
    ? {
      CLAUDE_CODE_ENABLE_TELEMETRY: '1',
      OTEL_LOGS_EXPORTER: 'none',
      OTEL_METRICS_EXPORTER: 'none',
      OTEL_TRACES_EXPORTER: 'none',
    }
    : {},
})

let take = async (path: string) => {
  let f = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    let stat = await f.stat()
    if (!stat.isFile()) return
    let { size } = stat
    await unlink(path)
    if (size > limit) return { size }
    let bytes = new Uint8Array(size)
    let { bytesRead } = await f.read(bytes, 0, size, 0)
    return {
      size,
      text: bytesRead == size ? new TextDecoder().decode(bytes) : undefined,
    }
  } finally {
    await f.close()
  }
}

/** Correlate using the CLI's index, never zip requests and replies by position:
 * retries can emit a body without an assistant message. */
export let captured = async (
  dir: string | undefined,
  account: string | undefined,
  messages: PrefixAttempt[],
  fallback?: () => Promise<Prefix | undefined>,
): Promise<PrefixAttempt[]> => {
  let attempts: PrefixAttempt[] = []
  try {
    if (dir) {
      let names = await readdir(dir)
      let joined = new Map<string, string>()
      for (let name of names) {
        if (name.endsWith('.response.json')) {
          await unlink(`${dir}/${name}`).catch(() => {})
        }
      }
      let index = await take(`${dir}/index.jsonl`).catch(() => undefined)
      for (let line of index?.text?.split('\n') ?? []) {
        if (!line) continue
        try {
          let { request_file, message_id } = JSON.parse(line)
          if (
            typeof request_file == 'string' && typeof message_id == 'string'
          ) {
            joined.set(request_file.split('/').at(-1)!, message_id)
          }
        } catch { /* A child can die while writing the index. */ }
      }
      // Use chronological order, not UUID order. Ties cannot prove chronology.
      let files = await Promise.all(
        names.filter((name) => /^[\da-f-]+\.request\.json$/.test(name)).map(
          async (name) => ({
            name,
            at: (await lstat(`${dir}/${name}`)).mtimeMs,
          }),
        ),
      )
      files.sort((a, b) => a.at - b.at)
      files = files.slice(0, 24)
      let owed = new Map(messages.map((m) => [m.message, m]))
      let pairs = files.map(({ name }) => {
        let message = owed.get(joined.get(name))
        owed.delete(message?.message)
        return { name, message, inferred: false }
      })
      // The CLI is ended before it indexes its last reply, so one body and
      // one reply left over are each other's.
      let left = pairs.filter((p) => !p.message)
      if (left.length == 1 && owed.size == 1) {
        left[0].message = [...owed.values()][0]
        left[0].inferred = true
        owed.clear()
      }
      for (let { name, message, inferred } of pairs) {
        let body = await take(`${dir}/${name}`).catch(() => undefined)
        let prefix = body?.text
          ? await fingerprint(body.text, 'claude-client', 'messages', account)
            .catch(() => undefined)
          : undefined
        attempts.push({
          ...message,
          prefix,
          ...inferred ? { inferred } : {},
          spoolBytes: body?.size,
        })
      }
      messages = [...owed.values()]
    }
  } catch {
    /* Unknown evidence is not a model failure. */
  } finally {
    if (dir) await erase(dir).catch(() => {})
  }
  if (!attempts.length) {
    let prefix = await fallback?.().catch(() => undefined)
    if (prefix && messages.length == 1) return [{ ...messages[0], prefix }]
    if (prefix) attempts.push({ prefix })
  }
  return [...attempts, ...messages]
}

export let recordCapture = async (
  req: Request,
  dir: string | undefined,
  account: string | undefined,
  messages: PrefixAttempt[],
  fallback?: () => Promise<Prefix | undefined>,
): Promise<void> => {
  if (!req.onPrefix) {
    if (dir) await erase(dir).catch(() => {})
    return
  }
  try {
    ;(await captured(dir, account, messages, fallback)).forEach(req.onPrefix)
  } catch { /* Best effort. */ }
}
