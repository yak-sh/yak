## App services

An app can call another app's published service operations as the signed-in
person, after that person approves the connection. Request access with
`POST ./api/service/connect` and a JSON body containing the service app's eid as
`service` and the selected operation names as `operations`.

The response contains `connection`, `at` and `url`. Send the person to `url`,
the platform's consent page. It shows which app is requesting access, which
service it wants and the operations requested. Choosing Allow or Cancel returns
them to the app, or to the page named in the body's `return` when that is one of
the app's own addresses: on its space's host, or on a domain attached to it.
Opening the consent page alone grants nothing.

After approval, call `POST ./api/service` with `{service, name, args}`. An
operation without approval answers 403. The `service_connect` connector tool
grants the operations directly when the person's assistant chooses them.

The service app's `worker.js` answers each operation as itself: its calls out go
through its own connections, whoever called, so a print service quotes through
its own printer key for a customer who holds no role on it. The caller still
rides along as `x-yak-person`, with the calling app's eid in
`x-yak-command-source`, so the worker decides what each caller may ask for, such
as only their own book.
