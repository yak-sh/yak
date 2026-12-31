import type { Clock } from '@yaks/fp'
import { clock, equal, match, test, throws } from '@yaks/testing'
import { SAVING } from './cloudflare.ts'
import {
  filesystem,
  type Head,
  recovery,
  RECOVERY_HOST,
  snapshot,
} from './recovery.ts'

type Stage = 'createMultipartUpload' | 'uploadPart' | 'complete' | 'put'

let fixture = (time?: Clock) => {
  let state = new Map<string, unknown>()
  let objects = new Map<string, Uint8Array>()
  let files = new Map<string, string>()
  let awake = false
  let baseline = false
  let ready = false
  let archive = new Uint8Array()
  let restoreFailure = false
  let restoreFailures = 0
  let writeFailure = false
  let failures = new Map<Stage, { left: number; message: string }>()
  let waits: number[] = []
  let reads = 0
  let restores = 0
  let discards = 0
  let aborted = 0
  let saving: () => void | Promise<void> = () => {}
  let uploading: () => void | Promise<void> = () => {}
  // The files as the current archive holds them.
  let kept = ''
  // What each start-up found in the files, and whether the next one fails.
  let started: (string | undefined)[] = []
  let readyFailure = false
  let fault = (stage: Stage) => {
    let failure = failures.get(stage)
    if (!failure?.left) return
    failure.left--
    return new Error(`${stage}: ${failure.message}`)
  }
  let box = {
    live: () => Promise.resolve(awake),
    ready: () => {
      if (readyFailure) return Promise.reject(new Error('launcher failed'))
      started.push(files.get('/workspace/report'))
      return Promise.resolve()
    },
    save: async (name: string, upload: string) => {
      reads++
      await saving()
      archive = new TextEncoder().encode(JSON.stringify([...files]))
      let reply = await snapshot(
        bucket,
        'person-space',
        new Request(
          `http://${RECOVERY_HOST}/${name}?upload=${upload}&part=1`,
          { method: 'PUT', body: archive },
        ),
        pause,
      )
      if (!reply.ok) {
        throw new Error(`workbench snapshot: ${await reply.text()}`)
      }
      return { size: archive.length, parts: [await reply.json()] }
    },
    restore: (name: string, size: number) => {
      if (restoreFailure || restoreFailures > 0) {
        restoreFailures = Math.max(0, restoreFailures - 1)
        return Promise.reject(new Error('restore failed'))
      }
      restores++
      let content = objects.get(`workbench/person-space/${name}`)!
      equal(content.length, size)
      files = new Map(JSON.parse(new TextDecoder().decode(content)))
      return Promise.resolve('')
    },
    discard: () => {
      discards++
      awake = false
      baseline = false
      ready = false
      files = new Map()
      return Promise.resolve()
    },
    run: (mode: string) => {
      awake = true
      if (mode == 'fresh' || mode == 'existing') {
        baseline = true
        return Promise.resolve(ready ? 'existing' : 'fresh')
      }
      if (mode == 'ready') ready = true
      if (mode == 'saved') kept = new TextDecoder().decode(archive)
      if (mode == 'changed') {
        let holds = JSON.stringify([...files])
        return Promise.resolve(holds == kept ? 'unchanged' : 'changed')
      }
      return Promise.resolve('')
    },
  }
  let pause = (ms: number) => Promise.resolve(void waits.push(ms))
  let uploads = new Map<string, Uint8Array[]>()
  let bucket = {
    createMultipartUpload: (key: string) => {
      let error = fault('createMultipartUpload')
      if (error) return Promise.reject(error)
      let parts: Uint8Array[] = []
      uploads.set(key, parts)
      return Promise.resolve({
        uploadId: key,
        complete: async () => {
          await uploading()
          let error = fault('complete')
          if (error) throw error
          objects.set(key, parts[0])
          return { size: parts[0].length }
        },
        abort: () => {
          aborted++
          return Promise.resolve()
        },
      })
    },
    resumeMultipartUpload: (key: string, uploadId: string) => ({
      uploadPart: (partNumber: number, bytes: Uint8Array) => {
        equal(uploadId, key)
        let error = fault('uploadPart')
        if (error) return Promise.reject(error)
        uploads.get(key)!.push(bytes)
        return Promise.resolve({ partNumber, etag: String(partNumber) })
      },
    }),
    get: (key: string) => {
      let content = objects.get(key)
      return Promise.resolve(
        content
          ? {
            body: new Blob([content.slice().buffer as ArrayBuffer]).stream(),
            size: content.length,
          }
          : null,
      )
    },
    put: (key: string, content: string) => {
      let error = fault('put')
      if (error) return Promise.reject(error)
      objects.set(key, new TextEncoder().encode(content))
      return Promise.resolve()
    },
    list: ({ prefix }: { prefix: string }) =>
      Promise.resolve({
        objects: [...objects.keys()].filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
        truncated: false,
      }),
    delete: (keys: string[]) => {
      for (let key of keys) objects.delete(key)
      return Promise.resolve()
    },
  }
  let held = recovery(
    box,
    {
      get: <T>(key: string) => Promise.resolve(state.get(key) as T | undefined),
      put: (key, value) => {
        if (writeFailure) return Promise.reject(new Error('head write failed'))
        state.set(key, value)
        return Promise.resolve()
      },
      delete: (key) => {
        state.delete(key)
        return Promise.resolve()
      },
    },
    bucket,
    'person-space',
    pause,
    time,
  )
  return {
    ...held,
    shutdown: held.stop,
    objects,
    state,
    waits,
    get reads() {
      return reads
    },
    get aborted() {
      return aborted
    },
    get discards() {
      return discards
    },
    get restores() {
      return restores
    },
    started,
    failReady: (fail: boolean) => {
      readyFailure = fail
    },
    during: (save: () => void | Promise<void>) => {
      saving = save
    },
    uploading: (upload: () => void | Promise<void>) => {
      uploading = upload
    },
    get awake() {
      return awake
    },
    get baseline() {
      return baseline
    },
    get files() {
      return files
    },
    failRestore: (fail: boolean) => {
      restoreFailure = fail
    },
    failRestores: (count: number) => {
      restoreFailures = count
    },
    failWrite: (fail: boolean) => {
      writeFailure = fail
    },
    fail: (
      stage: Stage,
      left: number,
      message = 'We encountered an internal error. Please try again. (10001)',
    ) => {
      failures.set(stage, { left, message })
    },
    stop: () => {
      awake = false
      baseline = false
      ready = false
      files = new Map()
      held.reset()
      return Promise.resolve()
    },
  }
}

