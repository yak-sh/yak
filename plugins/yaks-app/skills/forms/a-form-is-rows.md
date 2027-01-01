## A form is rows

A form is an entity with `form` and a `doc` for its title and introduction. Each
thing it asks is a `question` row naming the form. Write them as an owner or
editor, with `graph_apply` or from a page:

    let saved = await apply({
      entity: { eid: '$office' },
      email: { address: 'parks@example.org' },
    })
    await apply([
      { entity: { eid: '$form' },
        alias: { name: 'pavilion' },
        doc: { title: 'Reserve the pavilion',
               body: 'Ask for a date and we will write back.' },
        form: { thanks: 'We have your request and will answer within two days.',
                notify: [saved.aliases.$office] } },
      { entity: { eid: '$name' },
        question: { form: '$form', label: 'Your name', kind: 'line',
                    required: true, order: 1 } },
      { entity: { eid: '$mail' },
        question: { form: '$form', label: 'Your email', kind: 'email',
                    order: 2 } },
      { entity: { eid: '$day' },
        question: { form: '$form', label: 'Which date?', kind: 'date',
                    required: true, order: 3 } },
    ])

The office is written first because `notify` is a list, and a page's `apply`
replaces an alias such as `$office` only where a property holds one eid, never
inside a list. The `alias` gives the form a name for its door's address; without
one the door is addressed by the form's eid. In `seed.json` an alias is replaced
wherever it appears, so there the rows are one list with `notify: ["$office"]`,
and every installed copy has the form.

**`form`** — all optional:

- `thanks` (text): what the person is told once they have signed up, on the page
  and in their letter.
- `from` (an address): where the form's letters come from, such as
  `hello@example.org` at a domain of the app's that sends mail. Without it, or
  for an address that is not the app's, they come from the app's own address.
- `notify` (a list of eids): who is emailed each sign-up. Each is an entity with
  `email{address}`. For "email me each sign-up", write a row with the person's
  address, then name it here; either may be written first. Naming a row keeps
  its address to the app's owners and editors, even in a `public` app, so it
  needs no component of your own to hide it. A row that is only an address is
  kept whole. One that also wears something else, such as a `doc`, stays
  readable without its `email`: the platform writes `email.private: true` on it.
  To show the address on purpose, such as an office's contact, write
  `email: { address: 'office@example.org', private: false }`.
- `opens`, `closes` (date-times): the form takes sign-ups from `opens` up to,
  but not at, `closes`.
- `capacity` (number): how many sign-ups it takes. Cancelled ones, and ones an
  owner or editor marked `waitlisted{}`, do not count.
- `closed` (text): what the form says while it is not open or is full.
- `seen` (a path): the app's page where a sign-up is read, with `{id}` standing
  for the sign-up (`signups?id={id}`); the letter to `notify` links to it.
- `shares` (`{question, is}`): a sign-up whose answer to `question` is `is`
  shares its answers to the questions marked `shared: true` with the app's
  people. They are written to a `shared{form, registration, answers, at}` row
  that the app's viewers, editors and owners read. The row follows the sign-up:
  changing the answers changes it, and choosing not to share, cancelling or
  deleting the sign-up removes it. A prayer form asking "Share with our church
  or just the prayer team?" shows the church the request and the name, and keeps
  the email with the team.

**`question`** — `form` (the form's eid), `label`, and `kind`, one of:

| kind      | asks for                          | its answer        |
| --------- | --------------------------------- | ----------------- |
| `line`    | one line of text                  | text              |
| `lines`   | several lines                     | text              |
| `email`   | an email address                  | text              |
| `phone`   | a phone number                    | text              |
| `address` | a postal address                  | text              |
| `date`    | a date                            | `YYYY-MM-DD`      |
| `choose`  | one of `choices`                  | the choice        |
| `choices` | any of `choices`                  | a list of choices |
| `check`   | a tick                            | `true` or absent  |
| `file`    | an upload                         | the upload's eid  |
| `repeat`  | a group asked once for each entry | a list of answers |

`choices` is the list a `choose` or `choices` question offers. `required: true`
refuses a sign-up without an answer, `hint` is a line shown under the label, and
`order` sorts the questions, lowest first. A question shown only after an
earlier answer carries `when: { question: <eid>, is: <answer> }`, and a question
asked inside a `repeat` carries `within: <the repeat's eid>`. `fills` names the
directory property an answer fills, such as `individual.born` (see "What a
sign-up sets off"), and on a `repeat`, `relates` says what each entry is to the
person signing up: `child`, `parent`, `spouse` or `sibling`.

The kit's form (@yaks/forms `fill`) lays a first and last name side by side, and
a city, state and postal code, from what they fill (`individual.first`,
`household.postal`) or their labels; a phone stacks them. `beside: true` puts
any question on the line of the one before it, and `beside: false` keeps one on
its own. It draws in the kit's theme names, so a page with its own stylesheet
sets `--accent`, `--font`, `--radius`, `--button-radius` (`999px` for pill
buttons) and the rest once, and its forms match it.
