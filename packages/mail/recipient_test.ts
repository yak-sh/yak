import { type Bundle, graph } from '@yaks/graph'
import { type Line, line as ql } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { mailDoc } from './comp.ts'
import { recipients } from './recipient.ts'

let vocab = loadVocab([
  mailDoc,
  {
    $defs: {
      individual: { component: true, type: 'object' },
      form: {
        component: true,
        type: 'object',
        properties: { notify: { type: 'array', items: { type: 'string' } } },
      },
    },
  },
])
let marked = async (...batches: Bundle[][]) => {
  let g = graph({ storage: ram(vocab), vocab, plugins: [recipients()] })
  for (let batch of batches) await g.apply(batch)
  return (await g.read('.recipient')).map((b) => b.entity.eid)
}
let address = (eid: string): Bundle => ({
  entity: { eid },
  email: { address: `${eid}@example.com` },
})
let letter: Bundle = { entity: { eid: 'l' }, mail: {}, deliver: { to: 'a' } }

test('an address written with its letter, or before it, is marked', async () => {
  equal(await marked([address('a'), letter]), ['a'])
  equal(await marked([address('a')], [letter]), ['a'])
})

test('an address a list of recipients names is marked, or kept by itself where its row holds more', async () => {
  let told = async (...batches: Bundle[][]) => {
    let g = graph({
      storage: ram(vocab),
      vocab,
      plugins: [recipients(['email'], [['form', 'notify']])],
    })
    for (let batch of batches) await g.apply(batch)
    let ids = async (q: Line) => (await g.read(q)).map((b) => b.entity.eid)
    return [await ids(ql`.recipient`), await ids(ql`.email.private=true`)]
  }
  let form: Bundle = { entity: { eid: 'f' }, form: { notify: ['a'] } }
  equal(await told([address('a'), address('b'), form]), [['a'], []])
  equal(await told([address('a')], [form]), [['a'], []])
  equal(await told([form], [address('a'), address('b')]), [['a'], []])
  equal(await told([{ ...address('a'), individual: {} }, form]), [[], ['a']])
  equal(await told([form], [{ ...address('a'), individual: {} }]), [[], ['a']])
  let shown = { entity: { eid: 'a' }, email: { private: false } }
  let staff = { ...address('a'), individual: {} }
  equal(await told([address('a'), form], [shown], [letter]), [[], []])
  equal(await told([staff, form], [shown], [form]), [[], []])
})

test('an address no letter is for is not marked', async () => {
  equal(await marked([address('a')]), [])
})

test('a write that names no address is applied and checked without waiting', () => {
  let g = graph({ storage: ram(vocab), vocab, plugins: [recipients()] })
  let note: Bundle = { entity: { eid: 'n' }, mail: {} }
  equal(g.apply([note]) instanceof Promise, false)
  equal(g.admit([note]) instanceof Promise, false)
})

test('an address the app also gave something of its own is not marked', async () => {
  let staff = { ...address('a'), individual: {} }
  equal(await marked([staff, letter]), [])
  equal(await marked([address('a'), letter], [{ ...staff }]), ['a'])
})
