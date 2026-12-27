import { equal, test, throws } from '@yaks/testing'
import {
  chunks,
  filesystem,
  type Head,
  KEEP_DAYS,
  recovery,
  RECOVERY_HOST,
  snapshot,
} from './recovery.ts'

type Stage = 'createMultipartUpload' | 'uploadPart' | 'complete' | 'put'

let fixture = () => {
  let state = new Map<string, unknown>()
  let objects = new Map<string, Uint8Array>()
  let files = new Map<string, string>()
  let awake = false
  let baseline = false
  let ready = false
  let archive = new Uint8Array()
  let restoreFailure = false
  let writeFailure = false
  let failures = new Map<Stage, { left: number; message: string }>()
  let waits: number[] = []
  let reads = 0
  let restores = 0
  let aborted = 0
  let saving: () => void | Promise<void> = () => {}
  let uploading: () => void | Promise<void> = () => {}
  let now = 0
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
    read: async function* () {
      reads++
      yield archive
    },
    restore: (name: string, size: number) => {
      if (restoreFailure) return Promise.reject(new Error('restore failed'))
      restores++
      let content = objects.get(`workbench/person-space/${name}`)!
      equal(content.length, size)
      files = new Map(JSON.parse(new TextDecoder().decode(content)))
      return Promise.resolve('')
    },
    run: async (mode: string, only?: string) => {
      awake = true
      if (mode == 'fresh' || mode == 'existing') {
        baseline = true
        return ready ? 'existing' : 'fresh'
      }
      if (mode == 'ready') ready = true
      if (mode == 'saved') kept = new TextDecoder().decode(archive)
      if (mode == 'save') {
        await saving()
        let holds = JSON.stringify([...files])
        if (only == 'changed' && holds == kept) {
          return 'unchanged'
        }
        archive = new TextEncoder().encode(holds)
        return String(archive.length)
      }
      return ''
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
    {
      createMultipartUpload: (key) => {
        let error = fault('createMultipartUpload')
        if (error) return Promise.reject(error)
        let parts: Uint8Array[] = []
        return Promise.resolve({
          uploadId: key,
          uploadPart: async (partNumber, bytes) => {
            await uploading()
            let error = fault('uploadPart')
            if (error) throw error
            parts.push(bytes)
            return { partNumber, etag: String(partNumber) }
          },
          complete: () => {
            let error = fault('complete')
            if (error) return Promise.reject(error)
            objects.set(key, parts[0])
            return Promise.resolve()
          },
          abort: () => {
            aborted++
            return Promise.resolve()
          },
        })
      },
      put: (key, content) => {
        let error = fault('put')
        if (error) return Promise.reject(error)
        objects.set(key, new TextEncoder().encode(content))
        return Promise.resolve()
      },
      list: ({ prefix }) =>
        Promise.resolve({
          objects: [...objects.keys()].filter((key) => key.startsWith(prefix))
            .map((key) => ({ key })),
          truncated: false,
        }),
      delete: (keys) => {
        for (let key of keys) objects.delete(key)
        return Promise.resolve()
      },
    },
    'person-space',
    (ms) => Promise.resolve(void waits.push(ms)),
    () => now,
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
    days: (n: number) => void (now += n * 86_400_000),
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

test('a replaced archive goes after its days, and the current one never does', async () => {
  let bench = fixture()
  await bench.prepare()
  let save = async (text: string) => {
    bench.files.set('/workspace/report', text)
    await bench.save()
  }
  await save('one')
  // The current archive's age is not what counts, only when it was replaced.
  bench.days(KEEP_DAYS * 3)
  await save('two')
  equal(bench.objects.size, 4)
  bench.days(KEEP_DAYS - 1)
  await save('three')
  equal(bench.objects.size, 6)
  bench.days(2)
  await save('four')
  equal(bench.objects.size, 6)
  bench.days(KEEP_DAYS * 3)
  bench.stop()
  await bench.prepare()
  equal(bench.files.get('/workspace/report'), 'four')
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

test('workspace calls wait for packing but not for the idle upload', async () => {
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
  bench.fail('uploadPart', 9, unspecified)
  await throws(() => idle(bench), unspecified)
  equal(bench.aborted, 3)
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
  await bench.purge(() => {
    bench.stop()
    return Promise.resolve()
  })
  equal([...bench.objects.keys()], ['workbench/another-person/keep'])
  equal(bench.state.size, 0)
  await bench.prepare()
  equal(bench.files.size, 0)
})

test('archive byte chunks are rebatched intact across file and multipart boundaries', async () => {
  let source = async function* () {
    yield new Uint8Array([0, 1])
    yield new Uint8Array([2, 3, 4, 5, 6, 7, 8])
    yield new Uint8Array([9])
  }
  let result = []
  for await (let part of chunks(source(), 4)) result.push([...part])
  equal(result, [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9]])
})

test('an outbound archive read streams bytes only from the calling container', async () => {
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
  }
  let get = (path: string, method = 'GET') =>
    snapshot(
      bucket,
      'mine',
      new Request(`http://${RECOVERY_HOST}/${path}`, { method }),
    )
  equal((await get(`others/${key}`)).status, 404)
  equal((await get(key, 'PUT')).status, 405)
  let reply = await get(key)
  equal(reply.headers.get('Content-Length'), '3')
  equal([...await reply.bytes()], [0, 128, 255])
  equal(reads, [`workbench/mine/${key}`])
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
let local = (root: string) =>
  filesystem(
    { live: () => true, exec: sh },
    async function* () {},
    root,
  )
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
    let size = await local(was).run('save')
    let archive = `file://${was}/.yak-recovery/snapshot.tar.gz`
    let fs = local(woken)
    let said = await fs.run('restore', archive, size)
    equal(typeof JSON.parse(said).restoreMs, 'number')
    equal(await listed(woken), [
      'etc/conf',
      'tmp/seed',
      'var/cache/apt/seed',
      'workspace/notes',
    ])
    equal(await Deno.readTextFile(`${woken}/etc/conf`), 'edited')
    await throws(() => fs.run('restore', archive, String(Number(size) + 1)))

    await Deno.remove(`${woken}/.yak-recovery/baseline.json`)
    await Deno.writeTextFile(
      `${woken}/workspace/notes`,
      'after missing baseline',
    )
    let repaired = await fs.run('save')
    equal(await Deno.readTextFile(`${woken}/.yak-recovery/baseline.json`), '{}')
    await local(was).run(
      'restore',
      `file://${woken}/.yak-recovery/snapshot.tar.gz`,
      repaired,
    )
    equal(
      await Deno.readTextFile(`${was}/workspace/notes`),
      'after missing baseline',
    )
  } finally {
    await Deno.remove(made, { recursive: true })
  }
})

test('a restored sandbox saves again only once a file changes', async () => {
  let made = await Deno.makeTempDir()
  try {
    let [was, woken] = [`${made}/was`, `${made}/woken`]
    for (let root of [was, woken]) {
      await image(root, { 'etc/conf': 'image' })
      equal(await local(root).run('fresh'), 'fresh')
    }
    await image(was, { 'workspace/notes': 'kept' })
    let size = await local(was).run('save', 'changed')
    let fs = local(woken)
    await fs.run(
      'restore',
      `file://${was}/.yak-recovery/snapshot.tar.gz`,
      size,
    )
    equal(await fs.run('save', 'changed'), 'unchanged')
    // A file made and gone leaves the folder's times moved and nothing else.
    await image(woken, { 'workspace/passing': 'x' })
    await Deno.remove(`${woken}/workspace/passing`)
    equal(await fs.run('save', 'changed'), 'unchanged')
    await image(woken, { 'workspace/notes': 'edit' })
    equal(Number(await fs.run('save', 'changed')) > 0, true)
    // Never reported kept, so it is saved again.
    equal(Number(await fs.run('save', 'changed')) > 0, true)
    await fs.run('saved')
    equal(await fs.run('save', 'changed'), 'unchanged')
    await Deno.remove(`${woken}/etc/conf`)
    equal(Number(await fs.run('save', 'changed')) > 0, true)
  } finally {
    await Deno.remove(made, { recursive: true })
  }
})

test('a snapshot skips entries it cannot read instead of failing', async () => {
  let root = await Deno.makeTempDir()
  try {
    await Deno.writeTextFile(`${root}/notes`, 'kept')
    await Deno.mkdir(`${root}/sealed`, { mode: 0o000 })
    let fs = local(root)
    equal(await fs.run('fresh'), 'fresh')
    await Deno.writeTextFile(`${root}/notes`, 'edited')
    equal(Number(await fs.run('save')) > 0, true)
  } finally {
    await Deno.chmod(`${root}/sealed`, 0o700)
    await Deno.remove(root, { recursive: true })
  }
})

// Bug 27712ac6: a save that filled the disk left its partial archive there, so
// the commands after it had no room to write either.
test('a save that runs out of room gives back what its archive took', async () => {
  let root = await Deno.makeTempDir()
  try {
    equal(await local(root).run('fresh'), 'fresh')
    let noise = crypto.getRandomValues(new Uint8Array(60_000))
    for (let n of [1, 2, 3, 4]) {
      await Deno.writeFile(`${root}/noise${n}`, noise)
    }
    // A file size limit stands in for the full disk: the write fails midway.
    let full = filesystem(
      { live: () => true, exec: (command) => sh(`ulimit -f 128; ${command}`) },
      async function* () {},
      root,
    )
    await throws(() => full.run('save'), 'File too large')
    let left = [...Deno.readDirSync(`${root}/.yak-recovery`)].map((e) => e.name)
    equal(left, ['baseline.json'])
    equal(Number(await local(root).run('save')) > 0, true)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

test('a snapshot keeps every byte when an interrupted write left the baseline empty', async () => {
  let root = await Deno.makeTempDir()
  try {
    await Deno.mkdir(`${root}/.yak-recovery`)
    await Deno.writeTextFile(`${root}/.yak-recovery/baseline.json`, '')
    await Deno.writeTextFile(`${root}/notes`, 'kept')
    let fs = local(root)
    equal(Number(await fs.run('save')) > 0, true)
  } finally {
    await Deno.remove(root, { recursive: true })
  }
})

test('a restored file the image already has is not kept again', async () => {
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
    let size = await local(was).run('save')
    await lib(woken)
    let fs = local(woken)
    equal(await fs.run('fresh'), 'fresh')
    let archive = `${woken}/.yak-recovery/snapshot.tar.gz`
    await fs.run('restore', `file://${was}/.yak-recovery/snapshot.tar.gz`, size)
    await fs.run('save')
    let kept = (await sh(`tar -tzf ${archive}`)).stdout.split('\n')
    equal(kept.includes('usr/lib/libx.so'), false)
  } finally {
    await Deno.remove(made, { recursive: true })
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
