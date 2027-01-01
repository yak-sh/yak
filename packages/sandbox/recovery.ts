import { bucketCode, BucketUnavailable, patient } from '@yaks/blob'
import { type Clock, resolvers, sleep, within } from '@yaks/fp'
import { SAVING } from './cloudflare.ts'
import { script } from './recovery-script.ts'
import {
  archiveName,
  extendable,
  type Head,
  readManifest,
  receiptKey,
  receiptOf,
  savedAs,
  savedSnapshot,
  type Snapshot,
  type SnapshotFile,
  type SnapshotManifest,
  workbenchPrefix,
} from './snapshot.ts'

export {
  adoptedFiles,
  type Head,
  type Snapshot,
  type SnapshotFile,
  type SnapshotManifest,
  type SnapshotReceipt,
  workbenchPrefix,
} from './snapshot.ts'

/** Current and previous archive dependencies, oldest first per snapshot. */
export type Held = { head?: Snapshot; previous: string[] }
type Part = { partNumber: number; etag: string }
/** What a save sent. `delta` says it holds only what changed since the scan it
 * was asked to follow; otherwise it is whole. */
type Sent = { size: number; parts: Part[]; delta?: boolean }
type State = {
  get<T>(key: string): Promise<T | undefined>
  /** Write these together: all of them or none. */
  put(entries: Record<string, unknown>): Promise<unknown>
  delete(key: string): Promise<unknown>
}
type Archive = {
  get(
    key: string,
  ): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>
  createMultipartUpload(key: string): Promise<{
    uploadId: string
    complete(parts: Part[]): Promise<{ size: number }>
    abort(): Promise<void>
  }>
  put(key: string, content: string): Promise<unknown>
  list(options: { prefix: string; cursor?: string }): Promise<{
    objects: { key: string }[]
    truncated: boolean
    cursor?: string
  }>
  delete(keys: string[]): Promise<unknown>
}
/** What a container does each time it starts, once its kept files are back
 * and before any workspace call reaches it, such as installing a tool the
 * image lacks. */
type Ready = { ready?(): Promise<void> }
type Box = Ready & {
  live(): boolean | Promise<boolean>
  start?(): Promise<void>
  exec(command: string): Promise<{
    exitCode: number
    stdout: string
    stderr: string
  }>
  /** Drop the container and its disk without saving. */
  discard?(): Promise<void>
}
type Filesystem = Ready & {
  live(): boolean | Promise<boolean>
  start?(): Promise<void>
  run(mode: string, ...args: string[]): Promise<string>
  /** Pack files and send them as parts of a multipart upload: what changed
   * since the snapshot whose last archive is `after`, or every file that
   * differs from the image when `after` is empty or its scan is gone. */
  save(name: string, upload: string, after: string): Promise<Sent>
  restore(name: string, size: number): Promise<string>
  /** Drop the container and its disk without saving. */
  discard?(): Promise<void>
}
type Recovery = {
  prepare(): Promise<void>
  save(): Promise<void>
  use<T>(act: () => Promise<T>): Promise<T>
  idle(busy: () => Promise<boolean>, stop: () => Promise<void>): Promise<void>
  /** Save, then `act`. A caller that waits only `wait` ms is thrown `SAVING`
   * while it goes on; the next to ask joins it and hears how it ended. */
  stop(act: () => Promise<unknown>, wait?: number): Promise<void>
  purge(stop: () => Promise<unknown>): Promise<void>
  adopt(head: Head | SnapshotManifest): Promise<void>
  /** Which archives the state names, read without waking the container. */
  held(): Promise<Held>
  reset(): void
}

let quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
export let RECOVERY_HOST = 'workbench-recovery.internal'

let prefix = workbenchPrefix

/** Where archives moved out of {@link workbenchPrefix} wait for the bucket's
 * rule to delete them (workers/yak/README.md, bucket setup). */
export let trashedPrefix = (id: string): string => `.trash/${prefix(id)}`
let restoreProgress =
  /^workbench restore progress: (extract|drain) (\d+) (\d+) (\d+) (None|-?\d+)\r?\n/gm

type Exchange = {
  get(key: string, options?: { range: { offset: number } }): Promise<
    {
      body: ReadableStream<Uint8Array>
      size: number
    } | null
  >
  resumeMultipartUpload(key: string, uploadId: string): {
    uploadPart(part: number, bytes: Uint8Array): Promise<Part>
  }
}

/** A container's own archives, through its outbound proxy: a `GET` streams one
 * to it, from the byte its `Range` names where a download was cut, and a `PUT`
 * takes one part of an upload its object began. */
