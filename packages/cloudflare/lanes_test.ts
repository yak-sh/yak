// What a deploy prepares at once settles before its files are removed.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { preflight, readiness } from './lanes.ts'

test('deploy prerequisites generate while npm is pending and settle before writes', async () => {
  let dependencies = Promise.withResolvers<boolean>()
  let web = Promise.withResolvers<void>()
  let catalog = Promise.withResolvers<void>()
  let started: string[] = [], settled = false
  let made = readiness({
    dependencies: () => {
      started.push('npm')
      return dependencies.promise
    },
    web: () => {
      started.push('web')
      return web.promise
    },
    catalog: () => {
      started.push('catalog')
      return catalog.promise
    },
  })
  let failure = Error('catalog failed')
  let outcome = made.all.then(() => null, (error) => error).then((error) => {
    settled = true
    return error
  })
  try {
    await Promise.resolve()
    assertEquals(started, ['npm', 'web', 'catalog'])
    dependencies.resolve(false)
    assertEquals(await made.dependencies, false)
    catalog.reject(failure)
    await Promise.resolve()
    assertEquals(settled, false)
    web.resolve()
    assertEquals(await outcome, failure)
  } finally {
    dependencies.resolve(false)
    web.resolve()
    catalog.resolve()
    await outcome
  }
})

for (let failed of ['web', 'catalog', 'cli', 'client'] as const) {
  test(`failed ${failed} generation settles prepared Workers without uploading`, async () => {
    let web = Promise.withResolvers<void>()
    let catalog = Promise.withResolvers<void>()
    let cli = Promise.withResolvers<void>()
    let client = Promise.withResolvers<void>()
    let lanes = { web, catalog, cli, client }
    let failure = Error(`${failed} failed`)
    let made = readiness({
      dependencies: () => Promise.resolve(false),
      web: () => web.promise,
      catalog: () => catalog.promise,
      cli: () => cli.promise,
      client: () => client.promise,
    })
    let prepared = Promise.withResolvers<void>()
    let removed = false, uploaded = false
    let deploy = preflight(
      () => made.dependencies,
      () => Promise.resolve(true),
      () => {
        prepared.resolve()
        return Promise.resolve({ remove: () => removed = true })
      },
      () => {
        uploaded = true
        return Promise.resolve(0)
      },
      () => made.all,
    ).then((code) => ({ code }), (error) => ({ error }))
    try {
      await prepared.promise
      assertEquals(uploaded, false)
      lanes[failed].reject(failure)
      for (let [name, lane] of Object.entries(lanes)) {
        if (name != failed) lane.resolve()
      }
      assertEquals(await deploy, { error: failure })
      assertEquals(uploaded, false)
      assert(removed)
    } finally {
      web.resolve()
      catalog.resolve()
      cli.resolve()
      client.resolve()
      await deploy
    }
  })
}

test('kernel bundling overlaps the guard and uploads overlap the pending bundle', async () => {
  let ready = Promise.withResolvers<void>()
  let allowed = Promise.withResolvers<boolean>()
  let bundled = Promise.withResolvers<{ remove: () => void }>()
  let preparing = Promise.withResolvers<void>()
  let uploading = Promise.withResolvers<void>()
  let finish = Promise.withResolvers<number>()
  let started = false, removed = false
  let deploy = preflight(
    () => ready.promise,
    () => allowed.promise,
    () => {
      preparing.resolve()
      return bundled.promise
    },
    async (bundle) => {
      started = true
      uploading.resolve()
      await bundle
      return await finish.promise
    },
  )
  ready.resolve()
  await preparing.promise
  assertEquals(started, false)
  allowed.resolve(true)
  await uploading.promise
  bundled.resolve({ remove: () => removed = true })
  assertEquals(removed, false)
  finish.resolve(3)
  assertEquals(await deploy, 3)
  assert(removed)
})

