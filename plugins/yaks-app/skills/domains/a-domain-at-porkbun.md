## A domain at Porkbun

When a domain uses Porkbun's nameservers, yaks.app can add its records there for
the person. They copy nothing and their nameservers stay as they are.

1. Call `domain_connect(app?, hostname)`. If the space has no Porkbun account
   connected, the answer links to where the person connects one. They choose
   **Approve on Porkbun** and approve it on Porkbun's site, with no key to copy.
   That access changes DNS records and nothing else. They can paste a key
   instead: it needs Porkbun's **DNS** permission and nothing that spends money,
   and **Domains** too only for changing nameservers.
2. Call it again. The answer names the Porkbun account and lists each record to
   be added and each one to be replaced. Nothing has changed yet. Show the
   person all of them, and say whose account it is.
3. Once they agree, call it with `confirmed: true`. yaks.app writes the records.
   The old site stays up until the new one is ready. A little later yaks.app
   adds one more, a `CNAME` starting `_acme-challenge` that the bare domain's
   HTTPS certificate needs. The bare domain moves once that certificate works.
4. `domain_status(hostname)` says when the domain is live. Until then it says
   "Waiting for you to agree to the records we add", or "Your records are being
   added. We are finishing up".

Every other record in their DNS stays, their email's included. Releasing the
domain removes only the records yaks.app added and puts back the ones it
replaced.

Porkbun has an **API Access** switch for each domain. When it is off, the answer
says where it is: on porkbun.com, open Domain Management, click **Details**
beside the domain, and turn on **API Access**.

If the person would rather have yaks.app run the domain's DNS, call
`domain_connect(hostname, nameservers: true)` once it is set up this way. That
copies every record Porkbun lists and answers with the list. Once they agree,
`confirmed: true` gives the two nameservers. Porkbun's own records stay as they
are.

yaks.app never buys, renews or transfers a domain through a person's Porkbun
account.

If `domain_connect` answers that connecting this way is not available, use
`domain_attach`.
