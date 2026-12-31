# Vale

## Where state lives

Mossvale exists to exercise yaks.app and the @yaks packages (M-41238). Its state
lives in page graphs:

- What the store holds is read from the `net.ts` graph, never copied into a
  module's own array or Map.
- Panel navigation and selection are page-only entities in the `net.ts` graph
  (`sync: none`), the way @yaks/ux keeps a component's state (M-39550).
- A chunk's grown ground is `ground{voxel, ci, ck, n, layers, …}` and what
  stands in it `planted{ci, ck, props}` (ground-vocab.json), on eids derived
  from the chunk (kept.ts), as is `walls{voxel, ci, ck, walls}`, what a walker
  bumps into there. The world workers read that ground from the scenery graph
  (`kept.ts`) over @yaks/threads and keep none between asks. The scenery graph
  has no store watches, vault, or outbox. Terrain.ts knows only the shelves it
  is given (`keepIn`).
- What the generator works out once is rows there too (memos.ts, kept.ts):
  `road{from, to, xs, zs, bed, river, signs}`,
  `street{level, voxel, at, cells, heights, doors, entries}`,
  `structures{level, props}`, `furnishings{level, voxel, props}`,
  `profile{look, room, planes}`, `route{ground, ends, path}`,
  `forage{level, nodes}` and `wildlife{level, dens, homes}`. A world worker
  borrows the roads, streets, structures, furnishings and profiles near its
  chunk and hands back those it had to make. A design change drops the rows it
  reaches.
- Each thread still keeps what costs as much to send as to make, or is read at
  every metre of ground: region and border samples, the indexes over roads and
  lanes, raised buildings and model triangles.
- What a person sets or types (settings, drafts) is theirs, kept in the store
  and synced to every device they play on (M-59093). A browser recovery copy
  stays until the store acknowledges its write.
- The menu's settings are `steering{swapped, strafe, hide_cursor}`,
  `loudness{muted, music_muted, music, effects, voice}` and
  `graphics{frames, voxel}` (settings.ts). A signed-in person wears them on
  their own entity, where only they read them. A stranger's are on a page-only
  row (`local{}`) their browser keeps, and fill in what the person has not set
  once they sign in.
- A hero made signed out belongs to the browser that made it (`created.via`),
  which finds it on a later visit. Signing in from that browser puts the
  person's name on it.
- What a person sees is @yaks/ui parts in Preact, never `innerHTML`.

Moving code's state in means modelling it fresh, not copying its shape: the
vocabulary skill's "Moving state that code keeps into the graph" says how.