export let snapshot = async (
  bucket: Exchange,
  id: string,
  request: Request,
  pause: (ms: number) => Promise<void> = sleep,
): Promise<Response> => {
  let put = request.method == 'PUT'
  if (!put && request.method != 'GET') {
    return new Response(null, { status: 405 })
  }
  let { pathname, searchParams } = new URL(request.url)
  let name = pathname.slice(1)
  if (!id || !archiveName.test(name)) return new Response(null, { status: 404 })
  let key = prefix(id) + name
  if (put) {
    let upload = searchParams.get('upload')
    let part = Number(searchParams.get('part'))
    if (!upload || !Number.isSafeInteger(part) || part < 1) {
      return new Response(null, { status: 400 })
    }
    let content = await request.bytes()
    try {
      let { partNumber, etag } = await patient(
        () =>
          bucket.resumeMultipartUpload(key, upload).uploadPart(part, content),
        pause,
        3,
      )
      return Response.json({ partNumber, etag })
    } catch (error) {
      // The container sends the part again, then fails its save with this text.
      console.warn('workbench snapshot part failed', {
        key,
        part,
        bytes: content.length,
        error: String(error),
      })
      return new Response(String(error), { status: 503 })
    }
  }
  let from = Number(
    /^bytes=(\d+)-$/.exec(request.headers.get('range') ?? '')?.[1] ?? 0,
  )
  let found = await bucket.get(
    key,
    from ? { range: { offset: from } } : undefined,
  )
  if (!found) return new Response(null, { status: 404 })
  // The bucket's own body, unwrapped: the runtime streams it without running
  // code here. Read through JavaScript, a 7 GB archive ran out of memory.
  let { body, size } = found
  return new Response(body, {
    status: from ? 206 : 200,
    headers: {
      'Content-Length': String(size - from),
      ...from ? { 'Content-Range': `bytes ${from}-${size - 1}/${size}` } : {},
    },
  })
}

let NO_UPLOAD = 10024
let HEAD = 'workbench:head'
// The archives of the snapshot the current one replaced, which may share some.
let PREVIOUS = 'workbench:previous'
// The list kept until 2026-12-31, when each stayed 30 days. No save reads it:
// what it names goes to the trash with the rest of that backlog (T-10662).
let REPLACED = 'workbench:replaced'

export let filesystem = (
  box: Box,
  root = '/',
  origin = `http://${RECOVERY_HOST}`,
): Filesystem => {
  let run = async (mode: string, ...args: string[]) => {
    let result = await box.exec(
      `python3 -c ${quote(script)} ${
        [mode, root, ...args].map(quote).join(' ')
      }`,
    )
    if (result.exitCode) {
      let stderr = result.stderr
      let progress = mode == 'restore' &&
        [...stderr.matchAll(restoreProgress)].at(-1)
      if (progress) {
        let [, phase, read, expected, ms, curl] = progress
        console.warn('workbench snapshot restore interrupted', {
          phase,
          bytes: Number(read),
          expected: Number(expected),
          ms: Number(ms),
          curlExit: curl == 'None' ? null : Number(curl),
          exitCode: result.exitCode,
        })
        // Keep progress out of the tracked error so the same failure groups.
        stderr = stderr.replace(restoreProgress, '')
      }
      throw new Error(`workbench snapshot: ${stderr}`)
    }
    return result.stdout.trim()
  }
  return {
    live: box.live,
    start: box.start,
    ready: box.ready,
    discard: box.discard,
    run,
    save: async (name: string, upload: string, after: string) =>
      JSON.parse(
        await run(
          'save',
          `${origin}/${name}?upload=${encodeURIComponent(upload)}`,
          after,
          name.replace(/\.tar\.gz$/, ''),
        ),
      ),
    restore: (name: string, size: number) =>
      run('restore', `${origin}/${name}`, String(size)),
  }
}

let archived = async (
  box: Filesystem,
  bucket: Archive,
  id: string,
  pause: (ms: number) => Promise<void>,
  after: string,
  packed?: () => void,
): Promise<{ file: SnapshotFile; delta: boolean }> => {
  let name = crypto.randomUUID() + '.tar.gz'
  let key = prefix(id) + name
  let upload = await bucket.createMultipartUpload(key)
  let size: number
  let delta: boolean
  try {
    let sent = await box.save(name, upload.uploadId, after)
    delta = !!after && !!sent.delta
    packed?.()
    size = (await upload.complete(sent.parts)).size
    if (size != sent.size) throw new Error('workbench snapshot is incomplete')
  } catch (error) {
    try {
      await patient(() => upload.abort(), pause, 3)
    } catch (cleanup) {
      if (bucketCode(cleanup) != NO_UPLOAD) {
        throw new AggregateError(
          [error, cleanup],
          `workbench snapshot failed and could not abort its upload: ${error}; ${cleanup}`,
        )
      }
    }
    throw error instanceof BucketUnavailable ? error.cause : error
  }
  return { file: { key, size }, delta }
}