test('workbench files return after idle shutdown, with older snapshots retained', async () => {
  let bench = fixture()
  await bench.prepare()
  equal(bench.baseline, true)
  bench.files.set('/etc/notes', 'original')
  await bench.save()
  bench.stop()
  await bench.prepare()
  equal(bench.files.get('/etc/notes'), 'original')
  bench.files.set('/etc/notes', 'edited')
  await bench.save()
  equal(bench.objects.size, 4)
  bench.stop()
  await bench.prepare()
  equal(bench.files.get('/etc/notes'), 'edited')
})

test('a save with no file changed keeps no other archive', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'one')
  await bench.save()
  let held = [...bench.objects.keys()]
  bench.stop()
  await bench.prepare()
  await bench.shutdown(bench.stop)
  equal([...bench.objects.keys()], held)
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'one')
})

test('a save leaves its archive and the one before it', async () => {
  let bench = fixture()
  await bench.prepare()
  let save = async (text: string) => {
    bench.files.set('/workspace/report', text)
    await bench.save()
    return (bench.state.get('workbench:head') as Head).key
  }
  let archives = () =>
    [...bench.objects.keys()].filter((key) => key.endsWith('.tar.gz'))
  let one = await save('one')
  let two = await save('two')
  equal(archives(), [one, two])
  let three = await save('three')
  equal(archives(), [two, three])
  equal(bench.objects.size, 4)
  let held = await bench.held()
  equal([held.head?.files.at(-1)?.key, held.previous], [three, [two]])
  bench.stop()
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'three')
})

test('a save cut before its head moved never costs the current archive', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'one')
  await bench.save()
  bench.files.set('/workspace/report', 'two')
  await bench.save()
  let { key } = bench.state.get('workbench:head') as Head
  // Where such a cut leaves the list: the head itself is on it.
  let listed = bench.state.get('workbench:previous') as string[]
  bench.state.set('workbench:previous', [...listed, key])
  bench.files.set('/workspace/report', 'three')
  await bench.save()
  equal(bench.objects.has(key), true)
  equal(
    (bench.state.get('workbench:previous') as { key: string }[]).map((
      { key },
    ) => key),
    [key],
  )
  equal(bench.objects.has(listed[0]), false)
})

test('a v2 snapshot restores its ordered archives before the container is ready', async () => {
  let bench = fixture()
  let first = '11111111-1111-4111-8111-111111111111.tar.gz'
  let second = '22222222-2222-4222-8222-222222222222.tar.gz'
  let key = (name: string) => `workbench/person-space/${name}`
  let firstBytes = new TextEncoder().encode(
    JSON.stringify([['/workspace/report', 'base']]),
  )
  let secondBytes = new TextEncoder().encode(
    JSON.stringify([['/workspace/report', 'increment']]),
  )
  bench.objects.set(key(first), firstBytes)
  bench.objects.set(key(second), secondBytes)
  bench.state.set('workbench:head', {
    version: 2,
    at: new Date().toISOString(),
    files: [
      { key: key(first), size: firstBytes.length },
      { key: key(second), size: secondBytes.length },
    ],
  })
  await bench.prepare()
  equal(bench.restores, 2)
  equal(bench.files.get('/workspace/report'), 'increment')
  equal(bench.started, ['increment'])
})

test('a v2 manifest address reads its ordered immutable archives', async () => {
  let bench = fixture()
  let archive = '33333333-3333-4333-8333-333333333333.tar.gz'
  let archiveKey = `workbench/person-space/${archive}`
  let archiveBytes = new TextEncoder().encode(
    JSON.stringify([['/workspace/report', 'manifest']]),
  )
  bench.objects.set(archiveKey, archiveBytes)
  let manifestKey =
    'workbench/person-space/44444444-4444-4444-8444-444444444444.snapshot.json'
  let manifestBytes = new TextEncoder().encode(JSON.stringify({
    version: 2,
    at: new Date().toISOString(),
    files: [{ key: archiveKey, size: archiveBytes.length }],
  }))
  bench.objects.set(manifestKey, manifestBytes)
  bench.state.set('workbench:head', {
    version: 2,
    key: manifestKey,
    size: manifestBytes.length,
    at: new Date().toISOString(),
  })
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'manifest')
})