When the graph or a package cannot do what the game needs (large binary values,
a worker sharing the page's graph, a write that must be fast), that is platform
work: file it and fix it in the package that owns it, never around it in
apps/vale. Code that predates this is being moved (the tasks under "Mossvale's
state lives in the page's graph").

Hero positions relay between connected pages, and the server saves their latest
value every thirty seconds. A returning hero resumes that position facing the
default direction. Wildlife positions only relay. Teleport requests carry a
`completed` mark once the addressed hero moves. Villagers follow their daily
rhythm derived in each page. Human dialogue asks a model; playing nearby creates
no autonomous model turn or world clock.

A creature `/spawn` describes stands there at once, in the figure of a creature
Mossvale already has (spawn.ts `standIn`: one of the kind asked for, else any).
It can't be fought until the builder has made its kind, and it swaps to its own
figure when that lands.

A villager's row (`villager`, `character`) is seeded with the app, so every
player reads it. What a player says to one, and the reply, is in a transcript of
their own with that villager (`talk`), which nobody else reads, the app's
editors included. Its id is minted, so nobody can take it first; the page finds
it again by asking for its own `talk` rows (`conversations.ts`). A visitor who
isn't signed in talks to villagers and takes their jobs too, through their
browser's own transcript, never the open chat. The platform holds what they
spend (`space_set` `visitor_calls` and `visitors`), and takes one line a second
from each browser. At the limit the villager asks them to sign in, which keeps
the hero, the talk and whatever they were typing, and after that answers with
the lines written for them (villagers.ts `written`). A deal or a move counts
only where that villager's own turn wrote it, which the store says in `speaker`,
a property a page can't write and everyone reads. Before that turn writes a
deal, the worker weighs it by the page's own rules (`check` in vocab.json,
deal-rows.ts `whyNot`), and one that would not count is turned back with why, so
the villager makes a fair one before they speak. They are also told what the
notice board shows the hero speaking (`notices`), so the work they mention is
there to find.

Vale's chat slash commands use the shared browser-safe `@yaks/cli/grammar` for
parsing (`argsFor`) and completion (`complete`). Command arguments accept both
`--name=value` and `--name value`. Commands declare `positional` beside `input`;
a final `...` suffix takes the remaining words, and `short` on an input property
declares its single-letter flag. `/spawn a large polar bear --at mossvale` fills
`beast` with the description and `at` with the land. `slash.ts` adapts the
command listing into grammar descriptors, `slash-completion.ts` supplies chat
replacement ranges, and `command-lookup.ts` supplies entity lookup. The
completion UI uses `@yaks/ux/completion`, the same behavior reused by filter
fields. Command drafts use the app store's `@yaks/draft` words and merge hook;
carets and choices are page-only `Completion` rows. Chat writes and recorded
command calls spend their drafts in the same acknowledged batch. Recorded calls
keep the submitted command text in `content.body` and return their answer
through the store's `result` rows. Browser-vault drafts move to the app store
before their exact source snapshots are removed.

## Abilities are effects

An ability is an `ability_design` row: a shape, which says what it takes, and a
list of effects, which say what it does. vocab.json checks both and prices them.
play.ts reads the effects and never an ability's name, so a new move is a new
row. An edited row takes hold at the next cast; one under way finishes as it
began.

- `plant` leaves a trap, thread, decoy, banner, grove or fault, and `reclaim`
  uses the hero's own: a blow about each, a line to it, or a run back to it.
  They stay across a region border, and go when they expire, when their owner
  faints or teleports.
- An `area` cast with a `plant` belongs to that anchor. Using up the anchor ends
  the area, and a `reclaim` with `carry` moves both to the hero with the time
  they have left: Cinder and Shelter spend a Grove, and Transplant moves it.
- A `plant` with a `lure` draws creatures already hunting someone. One with a
  `wire` is strung across the way the hero faces, and the same move's `stun`
  takes each creature that crosses it, once. The wire stays, still a trap to
  spring.
- A move that plants and reclaims the same mark needs no partner. Fade leaves a
  decoy the first time, then trades places with it: the old one is used before
  the new one is left. Aftershock does the same to Quake, which shakes its last
  fault again.
- `guard` with a `counter` readies one counter when it turns a bite aside. The
  next cast that asks for it and hits spends it, for everyone that cast hit.
- Any block also makes the hero's next damaging cast or blow a great one, for a
  moment. A cast that deals no damage leaves it waiting.
- `bonus`, `pull` and `push` can wait on a condition: `countered`, `bleeding`,
  `slowed` or `held`, read as the creature stood before the cast.
- An ability with a `weapon` and a `slot` is in that weapon's first pair. One
  with no `slot` is offered in place of either, free or once its `skill` is
  known. A `loadout` row keeps the pair chosen for a weapon (moves.ts).
- `reap` ends the hero's own bleeding on each foe struck and heals a share of
  health for each, so it too needs a move that makes foes bleed.
- A move that uses an anchor or waits on a condition can be chosen only beside
  one that sets it up. Both are read from the effects, so a new finisher needs
  no list.
- A skill's `form` can add an effect and change the shape: Heft makes Brace a
  `ring` that pulls, since a `self` move takes no creatures. Every skill adds
  something to do, a changed move, a new one or a second blade; none is only a
  bigger number. Two skills that change one move add different kinds of effect,
  since a form replaces an effect by its kind.
- A `path` strikes what the hero crossed, as far as they really got. An `ally`
  ability helps the hero chosen, pointed at or nearest, or else the caster. Its
  `dash` goes to that hero, or else to the caster's anchor, or else ahead, so
  Escort needs no partner. Its `guard` covers the caster as well as the friend.

A page writes only the bodies it owns. A cast that moves a creature or helps
another hero says so in its own `fight{moves, aid, anchors}` (sent.ts), and the
page owning that body does it once and marks it in `fight{ticks}`. A page that
takes a creature over reads those marks first.

What a hero leaves standing is drawn from the same rows on every page
(standing.ts). An anchor carries its `from` and `until` by the store's clock,
and `radius` and `tied` from its owner's moves, so a viewer's page draws the
reach of the next blow, the line to run back along and the time left without
knowing the owner's skills. `fight{guard}` does the same for a raised guard. The
drawing only reads the frame; hits are settled in play.ts.

## Herds and fishing grounds

A land with a road and shoals has one herd (herd.ts). Where it walks, the tracks
it leaves and the shoal it leads to are worked out in each page from the shared
clock (day.ts) and the weather over each shoal (air.ts `weatherAt`). Nothing of
it is stored, and no land is worked out until somebody is near.

- A day has four spells. The herd starts and ends each one at the same place on
  the road, so a season never makes it jump.
- One shoal of a land runs at a time: in spring the one the last rain fell on,
  in summer the one in the shallows from first light, in autumn the one in the
  deepest water, in winter the one over the warm spring. A shoal keeps its eid,
  its place and its `gathered` rows whichever is running. One that is not
  running is fished as before.
- A cast pays what the shoal was when the line went in.
- A herd animal in a fight keeps `hunt{since}`, and its home is where the herd
  was then, on whichever page owns it. Afterwards it walks back to the herd.

A private draft link opens at a season and a land (visit.ts):
`?season=winter&land=mirewood` starts by the herd on the road as it sets out,
`&spot=shoal` on the bank of the running shoal, and `?season=spring&dry=1` in a
spell with no rain. The released game ignores them.

## Deployment

Vale ships source files and `package.json`; the map has no shipped images. The
platform compiler compiles `main.ts` and its module worker at deploy. Toolkit
dependencies marked `platform` come from the current source packages shipped
with that compiler, not an older registry release. `@yaks/game` owns the
value-only rules (randomness, progression, effects, combat, paths, targeting,
shots, ownership and remote motion); Vale reads its graph and supplies its own
world, designs and policies. Its vocabulary and saved rows do not move.
`@yaks/voxel/three` owns voxel materials, packed-quad geometry, box rigs and
puppets, `@yaks/voxel/light` bakes lamp light and `@yaks/voxel/walker` steps a
body over the ground, which Vale describes from its terrain and buildings
(`sim.ts` `footing`). `@yaks/voxel/ground` holds the patches Vale grows,
`/surface` meshes them in Vale's colors (`ground.ts`), `/pool` runs the world
workers (`grown.ts`, `grow.ts`) and `/stream` keeps the chunks in sight drawn
(`world.ts`). `@yaks/stage` owns renderer and loop, sky and daylight,
ordinary-geometry instancing, effects, camera, picking and positional sound;
Vale supplies its designs, collision, voices and settings. Preact, signals,
Three.js and marked are ordinary npm dependencies.

The grammar, completion, drafts, network client, Markdown and voice packages
join the same compiled page runtime. The creature-build subscription uses server
evaluation: `built.current` is computed by the store, and the page has neither
the complete build graph nor a local rule for it.

Map ground is charted once per 16-metre chunk at one pixel per metre, from
patches already grown for play. The page keeps these charts even after the
terrain cache evicts their patches. Only explored chunks missing from this
session are grown and charted in the world worker when the map shows them.
Panning and zooming scale the same canvases; players, nodes, quests and opaque
fog remain overlays. Design changes retire the page's charts. The map keeps
nothing on the server or in device storage.

```sh
deno run -A bin/vale-map-time.ts --before=<baseline-sha>
```

The timing command uses a native headless canvas, reporting first paint, pan and
zoom, and chart calls and milliseconds per pan. It measures both ground already
grown for play and the reload case, and removes its baseline checkout.

Landing is deploying. Once a landed commit is live on yaks.app, the deploy
catch-up ([@yaks/admin](../../packages/admin/README.md#the-deploy-catch-up))
publishes this directory, so there is nothing to push. It has happened when the
newest version is marked live and carries the commit's message:

```sh
yak --host yaks.app app_versions --space try --app vale --as admin
yak --host yaks.app app_errors --space try --app vale --as admin
```

A release pins the `@yaks/*` packages yaks.app serves when it compiles, and
keeps them until the app's files change (T-6201).

Check `app_errors` after every release and fix new errors before continuing. A
feature worktree is not a release source: pushing its snapshot can undo another
landed change.

Ability seed changes do not rewrite existing Store rows. For this effect-set
update, generate guarded patches against the previous shipped seed, preserving
any property the person changed. Run from main after deploying the new schema:

```sh
mkdir -p /tmp/vale-ability-update
yak admin query try/vale '.ability_design' --as admin@bot.yak.sh --json > /tmp/vale-ability-update/live.json
git show ff0fc0c44:apps/vale/seed/abilities/abilities.json > /tmp/vale-ability-update/before.json
deno run --allow-read --allow-write bin/vale-ability-update.ts /tmp/vale-ability-update/live.json /tmp/vale-ability-update/before.json /tmp/vale-ability-update/update.json
yak admin apply try/vale @/tmp/vale-ability-update/update.json --as admin@bot.yak.sh --check
yak admin apply try/vale @/tmp/vale-ability-update/update.json --as admin@bot.yak.sh
```

Then reread the rows and generate legacy scalar cleanup separately; `effects` is
guarded and never changed by cleanup. A row without effects is untouched. The
Store retains removed scalar properties until their stored values are cleared,
so the cleanup is admitted by its retained schema. The next deploy drops those
empty properties.

```sh
yak admin query try/vale '.ability_design' --as admin@bot.yak.sh --json > /tmp/vale-ability-update/live.json
deno run --allow-read --allow-write bin/vale-ability-update.ts /tmp/vale-ability-update/live.json /tmp/vale-ability-update/before.json /tmp/vale-ability-update/clean.json clean
yak admin apply try/vale @/tmp/vale-ability-update/clean.json --as admin@bot.yak.sh --check
yak admin apply try/vale @/tmp/vale-ability-update/clean.json --as admin@bot.yak.sh
rm -rf /tmp/vale-ability-update
```

### Persisted fight declaration cutover

`fight.dealt` is an array. A store retaining its JSON-text declaration cannot
accept that declaration while any persisted `fight.dealt` value remains.
`bin/vale-fight-update.ts` generates guarded patches for an operator to move
those values. It does not contact a store. Malformed JSON or a value other than
a dealings array refuses the entire plan, without offering any clears. Extra
object fields and numerical values survive parsing; the original export keeps
the exact text. No entity, component, or person input is deleted.

The operator must keep all Vale pages and command writers stopped during the
cutover. Do not begin while someone is playing. Keep the original export outside
`/tmp` until verification is complete. These commands are **operator-only**;
agents rehearse them against synthetic rows, never against the live store. From
the main checkout containing the desired release:

```sh
D="$HOME/vale-fight-cutover"
mkdir -p "$D"
yak admin query try/vale '.fight&?doc&?person' --as admin@bot.yak.sh --json > "$D/original.json"
deno run --allow-read --allow-write bin/vale-fight-update.ts clear "$D/original.json" "$D/clear.json"
yak admin apply try/vale @"$D/clear.json" --as admin@bot.yak.sh --check
# Inspect the plan/count; every patch clears only fight.dealt, never fight itself.
yak admin apply try/vale @"$D/clear.json" --as admin@bot.yak.sh
# Release the intended files and array declaration from main.
yak admin push apps/vale --space try --app vale --as admin
yak admin query try/vale '.fight&?doc&?person' --as admin@bot.yak.sh --json > "$D/after-deploy.json"
deno run --allow-read --allow-write bin/vale-fight-update.ts restore "$D/original.json" "$D/restore.json" "$D/after-deploy.json"
yak admin apply try/vale @"$D/restore.json" --as admin@bot.yak.sh --check
yak admin apply try/vale @"$D/restore.json" --as admin@bot.yak.sh
yak admin query try/vale '.fight&?doc&?person' --as admin@bot.yak.sh --json > "$D/after-restore.json"
deno run --allow-read --allow-write bin/vale-fight-update.ts restore "$D/original.json" "$D/verify.json" "$D/after-restore.json"
# Expected: zero restore patches. Compare row counts and person prose with original.json.
yak --host yaks.app app_errors --space try --app vale --as admin
```

A changed or disappeared fight refuses restoration instead of overwriting or
resurrecting it. Stop and inspect such a conflict; do not weaken its guards. If
deployment refuses, the serving declaration remains text. While writers are
still stopped, regenerate `restore-text` against a fresh read and apply its
checked patches to put the exact original strings back:

```sh
yak admin query try/vale '.fight&?doc&?person' --as admin@bot.yak.sh --json > "$D/failed-deploy.json"
deno run --allow-read --allow-write bin/vale-fight-update.ts restore-text "$D/original.json" "$D/recover.json" "$D/failed-deploy.json"
yak admin apply try/vale @"$D/recover.json" --as admin@bot.yak.sh --check
yak admin apply try/vale @"$D/recover.json" --as admin@bot.yak.sh
```

Use `restore-text` only while the served declaration is still text; an accepted
array release uses `restore`. Do not resume writers until restored values and
person input have been verified.

The browser input adapter keeps Vale's action names and key/gamepad bindings,
and passes them to `@yaks/game/controls`. Its named `Controls` entity is in the
same page graph as the panels, including held inputs, pointer gestures and
preferences; the package reads no graph and no Vale world. `@yaks/game/hud`
provides inventory Grid, character Stats and the touch-stick face. The app's
HUD, skill meanings, slots and skin remain here. Saved hero rows and Vale's
vocabulary are unchanged.
