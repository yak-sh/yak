## Detaching a domain

`domain_detach(hostname)` puts the attachment in the trash and stops serving its
app or space there. The name and its mail stay held until an owner chooses to
purge it. Keep its DNS records if it may be restored: `domain_attach` with the
same hostname restores the attachment.

To release the shared name permanently, call `domain_detach` with `purge: true`
for an attachment already in the trash. It emails an owner a confirmation page.
Only their confirmation releases the hostname and removes its mail domain. After
that, remove its site, ownership TXT and mail records wherever its DNS is
managed, unless yaks.app added them in the person's Porkbun account: those are
removed for them.

A domain connected by its nameservers has its DNS here, so its records are
removed for them. The rest of the domain's DNS stays while any other name at it
is attached or in the trash: releasing `example.com` leaves `www.example.com`
and mail hosted elsewhere working. Releasing the last name removes all of the
domain's DNS records, mail included, and the confirmation page says so. Have
them change the nameservers at their registrar first if they still use the
domain or its email.

The app and its data remain at `<space>.yaks.app`.
