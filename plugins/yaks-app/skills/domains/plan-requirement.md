## Plan requirement

Custom domains require a paid plan, the Plus plan or the Pro plan (or a space
that is explicitly exempt). If the space is not eligible, `domain_connect` and
`domain_attach` each return a message carrying the space's plan-settings link,
and set nothing up. Give the person that link to compare paid plans; never link
directly to checkout. The link is their space's
`https://yaks.app/manage/<space>/billing` page. If they need to sign in, the
normal sign-in flow returns them to that page. The sign-in email already offers
a single-use link; do not create or expose a login token in the conversation.
The ChatGPT connector explains the requirement without a Billing link.

Both paid plans allow any number of domains, each serving the space or one of
its apps. If a plan ever limits how many, `domain_attach` says the limit and how
many are attached. A domain that only forwards to another does not count.

Wait for the plan change before continuing. Keep using the existing `.yaks.app`
address in the meantime.