test('an invalid archive in a chain fails before opening any archive', async () => {
  let bench = fixture()
  let name = '11111111-1111-4111-8111-111111111111.tar.gz'
  let bytes = new TextEncoder().encode(
    JSON.stringify([['/workspace/report', 'base']]),
  )
  bench.objects.set(`workbench/person-space/${name}`, bytes)
  bench.state.set('workbench:head', {
    version: 2,
    at: new Date().toISOString(),
    files: [
      { key: `workbench/person-space/${name}`, size: bytes.length },
      {
        key: 'workbench/other/22222222-2222-4222-8222-222222222222.tar.gz',
        size: 5,
      },
    ],
  })
  await throws(bench.prepare, 'workbench snapshot key is invalid')
  equal(bench.restores, 0)
  equal(bench.discards, 1)
})

test('a container gets ready once per start, after its files are back', async () => {
  let bench = fixture()
  await bench.use(() => Promise.resolve())
  bench.files.set('/workspace/report', 'kept')
  await bench.use(() => Promise.resolve())
  await bench.save()
  bench.stop()
  bench.failReady(true)
  await throws(() => bench.use(() => Promise.resolve()), 'launcher failed')
  bench.failReady(false)
  await bench.use(() => Promise.resolve())
  await bench.use(() => Promise.resolve())
  equal(bench.started, [undefined, 'kept'])
})

test('a failed recovery retries before allowing workspace access', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'unique')
  await bench.save()
  bench.stop()
  bench.failRestore(true)
  await throws(bench.prepare, 'restore failed')
  bench.failRestore(false)
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'unique')
})

test('a failed chain restore discards partial files and retries on an empty disk', async () => {
  let bench = fixture()
  let first = '11111111-1111-4111-8111-111111111111.tar.gz'
  let second = '22222222-2222-4222-8222-222222222222.tar.gz'
  let key = (name: string) => `workbench/person-space/${name}`
  let firstBytes = new TextEncoder().encode(
    JSON.stringify([['/workspace/report', 'base']]),
  )
  let secondBytes = new TextEncoder().encode(
    JSON.stringify([['/workspace/report', 'final']]),
  )
  bench.objects.set(key(first), firstBytes)
  bench.objects.set(key(second), secondBytes)
  bench.state.set('workbench:head', {
    version: 2,
    at: new Date().toISOString(),
    files: [
      { key: key(first), size: firstBytes.length },
      { key: key(second), size: secondBytes.length },
    ],
  })
  bench.failRestores(1)
  await throws(bench.prepare, 'restore failed')
  equal([bench.discards, bench.awake], [1, false])
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'final')
})

test('failed head persistence leaves unique bytes live and a durable recovery receipt', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'unique')
  bench.failWrite(true)
  await throws(bench.save, 'head write failed')
  equal(bench.awake, true)
  equal(bench.files.get('/workspace/report'), 'unique')
  equal(bench.objects.size, 2)
})

for (
  let [stage, failures, reads, aborted] of [
    ['createMultipartUpload', 2, 1, 0],
    ['uploadPart', 2, 1, 0],
    ['uploadPart', 3, 2, 1],
    ['complete', 1, 2, 1],
    ['put', 1, 1, 0],
  ] as const
) {
  test(`a snapshot recovers from ${failures} transient ${stage} failures`, async () => {
    let bench = fixture()
    await bench.prepare()
    bench.files.set('/workspace/report', 'unique')
    bench.fail(stage, failures)
    await bench.shutdown(bench.stop)
    equal(bench.waits.length, failures)
    equal(bench.waits.every((ms) => ms > 0), true)
    equal(bench.reads, reads)
    equal(bench.aborted, aborted)
    equal(bench.objects.size, 2)
    await bench.prepare()
    equal(bench.files.get('/workspace/report'), 'unique')
  })
}

let unspecified = 'Unspecified error (0)'
let idle = (bench: ReturnType<typeof fixture>) =>
  bench.idle(() => Promise.resolve(false), bench.stop)

test('a call arriving during an idle snapshot finds the container awake', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'unique')
  let reading: Promise<unknown> | undefined
  bench.during(() => {
    reading = bench.use(() =>
      Promise.resolve(bench.files.get('/workspace/report'))
    )
  })
  await idle(bench)
  equal(await reading, 'unique')
  equal([bench.awake, bench.restores], [true, 0])
  bench.during(() => {})
  await idle(bench)
  equal(bench.awake, false)
})

test('workspace calls wait for packing but not for the archive to be kept', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'before upload')
  let packing = Promise.withResolvers<void>()
  let packed = Promise.withResolvers<void>()
  let uploading = Promise.withResolvers<void>()
  let uploaded = Promise.withResolvers<void>()
  bench.during(() => {
    packing.resolve()
    return packed.promise
  })
  bench.uploading(() => {
    uploading.resolve()
    return uploaded.promise
  })
  let saving = idle(bench)
  await packing.promise
  let called = false
  let first = bench.use(() => {
    called = true
    equal(bench.files.get('/workspace/report'), 'before upload')
    bench.files.set('/workspace/report', 'during upload')
    return Promise.resolve()
  })
  await Promise.resolve()
  equal(called, false)
  packed.resolve()
  await uploading.promise
  await first
  // A second idle alarm must not put calls back behind the same upload.
  await idle(bench)
  equal(
    await bench.use(() =>
      Promise.resolve(bench.files.get('/workspace/report'))
    ),
    'during upload',
  )
  equal(bench.state.size, 0)
  uploaded.resolve()
  await saving
  equal(bench.awake, true)
  await idle(bench)
  equal(bench.awake, false)
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'during upload')
})

