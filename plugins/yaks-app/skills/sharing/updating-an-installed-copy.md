## Updating an installed copy

`app_update` replaces the code and keeps the data.

**Before any file is written**, the publisher's `vocab.json` is checked against
the copy's store. A vocabulary that only grew is applied additively. One that
would retype a property the copy's rows were written under is refused with the
same message a deploy gives, `vote.count is already number`, and nothing
changes: neither the files nor the pinned version. The copy stays exactly as it
was.

Then every file of the publisher's version is written over the copy, and **every
file the copy has that the publisher does not is deleted.** That includes
anything you wrote into the copy yourself — a tweak to its stylesheet, a page
you added. After the update, the copy serves exactly the publisher's files.

Then the copy is released like any deploy: components installed, commands
registered, `worker.js` uploaded, a new version recorded, and errors from
earlier versions closed. Then the pinned version moves to the new one.

An update always keeps every row they saved, every file they uploaded, and
everything else the store holds. The answer confirms that, and reports how many
files were written and how many removed.

A copy running out of the sandbox takes only a release its space has reason to
trust (see "How an installed app runs, and the sandbox"): the newest reviewed
one, or the newest one somebody in the space made. A newer release that is
neither waits until it is reviewed, and the answer says which version waits. The
space's Operator is told of it, once per version that waits, and tells its
owners when it matters to them. A sandboxed copy takes whatever is published.

Four cases where `app_update` does not update:

- The app was not installed from anywhere — it is their own app, and
  `app_deploy` releases what you write in it.
- The app it came from is no longer published — the copy keeps working, data and
  all, and there is nothing to update it to.
- It is already at that version — answered, not refused: "nothing to update".
- It runs out of the sandbox and no newer release has been reviewed or made by
  somebody in the space — answered, not refused, naming the version that waits.
  It moves once a review passes, or once an owner of the space sandboxes it.
