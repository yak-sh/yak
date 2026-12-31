## Inviting friends

Offer an **Invite a friend** button beside the game's share link, and list the
player's yaks.app friends with `friends` from `./api/client.js`, which every app
has ([Frontend Data](../store/SKILL.md)). The game keeps no friend list of its
own. A compiled script loads the client as it runs:

```ts ignore
let { friends } = await import(
  new URL('api/client.js', document.baseURI).href
)
let shown = await friends.list()
if (shown.kind == 'friends') {
  await friends.invite(shown.friends[0].person, 'play#' + roomCode)
}
```

`list()` answers one of three things. `{kind: 'signed-out'}` means show the
sign-in link from `me()`. `{kind: 'ask', allow}` means the player has not let
this app see their friends yet: link to `allow` (open it in a new tab and read
the list again when the player returns). yaks.app asks them once for this app,
and they can remove it under **Connections → Friends access**.
`{kind: 'friends', friends}` lists each friend as
`{person, name, avatar, presence}`, with online friends first. `avatar` is a
monogram image URL and `presence` is `online`, `building`, `away`, or `unknown`
(also used for hidden presence). Read the list when the picker opens.

`invite(person, path)` sends the friend a link to `path`, relative to the app's
root. The path can carry a room code in the query or fragment, and an omitted
path opens the app's main page. The invitation appears in the friend's Friends
conversation and Updates. The link uses the game's existing access rules, so a
private game needs a working guest link or a share for the recipient.

Underneath, these are the app's own query and apply doors:
`query('.app_friends')` answers `app_friends{signed_in, allowed}`,
`query('.app_friend')` answers `app_friend{name, avatar, presence}` with the
friend's person ID as `entity.eid`, and one `friend_invite{to, path}` bundle
sent with `apply` invites them. A game that imports `@yaks/game/friends` keeps
working: it is the same module.
