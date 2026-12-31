## What a sign-up sets off

Each sign-up the door takes does these, with no code in the app:

1. **A `registration` row** is written: `registration{form, answers, at}` with
   `completed`. `answers` is the object that was posted. Only the app's owners
   and editors can read it, so the page that lists sign-ups is one a member
   opens: `subscribe('.registration&.completed', draw)`. One the door took for a
   bot's is held instead, and sends nothing (below).
2. **The person gets a letter**, when the form has an `email` question and they
   answered it. Its subject is the form's title and its body is `form.thanks`,
   or "Thank you for signing up for …" without one.
3. **Each person in `form.notify` gets a letter** saying there is a new sign-up,
   with every question answered and its answer, so they know who it was without
   opening the app.

The letters leave from the app's own address, moments after the sign-up, and
each is a row like any other letter: `.mail&.delivered` lists what went out
(<https://yaks.app/docs/mail.md>). The letters and the address rows written for
them wear `form_mail{registration, purpose}`, so like the sign-up they are read
only by the app's owners and editors, and deleting the sign-up deletes them. The
people a sign-up creates from its answers (the `individual` with status `guest`,
its `phone` and the `relation` rows between them) wear
`form_guest{registration}`, so they too are read only by the app's owners and
editors. A person the app wrote itself, which the sign-up matched, stays as the
app kept it.

An app keeps its people in the words @yaks/people declares:
`individual{first, last, born, email, phone, household, status, deceased, …}`,
`household{street, street2, city, region, postal, …}` and
`relation{kind, a,
b}`. Name the package in package.json,
`"@yaks/people": "platform"`, and the app's store speaks them without declaring
them in vocab.json. A sign-up there is matched to the person whose phone or
email it gives when their first names agree, a question's `fills` fills only
that person's empty properties, and with no match it adds a guest. An app that
declares these words itself the same way gets the same; one that means something
else by `individual` is told so when it deploys, and its rows are left alone.

Each letter counts toward the space's monthly email allowance.
