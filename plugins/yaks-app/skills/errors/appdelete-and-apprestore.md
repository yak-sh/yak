## app_delete and app_restore

    app_delete(app, space?)
    app_restore(app, space?, slug?)

A rollback undoes a deploy; a restore undoes a **delete**. `app_delete` does not
erase anything. It puts the app in the trash and keeps every byte of it: its
files, its store and its deploys. Its slug becomes available immediately for
app_new, app_install or an app rename.

What changes as soon as it is in the trash: its address answers nothing on the
web, its commands stop being offered and its views leave your resource list, it
is nobody's front page even if it was one, it receives no email
(<https://yaks.app/docs/mail.md>), and its wakes stop firing. What does not
change: anything it saved.

`app_restore` takes it out of the trash and restores all of that. A wake that
came due while it was in the trash fires once, the same way any missed period is
caught up, and then continues at its cadence. An app stays in the trash for 30
days after it is deleted, then is erased for good. `app_list` lists the apps
there with the days each has left, and the person can restore one from their
space's own page without an assistant.

    app_delete(app: 'scratch')
    → yourname/scratch is in the trash. https://yourname.yaks.app/scratch/ stops
      answering and its commands have gone with it; nothing it saved was
      touched.

Deleting an app already in the trash changes nothing and answers that it is
already there, with its `app_restore` call.

Restore by the app's eid from `app_delete` or the Trash section of `app_list`.
Its old slug also works while no live app owns it. `app_restore` uses the old
address when free; otherwise it picks the first free numbered address, such as
`scratch-2`. Pass `slug: 'another-name'` to choose a different free address. The
restored app keeps its files, store and deploys; the new app at its old address
keeps its own data.

Nothing an assistant does erases an app. Every `app_delete` goes to the trash,
where it is erased 30 days later. When the person chooses to erase it sooner,
`app_erase(app)` mails them a link, good for an hour; opening it and pressing
the button erases the app, with no undo. Until then `app_restore` still brings
it back.

    app_erase(app: '<eid from app_list>')
    → nothing is erased. yourname/scratch is still in the trash… a letter is
      on its way…
