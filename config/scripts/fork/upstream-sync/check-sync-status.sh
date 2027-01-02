#!/bin/bash
# Orca's scheduler starts prechecks with PATH=/usr/bin:/bin:/usr/sbin:/sbin, so name node and gh
# here rather than inheriting whatever the app happened to launch with.
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
exec node "$(dirname "$0")/check-sync-status.mjs" "$@"