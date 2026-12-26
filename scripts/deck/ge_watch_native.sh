#!/bin/bash
set -eu

source_repo="${GE_WEB_SRC:-$HOME/code/swarm-galaxy-native-ge}"
origin=$(git -C "$source_repo" remote get-url origin)
case "$origin" in
  https://github.com/unclenomics/swarm-galaxy.git|git@github.com:unclenomics/swarm-galaxy.git) ;;
  *) echo 'The Deck web bundle source must be unclenomics/swarm-galaxy' >&2; exit 1 ;;
esac

if [[ $(git -C "$source_repo" symbolic-ref --short HEAD) != native-ge ||
      $(git -C "$source_repo" rev-parse --abbrev-ref --symbolic-full-name '@{upstream}') != origin/native-ge ||
      ! -d "$source_repo/apps/web" ||
      -n $(git -C "$source_repo" status --porcelain) ]]; then
  echo 'The Deck web bundle source needs a clean native-ge checkout tracking origin/native-ge' >&2
  exit 1
fi

# The existing bundle builder owns locking, validation, promotion and rollback.
export GE_WEB_SRC="$source_repo"
exec "${GE_BUNDLE_BUILDER:-$HOME/galaxy/bin/ge_watch.sh}" --pull "$@"
