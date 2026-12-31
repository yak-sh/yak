import { bucketCode, BucketUnavailable, patient } from '@yaks/blob'
import { type Clock, resolvers, sleep, within } from '@yaks/fp'
import { SAVING } from './cloudflare.ts'
import { script } from './recovery-script.ts'

/** A single immutable archive in a saved snapshot. */
export type SnapshotFile = { key: string; size: number }
/** One-or-more ordered archives, newest state after applying the final item. */
export type Snapshot = { files: SnapshotFile[]; at: string }
/** A v2 manifest reference; `.snapshot.json` cannot be paired with an archive by legacy readers. */
export type SnapshotReceipt = {
  version: 2
  key: string
  size: number
  at: string
}
/** Older full-archive representation, still read as a one-file snapshot. */
export type Head = SnapshotFile & { at: string }
/** Current and previous archive dependencies, oldest first per snapshot. */
export type Held = { head?: Snapshot; previous: string[] }
type Part = { partNumber: number; etag: string }
type Sent = { size: number; parts: Part[] }
type State = {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<unknown>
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
  /** Pack the changed files and send them as parts of a multipart upload. */
  save(
    name: string,
    upload: string,
    expectedIdentity: string,
    candidateIdentity: string,
  ): Promise<Sent>
  restore(name: string, size: number): Promise<string>
  restored?(identity: string): Promise<string>
  commit?(identity: string): Promise<string>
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
  adopt(head: Head): Promise<void>
  /** Which archives the state names, read without waking the container. */
  held(): Promise<Held>
  reset(): void
}

let quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'"
export let RECOVERY_HOST = 'workbench-recovery.internal'

/** Where a container's archives are kept, by its object's id. */
export let workbenchPrefix = (id: string): string => `workbench/${id}/`
let prefix = workbenchPrefix

/** Where archives moved out of {@link workbenchPrefix} wait for the bucket's
 * rule to delete them (workers/yak/README.md, bucket setup). */
export let trashedPrefix = (id: string): string => `.trash/${prefix(id)}`
let archiveName = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.tar\.gz$/
let manifestName =
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.snapshot\.json$/
let restoreProgress =
  /^workbench restore progress: (extract|drain|scan) (\d+) (\d+) (\d+) (None|-?\d+)\r?\n/gm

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
// The archives a newer one replaced, oldest first. A save leaves only the last.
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
    save: async (
      name: string,
      upload: string,
      expectedIdentity: string,
      candidateIdentity: string,
    ) =>
      JSON.parse(
        await run(
          'save',
          `${origin}/${name}?upload=${encodeURIComponent(upload)}`,
          expectedIdentity,
          candidateIdentity,
        ),
      ),
    restore: (name: string, size: number) =>
      run('restore', `${origin}/${name}`, String(size)),
    restored: (identity: string) => run('restore-finalize', identity),
    commit: (identity: string) => run('commit', identity),
  }
}

