## Email to the space's address

`<space>@yaks.app` is the front page's email address: the same form of address
every app has, without the app part (any other app's is
`<space>.<app>@yaks.app`). An email sent there is stored in the front page's
store as the same entity every incoming email becomes: `doc` for the subject and
the text, `mail` for the envelope, and attachments stored as blobs and linked to
it. <https://yaks.app/docs/mail.md> describes the whole shape.

Custom email handling for the space is whatever the front page's code does with
those rows. An incoming email is an ordinary write to its store, so any
subscription sees it arrive, and the front page's own code decides what happens
next: file it, reply to it, or turn it into a row of the app's own. There is no
mail router and no hook to register; the emails are rows in a store you can
read.

    subscribe('.mail&?doc', triage)

The front page's mailbox works the same as any app's. `mail_list` reads the same
rows from an agent's side, `store_mail_send` sends from the same address, and
when somebody emails a space with no front page, the refusal names the space so
the sender knows to write to `<space>.<app>@yaks.app` instead.

The space's Operator reads this address too. A letter from a member who writes
in the space (an owner or an editor), from their own address and vouched for by
its domain (DMARC), is a request to the Operator, which answers it in its
thread; it is not stored in the front page. A letter from anyone else, a viewer
or a stranger, is stored as above, and where its domain vouches for it and no
machine wrote it (an auto-reply, a bounce), the space's guest helper also
answers it in its thread: the Operator talking with them in their own
conversation with only their permissions, from what anyone may read of the
space's apps and what the web says. It changes nothing, and raises what needs
one of the space's people in their Updates. With no front page, such a letter is
answered without being stored, and any other is refused. At the space's own
mailbox on its subdomain (`clerk@<space>.yaks.app`) a member's letter is stored
too. A letter the Operator answers is counted once.
