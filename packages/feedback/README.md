# @yaks/feedback

The feedback tool sends feature requests and bug reports from yak and yaks.app
to the platform's support team. The hosted workflow opens, reads and extends
threads in the platform's support store.

The tool returns a thread ID and link as soon as it saves the message. In a
signed-in session, a support reply arrives with the next tool result after the
reply is ready. This works for the hosted connector and local yak. Use the
thread ID to read the conversation or add a follow-up.

Local yak sends feedback through the yaks.app MCP endpoint. Signed-in requests
use the account selected by `yak auth yaks.app`. Yak supplies its release
version and the arguments you enter. Keep the private receipt from a signed-out
submission to read replies or add context to its thread.

```sh
yak feedback 'Please add a way to export a task with its comments.'
yak feedback --thread '<thread ID or private receipt>'
```

## Page feedback

On a hosted app, signed-in visitors see the feedback button in the corner pill.
Signed-out visitors see only the app's usual branding. The bug button opens a
preview of the visible page and its recent activity. The sender can leave either
out. The page draws its own JPEG, omitting form fields, editable content,
frames, the pill menu and elements marked `data-private` or `data-sensitive`. A
page that cannot draw a screenshot can still send the message and trail.

On yaks.app, the platform handles its own feedback. A hosted app's reports reach
its space's Operator. Its first reply uses a short model request charged to the
space's budget. The pane names who a report reaches from where it opened
(`addressed` in `@yaks/feedback/routing`): "Feedback about yaks.app", going to
the yaks.app team, or "Feedback about Menu", going to Nova, the space's Operator
by name, from the `to` names its page passes `bindFeedback`. Replies appear in
the open chat, under the same name, and in the signed-in sender's Updates. A
custom client can also keep a signed-out sender's private receipt to reopen the
thread.

### Composing the button

1. Include `feedbackTab()` in a Sidecar pill and `feedbackPane()` in its panes
   from `@yaks/feedback/sidecar-view`. Bind the Sidecar with `feedbackSidecar`
   from `@yaks/feedback/sidecar`, passing a loader for `@yaks/feedback/browser`
   and a function returning the app mount as `{ api: '/my-app/' }`. Call the
   returned function on unmount.
2. For a custom menu, use `bindFeedback({ pane, api })` from the browser module
   directly. Call `open()` when the person opens the pane and `close()` when
   they leave it. The chat checks for replies every five seconds while visible
   and stops when the thread is complete.
3. Install the @yaks/tracker page recorder. Serve the browser bundle of
   `@yaks/feedback/page-image` at `api/_operator-page-image.js` under the app
   mount. It loads on demand.
4. Handle `POST api/feedback` under the same mount with `receive` from
   `@yaks/feedback/page`. Supply a `Support` implementation from
   `@yaks/feedback/hosted`. Use the authenticated request and the app that
   served the page to choose the audience. Keep the capture's page context on
   the opening thread and its JPEG in private storage. Check thread access
   before returning the picture. Use `@yaks/feedback/routing` to notify the
   app's Operator and check the responder's role.