let archived = async (
  box: Filesystem,
  bucket: Archive,
  id: string,
  pause: (ms: number) => Promise<void>,
  packed?: () => void,
  identity = crypto.randomUUID(),
  expectedIdentity = '',
): Promise<Head> => {
  let name = crypto.randomUUID() + '.tar.gz'
  let key = prefix(id) + name
  let upload = await bucket.createMultipartUpload(key)
  let size: number
  try {
    let sent = await box.save(name, upload.uploadId, expectedIdentity, identity)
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
  return { key, size, at: new Date().toISOString() }
}

/** Recoverable workbench files, independent of the container SDK. Archives are
 * immutable. The state names the current one and the one before it, and a save
 * deletes any older. A save whose files are as the current archive holds them
 * writes no other.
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
    if (!value || typeof value != 'object') {
      throw new Error('workbench snapshot reference is invalid')
    }
    let row = value as Record<string, unknown>
    if (
      typeof row.key == 'string' &&
      row.key.startsWith(prefix(id)) &&
      manifestName.test(row.key.slice(prefix(id).length)) &&
      typeof row.size == 'number' &&
      Number.isSafeInteger(row.size) && row.size > 0
    ) {
      let body = await bucket.get(row.key)
      if (!body) throw new Error('workbench snapshot manifest is missing')
      if (body.size != row.size) {
        throw new Error('workbench snapshot manifest size is invalid')
      }
      let manifest: unknown
      try {
        manifest = JSON.parse(
          new TextDecoder().decode(await new Response(body.body).arrayBuffer()),
        )
      } catch {
        throw new Error('workbench snapshot manifest is invalid')
      }
      if (!manifest || typeof manifest != 'object') {
        throw new Error('workbench snapshot manifest is invalid')
      }
      let doc = manifest as Record<string, unknown>
      if (
        doc.version != 2 || !Array.isArray(doc.files) ||
        typeof doc.at != 'string'
      ) {
        throw new Error('workbench snapshot manifest is invalid')
      }
      return { files: checkedFiles(doc.files as SnapshotFile[]), at: doc.at }
    }
    if (
      typeof row.key == 'string' && typeof row.size == 'number' &&
      typeof row.at == 'string' &&
      Object.keys(row).sort().join(',') == 'at,key,size'
    ) {
      return {
        files: checkedFiles([{ key: row.key, size: row.size }]),
        at: row.at,
      }
    }
    if (
      row.version == 2 && Array.isArray(row.files) &&
      typeof row.at == 'string' &&
      Object.keys(row).sort().join(',') == 'at,files,version'
    ) {
      return { files: checkedFiles(row.files as SnapshotFile[]), at: row.at }
    }
    throw new Error('workbench snapshot reference is invalid')
  }
  let checkedFiles = (files: SnapshotFile[]): SnapshotFile[] => {
    if (!files.length) throw new Error('workbench snapshot has no archives')
    let seen = new Set<string>()
    for (let item of files) {
      if (
        !item || Object.keys(item).sort().join(',') != 'key,size' ||
        typeof item.key != 'string' ||
        !item.key.startsWith(prefix(id)) ||
        !archiveName.test(item.key.slice(prefix(id).length)) ||
        !Number.isSafeInteger(item.size) || item.size <= 0 || seen.has(item.key)
      ) {
        throw new Error('workbench snapshot key is invalid')
      }
      seen.add(item.key)
    }
    return files
  }
  let retainedFiles = (value: unknown): SnapshotFile[] => {
    if (!Array.isArray(value)) {
      throw new Error('workbench previous snapshot reference is invalid')
    }
    let files: SnapshotFile[] = []
    let seen = new Set<string>()
    for (let item of value) {
      let file: SnapshotFile
      if (typeof item == 'string') {
        file = { key: item, size: 1 }
      } else if (item && typeof item == 'object') {
        let checked = checkedFiles([item as SnapshotFile])
        file = checked[0]
      } else {
        throw new Error('workbench previous snapshot reference is invalid')
      }
      if (
        !file.key.startsWith(prefix(id)) ||
        !archiveName.test(file.key.slice(prefix(id).length))
      ) {
        throw new Error('workbench previous snapshot reference is invalid')
      }
      if (!seen.has(file.key)) files.push(file)
      seen.add(file.key)
    }
    return files
  }
  let restored = async (woke: number) => {
    let snapshot = await snapshotOf()
    if (snapshot) {
      let files = checkedFiles(snapshot.files)
      let started = Date.now()
      let phases = ''
      for (let item of files) {
        let name = item.key.slice(prefix(id).length)
        phases += await box.restore(name, item.size)
      }
      await box.restored?.(
        files.at(-1)!.key.slice(prefix(id).length, -'.tar.gz'.length),
      )
      console.info('workbench restored', {
        bytes: files.reduce((total, item) => total + item.size, 0),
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
  let save = (packed?: () => void, expectedIdentity = '') =>
    checkpoint ??= (async () => {
      if (!await box.live()) return
      await prepare()
      let was = await state.get<unknown>(HEAD)
      if (was && await run('changed') == 'unchanged') return
      // The files can be packed afresh. Each attempt owns a separate upload,
      // so a lost completion response cannot make a retry overwrite an archive.
      let identity = crypto.randomUUID()
      let head = await patient(
        () =>
          archived(box, bucket, id, pause, packed, identity, expectedIdentity),
        pause,
        3,
        1000,
      )
      let receipt = head.key.replace(/\.tar\.gz$/, '.json')
      await patient(() => bucket.put(receipt, JSON.stringify(head)), pause)
      // Listed before the head moves: a cut between the two lists the head
      // itself, which the next save puts last again.
      let prior = was ? await snapshotOf() : undefined
      let old = retainedFiles((await state.get<unknown>(PREVIOUS)) ?? [])
      let currentFiles = prior?.files ?? []
      let oldFiles = old.filter((file) =>
        !currentFiles.some((held) => held.key == file.key)
      )
      let nextPrevious = [...oldFiles, ...currentFiles]
      if (was) await state.put(PREVIOUS, nextPrevious)
      await state.put(HEAD, head)
      await box.commit?.(identity)
      // The new archive is safe, so what follows never fails the save.
      await run('saved').then(async () => {
        if (!was || !oldFiles.length) return
        let currentKeys = new Set(currentFiles.map(({ key }) => key))
        await bucket.delete(
          oldFiles.filter(({ key }) => !currentKeys.has(key)).flatMap((
            { key },
          ) => [key, key.replace(/\.tar\.gz$/, '.json')]),
        )
        await state.put(PREVIOUS, currentFiles)
      }).catch((error) =>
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
    // An archive put here from a backup. Files the container already kept are
    // never replaced by it.
    adopt: (head) =>
      locked(async () => {
        if (await state.get<Head>(HEAD) || await box.live()) {
          throw new Error('this workbench already has files')
        }
        await state.put(HEAD, head)
        prepared = undefined
      }),
    held: async () => ({
      head: await snapshotOf(),
      previous: retainedFiles((await state.get<unknown>(PREVIOUS)) ?? [])
        .map(({ key }) => key),
    }),
    reset: () => {
      prepared = undefined
    },
  }
}