/** Recoverable workbench files, independent of the container SDK. Archives are
 * immutable. A snapshot is a whole archive and, after it, one for each save
 * that sent only what changed (`extendable` says when a save starts over). The
 * state names the current snapshot and the one before it, and a save deletes
 * every archive and receipt neither needs. A save whose files are as the
 * current snapshot holds them writes nothing.
 *
 * A save publishes in this order: the archive, its receipt, then the state.
 * Cut anywhere before the state, the current snapshot and the container's scan
 * of it still agree, and the next save deletes what was left. Releases before
 * 2026-12-31 read a snapshot as one archive, so none of them may run again
 * (@yaks/admin/migration-boundaries `sandbox-chain`).
 * A failed archive or head write leaves the container running. An upload cut
 * off where no `catch` runs (the object reset mid-save) is aborted by the
 * bucket's rule for `workbench/` (workers/yak/README.md, bucket setup). */
export let recovery = (
  box: Filesystem,
  state: State,
  bucket: Archive,
  id: string,
  pause: (ms: number) => Promise<void> = sleep,
  clock?: Clock,
): Recovery => {
  let { run } = box
  let prepared: Promise<void> | undefined
  let checkpoint: Promise<void> | undefined
  let fence = Promise.resolve()
  let access = fence
  let wanted: (() => void) | undefined
  let active = new Set<Promise<unknown>>()
  let activity = 0
  // Maintenance always waits for earlier maintenance and workspace calls.
  // Workspace calls may pass an idle save once its files are packed and sent.
  let locked = <T>(act: () => Promise<T>) => {
    let result = Promise.allSettled([fence, ...active]).then(() => act())
    fence = result.then(() => {}, () => {})
    access = fence
    wanted = undefined
    return result
  }
  let snapshotOf = async (): Promise<Snapshot | undefined> => {
    let value = await state.get<unknown>(HEAD)
    if (value === undefined) return
    let receipt = receiptOf(id, value)
    if (!receipt) return savedSnapshot(id, value)
    let found = await bucket.get(receipt.key)
    if (!found) throw new Error('workbench snapshot manifest is missing')
    if (found.size != receipt.size) {
      throw new Error('workbench snapshot manifest size is invalid')
    }
    return await readManifest(id, found.body, found.size)
  }
  // What the container's scan of a snapshot goes by: its last archive's name.
  let identityOf = (files: SnapshotFile[]) =>
    files.at(-1)!.key.slice(prefix(id).length, -'.tar.gz'.length)
  let restored = async (woke: number) => {
    let snapshot = await snapshotOf()
    if (snapshot) {
      let { files } = snapshot
      let started = Date.now()
      let phases = ''
      for (let item of files) {
        let name = item.key.slice(prefix(id).length)
        phases += await box.restore(name, item.size)
      }
      phases += await run('restore-finalize', identityOf(files))
      console.info('workbench restored', {
        bytes: files.reduce((total, item) => total + item.size, 0),
        archives: files.length,
        started: started - woke,
        ms: Date.now() - started,
        phases,
      })
    }
    await run('ready')
  }
  let prepare = () =>
    prepared ??= (async () => {
      let woke = Date.now()
      let running = await box.live()
      if (!running) await box.start?.()
      let made = await run(running ? 'existing' : 'fresh')
      if (made == 'fresh') {
        await restored(woke).catch(async (error) => {
          // A failed restore leaves partial files on the container's disk. The
          // archive in the bucket stays the head, so drop the disk: the next
          // attempt restores onto an empty one.
          await box.discard?.()
          throw error
        })
      }
      await box.ready?.()
    })().catch((error) => {
      prepared = undefined
      throw error
    })
  // Delete all but what these snapshots need, whichever save left it. Receipts
  // go first, so none outlives an archive it names.
  let prune = async (snapshots: SnapshotFile[][]) => {
    let needed = new Set(
      snapshots.flatMap((files) => [
        receiptKey(files),
        ...files.map(({ key }) => key),
      ]),
    )
    let stale: string[] = []
    let cursor: string | undefined
    do {
      let page = await bucket.list({ prefix: prefix(id), cursor })
      stale.push(
        ...page.objects.map(({ key }) => key).filter((key) => !needed.has(key)),
      )
      cursor = page.truncated ? page.cursor : undefined
    } while (cursor)
    let receipt = (key: string) => key.endsWith('.json')
    stale.sort((a, b) => Number(receipt(b)) - Number(receipt(a)))
    for (let at = 0; at < stale.length; at += 1000) {
      await bucket.delete(stale.slice(at, at + 1000))
    }
  }
  let save = (packed?: () => void) =>
    checkpoint ??= (async () => {
      if (!await box.live()) return
      await prepare()
      let was = (await snapshotOf())?.files
      let last = was ? identityOf(was) : ''
      if (was && await run('changed', last) == 'unchanged') return
      let after = was && extendable(was) ? last : ''
      // The files can be packed afresh. Each attempt owns a separate upload,
      // so a lost completion response cannot make a retry overwrite an archive.
      let { file, delta } = await patient(
        () => archived(box, bucket, id, pause, after, packed),
        pause,
        3,
        1000,
      )
      // A container that lost its scan sends a whole archive, which can't say
      // what the earlier ones held and this one lacks: it follows none.
      let files = was && delta ? [...was, file] : [file]
      let saved = savedAs(files, new Date().toISOString())
      await patient(
        () => bucket.put(receiptKey(files), JSON.stringify(saved)),
        pause,
      )
      await state.put({ [HEAD]: saved, [PREVIOUS]: was ?? [] })
      // The new snapshot is safe, so what follows never fails the save. The
      // next save deletes what this one could not.
      await prune(was ? [files, was] : [files]).catch((error) =>
        console.warn('workbench snapshot upkeep failed', String(error))
      )
    })().finally(() => {
      checkpoint = undefined
    })
  // The stop under way, or one that failed with nobody left waiting to hear.
  let stopping: Promise<true> | undefined
  let stop = async (act: () => Promise<unknown>, wait?: number) => {
    let mine = stopping ??= locked(async () => {
      await save()
      await act()
      prepared = undefined
      return true as const
    })
    let heard = () => {
      if (stopping == mine) stopping = undefined
    }
    mine.then(heard, () => {})
    let ended = await (wait == null ? mine : within(mine, wait, clock))
      .catch((error) => {
        heard()
        throw error
      })
    if (!ended) throw new Error(SAVING)
  }
  return {
    prepare,
    save: () => locked(save),
    use: <T>(act: () => Promise<T>) => {
      wanted?.()
      // What this call changes needs a stop of its own.
      stopping = undefined
      let result = access.then(async () => {
        try {
          await prepare()
          return await act()
        } finally {
          activity++
        }
      })
      active.add(result)
      let ended = () => active.delete(result)
      result.then(ended, ended)
      return result
    },
    idle: (busy, shutdown) => {
      if (active.size || wanted) return Promise.resolve()
      let seen = activity
      let open = resolvers<void>()
      let arrived = false
      let letIn: (() => void) | undefined
      let saving = locked(async () => {
        if (seen != activity || !await box.live() || await busy()) return
        await save(() => {
          letIn = open.resolve
          if (arrived) letIn()
        })
        // A call that arrived during the save may have already run and
        // finished. Let the next idle alarm save any edits it made.
        if (arrived || active.size) return
        letIn = undefined
        await shutdown()
        prepared = undefined
      })
      access = Promise.race([fence, open.promise])
      let arriving = () => {
        arrived = true
        letIn?.()
      }
      wanted = arriving
      return saving.finally(() => {
        if (wanted == arriving) wanted = undefined
      })
    },
    stop,
    // The caller reaches this only after the person confirms their purge.
    // Stop first so no command can create unarchived state during removal.
    purge: (stop: () => Promise<unknown>) =>
      locked(async () => {
        await stop()
        for (let under of [prefix(id), trashedPrefix(id)]) {
          let cursor: string | undefined
          do {
            let page = await bucket.list({ prefix: under, cursor })
            if (page.objects.length) {
              await bucket.delete(page.objects.map(({ key }) => key))
            }
            cursor = page.truncated ? page.cursor : undefined
          } while (cursor)
        }
        await state.delete(HEAD)
        await state.delete(PREVIOUS)
        await state.delete(REPLACED)
        prepared = undefined
      }),
    // A snapshot put here from a backup. Files the container already kept are
    // never replaced by it.
    adopt: (head) =>
      locked(async () => {
        if (await state.get<unknown>(HEAD) || await box.live()) {
          throw new Error('this workbench already has files')
        }
        savedSnapshot(id, head)
        await state.put({ [HEAD]: head })
        prepared = undefined
      }),
    held: async () => ({
      head: await snapshotOf(),
      // Written as keys alone until 2026-12-31.
      previous: ((await state.get<(SnapshotFile | string)[]>(PREVIOUS)) ?? [])
        .map((file) => typeof file == 'string' ? file : file.key),
    }),
    reset: () => {
      prepared = undefined
    },
  }
}