test('a later stop cannot replace an idle archive that is uploading', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'first')
  let uploading = Promise.withResolvers<void>()
  let uploaded = Promise.withResolvers<void>()
  bench.uploading(() => {
    uploading.resolve()
    return uploaded.promise
  })
  let saving = idle(bench)
  await uploading.promise
  await bench.use(() => {
    bench.files.set('/workspace/report', 'last')
    return Promise.resolve()
  })
  let stopping = bench.shutdown(bench.stop)
  await Promise.resolve()
  equal([bench.reads, bench.awake], [1, true])
  uploaded.resolve()
  await Promise.all([saving, stopping])
  equal([bench.reads, bench.awake], [2, false])
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'last')
})

test('idle shutdown retries an unspecified R2 part error in the same upload', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'latest')
  bench.fail('uploadPart', 1, unspecified)
  await idle(bench)
  equal([bench.waits.length, bench.reads, bench.aborted], [1, 1, 0])
  equal(bench.awake, false)
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'latest')
})

test('idle shutdown preserves live work and the previous head if R2 parts keep failing', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'previous')
  await bench.save()
  let before = [...bench.state], objects = [...bench.objects]
  bench.files.set('/workspace/report', 'latest')
  bench.fail('uploadPart', 3, unspecified)
  await throws(() => idle(bench), unspecified)
  equal(bench.aborted, 1)
  equal(bench.awake, true)
  equal(bench.files.get('/workspace/report'), 'latest')
  equal([...bench.state], before)
  equal([...bench.objects], objects)
  await idle(bench)
  equal(bench.awake, false)
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'latest')
})

test('an exhausted snapshot leaves the previous head and the running workbench intact', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'previous')
  await bench.save()
  let head = [...bench.state]
  let objects = [...bench.objects]
  bench.files.set('/workspace/report', 'latest')
  bench.fail('complete', 3)
  await throws(() => bench.shutdown(bench.stop), 'internal error')
  equal(bench.awake, true)
  equal(bench.files.get('/workspace/report'), 'latest')
  equal([...bench.state], head)
  equal([...bench.objects], objects)
  await bench.shutdown(bench.stop)
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'latest')
})

test('disposal of a stopped workbench does not recreate its filesystem', async () => {
  let bench = fixture()
  await bench.save()
  equal(bench.awake, false)
  equal(bench.objects.size, 0)
})

test('a workspace call arriving during shutdown restores before reading', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'unique')
  let started = Promise.withResolvers<void>()
  let resume = Promise.withResolvers<void>()
  let stopping = bench.shutdown(async () => {
    started.resolve()
    await resume.promise
    bench.stop()
  })
  await started.promise
  let reading = bench.use(() =>
    Promise.resolve(bench.files.get('/workspace/report'))
  )
  resume.resolve()
  await stopping
  equal(await reading, 'unique')
})

test('a slow workspace operation leaves other calls free and defers snapshots', async () => {
  let bench = fixture()
  let started = Promise.withResolvers<void>()
  let resume = Promise.withResolvers<void>()
  let writing = bench.use(async () => {
    started.resolve()
    await resume.promise
    bench.files.set('/workspace/note', 'kept')
  })
  await started.promise
  await bench.use(() => Promise.resolve())
  await bench.idle(() => Promise.resolve(false), bench.stop)
  equal(bench.awake, true)
  let stopping = bench.shutdown(bench.stop)
  resume.resolve()
  await Promise.all([writing, stopping])
  equal(bench.awake, false)
  equal(
    await bench.use(() => Promise.resolve(bench.files.get('/workspace/note'))),
    'kept',
  )
})

test('idle shutdown skips running processes and restores files after they finish', async () => {
  let bench = fixture()
  let busy = true
  let idle = () => bench.idle(() => Promise.resolve(busy), bench.stop)
  await bench.use(() =>
    Promise.resolve(bench.files.set('/workspace/note', 'kept'))
  )
  await idle()
  equal(bench.awake, true)
  busy = false
  await idle()
  equal(bench.awake, false)
  equal(
    await bench.use(() => Promise.resolve(bench.files.get('/workspace/note'))),
    'kept',
  )
})

test('an alarm that waited for workspace activity leaves a fresh idle window', async () => {
  let bench = fixture()
  let started = Promise.withResolvers<void>()
  let finished = Promise.withResolvers<void>()
  let writing = bench.use(async () => {
    started.resolve()
    await finished.promise
    bench.files.set('/workspace/note', 'kept')
  })
  await started.promise
  let idle = () => bench.idle(() => Promise.resolve(false), bench.stop)
  let expiring = idle()
  finished.resolve()
  await writing
  await expiring
  equal(bench.awake, true)
  await idle()
  equal(bench.awake, false)
})

test('confirmed purge removes snapshots and receipt after stopping the workbench', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'unique')
  await bench.save()
  bench.objects.set('workbench/another-person/keep', new Uint8Array([1]))
  bench.objects.set('.trash/workbench/person-space/old', new Uint8Array([1]))
  await bench.purge(() => {
    bench.stop()
    return Promise.resolve()
  })
  equal([...bench.objects.keys()], ['workbench/another-person/keep'])
  equal(bench.state.size, 0)
  await bench.prepare()
  equal(bench.files.size, 0)
})

