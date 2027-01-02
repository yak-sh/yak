# The yaks iOS shell

An Expo app (SDK 58, React Native 0.88): sign in once, then the space's
Operator, its apps and its pages. yaks.app is one variant of it; a township's or
an org's app is another, built from the same code (`variants.ts`). A kit-built
app is drawn natively: its view renders through Preact into @yaks/tui's
in-memory DOM, @yaks/native paints the tree as plain nodes, and `kit.tsx` turns
those into React Native views. The Operator is drawn the same way, from the
lines its chat page's socket sends. Every other app and the space's pages open
as their web pages in a web view holding the same session (D-148409).

- `variants.ts`: each app the shell is built as, as data: its name, bundle id,
  icon, Apple team, EAS Update channel, the space it opens, and which config
  plugins and apps it carries. `app.config.ts` makes `app.json` into the one
  `YAKS_VARIANT` names (yaks.app where it names none), and `eas.json` has a
  build profile for each.
- `App.tsx`: sign-in, the Operator, Apps and Updates tabs, and what each opens,
  over the sidebar. A page runs the whole height of the screen and blurs away at
  its top and bottom edges (`kit.tsx` `Edge`); the sidebar's button, the space's
  name and the tab bar float over it, and each page pads its ends by `Room` so
  its first and last lines clear them. The space's name opens iOS's menu of the
  person's spaces, which grows out of it. The person's spaces and apps are rows
  in the phone's page graph, the ones the web's sidebar draws from, and what
  they last said is kept on the phone for the next launch.
- `tabs.tsx`: the tabs under the page, the kit's `Tabs` on a tree of their own.
  The shell claims `Tabs` (@yaks/native/ios `claims`), so `kit.tsx` draws the
  row as iOS's tab bar: one capsule floating over the page in the phone's
  material (`kit.tsx` `Glass`): Liquid Glass (`expo-glass-effect`) on iOS 26 and
  later, iOS's blurred material (`expo-blur`) before it, and a plain card where
  the person has turned on Reduce Transparency. A press that opens a menu (a
  button naming a `role="menu"` popover, a `select`) is iOS's own menu
  (`@expo/ui/swift-ui` `Menu`, `kit.tsx` `Offers`), which grows out of the press
  and goes back into it, and is still under Reduce Motion as iOS decides.
- `side.tsx`: the web's sidebar (@yaks/dashboard/Sidebar over
  @yaks/dashboard/side-tree), painted by @yaks/native under the page, which
  slides aside to show it at a press or a swipe to the right. An app or a web
  page open over a tab keeps its own swipes.
- `sheet.tsx`: a list a press floats over the page, such as the sidebar's
  spaces, as iOS's own sheet, with a search box once it is long.
- `going.ts`: what a link pressed in the sidebar opens here, and which of its
  lines a page lights.
- `appearance.tsx` and `skin.ts` dress the shell, Operator and kit views
  together. Space → Profile opens the web account setting. The shell reads
  `account{skin}` on launch, sign-in, return from Manage, reconnect and
  foreground. It downloads the chosen skin's colours and native class styles
  from yaks.app and keeps its light and dark appearances together on the phone.
  System appearance changes work offline. Before the first download, sign-in and
  errors use black and white.
- `yaks.ts`: the doors it asks yaks.app at, the ones a browser uses: the sign-in
  card's posts, who is signed in (their `account` row), and the connector's
  tools at `/mcp`; and the sidebar's rows read as the shell's spaces and apps.
- `remote.ts`: the packages the shell carries (`preact`, `preact/hooks`, the
  parts of `@yaks/ui`) for a kit-built app's view, which `@yaks/native/remote`
  loads from the app itself, so a deploy reaches the phone without a new shell.
  An app that names no view, or imports a package the shell does not carry,
  opens as its web page. `yak open` loads the same view the same way in a
  terminal.
