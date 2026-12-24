#!/bin/bash
# Run on the Docker VM as the publisher's ExecStopPost. Send a failed run to the
# box, whose forced command files it in the tracker (README.md). It writes
# nothing here, so it still reports when the disk is full.
set -euo pipefail

[[ ${SERVICE_RESULT:-success} != success ]] || exit 0
keys=/etc/yak-machine-image
{
  for name in SERVICE_RESULT EXIT_CODE EXIT_STATUS INVOCATION_ID; do
    printf '%s=%s\n' "$name" "${!name:-}"
  done
  echo
  journalctl --quiet --no-pager --output=cat --lines=40 \
    "_SYSTEMD_INVOCATION_ID=${INVOCATION_ID:-}" || true
} | timeout 60 ssh -T -o BatchMode=yes -o ConnectTimeout=10 -o IdentitiesOnly=yes \
  -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$keys/known_hosts" \
  -i "$keys/report" yaks@10.10.10.107
