## Code proposals

A signed-in person with an app role can suggest a code change with
`app_propose(app, request, files?, role?)`, including proposed text files if
they have them. A person with several roles chooses which role to propose
through. The Operator can submit a proposal for the person asking. The
requester, reviewer and space owners can see it with `app_proposals`.

The reviewer opens the proposal in **Updates**, reads the request and any
proposed file changes, then publishes the change or returns it with a reason.
For a request without files, the Operator can draft the changes for the chosen
reviewer. An Operator chosen as reviewer can send a proposal to a space owner
with its reason when it needs a person's judgment. `app_proposal_review` offers
the same review actions through the connector. Each proposal starts from a
specific live version. If the site has moved to a different version, submit an
updated proposal before publishing it.

A person with an app role can also ask in the app: **Chat with the Operator** in
the yaks.app pill opens their own conversation about it. If they leave before
the answer, the Operator can alert them the way they chose, or else by text
where they agreed to texts and by email where not. For someone who only has
access to the app, the alert links back to the app with that chat open.

An approved code change goes through the app's usual release workflow. You can
see it in `app_versions` and restore an earlier release with `app_rollback`. The
app's content records remain in its store.
