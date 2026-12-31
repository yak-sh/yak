## A reminder from a schedule

A store has no background process: a reminder is a schedule row that calls one
of the app's commands, answered by its worker
([Scheduling](../wakes/scheduling-a-command.md#scheduling-a-command)). The
worker reads what is due, writes one text for each person who should hear about
it, and names a key in the text's row with a component of the app's own
(`reminder{album, days}`, say), so a retried call can see a reminder already
went.
