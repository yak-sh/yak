## A sign-up taken for a bot's

A public form is found by bots, and each sign-up sends email. The door takes a
sign-up for a bot's when its `trap` holds words, or when it was sent in under
two seconds. A sign-up from somebody signed in as one of the app's own people is
never screened.

A sign-up taken for a bot's is still kept: a person's answers are never lost to
a wrong guess. It is a `registration` wearing `held{why, at, by, via}`, where
`why` is `trap` or `quick`, and no `completed`; its status is `held`. It sends
no letter, fills nothing in the directory and takes no place against `capacity`.
The visitor is answered as anyone else is.

The page that lists sign-ups shows the held ones under their own heading, read
with `subscribe('.registration&.held', draw)`. An owner or editor accepts one by
taking the mark away and completing it:

    await apply({ entity: { eid: signup.entity.eid }, held: null, completed: {} })

Accepting does everything a sign-up does: the letters go then, the directory is
filled, and the form refuses it as it would anyone's when it has closed or is
full. Deleting a held sign-up throws it away.

Someone who texts or calls the space can send, change or withdraw their own
sign-up through the Operator, under the same rules as the page
(<https://yaks.app/docs/numbers.md>). Those sign-ups are not screened. Say in
the form's `doc.body` who reads what is sent: the page shows it, and the
Operator answers from it.

What a form does _not_ do is anything later or anything that needs judgment: a
reminder two days on if nobody has answered, a reply that depends on what was
asked. That is the Operator's work. An owner of the space asks it once, in words
("when a pavilion request comes in and I haven't answered in two days, remind
me"), and it keeps a subscription of its own on the sign-ups
(<https://yaks.app/docs/wakes.md>, "The Operator's subscriptions").
