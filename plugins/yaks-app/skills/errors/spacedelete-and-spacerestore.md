## space_delete and space_restore

    space_delete(space, forever?)
    space_restore(space)

A whole space goes into the same trash for the same 30 days. Until then nothing
is erased, every app in it is kept whole, and the address is held so nobody else
can take it. While it is in the trash, every hostname of the space answers
nothing, its apps stop offering their commands and their pages and fire none of
their wakes, and email to any address under it bounces. `space_restore` takes it
out of the trash and all of that works as it did before. After 30 days the space
is erased for good, and its address is free for somebody else. A space with a
subscription that has not ended waits until it ends.

`space_delete` is the one deletion **you cannot complete yourself**. It mails an
owner a link, good for an hour, and reports what that link would take offline;
tell them to check their email. They can also do it themselves, signed in, at
`https://yaks.app/space/<slug>/delete`.

    space_delete(space: 'oldlab')
    → nothing is deleted. oldlab is still there, and an assistant cannot delete
      a space: a letter is on its way…

The person restores it from the space's own address: signed in,
`https://<slug>.yaks.app/` is the one page a trashed space serves, and it has
the restore button. `space_new` at that slug is refused for its owner, with the
reason. `forever: true` on an already trashed space emails a link that erases it
before its 30 days are over, only when the person specifically chose it. A live
space always enters trash first. Space slugs, phone numbers, domains and
hostnames stay held while in trash; only an app's owner-scoped slug is freed.

Deleting a space already in the trash changes nothing and answers that it is
already there, with its `space_restore` call.