test('a container reads and writes only its own archives', async () => {
  let key = 'a9560c84-ae13-421c-96dc-34bd72357834.tar.gz'
  let reads: string[] = []
  let bytes = Uint8Array.of(0, 128, 255)
  let bucket = {
    get: (path: string) => {
      reads.push(path)
      return Promise.resolve({
        body: new Blob([bytes]).stream(),
        size: bytes.length,
      })
    },
    resumeMultipartUpload: (path: string, upload: string) => ({
      uploadPart: (partNumber: number, part: Uint8Array) => {
        reads.push(`${path} ${upload} ${part}`)
        return Promise.resolve({ partNumber, etag: 'tag' })
      },
    }),
  }
  let get = (path: string, method = 'GET') =>
    snapshot(
      bucket,
      'mine',
      new Request(`http://${RECOVERY_HOST}/${path}`, {
        method,
        body: method == 'PUT' ? bytes : undefined,
      }),
    )
  equal((await get(`others/${key}`)).status, 404)
  equal((await get(key, 'DELETE')).status, 405)
  equal((await get(key, 'PUT')).status, 400)
  equal((await get(`others/${key}?upload=u&part=1`, 'PUT')).status, 404)
  let reply = await get(key)
  equal(reply.headers.get('Content-Length'), '3')
  equal([...await reply.bytes()], [0, 128, 255])
  let sent = await get(`${key}?upload=u&part=2`, 'PUT')
  equal(await sent.json(), { partNumber: 2, etag: 'tag' })
  equal(reads, [
    `workbench/mine/${key}`,
    `workbench/mine/${key} u 0,128,255`,
  ])
})

test('an archive is served as the bucket streams it, whole or from a byte', async () => {
  let key = `${crypto.randomUUID()}.tar.gz`
  let bodies: ReadableStream[] = []
  let asked: unknown[] = []
  let get = (range?: string) =>
    snapshot(
      {
        get: (_key, options) => {
          asked.push(options)
          let from = options?.range.offset ?? 0
          let body = new Blob([Uint8Array.of(1, 2, 3, 4, 5).slice(from)])
            .stream()
          bodies.push(body)
          return Promise.resolve({ body, size: 5 })
        },
        resumeMultipartUpload: () => {
          throw new Error('unexpected upload')
        },
      },
      'mine',
      new Request(`http://${RECOVERY_HOST}/${key}`, {
        headers: range ? { range } : {},
      }),
    )
  let whole = await get()
  // Code between the bucket and the container would hold what passes.
  equal(whole.body === bodies[0], true)
  equal([whole.status, whole.headers.get('content-length')], [200, '5'])
  let rest = await get('bytes=3-')
  equal(rest.body === bodies[1], true)
  equal([
    rest.status,
    rest.headers.get('content-length'),
    rest.headers.get('content-range'),
  ], [206, '2', 'bytes 3-4/5'])
  equal(await rest.bytes(), Uint8Array.of(4, 5))
  equal(asked, [undefined, { range: { offset: 3 } }])
})

// The recovery script, run over a directory standing in for the container's /.
let sh = async (command: string) => {
  let out = await new Deno.Command('sh', { args: ['-c', command] }).output()
  let text = new TextDecoder()
  return {
    exitCode: out.code,
    stdout: text.decode(out.stdout),
    stderr: text.decode(out.stderr),
  }
}
/** What a container's private host does, over a bucket held in memory. */
let hosted = () => {
  let archives = new Map<string, Uint8Array<ArrayBuffer>>()
  let sizes: number[] = []
  let refusals = 0
  let cuts: number[] = []
  let parts = new Map<number, Uint8Array<ArrayBuffer>>()
  let bucket = {
    get: (key: string, options?: { range: { offset: number } }) => {
      let found = archives.get(key)
      if (!found) return Promise.resolve(null)
      let left = found.subarray(options?.range.offset ?? 0)
      let cut = cuts.shift()
      let body = cut == null
        ? new Blob([left]).stream()
        : new Blob([left.subarray(0, cut)]).stream().pipeThrough(
          new TransformStream({
            flush: () => {
              throw new Error('cut')
            },
          }),
        )
      return Promise.resolve({ body, size: found.length })
    },
    resumeMultipartUpload: () => ({
      uploadPart: (partNumber: number, bytes: Uint8Array) => {
        if (refusals) {
          refusals--
          return Promise.reject(new Error('refused'))
        }
        parts.set(partNumber, new Uint8Array(bytes))
        return Promise.resolve({ partNumber, etag: `tag ${partNumber}` })
      },
    }),
  }
  let server = Deno.serve(
    { port: 0, hostname: '127.0.0.1', onListen: () => {} },
    (request) => snapshot(bucket, 'mine', request),
  )
  let origin = `http://127.0.0.1:${server.addr.port}`
  let local = (root: string, exec = sh) => {
    let fs = filesystem({ live: () => true, exec }, root, origin)
    let restored = (identity: string) => {
      if (!fs.restored) {
        throw new Error('filesystem restore finalizer is missing')
      }
      return fs.restored(identity)
    }
    return {
      ...fs,
      restored,
      /** Save as the object does: begin an upload, then join its parts. */
      save: async (expectedIdentity = '', candidateIdentity = '') => {
        parts.clear()
        let name = `${crypto.randomUUID()}.tar.gz`
        let identity = candidateIdentity || crypto.randomUUID()
        let sent = await fs.save(name, 'an+upload', expectedIdentity, identity)
        let joined = await new Blob(
          sent.parts.map(({ partNumber, etag }) => {
            equal(etag, `tag ${partNumber}`)
            return parts.get(partNumber)!
          }),
        ).bytes()
        equal(joined.length, sent.size)
        sizes = sent.parts.map((p) => parts.get(p.partNumber)!.length)
        archives.set(`workbench/mine/${name}`, joined)
        return { name, size: sent.size, bytes: joined, identity }
      },
      commit: (identity: string) => fs.run('commit', identity),
    }
  }
  return {
    local,
    get sizes() {
      return sizes
    },
    refuse: (times: number) => void (refusals = times),
    /** Drop the next downloads, each after so many bytes. */
    cut: (...after: number[]) => void (cuts = after),
    [Symbol.asyncDispose]: () => server.shutdown(),
  }
}
let image = async (root: string, files: Record<string, string>) => {
  for (let [name, text] of Object.entries(files)) {
    let dir = `${root}/${name}`.replace(/\/[^/]*$/, '')
    await Deno.mkdir(dir, { recursive: true })
    await Deno.writeTextFile(`${root}/${name}`, text)
  }
}
let listed = async (root: string, dir = ''): Promise<string[]> => {
  let names: string[] = []
  for await (let e of Deno.readDir(`${root}/${dir}`)) {
    let name = dir ? `${dir}/${e.name}` : e.name
    if (name == '.yak-recovery') continue
    names.push(...e.isDirectory ? await listed(root, name) : [name])
  }
  return names.sort()
}

