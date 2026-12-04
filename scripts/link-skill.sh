#!/usr/bin/env bash
# Links this clone's doc-review skill into Claude Code and Codex, and its two
# launchers into ~/.local/bin, so agents and the author run doc-review and
# doc-review-server by name. Run it again after moving the clone. It replaces
# an earlier link of the same name, and refuses to replace anything that is
# not a link.
set -euo pipefail

clone="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

link() {
  local target="$1" link_path="$2"
  mkdir -p "$(dirname "$link_path")"
  if [[ -e "$link_path" && ! -L "$link_path" ]]; then
    echo "Skipped $link_path, because it exists and is not a link. Move it away and run this again." >&2
    return 1
  fi
  ln -sfn "$target" "$link_path"
  echo "Linked $link_path to $target."
}

failed=0
link "$clone/skill/doc-review" "$HOME/.claude/skills/doc-review" || failed=1
link "$clone/skill/doc-review" "$HOME/.codex/skills/doc-review" || failed=1
link "$clone/bin/doc-review" "$HOME/.local/bin/doc-review" || failed=1
link "$clone/bin/doc-review-server" "$HOME/.local/bin/doc-review-server" || failed=1

case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) echo "$HOME/.local/bin is not on your PATH. Add it, or agents can't run doc-review by name." >&2 ;;
esac

if [[ ! -f "$clone/packages/cli/dist/doc-review.mjs" ]]; then
  echo "The tool is not built yet. Run npm run build in $clone." >&2
fi

exit "$failed"
