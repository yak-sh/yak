## Sharing a skill

A space keeps skills, the instructions its Operator and a person's connected
Claude are offered. The same tools share one, with `skill` naming it where an
app would be named:

- **`app_publish(skill, name?, about?, space?)`** offers a skill the space keeps
  under a platform-wide name, the skill's own title the first time. Only the
  space's owner may. Each change to its text is a new version.
- **Every version is reviewed before anyone may install it.** A skill is
  instructions an agent follows, so yaks.app reads each version first: what it
  fetches, reads or sends, and anything outside its subject. Until yaks.app
  lists it, `app_install` refuses that version, and the answer says it is
  awaiting review.
- **`app_published()`** lists the skills anyone may install, beside the apps.
  `app_published(name)` reads one skill in full.
- **`app_install(name, as?, space?)`** keeps a copy in the installer's space,
  under the skill's title or `as`. The copy stays at the version it took.
- **`app_update(skill, space?)`** moves a copy to the newest reviewed version
  and lists what changed: its description, and the lines of its instructions
  removed (`-`) and added (`+`). A newer version still awaiting review leaves
  the copy where it is.
- **`app_unpublish(skill, space?)`** withdraws the offer. Every copy stays.

A copy of somebody else's skill is not republished: it is theirs to offer.

### Someone else's skill

A skill someone outside yaks.app wrote is shared the same way. The space keeps
it with `upstream{source, author, commit, licence, notice}`: the http(s) address
its author publishes it at, who they are, the commit it was taken at, the
licence its source gives it under, and that licence's notice. `app_publish`
refuses it until it names its author and commit.

- **A licence that allows copies** (MIT, Apache-2.0, BSD, ISC and the like) lets
  yaks.app host the skill: it is installable like any other, and its notice is
  kept with every copy. `app_publish` refuses it without the notice.
- **No licence, or one that allows no copy**, lists only a link to its source.
  The listing holds none of its text, and nobody installs it.

Either way it is reviewed before it is listed, and its listing and page say who
wrote it, where, and at which commit.

Once yaks.app lists a version, the skill has its own public page at
`https://yaks.app/skills/<name>`, in the sitemap. It shows the skill's
instructions and what its rounds measured: the variants it was compared with,
the cases they were tried on, every output, how many people picked and which
variant won, and each version the skill became. Only rounds yaks.app ran count,
and a round shows once a person has picked between two of its outputs.
Publishing a skill makes the cases and outputs of its rounds public with it.

### Improving a skill by trials

A member asks their Operator to improve one of the space's skills, and brings a
few cases: work the skill is for. The Operator writes candidate texts of the
skill beside the one it has and plans a round with them. Before it asks any
model, it says what the round will cost, and the round runs only with the cap
the member gives, spent from the space's budget like every other model call. It
also tells the member that once someone picks in the round, its cases and every
output show on the skill's public page if the skill is published, so cases
should leave out anything private. Each candidate is asked to write each case,
with no tools, and any judges the round names score what came back. Judges count
only once they get enough of the answers already settled right.

The member then picks between pairs of outputs, never told which candidate wrote
which. The candidate people preferred becomes the skill's next version when the
member says so. A published skill keeps offering the version it published until
it is published again, and each version is reviewed first.

A skill that drives an agent's tool use is not measured this way yet, since
writers are offered no tools.

---

The whole guide: <https://yaks.app/docs.md>
