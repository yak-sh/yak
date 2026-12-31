## Inviting to one app or to the whole space

The `app` argument decides what the invited person gets access to:

**With `app`**, they become a **guest** of that one app. They open its page and
read and write its data exactly as a member does, and they have no access to the
rest of the space: its private apps answer them as a wrong address does, and its
public apps show them what anyone with the link sees. Use this for a player
joining one game, a household sharing one list, or a client seeing one project.
A guest is not on the space's member list at all, so they have no space to list
and nothing else of yours to browse.

    member_add(email: 'player@example.com', app: 'idler-rpg', role: 'editor')
    member_remove(email: 'player@example.com', app: 'idler-rpg')

**Without `app`**, they become a member of the whole space, with access to every
app in it, including every app you make later. That makes them a collaborator,
not a guest.

A guest with the built-in **Editor** app role can edit all of that app's data.
An app-only invitation on the People page grants access to the app and its data.
A guest can approve a
[temporary token for an agent](../store/using-an-app-from-an-agent.md#using-an-app-from-an-agent)
to work with this app's data and commands under the guest's permissions. The
token gives no access to deployment files.

App roles apply to space members and guests. An app assignment replaces the
person's space role on that app. Removing all app assignments gives a space
member access through their seat again. Space owners keep owner access on every
app.

### App roles and abilities

On the People page, choose **Change role** in a person's menu and pick the role
they should have on one app, or on all the apps they were given. To give someone
several roles on one app, ask the space's Operator, which uses
`member_roles(app, email, roles)`, or invites them with
`member_add(email, app, roles)`.

Use `role_set(app, name, title, body, level, abilities, reviewer?)` to define a
role and its abilities. Each ability has an `act` of `read` or `write` and a
graph `query` that selects its rows. Omit the query to select every row. Queries
are checked against the app's live release, so deploy a new component before you
define a role that names it. Use `app_roles(app)` to inspect the definitions,
assignments and reviewer settings. Use `role_remove(app, name)` to retire a
definition.

The optional `reviewer` setting chooses who receives code proposals from the
role. Use a space owner's or full editor's email address, or use `'operator'` to
let the space's Operator review them. Pass `null` to send proposals to the space
owners. Leaving out `reviewer` preserves the current setting. The People page
shows the reviewer alongside the role. Installed copies use their own reviewer
settings.

For a coaching app, make `team{coach}` reference the coach's person entity and
make `player{team}` and `practice{team}` reference the team. Give the Coach role
read and write abilities for `.team.coach=me`, `.player.team.team.coach=me` and
`.practice.team.team.coach=me`. In a reference filter, `me` means the person
asking. An assistant can have a read ability for every row and a write ability
for `.practice`.

#### Teams that read only their own rows and files

In a `private` app, a person whose only role is a custom one reads the rows its
read abilities select and no others, through the page, `env.STORE` and an agent
alike. The store applies the role, so `worker.js` does not check each request.
For papers kept as `paper{team, file, attachment}`, let `file` reference the
content eid and let `attachment` reference the particular attachment eid. Use
the attachment reference to grant access to names, not a reference through the
content eid: many attachments can name the same bytes.

    role_set(app: 'hub', name: 'finance', title: 'Finance', level: 'viewer',
      abilities: [
        { act: 'read', query: '.paper.team=finance' },
        { act: 'read', query: '.blob&.papers_file.paper.team=finance' },
        { act: 'read', query: '.attachment&.papers_attachment.paper.team=finance' },
      ])
    member_add(app: 'hub', email: 'ruth@example.com', roles: ['finance'])

`.papers_file` and `.papers_attachment` follow the two references back to the
`paper` rows
([Query Syntax](../querying/following-references-and-back-references.md#following-references-and-back-references)).
Someone on another team gets a 404 at `./api/blob` unless they can read a row
naming those bytes. When they can, any address for the bytes, one issued for a
private name included, answers with only the name and type on rows they can
read. A person on two teams holds both roles. An ability query may follow one
such back-reference. Use `level: 'editor'` with write abilities for a team that
also adds and changes its own rows. Do not also give these people the built-in
viewer or editor role on the app, which reads every row.

A person can use every ability granted by any of their roles. A write must match
an allowed row in its stored state and in its new state. The app's normal write
requirements still apply. The built-in owner, editor and viewer roles keep their
existing access. Public and open apps keep their public reads. Custom write
abilities apply in every access mode.

`me().role` gives the highest permission level the person holds and `me().roles`
gives the role names. Installed copies carry the role definitions. Each copy has
its own assignments.

#### Testing what each role can see

An [app test](../code/app-tests.md#testing-roles-the-worker-and-incoming-email)
reads and writes a draft as a made-up person in each role, as an owner and as a
signed-out stranger. Nobody is invited and the live app's roles do not change:

    test('finance papers stay with finance', async ({ as, role }) => {
      await role('finance', { level: 'viewer', abilities: [
        { act: 'read', query: '.paper.team=finance' },
      ] })
      await role('youth', { level: 'viewer', abilities: [
        { act: 'read', query: '.paper.team=youth' },
      ] })
      let owner = await as({ role: 'owner' })
      await owner.store.apply({
        entity: { eid: '$budget' }, paper: { team: 'finance' } })
      let sam = await as({ role: 'youth' })
      let { result } = await sam.store.query('.paper.team=finance')
      if (result.length) throw new Error('Youth can read a finance paper')
    })

Leave out `role(...)` for a role the live app already defines.

### Letting another space's Operator in

    operator_admit(space, operator?, role?, why?, remove?)

A space's Operator works only in its own space until an owner of another space
lets it in. When its work needs another space, the Operator calls
`operator_admit(space, why)` and the person approves one sentence, such as "Let
Hazel, Bakery's Operator, make changes in Catering to fix the spring menu".
Anyone who can edit the Operator's own space can then ask it to work in the
other one. Pass `role: 'viewer'` to let it only read. From a connected
assistant, name the space whose Operator is let in as `operator`.

The People page lists each Operator let in, with **Remove** in its menu.
`operator_admit(space, operator, remove: true)` does the same.

### Invitation emails

The `app` argument also decides the link in the invitation email. With `app`, it
links to that app; without it, it links to the space's own address, which shows
the space's front page if it has one, and otherwise a list of the apps the
person may open.

`name` is the invited person's display name: apps show it beside what they
write, so nobody sees their email address. Pass it whenever the person says who
they are inviting. Without it, the display name is the part of their address
before the `@` (`dana` from `dana@example.com`) until they change it themselves
under Settings at yaks.app/manage/settings. It never overwrites a name someone
has already chosen.

`note` is the inviter's own message, shown at the top of the email, quoted and
attributed to them so nobody reads it as a message from the platform. Keep it to
a line or two: the limit is 500 characters, and a longer note is refused rather
than sent cut off in somebody's name. Read it back to the person before you send
it, because it is sent in their name.

The email's subject is always "You have an invitation on yaks.app". The body
names who invited them and to what, and carries the accept link. Clicking it
while signed in with that address accepts the invitation and opens the page it
names. Anyone else gets one Accept button, which signs them in with that address
(making their account if they are new) and opens the page, with no sign-in code:
the letter only reaches that address, so its link proves it. Somebody signed in
as another account is asked which to use. Neither the invitation nor its link
expires: the link signs in once, as it is accepted, and afterwards it opens the
page for whoever accepted, asking them to sign in first when they are signed
out. There is nothing to install and no account to create first.

The accept link is sent only to the invited address, so the tool's answer never
includes it. If the email cannot be sent, the invitation still stands, and
calling `member_add` again sends it.

Invitation emails never count against the space's monthly email ceiling, so a
space can invite as many people as it likes; one person may send 50 invitations
an hour. Changing the role of somebody who has already accepted sends no email
and counts against nothing.

Before removing or demoting the last owner, promote an existing member or invite
another owner and wait for them to accept. Removing someone from a space leaves
their yaks.app sign-in working. `member_remove(email, app)` removes access to
that one app and leaves the rest.

### Invite links

For someone whose email you don't know, call `member_add` with only their
`phone` or only their `name`. It sends nothing and answers an invite link for
the person to text, or to share on Facebook or anywhere else. On the People
page, type the number or name under **Recipients**: the page shows the link with
Copy, Share and a QR code, and for a number a button that opens the text message
in the owner's own messages app.

The first person to open the link and sign in joins with the role chosen, so
share it only with the person it is for. The link works once and does not
expire. Until it is used, `app_list` and the People page list it as a pending
invitation under that name or number, with its link. `member_remove(invite)`
withdraws it, by the `invite` id `app_list` gives.
