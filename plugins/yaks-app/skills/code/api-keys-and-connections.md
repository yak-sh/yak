## API keys and connections

    store_connection_need(app, owner: space, integration: 'ESV',
      hosts: ['api.esv.org'], why: {
        does: 'Shows the text of each Bible passage on the sermon pages.',
        who: 'Anyone who can sign up for a free key at api.esv.org.',
        skipped: 'Sermon pages name the passage without its text.' })
    store_connection_list()  → what is connected in the selected space, and to which apps

Look first with `store_connection_list`: a connection the space already holds,
one another app in the same space uses, is the space's to use. Give it to the
app with `connection_attach`, naming the app, the connection id and the
`binding`; the Operator does this without asking.

An app never holds a key. `store_connection_need` declares what it needs (a
built-in integration by name, or a name you choose with the hosts its key may be
sent to), and the person pastes the key, or signs in, on the space's connections
page (`yaks.app/manage/<slug>/connections`). The key goes from there to the
vault; it never appears in this chat, the app's data, its history or any tool's
response. Never ask the person to paste a key to you, and never invent one. The
app reads it by its **binding**: the integration's name in capitals (`ESV`), or
the `binding` you give. Set `separate: true` and give each request its own
`binding` when the app needs several credentials through the same integration.

Say `why` each time, in the person's words, since the card they connect it from
shows it: `does`, what the app does with the connection today; `who`, who should
connect it and with which account, by name where you know it; and `skipped`,
what happens if nobody does. What access a sign-in asks for is added by
yaks.app, read off the scopes requested, so ask only for scopes the app uses.

Asking for an app is also what gives it access: once the person connects, that
app can use the connection. An app is given a connection the space already has
with `connection_attach`. The space's Operator asks the person to approve it
first, in their Updates and on the connection itself, so say in `why` what the
app needs it for. The page has no control for giving an app access. Attaching
gives the app a sentinel. The integration's visitor policy determines who can
use the shared connection. Account integrations such as Facebook and Gmail are
available only to app members. Most API keys start with visitor access off. Some
public-data integrations, including maps and weather, start with it on. Visitor
access is changed with `connection_attach` and `anyone`, where the integration
permits it. Use a per-person connection when each person needs their own
account.

`connection_limit` limits a connection to some calls, each a method and an
address such as `GET https://api.example.com/items/{id}`, with braces around a
path segment that varies. Every other call through it is refused, for each app
using it. The query and body are not checked. While a limit stands, a `direct`
connection hands the app a sentinel instead of the key, so a worker that signs
with the key stops working. The space's Operator asks the owner to approve each
change first. Another assistant can narrow a limit at once; a change that allows
more, `calls: null` included, is filed for the owner to approve. The connections
page says in a sentence that a connection is limited. If a call is refused as
outside the limit, ask to add the method and address the app needs.

An owner can keep a copy of the space's saved credentials outside yaks.app:
**Recovery keys** on the connections page makes a key in their browser, shown
once, and downloads an export only that key opens (an
[age](https://age-encryption.org) file). Saving a key takes the owner's passkey
and emails every owner; a later change waits 72 hours before exports use it. No
tool does any of this, so send the owner to that page.

A connection that is made or attached is available to the app immediately,
whatever release it is running: there is nothing to redeploy.

### A service that takes more than one key

    store_connection_need(app, owner: space, integration: 'S3',
      hosts: ['s3.us-east-1.amazonaws.com'], direct: true, fields: [
        { name: 'access_key_id', label: 'Access key ID', shown: true },
        { name: 'secret_access_key', label: 'Secret access key' },
        { name: 'region', label: 'Region', shown: true }])

Some services take several credentials together: S3's access key ID, secret key
and region, or a username and a password. `fields` names each one, with the
label the connections page asks for it by; `shown` types it in the open rather
than masked. The app reads each by the binding and its name in capitals:
`env.S3_ACCESS_KEY_ID`, `env.S3_SECRET_ACCESS_KEY`, `env.S3_REGION`, each a
sentinel of its own, swapped for that one field on the way out, or the value
itself where the connection is `direct` (a request signature such as S3's needs
the key). Fields are given when the integration is made, and never change.

### Instructions for getting a key

    store_connection_need(app, owner: space, integration: 'ESV',
      hosts: ['api.esv.org'], title: 'ESV API', site: 'https://api.esv.org',
      instructions: 'Sign up at https://api.esv.org, create an API application, and paste its token.')
    integration_set(integration: 'ESV', instructions: '…')

An integration you name yourself can say how a person gets its key, so someone
you share the app with, and their agent, can get their own key: `instructions`,
in markdown, giving every step from opening the service's page to pasting the
last field, in the words on its buttons, with the exact values to enter and the
permissions to tick. The person finishes the request from its dialog, which
shows nothing else about getting the key, so leave no step in a task or a chat,
and check the steps against the service's current documentation. Without
`instructions`, the answer says what the person will be missing. Give a `title`,
a one-line `tagline` and its https `site` too. For a single credential that is
not an API key, give `secret_label` (for example, `signing secret`) so the paste
box names it. Pass them when `store_connection_need` creates the integration;
afterwards an owner of the space changes them with `integration_set`, or under
the connection on the connections page. They are shown beside the connection on
every connections page that needs that key, above the input on the page where a
person connects their own key, and in the `store_connection_need` and
`store_connection_list` responses, so you can guide the person through it. Only
the space that created an integration can change what it says, and the hosts its
key may be sent to cannot be changed.

### Hearing and answering on a chat connection

    connection_attach(app, connection: '<the space's Discord connection>')

A space's chat connection (yaks.app's bot added to a Discord server, from the
Operator's settings or the connections page) is attached to an app like any
other connection. From then on every message the bot hears in that server lands
in the app's store, written by the platform:

    chat_message{via, room, author, message_id, reply_to, at, addressed, connection}
      + doc{body}                     what was said, and the connection that heard it
    chat_room{via, id, server, name}  the room it was said in
    chat_account{via, id, name}       who said it

`room` and `author` point at the other two rows. `addressed` is `mention`,
`reply` or `direct` when it was said to the bot. A message heard twice is one
row. The app answers by writing a message that asks to be delivered to a room:

    { chat_message: { via: 'discord', connection: heard.connection,
        reply_to: heard.message_id },
      doc: { body: 'It opens at nine.' },
      deliver: { to: heard.room } }

The connection's bot posts it, and the row gains `delivered{at}` (and
`chat_message.message_id`), or `bounced{reason}`. The app never holds the bot's
token, and its messages go only into rooms of its own connection's server, by a
connection it uses: anything else bounces.

### The integration directory

    integration_list(words: 'bible')
    integration_set(integration: 'ESV', listed: true)

[yaks.app/integrations](/integrations) lists every integration built into
yaks.app, and every one a space created and listed, each with instructions for
getting its key and a button that adds it to one of the reader's own spaces.
`integration_list` searches it, signed in or not. The Operator of the space that
created an integration lists it with `integration_set(listed: true)` once an
owner approves, and removes it with `listed: false`. Anyone who adds it connects
their own key; the integration carries no credential, only its instructions and
its hosts.
