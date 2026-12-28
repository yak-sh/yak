// A person's own invite (referral.ts): the code it carries, the links its QR
// codes open, over a directory in memory.
import { equal, test } from '@yaks/testing'
import { preparedPlatform } from './testing.ts'
import type { Env, Vars } from './env.ts'
import {
  codeAhead,
  codeIn,
  codeOf,
  LENGTH,
  referralEid,
} from '@yaks/member/referral'
import { invitation } from './referral.ts'
import { apart, tallying } from '@yaks/workerd/hops'

let { dir } = preparedPlatform('referral')
let person = async (name: string) => {
  let eid = crypto.randomUUID()
  await dir.stamp({
    entities: [{
      entity: { eid },
      person: {},
      email: { address: `${eid}@example.com` },
      doc: { title: name },
    }],
  })
  return eid
}
let NUMBER = '+18885550100'
let texting = {
  PHONE_SENDER: { via: 'pinnacle', number: NUMBER },
  PINNACLE_API_KEY: 'test-only',
  TEXT_SIGNUP: 'on',
} as Vars as Env
let jeff = await person('Jeff')
let first = await invitation(texting, dir, jeff)
let again = await invitation(texting, dir, jeff)
let code = codeIn(first.said)!
let ana = await person('Ana')
let tries = [code, 'xxxxx']
let taken = await codeOf(dir, ana, () => tries.shift()!)
let bo = await person('Bo')
let raced = await Promise.all([
  codeOf(dir, bo, () => 'aaaaa'),
  codeOf(dir, bo, () => 'bbbbb'),
])
let cy = await person('Cy')
await codeAhead(dir, cy, apart)
let nobody = crypto.randomUUID()
await codeAhead(dir, nobody, apart)
let mailOnly = await invitation({} as Env, dir, jeff)
let signupOff = await invitation(
  { ...texting, TEXT_SIGNUP: undefined },
  dir,
  jeff,
)
test("a person's invite carries their own code, the same every time, and the code finds them", async () => {
  equal(first.said, `Hi yaks.app, sign me up! (invite from Jeff, ${code})`)
  equal(first.link, `https://yaks.app/i/${code}`)
  equal(again.said, first.said)
  equal(again.share, first.share)
  equal(new URL(first.share!).searchParams.get('ref') == code, false)
  equal(await dir.referrer(code), jeff)
})

test('a code somebody holds is never minted for another person', () => {
  equal(taken, 'xxxxx')
})

test("two pages minting a person's code at once both answer the one kept", async () => {
  equal(raced[1], raced[0])
  equal((await dir.referralCodes(bo)).code, raced[0])
})

test('minting ahead counts no write on the page that asked, so its readings stand', async () => {
  let dee = await person('Dee')
  let tally = new Map<string, number>()
  await tallying(tally, () => codeAhead(dir, dee, apart))
  equal([...tally.keys()].filter((k) => k.startsWith('wrote:')), [])
  equal((await dir.referralCodes(dee)).code?.length, LENGTH)
})

test('a code is minted ahead for a person, and for nobody without a row', async () => {
  equal((await dir.referralCodes(cy)).code?.length, LENGTH)
  equal(await dir.referralCodes(nobody), {})
  equal(await dir.hasPerson(nobody), false)
})

test('the invite opens a text to the number, or a letter to the sign-up address, holding the words', () => {
  equal(first.text, `sms:${NUMBER}?&body=${encodeURIComponent(first.said)}`)
  equal(
    first.mail,
    `mailto:signup@yaks.app?subject=Sign%20me%20up&body=${
      encodeURIComponent(first.said)
    }`,
  )
})

test('with no provider to text through, or signing up by text off, the invite is the letter alone', () => {
  equal([mailOnly.text, signupOff.text], [null, null])
  equal(mailOnly.mail, first.mail)
})

test('the invite counts who joined and built through it, and the day their months run through', async () => {
  let inviter = await person('Dee')
  let space = crypto.randomUUID()
  let [joined, builtOne, builtTwo] = await Promise.all(
    ['Eli', 'Fay', 'Gus'].map(person),
  )
  let referred = (invitee: string, until?: string) => ({
    entity: { eid: referralEid(invitee) },
    referral: { invitee, inviter },
    ...until
      ? { rewarded: { at: '2026-12-01T00:00:00.000Z', space, until } }
      : {},
  })
  let none = await invitation({} as Env, dir, inviter)
  await dir.stamp({
    entities: [
      referred(joined),
      referred(builtOne, '2027-01-01T00:00:00.000Z'),
      referred(builtTwo, '2027-02-01T00:00:00.000Z'),
    ],
  })
  let some = await invitation({} as Env, dir, inviter)
  equal([none.joined, none.built, none.through], [0, 0, null])
  equal([some.joined, some.built, some.through], [
    3,
    2,
    '2027-02-01T00:00:00.000Z',
  ])
})
