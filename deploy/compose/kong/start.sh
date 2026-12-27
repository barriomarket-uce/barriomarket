#!/bin/sh
# Entrypoint of the local Kong (web profile of Compose). Every "up" writes its configuration again
# (render-config.mjs), and a running Kong does not read it by itself: this reloads it when the content changes.
set -eu
dir=/kong

content() { cat "$dir/kong.env" "$dir/kong.json" | sha256sum; }

# In a subshell, so that only the new values of kong.env are used. With &&: "set -e" does nothing inside an "if"
reload() (
  . "$dir/kong.env" &&
    kong config parse "$dir/kong.json" >/dev/null &&
    kong reload >/dev/null
)

watch() {
  while sleep 2; do
    current=$(content) || continue
    [ "$current" != "$applied" ] || continue
    if reload; then
      echo "[kong-watch] New configuration loaded"
    else
      echo "[kong-watch] The new configuration does not work: Kong keeps the previous one" >&2
    fi
    applied=$current
  done
}

applied=$(content)
watch &
. "$dir/kong.env"
# Kong takes the place of this shell as process 1: it gets the signals, and the watcher ends with it
exec /docker-entrypoint.sh kong docker-start
