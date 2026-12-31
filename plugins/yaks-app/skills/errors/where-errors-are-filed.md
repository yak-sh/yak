## Where errors are filed

Each error is filed as an occurrence in the app’s independent tracker, recording
when it happened, the request, the version the app was serving, the message and
the stack. Page reports and worker failures go through the same intake, so a
broken app store cannot lose its own report. An error in a private preview link
records that it came from the preview, and the draft it showed, instead of a
live version: its line reads `recipes preview of draft <draft>` where a live
error reads `recipes v3`, and its repair is made in that draft, never by
deploying or rolling back the live app. A draft's preview files only what fails
on the server: what breaks in the browser stays in that page, and is sent only
if the visitor includes it in feedback. Platform failures are filed in the
platform tracker, not as errors in the person’s app.

The yaks.app iPhone shell does not report Expo's caught connection-loss error.
Older installs may still send it; the platform ignores that report if there is
no HTTP answer and no existing occurrence to attach it to. Crashes, TLS errors
and HTTP server errors still report.

`app_errors` reads these occurrences. Reports from before the tracker keep their
existing ids and archive arguments; the tool translates those ids through their
original app store. It also lists the failures the app's own sessions keep in
their transcripts, dated by when they were written and naming the session. No
letter goes out for each error: the space's Operator hears of it as it happens
(below).

The tracker starts the space's Operator on each distinct error in a release. A
failed handoff retries automatically. The Operator uses the space's model budget
to find the cause, repair the app and verify the fix. It reports platform
failures with `platform_bug`. Read its work with `operator_read` before working
on the same error. `operator_read` returns the newest entries first, up to 64
entries and 65,536 bytes of JSON by default. Use `earlier.before` as `before` to
read older entries. If `oversized` is returned, raise `maxBytes` to at least
`oversized.bytes` and retry the same page.

Automatic repairs run separately from
[background task review](../wakes/background-task-review.md#background-task-review)
and stay off the space’s Tasks page.

A person who encounters a problem can see when the Operator is working on it and
when the fix has been verified. Keep error details, counts, IDs and test output
in the agent tools. If you need the person to do something, ask in one plain
sentence.
