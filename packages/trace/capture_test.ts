import { equal, test } from '@yaks/testing'
import { collecting } from './capture.ts'
import type { Event } from './mod.ts'

test('overlapping captures keep only their own spans before either closes', () => {
  let captures = collecting()
  let first = captures.start(),
    second = captures.start(),
    nested = captures.start()
  let span = (
    id: string,
    parent?: string,
    stage: Event['stage'] = 'start',
  ): Event => ({ id, parent, kind: 'query', name: 'read', stage, time: 0 })

  captures.emit(span('first'), [first])
  captures.emit(span('second'), [second])
  captures.emit(span('child', 'first'))
  captures.emit(span('child', 'first', 'end'))
  captures.emit(span('nested', 'second'), [nested])
  equal([...first.keys()], ['first', 'child'])
  equal(first.get('child')?.stage, 'end')
  equal([...second.keys()], ['second', 'nested'])
  equal([...nested.keys()], ['nested'])

  captures.stop(first)
  captures.stop(nested)
  captures.emit(span('work', 'nested', 'instant'))
  captures.emit(span('late', 'child'))
  equal([...first.keys()], ['first', 'child'])
  equal([...second.keys()], ['second', 'nested', 'work'])
  equal([...nested.keys()], ['nested'])
  captures.stop(second)
  equal(captures.active, false)
})
