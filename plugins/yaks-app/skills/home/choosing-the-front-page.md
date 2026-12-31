## Choosing the front page

    app_set(app, home: true)      this app is what <space>.yaks.app/ opens
    app_set(app, home: false)     the space has no front page again

No app becomes the front page automatically, not even the first one created.
Until someone sets one, a space has no front page, and its bare address lists
the apps a visitor may open, or shows its owners and editors their apps as
tiles; `app_list` reports which app is the front page, if any. Only an owner may
change it, since everyone given the space's address lands there.

**Search everywhere.** On yaks.app, press Cmd-K on Mac or Ctrl-K on Windows and
Linux. You can also press `/` when you're outside a field. Type an app name, a
setting, or words from a task or conversation. Use the arrow keys to pick a
result and Enter to open it. Escape or Back closes search.

Put quotes around a phrase like `"all updates"` to require those words together.
Without quotes, search puts the phrase first within each group, followed by
matches with all the words, then partial matches. Shortcuts appear above matches
in the text. Add a space name to choose a different space, as in
`invite Given Grace`. When signed in, the shortcuts you pick often or recently
move up the list across your devices.

**Finding and opening apps.** <https://yaks.app/manage> is the dashboard. Your
account's pages are at `/manage/account/<page>`: your profile, your agents, and
apps shared with you. Each space's pages are at `/manage/<space>/<page>`: its
apps, Operator, people, connections, visits, billing, settings and trash. In the
Apps list, choose **Open** in an app's menu to open its Preview beside the
Operator. Choose the app's name in the list to visit its live site. `/manage`
opens the space your profile says to open first. The dashboard is served at the
platform's address, not a space's, so no app, front page or not, can replace it.

**A space's apps on a home screen.** In a space with no front page,
`<space>.yaks.app/` shows an owner or editor who is signed in the apps they can
open as tiles, with links to the Operator's chat, Updates and settings on
yaks.app. Save that address to a phone's home screen and each app opens in the
same window. An app opened that way has a **Dashboard** button in its yaks.app
corner that goes back to the tiles.

**Profile picture.** Open [Profile](https://yaks.app/manage/account/profile) to
upload a photo or take one on a device with camera capture. Adjust the circular
crop, then choose **Save picture**. Friends and space owners who see your
profile picture in People can open it. **Remove picture** replaces it with your
initial on those lists and in friend conversations.

**Sign-in addresses.** [Profile](https://yaks.app/manage/account/profile) lists
every email address and mobile number that signs you in. Choose **Remove**
beside one you no longer use. The last one can't be removed. Codes, sign-in
links and invitation links already sent to a removed address stop signing you
in, and browsers already signed in stay signed in. Each address that remains is
sent a link that puts the removed one back for seven days. Only the person can
remove an address: their Operator can list the addresses and link to the page.
To add an email address or number, ask the Operator.

The front page is marked by a component stored on the app, `home`, and at most
one app in a space has it. Moving it takes effect on the next request: nothing
is copied, no file moves, no address is rewritten. What changes is which app
answers the bare hostname, and the front page's own `/<app>/` path, which
becomes a redirect to the bare hostname.

That redirect is temporary, not permanent, because an owner can move `home` to
another app at any time. Share the bare address; an existing link to `/<app>/`
still works.

**Removing the front page.** `app_set(app, home: false)` returns the space to
its default page, and so does deleting the app: `home` is stored on the app, so
a trashed app is not the front page and an erased one takes `home` with it.
Restoring the app makes it the front page again: `home` was never removed, only
ignored while the app was in the trash. `app_rollback` restores an earlier
version of a front page that broke, and setting `home: true` on another app
moves `home` there instead. With no front page, `/` is the platform's list of
the space's apps again, a path no app claims is a 404, and an email to
`<space>@yaks.app` is refused with a message telling the sender to write to
`<space>.<app>@yaks.app`.