test('a woken sandbox gets back its changed files and deletions, without caches', async () => {
  await using host = hosted()
  let { local } = host
  let made = await Deno.makeTempDir()
  try {
    let base = {
      'etc/conf': 'image',
      'etc/gone': 'image',
      'tmp/seed': 'image',
      'var/cache/apt/seed': 'image',
    }
    let [was, woken] = [`${made}/was`, `${made}/woken`]
    for (let root of [was, woken]) {
      await image(root, base)
      equal(await local(root).run('fresh'), 'fresh')
    }
    await image(was, {
      'etc/conf': 'edited',
      'workspace/notes': 'kept',
      'tmp/scratch': 'temporary',
      'var/cache/apt/pkg.deb': 'cached',
      'root/.npm/_cacache/blob': 'cached',
      'root/.cache/ms-playwright/chrome': 'cached',
    })
    await Deno.remove(`${was}/etc/gone`)
    let { name, size } = await local(was).save()
    let fs = local(woken)
    let said = await fs.restore(name, size)
    equal(typeof JSON.parse(said).restoreMs, 'number')
    equal(await listed(woken), [
      'etc/conf',
      'tmp/seed',
      'var/cache/apt/seed',
      'workspace/notes',
    ])
    equal(await Deno.readTextFile(`${woken}/etc/conf`), 'edited')
    let warnings: unknown[][] = []
    let warn = console.warn
    console.warn = (...args: unknown[]) => void warnings.push(args)
    try {
      let failure = await throws(
        () => fs.restore(name, size + 1),
        'workbench snapshot is incomplete',
      ) as Error
      equal(failure.message.includes('workbench restore progress'), false)
      match(warnings, [[
        'workbench snapshot restore interrupted',
        { phase: 'drain', bytes: size, expected: size + 1, curlExit: 0 },
      ]])
    } finally {
      console.warn = warn
    }

    await Deno.remove(`${woken}/.yak-recovery/baseline.json`)
    await Deno.writeTextFile(
      `${woken}/workspace/notes`,
      'after missing baseline',
    )
    let repaired = await fs.save()
    equal(await Deno.readTextFile(`${woken}/.yak-recovery/baseline.json`), '{}')
    await local(was).restore(repaired.name, repaired.size)
    equal(
      await Deno.readTextFile(`${was}/workspace/notes`),
      'after missing baseline',
    )
  } finally {
    await Deno.remove(made, { recursive: true })
  }
})

test('a restored sandbox saves again only once a file changes', async () => {
  await using host = hosted()
  let { local } = host
  let made = await Deno.makeTempDir()
  try {
    let [was, woken] = [`${made}/was`, `${made}/woken`]
    for (let root of [was, woken]) {
      await image(root, { 'etc/conf': 'image' })
      equal(await local(root).run('fresh'), 'fresh')
    }
    await image(was, { 'workspace/notes': 'kept' })
    let { name, size } = await local(was).save()
    let fs = local(woken)
    await fs.restore(name, size)
    equal(await fs.run('changed'), 'unchanged')
    // A file made and gone leaves the folder's times moved and nothing else.
    await image(woken, { 'workspace/passing': 'x' })
    await Deno.remove(`${woken}/workspace/passing`)
    equal(await fs.run('changed'), 'unchanged')
    await image(woken, { 'workspace/notes': 'edit' })
    equal(await fs.run('changed'), 'changed')
    await fs.save()
    // Never reported kept, so it is saved again.
    equal(await fs.run('changed'), 'changed')
    await fs.run('saved')
    equal(await fs.run('changed'), 'unchanged')
    await Deno.remove(`${woken}/etc/conf`)
    equal(await fs.run('changed'), 'changed')
  } finally {
    await Deno.remove(made, { recursive: true })
  }
})

test('a snapshot skips entries it cannot read instead of failing', async () => {
  await using host = hosted()
  let { local } = host
  let root = await Deno.makeTempDir()
  try {
    await Deno.writeTextFile(`${root}/notes`, 'kept')
    await Deno.mkdir(`${root}/sealed`, { mode: 0o000 })
    let fs = local(root)
    equal(await fs.run('fresh'), 'fresh')
    await Deno.writeTextFile(`${root}/notes`, 'edited')
    equal((await fs.save()).size > 0, true)
  } finally {
    await Deno.chmod(`${root}/sealed`, 0o700)
    await Deno.remove(root, { recursive: true })
  }
})