for (let refusal of [false, Error('guard failed')]) {
  test(`a ${typeof refusal == 'boolean' ? 'refused' : 'failed'} guard settles the bundle and removes its artifact without uploading`, async () => {
    let allowed = Promise.withResolvers<boolean>()
    let bundle = Promise.withResolvers<{ remove: () => void }>()
    let preparing = Promise.withResolvers<void>()
    let removed = false, uploaded = false
    let deploy = preflight(
      () => Promise.resolve(),
      () => allowed.promise,
      () => {
        preparing.resolve()
        return bundle.promise
      },
      () => {
        uploaded = true
        return Promise.resolve(0)
      },
    ).then((code) => ({ code }), (error) => ({ error }))
    await preparing.promise
    if (refusal === false) allowed.resolve(false)
    else allowed.reject(refusal)
    bundle.resolve({ remove: () => removed = true })
    assertEquals(
      await deploy,
      refusal === false ? { code: 0 } : { error: refusal },
    )
    assertEquals(uploaded, false)
    assert(removed)
  })
}

test('a failed bundle settles uploads and a failed upload removes the bundle', async () => {
  for (let stage of ['bundle', 'upload']) {
    let failure = Error(stage)
    let other = Promise.withResolvers<void>()
    let started = Promise.withResolvers<void>()
    let removed = false, finished = false
    let deploy = preflight(
      () => Promise.resolve(),
      () => Promise.resolve(true),
      () =>
        stage == 'bundle'
          ? Promise.reject(failure)
          : Promise.resolve({ remove: () => removed = true }),
      async (bundle) => {
        // A sibling may still be uploading after the kernel bundle fails.
        let settled = Promise.allSettled([bundle, other.promise])
        started.resolve()
        await settled
        finished = true
        if (stage == 'upload') throw failure
        return 0
      },
    ).then((code) => ({ code }), (error) => ({ error }))
    await started.promise
    assertEquals(removed, false)
    other.resolve()
    assertEquals(await deploy, { error: failure })
    assert(finished)
    assertEquals(removed, stage == 'upload')
  }
})

test('failed readiness settles the guard and starts neither bundle nor upload', async () => {
  let allowed = Promise.withResolvers<boolean>()
  let inspecting = Promise.withResolvers<void>()
  let failure = Error('ready failed')
  let prepared = false, uploaded = false, inspected = false
  let deploy = preflight(
    () => Promise.reject(failure),
    async () => {
      inspecting.resolve()
      await allowed.promise
      inspected = true
      return true
    },
    () => {
      prepared = true
      return Promise.resolve({ remove: () => {} })
    },
    () => {
      uploaded = true
      return Promise.resolve(0)
    },
  ).then((code) => ({ code }), (error) => ({ error }))
  await inspecting.promise
  allowed.resolve(true)
  assertEquals(await deploy, { error: failure })
  assert(inspected)
  assertEquals(prepared, false)
  assertEquals(uploaded, false)
})

test('each sibling prepares beside the kernel and uploads as soon as its own preparation and guard permit', async () => {
  let ready = Promise.withResolvers<void>()
  let allowed = Promise.withResolvers<boolean>()
  let lanes = ['outbound', 'compiler', 'kernel'].map((name) => ({
    name,
    prepared: Promise.withResolvers<{ remove: () => void }>(),
    uploading: Promise.withResolvers<void>(),
  }))
  let preparing: string[] = [], uploaded: string[] = [], removed: string[] = []
  let deploys = lanes.map((lane) =>
    preflight(
      () => ready.promise,
      () => allowed.promise,
      () => {
        preparing.push(lane.name)
        return lane.prepared.promise
      },
      async (prepared) => {
        await prepared
        uploaded.push(lane.name)
        lane.uploading.resolve()
        return 0
      },
    )
  )
  try {
    ready.resolve()
    for (let i = 0; i < 8; i++) await Promise.resolve()
    assertEquals(preparing, lanes.map((lane) => lane.name))
    assertEquals(uploaded, [])
    allowed.resolve(true)
    for (let lane of lanes) {
      lane.prepared.resolve({ remove: () => removed.push(lane.name) })
      await lane.uploading.promise
      assertEquals(uploaded.at(-1), lane.name)
      assertEquals(uploaded.length, lanes.indexOf(lane) + 1)
    }
    assertEquals(await Promise.all(deploys), [0, 0, 0])
    assertEquals(removed.toSorted(), lanes.map((lane) => lane.name).toSorted())
  } finally {
    allowed.resolve(true)
    for (let lane of lanes) lane.prepared.resolve({ remove: () => {} })
    await Promise.allSettled(deploys)
  }
})
