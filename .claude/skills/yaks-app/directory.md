# Directory and serving copies

- **The directory**: the store named `yak/platform` on the platform's own
  vocabulary (`directory.ts`, `meta.ts`, moving to @yaks/platform, T-163668): spaces, apps, members, deploys. Its
  file stands in the object `PLATFORM_OBJECT` (`@yaks/platform/hosted-children`), near Chicago; an
  object can't move, so moving it is a new name there and a copy. Every door
  asks it who may do what before a request reaches an app's store. What its
  writes owe (a release's commit, a trash notice) is an effect a worker runs
  after the write answers, so a test that reads one awaits the platform's
  `settled()` first.
- **Names and handles**: what the platform keeps for a space or an app is named
  by a handle written at birth, `space.store` (`ada.1f7c3e`, the root of its
  keys in the bucket) and `app.store` (`ada/cookbook.385dac`, its Durable Object
  and script), never by its address. A rename is a directory write (directory.ts
  `rename`); the address left behind redirects until another space takes it,
  which anyone may (D-399). Until then its `/api/` doors and sockets answer in
  place, for pages left open there (@yaks/serving/ladder), and a browser that
  opened a page there before hands what it kept to the new origin
  (@yaks/serving/handover). The demo space is known by its handle
  (@yaks/platform/names `DEMO_STORE`), whose name no other space may take.
- **The serving copy**: a copy of the directory's answers (`directory-copy.ts`,
  `serving-copy.ts`) that stands in when the directory stalls. The directory's
  own answer stands as read and is copied behind it, off the request's path; a
  copied body answers only while the copy holds its revision current. A
  directory write raises a fence on the copy until it commits, so a copied body
  from before it never answers, and asks for it above the revision it holds
  committed, so a copy that fell behind costs the write nothing. While the
  directory is paused under a fence, the copy answers from before it only when
  the write can withdraw nobody's access: every word it writes declares a
  `fence` class (`"keep"` for a cost, a letter, a title). A word that declares
  none may withdraw access, so its fence ends every earlier answer. A committed
  fence that outlasts `RAISING` is kept as a `serving_fence` row. A directory
  that can't answer for a moment (a throw, a 5xx, no revision) is waited out, at
  most `FENCE_WAIT`, never refused, and a read that gives up says what its last
  look saw. A store takes the kernel's word at the revision it read, and rereads
  the directory only for a request older than one it already acted on. Every
  call on a request's path is a round trip someone waits for: the copy once cost
  more than the directory reads it checked (T-132705), so keep its calls behind
  the answer, and ask it only after a read has gone `STALL` without one. The
  exception is a route read that names nobody, or an upload's (apps.ts
  `routeApp`): a page's every file and a crawler's every address ask the same
  line, so it asks the copy first, which answers only at a revision it holds
  unfenced (T-3848).
- **Asking the directory**: the reads a request starts in one turn travel as one
  trip (directory-copy.ts `gathered`, the store's `/reads`), each answered its
  own line. So a page starts everything it needs at once and awaits it together
  (apps.ts `desk`, `foresee`), and only a read that needs another's answer comes
  after it: a second read waited on in turn is a wait, a second read started
  beside the first costs nothing. A page reads only what it draws: a list its
  page of rows (`.order`, `.limit`, `.after`), a figure a `.count`, and the rows
  those point at by key (admin.ts `gather`). A fact no row stores, such as who
  is a test or when a space was last active, is a computed property the store
  answers in SQL (@yaks/platform/directory-derived), never a reason to read
  every row and work it out. Fourteen reads of the whole directory at once
  filled its 128 MB and reset it (T-4179, T-4182). A page that asks many stores
  (the admin's Sessions and Spending) answers a look ahead (@yaks/ui/navigate
  `lookingAhead`) 204 and reads nothing.
