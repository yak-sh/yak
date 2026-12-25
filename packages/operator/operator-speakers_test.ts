// Who a shared line's asks are attributed to (operator-speakers.ts).
import { equal, test, tick } from '@yaks/testing'
import { speakers, type Speaking } from './operator-speakers.ts'

// A call's speakers whose identities are read when the case says.
let line = () => {
  let reading = new Map<string, PromiseWithResolvers<Speaking>>()
  let named: string[] = [], reported: unknown[] = []
  let call = speakers({
    identify: (account) => {
      let read = Promise.withResolvers<Speaking>()
      reading.set(account, read)
      return read.promise
    },
    named: (name) => named.push(name),
    report: (error) => reported.push(error),
  })
  return {
    ...call,
    named,
    reported,
    knows: (account: string) =>
      reading.get(account)!.resolve({
        person: `person ${account}`,
        linked: true,
        name: account,
      }),
    fails: (account: string) => reading.get(account)!.reject('no directory'),
  }
}

test('an ask waits for the identity of whoever spoke last', async () => {
  let call = line()
  call.spoke('ann')
  call.spoke('bo')
  let { writer } = call.asking()
  call.knows('ann')
  call.knows('bo')
  equal((await writer)?.person, 'person bo')
})

test('an ask after another spoke since their last is heard', () => {
  let call = line()
  call.spoke('ann')
  let first = call.asking().heard
  call.spoke('bo')
  let theirs = call.asking().heard
  equal([first, theirs, call.asking().heard], [false, true, false])
})

test('the call is told the name of whoever is still speaking', async () => {
  let call = line()
  call.spoke('ann')
  call.spoke('bo')
  call.knows('bo')
  call.knows('ann')
  await tick()
  equal(call.named, ['bo'])
})

test('a speaker who could not be identified is looked up again', async () => {
  let call = line()
  call.spoke('ann')
  call.fails('ann')
  await tick()
  call.spoke('ann')
  call.knows('ann')
  equal((await call.asking().writer)?.name, 'ann')
  equal(call.reported, ['no directory'])
})
