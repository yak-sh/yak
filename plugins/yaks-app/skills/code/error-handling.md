## Error handling

Page and API routes handled by your worker have 10 seconds to return response
headers. A route can return a streaming response within that time and keep
sending the body afterward. Declared commands have 20 seconds to return the
complete response. Commands called as services by another app have 5 seconds to
return the complete response. For longer jobs, save a job row, return an
acknowledgment, and process the job in bounded steps with
[wakes](https://yaks.app/docs/wakes).

To refuse a declared command, return a JSON response with a 4xx status and put
the message in `error` (a string) or `error.message`. The caller receives the
full message without the JSON wrapper. A generic 404 still identifies the
missing worker route.

An expired deadline answers with HTTP 504 and records the app and route in
`app_errors`. When your worker was still waiting on a call into the platform (a
store read, one of its files), the platform records the stall as its own failure
rather than in `app_errors`, and a read the platform has not answered after half
the time left is sent once more. A home router has one second to answer before
normal routing continues.

Let errors throw. An error you can see is more useful than a `catch` that hides
it, and the platform records each of these:

- **An exception thrown from your `fetch`** becomes an `exception` entity in the
  app's own store, with the request line, the version the app was serving, the
  message and the stack, and the visitor gets the platform's "Something went
  wrong. Your assistant has been told." page with a 500.
- **A 5xx you return** is recorded the same way, since a 5xx is a failure, not a
  deliberate response: the entity records `the app's worker answered 503`,
  followed by the `error.message` of a JSON response, and names the route.
- **A 4xx you return is not an error** and records nothing. It is a deliberate
  refusal ("no city by that name", or the 401 an outside service returned for a
  mistyped key). The rule depends only on the status, so an outside service's
  refusal passed through does not fill the person's error list.
- **A 4xx from the platform's own endpoints** is recorded when your page's code
  asked wrongly: an `./api/` route that does not exist, a method it does not
  take, or a query or write naming a component or property the store lacks. A
  refusal, such as someone signed out or without access, records nothing.

For an exception and a 5xx, `app_errors` lists the open errors, and the person's
agent is told about each one once, in its next response from a tool that changes
something.

The one error worth catching is a failed outside call, so you can return
something more useful to the page than a stack trace: catch it, and return a 4xx
with a message.
