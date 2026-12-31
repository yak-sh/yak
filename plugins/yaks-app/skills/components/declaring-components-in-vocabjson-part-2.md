`pace` is how often one vouched browser or client may change this component on
one entity: `"1s"`, `"500ms"`, `"5m"`. A write that comes sooner is refused,
saying when the writer may write again. Each other entity and each other
component has its own pace, so one batch may write many different lines. The
platform vouches for the writer's `via` independently of its person: guests have
their own pace, signing in keeps that pace, and separate instruments (browsers
or clients) of the same person have separate paces. A write with no `via` shares
the unnamed instrument's pace on that entity and component. Owners are subject
to the pace too. Writing the same values again is not a write, so a retried
request is not refused.

    line is written at most once every 1s by each writer — <via> may again in 400ms

Either refusal reaches a page as `refused` with that message
(<https://yaks.app/docs/errors.md>), and reaches an agent's tool as the same
message. Neither is a break: nothing is filed. A page that changes each line no
faster than its component’s pace is never refused. Call `me()` on load to learn
whether the person is signed in before they type.

**Rows kept to members: `readers`.** A component can also declare the least a
reader holds, whatever the app's access, with the same values as `floor`. An
entity wearing it is then seen only by such readers, through every read: a
query, a count, a live subscription, a search. A `public` or `open` app shows
everything else to anyone and keeps these rows from visitors with no role:

    { "$defs": {
        "signup": {
          "readers": "viewer",
          "properties": { "answers": { "type": "string" } } } } }

Here the app's viewers, editors and owners read every `signup`, and a visitor
signed out or holding no role reads none, nor counts them. The platform's
`registration`, a form's sign-up, declares `editor`, so only the people who run
the app read sign-ups, never its viewers. `readers` keeps rows from readers
only; who may write them is still `floor` and the app's access.

`readers` separates viewers from editors and owners. To separate one team from
another, so that each reads only its own rows and files, define an app role for
each team
([Teams that read only their own rows and files](../sharing/inviting-to-one-app-or-to-the-whole-space.md#teams-that-read-only-their-own-rows-and-files)).

**Only some rows: `readers` with queries.** Instead of a floor, `readers` can be
an object mapping a floor to a query on the component's own properties. An
entity wearing the component asks the highest floor whose query its own row
matches, and asks nothing of its readers when it matches none, so it is read as
if the component declared no `readers`. A query that tests anything but the
component's own properties is refused at `app_deploy`, as is a floor that does
not exist, a query that does not parse and a property the component does not
declare.

`!=` matches a row whose property is absent, as `=` never does. A people
directory whose members join as viewers, where only members and attenders (and
people with no status, such as children listed with their parents) are shown to
viewers, and everyone else (former, nonmember, guest, any status added later) is
read by editors and owners alone, names the status it tests for being present:

    { "$defs": {
        "individual": {
          "readers": {
            "editor": ".individual.status&.individual.status!=member,attender"
          },
          "properties": {
            "first":  { "type": "string" },
            "phone":  { "type": "string" },
            "status": { "type": "string" } } } } }

`.individual.status` is true of a row with a status, so a row with none asks
nothing and every viewer reads it, and `!=member,attender` is true of any other
status. Writing `.individual.status!=member,attender` alone would keep the
people with no status from viewers too. The floor is kept on the entity when it
is written, so a write that changes `status` moves the person in or out of view
in the same commit, through every read and every live subscription. Adding or
changing a condition in `vocab.json` re-reckons every entity of the app in the
background at the next deploy; until it finishes, viewers read none of the rows
of a component whose conditions they might be kept from.

**One part of a row kept back: `shown`.** `readers` keeps a whole entity from a
reader. `shown`, with the same values as `floor`, keeps only its own component:
a reader below that floor reads the entity without it, through every read, and
finds nobody by querying it, while the entity's other components read as they
would. A directory whose members read each other's entries, but whose sign-up
forms record what each person asked for, keeps that list to its editors:

    { "$defs": {
        "interests": {
          "shown": "editor",
          "properties": {
            "choices": { "type": "array", "items": { "type": "string" } } } } } }

A form question whose `fills` is `interests.choices` adds what the person ticked
to their own `interests`, which their entry shows to the app's editors and
owners and to no viewer.

`shown` also takes queries on the component's own properties, as `readers` does,
to keep it back on only some rows. A query may not use `~=` here. With
`"shown": { "editor": ".contact.private=true" }`, a `contact` that says
`private: true` is read by editors and owners, and any other by whoever reads
its row. The platform's `email` works this way (<https://yaks.app/docs/mail.md>,
"Only the address: `email.private`").

**What a model's turn wrote: `turn`.** A property declared `"stamped": true`
with `"turn": "talk.villager"` is filled by the store, never by a page: when
your app's model calls an `apply` command, the store copies that component and
property of the transcript the turn ran in. Any other write of the component
clears it. Use it when everyone needs to know which of your app's voices wrote a
row and the conversation is private (<https://yaks.app/docs/models.md>).