// Bug 27712ac6: a save that filled the disk left its partial archive there, so
// the commands after it had no room to write either.
test('a snapshot keeps every byte when an interrupted write left the baseline empty', async () => {
  await using host = hosted()
  let { local } = host
  let root = await Deno.makeTempDir()
  try {
    await Deno.mkdir(`${root}/.yak-recovery`)
    await Deno.writeTextFile(`${root}/.yak-recovery/baseline.json`, '')
    await Deno.writeTextFile(`${root}/notes`, 'kept')
    let fs = local(root)
    equal((await fs.save()).size > 0, true)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

test('a restored file the image already has is not kept again', async () => {
  await using host = hosted()
  let { local } = host
  let made = await Deno.makeTempDir()
  try {
    let [was, woken] = [`${made}/was`, `${made}/woken`]
    let lib = async (root: string) => {
      await image(root, { 'usr/lib/libx.so': 'lib' })
      await Deno.utime(`${root}/usr/lib/libx.so`, 1e9, 1e9)
    }
    await image(was, { 'etc/conf': 'image' })
    equal(await local(was).run('fresh'), 'fresh')
    await lib(was)
    let { name, size } = await local(was).save()
    await lib(woken)
    let fs = local(woken)
    equal(await fs.run('fresh'), 'fresh')
    await fs.restore(name, size)
    let archive = `${made}/again.tar.gz`
    await Deno.writeFile(archive, (await fs.save()).bytes)
    let kept = (await sh(`tar -tzf ${archive}`)).stdout.split('\n')
    equal(kept.includes('usr/lib/libx.so'), false)
  } finally {
    await Deno.remove(made, { recursive: true })
  }
})

test('committed scans pack deltas and restore replacements in order', async () => {
  await using host = hosted()
  let made = await Deno.makeTempDir()
  try {
    let was = `${made}/was`
    let woken = `${made}/woken`
    await image(was, {
      'work/file': 'aaaa',
      'work/tree/child': 'old',
      'work/gone': 'gone',
    })
    await image(woken, {
      'work/file': 'aaaa',
      'work/tree/child': 'old',
      'work/gone': 'gone',
    })
    let source = host.local(was)
    await source.run('fresh')
    let base = await source.save()
    await source.commit(base.identity)

    let file = `${was}/work/file`
    let stat = await Deno.stat(file)
    await Deno.writeTextFile(file, 'bbbb')
    await Deno.utime(file, stat.atime!, stat.mtime!)
    await Deno.remove(`${was}/work/tree`, { recursive: true })
    await Deno.symlink('file', `${was}/work/tree`)
    await Deno.remove(`${was}/work/gone`)
    let delta = await source.save(base.identity, crypto.randomUUID())
    // Read the packed upload through a throwaway tar file.
    await Deno.writeFile(`${made}/delta.tar.gz`, delta.bytes)
    let entries = (await sh(`tar -tzf ${made}/delta.tar.gz`)).stdout
    equal(entries.includes('work/file'), true)
    equal(entries.includes('work/tree'), true)
    let inspect = await sh(
      `python3 -c 'import json,tarfile,sys; print(json.dumps(json.load(tarfile.open(sys.argv[1]).extractfile(".yak-recovery/deleted.json"))))' ${made}/delta.tar.gz`,
    )
    equal(inspect.stdout.includes('work/gone'), true)
    await source.commit(delta.identity)

    let restored = host.local(woken)
    await restored.run('fresh')
    await restored.restore(base.name, base.size)
    await restored.restore(delta.name, delta.size)
    await restored.restored(delta.identity)
    equal(await Deno.readTextFile(`${woken}/work/file`), 'bbbb')
    equal(await Deno.readLink(`${woken}/work/tree`), 'file')
    equal(
      await Deno.stat(`${woken}/work/gone`).then(() => true, () => false),
      false,
    )
  } finally {
    await Deno.remove(made, { recursive: true })
  }
})

test('a sandbox with no room for its archive is still saved, and restores from it', async () => {
  await using host = hosted()
  let made = await Deno.makeTempDir()
  try {
    let [was, woken] = [`${made}/was`, `${made}/woken`]
    // No file the save writes may pass 64 KB, where its archive is 11 MB.
    let cramped = host.local(was, (command) => sh(`ulimit -f 64; ${command}`))
    await Deno.mkdir(was)
    await Deno.mkdir(woken)
    equal(await cramped.run('fresh'), 'fresh')
    let part = 5 * 1024 * 1024
    let big = new Uint8Array(part * 2 + 1000)
    for (let at = 0; at < big.length; at += 65536) {
      crypto.getRandomValues(big.subarray(at, at + 65536))
    }
    await Deno.writeFile(`${was}/big`, big)
    // An archive an older save packed here is given back to the disk.
    await image(was, { '.yak-recovery/snapshot.tar.gz': 'old' })
    host.refuse(1)
    let { name, size } = await cramped.save('', '')
    equal(host.sizes.slice(0, 2), [part, part])
    equal(host.sizes.length, 3)
    let kept = async (root: string) =>
      (await Array.fromAsync(Deno.readDir(`${root}/.yak-recovery`)))
        .map((entry) => entry.name).sort()
    equal(await kept(was), ['baseline.json', 'pending.json', 'saved.json.next'])
    let fs = host.local(woken)
    await fs.run('fresh')
    await fs.restore(name, size)
    equal(await Deno.readFile(`${woken}/big`), big)
    equal(await kept(woken), ['baseline.json', 'saved.json'])
  } finally {
    await Deno.remove(made, { recursive: true })
  }
})

test('a restore cut partway goes on from its last byte, and gives up when none come', async () => {
  await using host = hosted()
  let made = await Deno.makeTempDir()
  try {
    let [was, woken] = [`${made}/was`, `${made}/woken`]
    await Deno.mkdir(was)
    await Deno.mkdir(woken)
    await host.local(was).run('fresh')
    let big = crypto.getRandomValues(new Uint8Array(65536))
    await Deno.writeFile(`${was}/big`, big)
    let { name, size } = await host.local(was).save()
    let fs = host.local(
      woken,
      (command) => sh(command.replace('time.sleep(self.idle)', 'pass')),
    )
    await fs.run('fresh')
    host.cut(30_000, 20_000)
    let { cuts } = JSON.parse(await fs.restore(name, size))
    equal(cuts.length, 2)
    equal(await Deno.readFile(`${woken}/big`), big)
    let warn = console.warn
    console.warn = () => {}
    try {
      host.cut(30_000, 0, 0, 0, 0)
      await throws(() => fs.restore(name, size), 'unexpected end of data')
    } finally {
      console.warn = warn
    }
  } finally {
    await Deno.remove(made, { recursive: true })
  }
})

test('a killed restore leaves its last download progress without changing the tracked error', async () => {
  await using host = hosted()
  let made = await Deno.makeTempDir()
  let warnings: unknown[][] = []
  let warn = console.warn
  try {
    let [was, woken] = [`${made}/was`, `${made}/woken`]
    await Deno.mkdir(was)
    await Deno.mkdir(woken)
    await host.local(was).run('fresh')
    await Deno.writeFile(
      `${was}/big`,
      crypto.getRandomValues(new Uint8Array(65536)),
    )
    let { name, size } = await host.local(was).save()
    let fs = host.local(woken, async (command) => {
      // Exit without running any Python exception handler, like an exec timeout.
      let out = await sh(
        command.replace('time.sleep(self.idle)', 'os._exit(124)'),
      )
      equal(out.exitCode, 124)
      return { ...out, stderr: out.stderr + 'Command timed out after 600000ms' }
    })
    host.cut(30_000)
    console.warn = (...args: unknown[]) => void warnings.push(args)
    let failure = await throws(
      () => fs.restore(name, size),
      'Command timed out after 600000ms',
    ) as Error
    equal(failure.message.includes('workbench restore progress'), false)
    match(warnings, [[
      'workbench snapshot restore interrupted',
      { phase: 'extract', bytes: 30_000, expected: size, exitCode: 124 },
    ]])
  } finally {
    console.warn = warn
    await Deno.remove(made, { recursive: true })
  }
})

test('a part refused every time fails the save with its reason', async () => {
  await using host = hosted()
  let root = await Deno.makeTempDir()
  try {
    let fs = host.local(root)
    await fs.run('fresh')
    await image(root, { notes: 'kept' })
    host.refuse(3)
    await throws(() => fs.save(), 'refused')
    equal((await fs.save()).size > 0, true)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

test('a workbench starts from an adopted archive, and never loses files to one', async () => {
  let old = fixture()
  await old.use(() =>
    Promise.resolve(old.files.set('/workspace/report', 'kept'))
  )
  await old.save()
  let head = old.state.get('workbench:head') as Head
  let made = fixture()
  made.objects.set(head.key, old.objects.get(head.key)!)
  await made.adopt(head)
  equal(
    await made.use(() => Promise.resolve(made.files.get('/workspace/report'))),
    'kept',
  )
  await throws(() => made.adopt(head), 'already has files')
})

test('a workbench starts from an adopted chain, and refuses one naming another container', async () => {
  let bench = fixture()
  let files = ['base', 'latest'].map((text, i) => {
    let name = `${String(i + 1).repeat(8)}-1111-4111-8111-111111111111.tar.gz`
    let key = `workbench/person-space/${name}`
    let bytes = new TextEncoder().encode(
      JSON.stringify([['/workspace/report', text]]),
    )
    bench.objects.set(key, bytes)
    return { key, size: bytes.length }
  })
  let at = '2026-12-31T00:00:00.000Z'
  let other = files.map((file) => ({
    ...file,
    key: file.key.replace('person-space', 'other'),
  }))
  await throws(
    () => bench.adopt({ version: 2, at, files: other }),
    'key is invalid',
  )
  await bench.adopt({ version: 2, at, files })
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'latest')
})

// A stop whose save is held until `finish`, its first caller already gone.
let left = async () => {
  let time = clock()
  let bench = fixture(time)
  await bench.prepare()
  bench.files.set('/workspace/report', 'latest')
  let began = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<void>()
  bench.during(() => {
    began.resolve()
    return finish.promise
  })
  let ask = () => bench.shutdown(bench.stop, 25_000)
  let gone = throws(ask, SAVING)
  await began.promise
  await time.advance(25_000)
  await gone
  return { bench, time, ask, finish }
}

test('a stop outlasting its caller goes on, and the next to ask joins it', async () => {
  let { bench, ask, finish } = await left()
  equal(bench.awake, true)
  let again = ask()
  finish.resolve()
  await again
  equal([bench.reads, bench.awake], [1, false])
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'latest')
})

test('a stop that fails with nobody waiting tells the next to ask, then runs afresh', async () => {
  let { bench, time, ask, finish } = await left()
  bench.failWrite(true)
  finish.resolve()
  await time.advance(0)
  await throws(ask, 'head write failed')
  equal([bench.reads, bench.awake], [1, true])
  bench.failWrite(false)
  await ask()
  equal(bench.awake, false)
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'latest')
})

test('a failed restore discards the container before the retry', async () => {
  let bench = fixture()
  await bench.prepare()
  bench.files.set('/workspace/report', 'unique')
  await bench.save()
  bench.stop()
  bench.failRestore(true)
  await throws(bench.prepare, 'restore failed')
  equal(bench.discards, 1)
  bench.failRestore(false)
  await bench.prepare()
  equal(bench.discards, 1)
  equal(bench.files.get('/workspace/report'), 'unique')
})
