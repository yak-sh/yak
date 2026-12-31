# @yaks/people

An app's own people: the members, guests and relatives a church directory keeps,
and the rule that adds a sign-up's people to them.

## Terms

- The **people components** are `individual` (a person), `household` (an address
  several people share) and `relation` (how two people are related).
- A **person** is an [entity](../graph/README.md#data-model) carrying
  `individual`.
- A **guest** is a person a sign-up added, `individual{status: 'guest'}`.
- A store **speaks** `individual` when its
  [vocabulary](../vocab/README.md#vocabulary) declares it with this package's
  property types.
- A **sign-up** is a `registration`, and a **question** one of its
  [form](../forms/README.md)'s.

## A sign-up adds its person

```ts
import { plugins } from '@yaks/people/graph'
import { peopleDoc } from '@yaks/people/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc } from '@yaks/kernel/vocab'
import { formsDoc } from '@yaks/forms/vocab'
import { phoneDoc } from '@yaks/phone'
import { equal } from '@yaks/testing'

let vocab = loadVocab([kernelDoc, formsDoc, phoneDoc, peopleDoc])
let g = graph({ vocab, storage: ram(vocab), plugins: plugins({ vocab }) })
let question = (eid: string, fills: string) => ({
  entity: { eid },
  question: { form: 'form', label: eid, kind: 'line', fills },
})
await g.apply([
  { entity: { eid: 'form' }, form: {} },
  question('first', 'individual.first'),
  question('phone', 'individual.phone'),
])
await g.apply([{
  entity: { eid: 'signup' },
  registration: {
    form: 'form',
    answers: { first: 'Ann', phone: '555-555-0100' },
  },
}])

let [ann] = await g.read('.individual&*')
equal(ann.individual, {
  first: 'Ann',
  phone: '555-555-0100',
  status: 'guest',
})
equal(ann.phone, { number: '+15555550100' })
```

## Reading people

The root exports are pure functions over rows the caller already read: who a
phone, an address and a name belong to (`matching`, `whose`), what a person's
empty properties take from answers (`filled`), and a typed postal address as a
household's parts (`address`). `@yaks/people/row` reads a person's address
without loading the phone metadata (`emailOf`).

```ts
import { address, matching, whose } from '@yaks/people'
import { equal } from '@yaks/testing'

let ann = {
  entity: { eid: 'ann' },
  individual: { first: 'Ann', email: 'ann@example.org, bo@example.org' },
  phone: { number: '+15555550100' },
}
equal(matching([ann], { first: 'ann', phone: '555-555-0100' }), ann)
equal(matching([ann], { first: 'Bo', phone: '555-555-0100' }), undefined)
equal(whose([ann], { email: 'bo@example.org' }), ann)
equal(address('12 Elm St\nSpringfield, IL 62704'), {
  street: '12 Elm St',
  city: 'Springfield',
  region: 'IL',
  postal: '62704',
})
```

`filled` returns a patch that leaves what is already there, `living` says
whether a row is somebody who can sign up, and `withPhone` reads a row with the
number a text came from.

```ts
import { addresses, filled, living, withPhone } from '@yaks/people'
import { emailOf } from '@yaks/people/row'
import { peopleDoc } from '@yaks/people/vocab'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([peopleDoc])
let ann = {
  entity: { eid: 'ann' },
  individual: { first: 'Ann', email: 'ann@example.org' },
}
let more = { first: 'Annie', nickname: 'Nan' }
equal(filled(vocab, 'individual', ann, more).individual, { nickname: 'Nan' })
equal(living(ann), true)
equal(living({ ...ann, individual: { deceased: true } }), false)
equal(withPhone(ann, '+15555550100').individual, {
  ...ann.individual,
  phone: '+15555550100',
})
equal(addresses('Ann@x.org, bo@x.org'), ['ann@x.org', 'bo@x.org'])
equal(emailOf(ann), 'ann@example.org')
```

## Components

| Component    | Properties                                                                                                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `individual` | `first`, `middle`, `last`, `maiden`, `nickname`, `suffix`, `gender`, `born`, `deceased`, `died`, `phone`, `email`, `photo`, `status`, `title`, `joined`, `household`, `position`, `slug`, `sample` |
| `household`  | `name`, `street`, `street2`, `city`, `region`, `postal`, `phone`, `email`, `photo`, `unlisted`, `slug`, `sample`                                                                                   |
| `relation`   | `kind` (`parent`, `spouse`, `sibling`), `a`, `b`, `type`, `married`, `ended`, `ended_on`, `sample`                                                                                                 |

`individual.household` is declared `sustains: true`, so a household is deleted
when the last person living in it leaves, and comes back when somebody is linked
to it again ([Sustained entities](../graph/README.md#sustained-entities)).

A `parent` relation reads "a is b's parent". A person's typed `phone` is also
kept as @yaks/phone's `phone{number}` in E.164 form, which is what a sign-up by
phone is matched on (`numbered`).

## Which stores keep people

`speaks(vocab, word)` says whether a store's declaration agrees with this
package's, property by property, and `unlike(vocab)` lists the components that
do not.

```ts
import { speaks, unlike } from '@yaks/people'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let own = loadVocab([{
  $defs: {
    individual: {
      component: true,
      properties: { first: { type: 'number' } },
    },
  },
}])
equal(speaks(own, 'individual'), false)
equal(unlike(own), ['individual'])
```

A yaks app names the package in its package.json (`"@yaks/people": "platform"`)
and its store is lent these declarations. An app that declares `individual`
itself keeps its own, and a deploy tells the app about the components it does
not speak. The rule runs only in a store that speaks `individual`, and writes
households and relations only where it speaks those too, so an app that means
something else by the word is left alone.

## The sign-up rule

`plugins({ vocab })` from `@yaks/people/graph` returns the rule, which runs in
the write that saves a registration (@yaks/forms), so the sign-up and the
directory changes it entails commit together:

1. The person the sign-up names is matched by phone, else email, when the first
   names agree (`matching`), allowing a short form (Theo, Theodore).
2. With no match it adds a guest, `individual{status: 'guest'}` wearing
   `form_guest{registration}`, at an eid derived from the sign-up, so a retry or
   a later answer finds the same guest again.
3. Each answer whose question `fills` a person's property fills it only where it
   is empty; a list gains the items it lacks. `household` alone on an `address`
   question fills the street, city, region and postal code of the person's
   household, making one when they have none.
4. Each entry of a repeat whose question `relates` them is a relative: one
   already listed under the person is found again by name and birthday
   (`named`), and any other is a guest with the relation between them.
5. A guest the sign-up made before its contact arrived, which turns out to be a
   member, is folded into that member.

A registration wearing `held` (a sign-up the form's door took for a bot's) fills
nothing until it is accepted. Forms depend on this package only through data:
`question.fills` and `registration.person`.

## Limits

The package sends no invitations and signs nobody in ([@yaks/member](../member),
[@yaks/oauth](../oauth)), and reads no storage of its own: the pure functions
take the rows, and the rule reads through the write it runs in.
