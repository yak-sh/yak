## Showing a refusal on the page

`client.js` throws an error on refusal. Keep the person's input and tell them
what they can do in one plain sentence. Leave technical details for the
Operator.

    try { await apply(bundle) }
    catch (e) {
      if (e.signIn) location = e.signIn
      else show('Please try saving your changes again.')
    }

`e.message` is the endpoint's `message` whole, with no status in front of it, or
its `code` when there was no message. When the body was not a JSON error at all,
`e.message` is the status followed by the first 120 characters of the body's
text with any HTML tags removed. Two answers are like that: the plain-text 429 a
visitor who is not signed in gets past the per-minute rate for an app's data
from one place, and the platform's HTML error page, a 500, when yaks.app itself
fails. `e.status` is the HTTP status in every case.

`e.signIn` is set only when signing in would allow the request, and the sign-in
page returns to the page they were on. Check it first: a signed-out visitor who
typed something into a `public` app still has their input in the form, and
sending them through the sign-in is the only way to keep it.

Better still, avoid the refusal: `me()`, called on load, reports `reads`,
`writes` and `signIn` before anyone types.
