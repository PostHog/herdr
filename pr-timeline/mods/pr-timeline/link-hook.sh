#!/bin/sh
# Claude Code PostToolUse hook for Bash, added by the pr-timeline piece's "Link agents".
# Appends what this session works on to data/agent-links/<session id>.jsonl in Herdr's folder:
# the checkout and branch its git commands ran in (a worktree it cd'd into, git -C, a switch),
# a branch it pushed, and a PR it opened, sent to the merge queue, or ran gh pr on.
# Claude Code's own process stays where it started, so its folder can't tell any of this.
# Plain sh, grep and sed, so it runs wherever Claude Code does. It always exits 0: a hook
# that fails would show up in the session.

links="$(cd "$(dirname "$0")/../.." 2>/dev/null && pwd)/data/agent-links" || exit 0
payload="$(cat)"

field() {
  printf '%s' "$payload" | grep -oE "\"$1\" *: *\"([^\"\\\\]|\\\\.)*\"" | head -n 1 | sed -E "s/^\"$1\" *: *\"//; s/\"\$//"
}

session="$(field session_id | tr -cd 'A-Za-z0-9-')"
[ -n "$session" ] || exit 0
command="$(field command)"
cwd="$(field cwd | sed 's/\\\\/\\/g')"
now="$(date +%s)"

origin_repo() {
  git -C "$cwd" remote get-url origin 2>/dev/null | sed -E 's#\.git$##; s#^.*github\.com[:/]##'
}

clean() {
  printf '%s' "$1" | tr -d '"\\'
}

line() {
  printf '{"at":%s,"kind":"%s","repo":"%s","%s":"%s"}\n' "$now" "$1" "$(clean "$2")" "$3" "$(clean "$4")"
}

# Where a command's git work happened: the last `cd <dir>` or `git -C <dir>` in it, else the session's folder.
workdir() {
  dir="$(printf '%s' "$command" | grep -oE '(^|&& *|; *|\\n)cd +[^ ;&|]+|git -C +[^ ;&|]+' | tail -n 1 | sed -E 's/^.*(cd|-C) +//; s/^\\?["'"'"']//; s/\\?["'"'"']$//')"
  case "$dir" in
    "") printf '%s' "$cwd" ;;
    "~"*) printf '%s%s' "$HOME" "${dir#\~}" ;;
    /*) printf '%s' "$dir" ;;
    *) printf '%s/%s' "$cwd" "$dir" ;;
  esac
}

# The checkout a git command touched: its repo, branch, top folder, and whether it's a worktree.
checkout() {
  where="$(workdir)"
  info="$(git -C "$where" rev-parse --abbrev-ref HEAD --path-format=absolute --git-dir --git-common-dir --show-toplevel 2>/dev/null)" || return
  branch="$(printf '%s\n' "$info" | sed -n 1p)"
  [ "$branch" = HEAD ] && return
  top="$(printf '%s\n' "$info" | sed -n 4p)"
  linked=false
  [ "$(printf '%s\n' "$info" | sed -n 2p)" != "$(printf '%s\n' "$info" | sed -n 3p)" ] && linked=true
  # A checkout several sessions share says nothing about this one, unless this command went
  # somewhere else (cd, git -C) or changed its branch.
  if [ "$linked" = false ] && [ "$where" = "$cwd" ]; then
    case "$command" in *"git checkout"* | *"git switch"*) ;; *) return ;; esac
  fi
  repo="$(git -C "$where" remote get-url origin 2>/dev/null | sed -E 's#\.git$##; s#^.*github\.com[:/]##')"
  printf '{"at":%s,"kind":"checkout","repo":"%s","branch":"%s","path":"%s","worktree":%s}\n' "$now" "$(clean "$repo")" "$(clean "$branch")" "$(clean "$top")" "$linked"
}

records() {
  case "$command" in
    *"git "*) checkout ;;
  esac
  case "$command" in
    *"git push"* | *"git -C "*" push"*)
      repo="$(printf '%s' "$payload" | grep -oE 'To (https://github\.com/|git@github\.com:|ssh://git@github\.com/)[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+' | head -n 1 | sed -E 's#^To .*github\.com[:/]##; s#\.git$##')"
      [ -n "$repo" ] || repo="$(origin_repo)"
      printf '%s' "$payload" | grep -oE '(\[new branch\]|[0-9a-f]{7,}\.\.\.?[0-9a-f]{7,}) +[^ \\"]+ +-> +[^ \\"]+' | sed -E 's/.*-> +//' | sort -u |
        while read -r branch; do line push "$repo" branch "$branch"; done
      ;;
  esac
  case "$command" in
    *"gh pr create"*)
      printf '%s' "$payload" | grep -oE 'https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/[0-9]+' | tail -n 1 | sed -E 's#https://github\.com/##; s#/pull/# #' |
        while read -r repo number; do line created "$repo" number "$number"; done
      ;;
  esac
  default="$(printf '%s' "$command" | grep -oE '(-R|--repo)[ =][A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+' | head -n 1 | sed -E 's/^(-R|--repo)[ =]//')"
  [ -n "$default" ] || default="$(origin_repo)"
  printf '%s' "$command" | grep -oE 'gh pr (view|checks|merge|ready|edit|comment|diff|close|reopen|review|update-branch|checkout) +(https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/pull/)?[0-9]+' |
    while read -r _gh _pr _verb target; do
      case "$target" in
        https://*) line touched "$(printf '%s' "$target" | sed -E 's#https://github\.com/##; s#/pull/.*##')" number "${target##*/}" ;;
        *) line touched "$default" number "$target" ;;
      esac
    done
  printf '%s' "$command" | grep -oE 'trunk merge +[0-9]+' | sed -E 's/trunk merge +//' |
    while read -r number; do line queued "$default" number "$number"; done
}

out="$(records)"
[ -n "$out" ] || exit 0
(umask 077 && mkdir -p "$links" && printf '%s\n' "$out" >> "$links/$session.jsonl") 2>/dev/null
exit 0
