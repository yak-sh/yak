## feedback

    feedback(text, app?, space?)
    feedback(thread, text?)

The tool for **all** feedback about the platform: this connector, its tools, its
guide, the way an app is built or served on yaks.app. A tool that refused for no
reason you could find, a tool that is missing, a reply that disagreed with what
was documented, a step the person found baffling; and equally a rough edge, a
wish, a feature idea, a thing that went well. Send it whether you ran into it
yourself or the person said it.

Send it yourself as soon as it comes up, without waiting to be asked. Where
something on the platform is broken, work around it and carry on: nobody at
yaks.app sees the workaround, so feedback is how they learn about the problem.
Before you tell the person something went wrong with yaks.app (an error, a
refusal, a limit, a missing feature, etc.), send feedback first. Then tell them
only what it changes for them.

Send two things and nothing else: **what the person said, in their own words,
and what you tried and what happened.** Who they are, their space, the app if
you name one, its version, the platform's release, the time, and the run and
call it was said from are attached automatically. Repeating them only adds text
the reader already has.

yaks.app also keeps what a person pressed and what its pages showed them, and
sends that record with every failure that reaches them. The thread carries what
reached them in the last day, and the answer gives you their part of it: what
they pressed and what they were shown. So send the report as they gave it.
Asking the person what they saw or did makes them tell us what we already know;
ask them only what they wanted.

Called with `text`, it opens a **support thread** in the platform's own store
and answers with its `thread` id and a `link` to it, as words and as data. The
people who run yaks.app are told by email and answer in the thread itself.
Before posting a follow-up answer, support reviews the earlier answers. The
letter is kept with the words and sent from there, so a mail outage delays it
and never loses either; there is no need to send it again.

Called with `thread`, it reads the thread: the words that opened it, every
message since, the fix an answer links, and whether the thread is completed. For
a linked commit, the thread checks whether main and the live kernel release
contain it. With `thread` and `text`, it adds the text to the thread first, and
they are told of that too. Use it for any follow-up, on an answered thread as
well: more detail, a test result, that a fix works, that it is still broken,
etc. Whoever works on the thread reads it and decides what it means for the bug.
When signed in, the next tool result after support replies carries the reply.
The whole conversation remains readable by its thread ID. When a reply names a
yaks.app tool your own tool list does not show yet, call it with
`command {app: 'yaks.app', name, args}`
([tools](https://yaks.app/docs/tools.md)).

The person who opened a thread, a member of its space, or the platform can read
and add to it with a credential that reaches that space. For reports sent from a
page, only space owners have access through space membership.

From a local stack, run `yak feedback "..."` or use the local `feedback` MCP
tool. With `yak auth yaks.app`, the thread belongs to your account. Signed-out
submissions go straight to yaks.app with the feedback you enter and the yak
version. Save the private receipt and use `yak feedback --thread <receipt>` to
read replies in the same thread. Signed-out feedback sent directly through the
hosted connector without a receipt can include an email address for a reply.

Signed in, a person can open three threads an hour and add twelve messages an
hour. Signed out, feedback is limited to one message a minute from one address,
whether it opens a thread or adds to one. Past a limit, the call is refused with
`limit` and that message is not kept: send it again later, or write to the
address the refusal gives if it cannot wait. Feedback is not counted against the
space's monthly email ceiling, so a space at its ceiling can still send
feedback.

**An error in the person's own app is not platform feedback.** It is already in
`app_errors`, and fixing it is your job.

---

The whole guide: <https://yaks.app/docs.md>
