## Testing with two pages

Open one Holdfast run link in two browsers, both signed out. Build from each;
both should show the same towers and gold. Send a wave, then close the
conductor's page: the other should continue the live wave. Leave every page long
enough for its live values to expire, reopen, and check that towers and
completed waves remain while the unfinished wave can restart.

Test a lost stored-write response separately from an ordinary socket reconnect:
the accepted receipt must finish the original order, without a second spend.
Holdfast's `rules_test.ts` and `recovery_test.ts` cover the rules and recovery
decisions without a renderer. Have each player upgrade and sell a tower the
other built.
