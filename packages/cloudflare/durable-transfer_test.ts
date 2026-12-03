import { equal, test } from '@yaks/testing'
import { rebind, transfer } from './durable-transfer.ts'

test('a transfer takes only namespaces still owned by another Worker', () => {
  let store = { id: 'store-namespace', class: 'Store', script: 'store' }
  let builder = { id: 'builder-namespace', class: 'Builder', script: 'kernel' }
  let namespaces = [store, builder]
  equal(
    transfer(namespaces, [store.id], 'store', { next: 'unused' }),
    undefined,
  )
  equal(transfer(namespaces, [builder.id], 'builder', { next: 'split' }), {
    new_tag: 'split',
    steps: [{
      transferred_classes: [
        { from: 'Builder', from_script: 'kernel', to: 'Builder' },
      ],
    }],
  })
  equal(
    transfer(namespaces, [store.id, builder.id], 'kernel', {
      current: 'before',
      next: 'return',
    }),
    {
      old_tag: 'before',
      new_tag: 'return',
      steps: [{
        transferred_classes: [
          { from: 'Store', from_script: 'store', to: 'Store' },
        ],
      }],
    },
  )
})

test('the receiving Worker binds its class locally and its peers externally', () => {
  let bindings = [
    { type: 'durable_object_namespace', name: 'STORE', class_name: 'Store' },
    {
      type: 'durable_object_namespace',
      name: 'BUILDER',
      class_name: 'Builder',
    },
  ] as const
  let owners = { Store: 'store', Builder: 'kernel' }
  equal(rebind(bindings, owners, 'store'), [
    bindings[0],
    { ...bindings[1], script_name: 'kernel' },
  ])
  equal(rebind(bindings, owners, 'kernel'), [
    { ...bindings[0], script_name: 'store' },
    bindings[1],
  ])
})
