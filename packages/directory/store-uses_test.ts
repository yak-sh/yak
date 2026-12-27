import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { storeUses, type StoreUsesHost } from './store-uses.ts'

// Counts the receipts a store would send, through a sender that reaches nobody.
let made = (lent: Partial<StoreUsesHost> = {}) => {
  let sent = 0
  let uses = storeUses({
    app: () => 'a',
    preview: () => false,
    sender: () => (sent++, {}),
    keep: () => {},
    ...lent,
  })
  return { uses, sent: () => sent }
}
let asking = (...names: string[]) =>
  new Request('https://store/query', {
    headers: Object.fromEntries(names.map((name) => [`x-yak-${name}`, '1'])),
  })

test('only a person asking an app uses it', () => {
  let { uses, sent } = made()
  uses.serving(asking(), () => uses.used())
  assertEquals(sent(), 1)
  for (let name of ['kernel', 'administrative', 'observe']) {
    uses.serving(asking(name), () => uses.used())
  }
  uses.maintenance(() => uses.used(true))
  assertEquals(sent(), 1)
  uses.serving(asking('kernel'), () => uses.used(true))
  assertEquals(sent(), 2)
})

test('a preview and a store with no app send no use', () => {
  for (let lent of [{ preview: () => true }, { app: () => null }]) {
    let { uses, sent } = made(lent)
    uses.used(true)
    assertEquals(sent(), 0)
  }
})

test('upkeep an administrator set off stays theirs', () => {
  let { uses } = made()
  uses.serving(asking('administrative'), () =>
    uses.maintenance(() => {
      assertEquals(uses.administrative(), true)
      assertEquals(uses.maintaining(), true)
    }))
})

test('only a retired spelling is told', () => {
  let { uses, sent } = made()
  uses.spoke('.drill ?doc')
  uses.spoke(7)
  assertEquals(sent(), 0)
  uses.spoke('.drill!')
  assertEquals(sent(), 1)
})
