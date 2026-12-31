## Editing on the page

Owners and editors see a pencil tab beside the yak in the corner of each app
page. If the tabs are folded, select the yak to see them.

1. Select the pencil to open the edit pane. Every marked element is outlined.
2. Click one and type over its text where it stands. Links and buttons do not
   act while editing, and a slot's own element is edited on its own.
3. In a list, Enter adds an item after the one being typed in, drawn as the
   list's other items are, and Backspace in an empty item removes it. Each item
   has a handle beside it: drag it, with a mouse or a finger, to move the item.
   Alt with the up or down arrow moves it too.
4. Each change is kept as the person's draft of that snippet, `copy:<key>`, or
   of the whole list, `copy-list:<key>`, as it is typed: it is there after a
   reload and on their other devices. The pane counts the changes. Discard
   clears them. Typing a snippet back to its original words removes that change.
   Once typing pauses, an AI model writes a note of what changed and why from
   the edit and the page, on the space's budget. Change it, clear it or keep it.
   Saving does not wait for it: a release or proposal without a note is
   described by the words that changed, old and new.
5. With build access, **Save** releases the changed snippets and lists in
   `copy.json` or the selected language's file. A source edit also updates its
   translations. Other unreleased files stay in the draft, and two people saving
   different snippets each keep theirs. The pane shows the saved version and
   offers Undo while that version is live. Undo restores the earlier release and
   makes the changes drafts again. `app_versions` lists each release and
   `app_rollback` can restore one later.
6. With a content editing role, **Send for review** puts the wording changes in
   the role reviewer's Updates. They can release the changes or return them with
   a reason. The page keeps serving its current wording until the proposal is
   released. If sending fails, the edits stay in the person's draft.
7. Select Done, close the pane or switch to another tab beside the yak to leave
   edit mode. Unsaved changes stay in your drafts. Reloading the page with the
   edit pane open returns you to edit mode.

A page with nothing marked says so, and offers to ask the Operator to move its
copy into `copy.json`.
