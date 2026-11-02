# Security policy

## Reporting a vulnerability

Email **support@mountaya.com** with what you found, how to reproduce it, and what an attacker
gets out of it. Please do not open a public issue for a security report: an issue is a
disclosure, and it is one before anyone has had a chance to fix the thing it describes.

You will get an acknowledgement that a human has read it. If the report holds, you will also get
the fix version once there is one, and credit in the release notes unless you would rather not.

## What is in scope

This repository ships instructions and hooks that run inside a developer's AI agent. A report
here is usually about one of these:

- A skill that leads an agent into an unsafe integration: a secret key placed in a browser, a
  scope wider than the task needs, a session token kept past its lifetime.
- A hook that can be made to allow what it should deny, or that runs input as a command.
- A script under `skills/*/scripts/` that leaks a key, writes a credential somewhere readable, or
  trusts a response it should not.
- An MCP or plugin manifest that points an agent at the wrong host.

Very much wanted at the same address, and more urgent: a flaw in the running Mountaya API or MCP
server. That is not fixed by editing these files.

## Which versions get fixes

`VERSION` moves forward and there is no branch per version. A correction ships as the next
version; updating the plugin or re-running `npx skills update` is the fix.

## Safe harbour

Research in good faith and we will not pursue you for it. Good faith means: only accounts and
organizations you control, no access to anyone else's data, no degradation of the service for
other people, no social engineering of our staff or customers, and a reasonable window to fix
before you publish. If you are unsure whether something is in bounds, ask first.

There is no bug bounty. Credit in the release notes is what we can offer.
