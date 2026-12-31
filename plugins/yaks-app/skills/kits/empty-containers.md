## Empty containers

Give `Card` or `Section` a `title`, `actions` and body children. For a card,
`subtitle` goes below the wrapping title. Pass a `mark` for an icon and `status`
for the state beside the title. Use `Card.Action` for each action on the right,
including links and submit buttons. The container collapses when its body is
empty, and an enclosing kit container can collapse with it. Pass `empty` with a
message or action to show an empty state. Use `empty={true}` to keep the heading
and its actions visible on their own.

`Rows` also accepts `empty`. Empty containers stay mounted in the browser, so
adding rows later reveals the list and its enclosing containers. Use `Answer`
for data that is loading or could not be read from the store.
