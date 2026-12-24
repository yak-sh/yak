import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import {
  bindObjectHosts,
  objectHostConfig,
  objectOwners,
} from './object-hosts.ts'

let local = (): { class_name: string; name: string; script_name?: string } => ({
  class_name: 'Store',
  name: 'STORE',
})

test('a caller follows the bound namespace through transfer and return', () => {
  let bindings = [{ name: 'STORE', namespace_id: 'existing' }]
  let ns = (id: string, script: string) => ({ id, script, class: 'Store' })
  let config = {
    durable_objects: { bindings: [local()] },
    env: {
      staging: { durable_objects: { bindings: [local()] } },
    },
  }
  let owners = objectOwners('yak-staging', [
    ns('existing', 'yak-store-staging'),
    ns('other-environment', 'yak-store'),
  ], bindings)
  bindObjectHosts(config, 'staging', owners)
  assertEquals(config.durable_objects.bindings, [local()])
  assertEquals(config.env.staging.durable_objects.bindings, [{
    ...local(),
    script_name: 'yak-store-staging',
  }])
  assertEquals(
    objectOwners('yak-staging', [
      ns('existing', 'yak-staging'),
      ns('other-environment', 'yak-store'),
    ], bindings),
    {},
  )
})

test('the Builder owns its update policy and binds to peer and kernel services', () => {
  let config = objectHostConfig(
    {
      account_id: 'account',
      compatibility_flags: ['nodejs_compat', 'new_module_registry'],
      env: {
        staging: {
          routes: ['example.test'],
          vars: { APEX: 'yaks.fyi' },
          services: [{ binding: 'FILES', service: 'yak-staging' }],
          durable_objects: {
            bindings: [
              local(),
              { name: 'BUILDER', class_name: 'Builder' },
              { name: 'OUTLAST', class_name: 'Outlast' },
            ],
          },
          workflows: [{ name: 'posters', class_name: 'Poster' }],
          queues: { consumers: [{}], producers: [{ queue: 'errors' }] },
        },
      },
    },
    'staging',
    'yak-staging',
    'Builder',
    {
      Store: 'yak-store-staging',
      Builder: 'yak-builder-staging',
    },
  )
  assertEquals(config.name, 'yak-builder-staging')
  assertEquals(config.compatibility_flags, ['nodejs_compat'])
  assertEquals(config.vars, {
    APEX: 'yaks.fyi',
    WORKER_NAME: 'yak-builder-staging',
  })
  assertEquals(config.durable_objects, {
    code_update_strategy: { mode: 'deferred', max_delay: 1800 },
    bindings: [
      { ...local(), script_name: 'yak-store-staging' },
      { name: 'BUILDER', class_name: 'Builder' },
      { name: 'OUTLAST', class_name: 'Outlast', script_name: 'yak-staging' },
    ],
  })
  assertEquals(config.services, [
    { binding: 'FILES', service: 'yak-staging' },
    { binding: 'ASSETS', service: 'yak-staging', entrypoint: 'ObjectAssets' },
  ])
  assertEquals(config.workflows, [{
    name: 'posters',
    class_name: 'Poster',
    script_name: 'yak-staging',
  }])
  assertEquals(config.queues, { producers: [{ queue: 'errors' }] })
})

test('a host binds only the kernel objects the serving kernel binds', () => {
  let config = {
    durable_objects: {
      bindings: [
        local(),
        { name: 'OUTLAST', class_name: 'Outlast' },
        { name: 'PAGE_GRAPH', class_name: 'PageGraph' },
      ],
    },
  }
  let bound = (standing?: string[]) =>
    objectHostConfig(config, undefined, 'yak', 'Store', {
      Store: 'yak-store',
    }, standing).durable_objects.bindings?.map((b) => b.name)
  assertEquals(bound(['STORE', 'OUTLAST']), ['STORE', 'OUTLAST'])
  assertEquals(bound(['OUTLAST']), ['STORE', 'OUTLAST'])
  assertEquals(bound(), ['STORE', 'OUTLAST', 'PAGE_GRAPH'])
})
