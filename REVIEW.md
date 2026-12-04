# REVIEW.md

What a failure looks like in this repository. A reviewer, an agent's or a person's, reads it before
a diff. Style is not a finding here: the formatter and `scripts/validate.mjs` own it.

## What breaks other repositories

- **A renderer change with no case.** Every branch `scripts/apply.mjs` renders or checks has a case
  in `scripts/hooks.test.sh`. A rendered sentence another repository's prose or test relies on is
  changed in both places at once.
- **One agent left behind.** Claude Code, Codex and Cursor each read their own files: settings and
  `.mcp.json`, `.codex/config.toml` and `.codex/hooks.json`, `.cursor/mcp.json` and
  `.cursor/hooks.json`, and all three read `.agents/skills/`. A change that renders for one and not
  the others, or that moves something only Claude Code can read (a plugin, a symlink under
  `.claude/`), is a regression for the other two.
- **A hook that can fail.** A hook exits 0 on a malformed payload, a missing `jq` or a missing CLI,
  and says nothing; a non-zero exit reports an error on every tool call of a session.
- **A rendered file edited by hand,** here or in a repository. The next render puts it back; the
  change belongs in the manifest, the baseline or the generator.
- **A standalone repository that learns of Mountaya.** Its committed files name none of Mountaya's
  tooling; `checkStandalone` is the check, and a new rendered line needs its standalone branch.

## What leaks

- **Anything private in a public file.** This repository and every copy of a convention skill are
  public. No private repository's name, path, service or vendor appears in a skill, a script or a
  message; `scripts/validate.mjs` scans for the shapes, and a private repository's vocabulary is
  handed to it at run time, never written here.

## What drifts

- **The version.** A skill or plugin change moves `VERSION` (`mise run version <X.Y.Z>`), or no
  consumer receives it.
- **A skill past its shape.** `mountaya-<name>`, a description of 80 to 1,024 characters that says
  when to use it and, for an engineering skill, when not, a `SKILL.md` under 500 lines.
