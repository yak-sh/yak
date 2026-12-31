## Lending a connection to installed copies

    connection_lend(app, integration, cap, binding?, space?)

Only an owner can lend a connection their space owns and the app uses. Set `cap`
to a positive whole number of calls per month for each installed copy, and
`binding` when the app reads more than one connection of that integration:

    connection_lend(app, integration: 'ESV', cap: 100)

Each copy installed afterwards borrows that connection immediately, through the
same binding the app reads. Its page or worker receives only a sentinel; the
egress replaces it with the key when calling an allowed https host. The borrower
cannot read the key, and neither space gains access to the other's app data.
Only a shared sentinel can be lent: a `direct` key, a per-person connection
(`each: true`), or a connection the app itself borrows cannot be lent.

`connection_list` reports borrowed connections, whose space lends them, and each
copy's monthly count and cap. Changing `cap` changes the cap of every copy
already borrowing through that app. Calls beyond the cap return `403` with
instructions for connecting the copy's own key.

The copy's owner can connect their own key in their own space and attach it with
`connection_attach`. That replaces the borrowed connection for their copy and
leaves the lender's connection unchanged. To stop lending to every copy and to
future installs, call:

    connection_lend(app, integration: 'ESV', cap: null)

Each borrowing copy then asks for its own connection, keeping its binding and
data. Disconnecting the lender's connection has the same effect on its copies.

To take a connection back from one copy and leave the others borrowing, name the
space that copy is in:

    connection_lend(app, integration: 'ESV', cap: null, copy: 'their-space')

On the borrower's side, the connections page shows the connection as borrowed
from the lender's space, with its monthly limit. Only the copy's own space can
open it to anyone using the copy, with `connection_attach` and `anyone: true`,
within the cap. On that page **Use your own key** pastes a key in its place,
**Connect your own** signs in where the service uses a sign-in, and **Use your
own** uses a connection the space already has for that service. See
[API keys and connections](../code/api-keys-and-connections.md#api-keys-and-connections)
for declaring a connection and using its sentinel from a page or worker.
