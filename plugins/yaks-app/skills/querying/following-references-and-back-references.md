## Following references and back-references

A dotted path walks a reference property and tests a property of the entity it
points to. Every hop but the last must be a reference:

    .comment.target.doc.title~=Pancakes    comments on the pancake recipe
    .filed.project.doc.title~=Kitchen       tasks in the project called Kitchen
    .filed.assignee.doc.title~=maya        tasks assigned to Maya

A path walks a reference: the platform's `comment.target`, `filed.project`,
`filed.assignee`, `attachment.blob` and the `by` of each stamp, and any property
that a `vocab.json` declares with `ref` and `death`
(<https://yaks.app/docs/components.md>). A `text` property holding an eid is
only text, and a path will not walk it.

The plural form walks the other way, to the entities that point at this one:

    .comments                    has at least one comment
    !comments                    has none
    .comments>=2                  has two or more (any comparison works)
    .comments.doc.body~=butter    has some comment mentioning butter
    .comments!.doc.body~=butter   has none mentioning butter
    .comments!.doc.body!=butter   every comment mentions it (De Morgan)

The name is the component's plural — `.comments` are the entities whose
`comment.target` names this row. When a component has two reference properties
the name picks which one: `.tasks_project` are the projects that have tasks,
`.tasks_assignee` the people who do; `.attachments_blob` are the uploads a file
row points at.

    // the recipes nobody has said anything about
    await readOnce('.recipe&!comments&?doc')

    // whoever has been given something to do
    await readOnce('.tasks_assignee&?doc')

`.refs=<id>` returns the rows that reference that entity through any reference
property. Supply the target's id after `=`.

    await readOnce(`.refs=${eid}&?doc`)   // rows that reference this entity

To test whether a particular reference is set, use `.comment.target`. To find
rows where it is unset, use `!comment.target`. The store requires a target for
`.refs` and refuses `.refs`, `.refs=` and `!refs`.