- `operator.tsx`: the space's Operator, drawn natively, and where the person's
  own machine answers them (`app_list` marks the space `machine`) the agent on
  it beside it (on the box, Shep's native session), its messages and their files
  posted to the chat page with `to=machine`, which begins and carries on that
  conversation (`conversation_start` and `conversation_send` on the provider
  `machine`) and hands each whole turn, files and all, to that agent. Each
  conversation is read from its space's Operator store, kept on the phone so the
  next launch draws it at once, and followed in the phone's page graph
  (`live.ts`). It is drawn by the web page's own conversation
  (packages/operator/operator-conversation.ts `Talk`, @yaks/ux's `Conversation`)
  and painted by @yaks/native in the person's skin, one row of a list at a time,
  the newest forty lines first and more as the person scrolls up. The box is the
  web page's own too (@yaks/ux `Conversation.Box`), mounted on a tree of its
  own, so a keystroke repaints nothing of the conversation. The shell claims the
  kit's `Composer` (`kit.tsx` `OWN`), which draws it in any screen that holds
  one as one floating pill holding the press that adds files, iOS's text view
  and Send; with the caret in it the pill grows into a rounded box, the words
  across its width and the presses in a row beneath. Its words are the person's
  draft in the Operator's store, the one the web page's box types (`drafts.ts`).
  A message sent is a write to the page graph (@yaks/operator/operator-message),
  whose outbox keeps it on the phone and sends it in turn until the Operator
  takes it, and at once when the network or the app comes back. The conversation
  draws it meanwhile, with the Operator's reason where it was refused, to try
  again or delete. Photos, screenshots, a photo taken then and files from Files
  go with it (`files.ts`), kept in the app's own files until it is taken; a file
  a line links to opens in iOS's viewer, which shares or saves it.
- `messages.ts`: the page graph's `fetch`, which posts a message and its files
  to its space's chat page under its own request id.
- `outbox.ts`: where the page graph's outbox keeps its writes on the phone
  (@yaks/sync `outboxShelf`), with the messages an earlier shell kept moved in.
- `updates.tsx` and `updating.ts`: All updates, the tab for what every space's
  Operator tells or asks the person, with the count of what waits on them. It
  belongs to no space, so the sidebar doesn't list it. Each row is the web
  page's own card (@yaks/dashboard/live-card) over the same live rows
  (@yaks/dashboard/updates-held), on a tree of its own, its forms taken by the
  same script (@yaks/inbox `bindActions`). A link in a card opens in that card's
  space, with the list kept beneath as it was. Search, the snoozed and the
  archive open as web pages.
- `graph.ts`: the phone's page graph, over the door a yaks.app page's is
  (`/manage/account/reach`), holding the conversations' rows and the drafts. Its
  socket says where the person is, as a browser tab does: looking at an Operator
  while its conversation is on screen with the app in front, so the Operator
  pushes a reply only when they are not.
- `live.ts`: one conversation kept current: read through the store's `/query`
  (@yaks/operator/operator-reading), then each step from its row
  (@yaks/operator/operator-talk), read again when a reopened watch says it moved
  or a step was skipped.
- `talking.ts`: what the phone holds of a conversation, by the web page's own
  functions: its lines and entries, which folds are open, and what is still to
  be read (earlier lines, and what a lazy fold holds once it is opened).
- `kit.tsx`: the React Native host for @yaks/native's nodes. Its `OWN` names
  each kit part iOS has a control of its own for and the component that draws it
  (@yaks/native/ios `claims` lists them), in every screen and kit-built app; the
  rest are drawn as painted.
- `push.ts`: notifications. On every launch, whenever iOS hands the app a new
  token, and on each return to the foreground until yaks.app took it, the
  phone's Expo push token is posted to the Operator page's `?push` door, where
  it is kept on the person (`push_device`, @yaks/push). Allowing notifications
  for the first time also chooses push as how their Operators reach them. A
  reply or anything else the Operator tells them while they are not looking at
  its page is pushed through Expo (workers/yak/operator-alerts.ts); a token Expo
  says is gone is dropped and the person told by email or text how to turn
  notifications back on. Pressing a notification opens its space's Operator, or
  the Updates tab at the update it is about; a reply to the Operator on screen
  shows no banner. Each failure to register is reported (`report.ts`).
- `report.ts`: every failure the shell meets reaches the tracker where it is
  caught, posted to the apex's report door as a platform page's is
  (workers/yak/page-report.ts) and tagged with the variant, its version, the EAS
  update it runs and the commit that update was published from (`app.config.ts`
  stamps it): a view that throws, a view that would not load, the page graph's
  socket shut for thirty seconds (@yaks/sync `Dropped`), a post of a message the
  server failed, an error or rejection nothing caught, and a launch of the
  embedded bundle because an update crashed. A phone with no network, and a
  refusal of the person's own input, are no break.
- `globals.ts`: the `Event` and window @yaks/tui's DOM reaches for, Web Crypto's
  `randomUUID`, and Web Storage's `localStorage` (kept in SQLite), which Hermes
  lacks.
- `metro.config.js`: resolves `@yaks/<name>/<path>` to the file
  `packages/<name>` exports there, and the shell's own React, React Native,
  Preact, Preact's signals and marked for every file, workers/yak's included.
- `asset.ts`: `@yaks/api/asset` as the shell reads a package's file, by its web
  address, since a React Native bundle has no module loader for one.
- `babel.config.js`: Expo's preset, with TypeScript stripped before the preset's
  Flow stripping, which refuses the `declare` fields packages/ uses, and type
  imports dropped as the module is parsed, since Babel takes one named as a
  value of the module for a name declared twice.
- `simulator.yaml`: the shell once through on an iOS simulator, signed in as
  checks, a screenshot of each screen:
  `gh workflow run ios-shell --ref <branch>` (.github/workflows/ios-shell.yml).
  A sign-in link opened in the shell signs it in, which is how the run gets past
  the card.

## Run it on a phone with Expo Go

Expo Go needs no Apple account. From this directory:

```sh
npm install
cloudflared tunnel --url http://localhost:8081      # prints https://<name>.trycloudflare.com
EXPO_PACKAGER_PROXY_URL=https://<name>.trycloudflare.com npx expo start --port 8081 --go
```

Open `exp://<name>.trycloudflare.com` on the iPhone, from the camera or Safari,
with Expo Go installed. `npx expo export --platform ios` checks that the bundle
compiles.

## Push in Expo Go and in a build of its own

In Expo Go the token is issued for the EAS project under Expo Go's own Apple
credentials. Expo documents push as removed from Expo Go on Android since SDK 53
and says nothing either way for iOS, so whether a token comes is the first thing
to see on a phone: a registration that fails is reported to the tracker. A build
of the shell's own (TestFlight) gets its pushes signed with an APNs key kept on
the EAS project for its bundle id. `app.yaks` has one; another variant's bundle
id needs the key set for it too. eas-cli 28.5.0 sets one only from its
interactive `eas credentials` menu, which makes the GraphQL calls
`createApplePushKey` and `setPushKey`. The key itself is the `apple-push-key`
connection in yak.sh's vault. The `expo-notifications` plugin in `app.json` sets
the entitlement.

## Publish it

A landing on main that changes what the shell runs publishes itself, to every
variant's channel, for its own builds and for Expo Go
(.github/workflows/native-update.yml runs `bin/native-update.ts`). It bundles
the shell and publishes where a channel serves another bundle, so a change to a
package the shell doesn't import publishes nothing. A failed run is reported to
the tracker. To take an update back, revert the change on main: an older update
republished by hand lasts only until the next landing in `packages/` or here.

The shell is the EAS project @justyaks/yaks-app, and each variant has its own
channel in it: yaks.app is `main`, and the checks variant, a test org over the
checks space, is `checks`. Expo Go opens one, with no dev server running, at
`exp://u.expo.dev/f87fef9c-5d1c-4fef-9f9c-f62d4872c6d6?channel-name=main&runtime-version=exposdk:58.0.0`.

From the repository's root, on a box signed in to Expo, the same script
publishes a checkout by hand:

```sh
(cd native && npm ci)                # once in a new checkout
node bin/native-update.ts            # every variant
node bin/native-update.ts checks     # one of them
```

`YAKS_EXPO_GO=1` marks an update for Expo Go, which takes only those made for
its SDK. Without it, an update is for the shell's own builds: its runtime
version is the fingerprint of the native side, so a build takes only the updates
made for it. `fingerprint.config.js` leaves out the commit `app.config.ts`
stamps, so the fingerprint moves with a native module, a config plugin, the icon
or the Expo SDK, and not with each landing. Print it with:

```sh
npx expo-updates runtimeversion:resolve --platform ios
```

A new binary is needed only when that value changes. `variants.ts` is hashed
whole, since `app.config.ts` imports it: any edit to it, even to a comment,
moves the fingerprint, and phones then ignore updates until they have a new
build. `npx eas-cli fingerprint:compare --build-id <id>` says what moved.

## Send it to TestFlight

From the repository's root, on a box signed in to Expo and to yaks.app's
platform admin:

```sh
(cd native && npm ci)                   # once in a new checkout
deno run -A bin/testflight.ts           # yaks.app
deno run -A bin/testflight.ts checks    # another variant
```

It builds on EAS only when no finished build has the current fingerprint, and
sends a build only when Apple hasn't taken it. The account holder can install
each one from TestFlight: the script keeps them in an internal testing group.
yaks.app signs each call to Apple, so the App Store Connect key stays in its
vault. The distribution signing key is made on the box and kept in its vault as
`APPLE_DISTRIBUTION_KEY`; EAS is given it, with its certificate and profile, for
each build. `--sign` makes the signing files alone and registers the bundle id.
Each variant's app is created once by hand in App Store Connect, after its
bundle id is registered.

## Install it without TestFlight

A phone registered with Apple can install a build straight from a link, with no
app in App Store Connect:

1. Open an Expo device registration link on the phone. This makes one:
   `npx eas-cli device:create`.
2. `deno run -A bin/testflight.ts --phone` registers it with Apple, builds the
   `yaks-app-phone` profile on EAS and prints the install page.

A build runs only on the phones registered before it was made, so a new phone
makes the next run build again.

## A new variant

Add an entry to `VARIANTS` in `variants.ts` (a name, a bundle id, a channel, and
the space it opens), a build profile of the same name in `eas.json` setting
`YAKS_VARIANT` and a `-phone` one extending it. Landing it publishes to its
channel. An icon is a 1024-pixel PNG beside `app.config.ts`; the Apple team is
its team id. The space gives the rest: set its title, its Operator's name and
its logo on yaks.app.

A kit-built app's view needs no publish: the shell loads it from the deployed
app (`@yaks/native/remote`).
