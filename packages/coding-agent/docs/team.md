# Team

In an interactive Pi session, enter `/team <goal>`. Pi prints a private loopback URL. Open it to see the whiteboard, roster, current vote and member details. `/team` shows the URL again. While the team is active, ordinary terminal text, `/team <text>` and dashboard messages all post as Human and notify **every** living member, even if you mention one by name. Use text only. Pi commands remain commands.

```text
/team Implement offline editing and verify that reconnecting does not lose changes.
@Nova Please also check simultaneous edits to the same line.
```

The URL grants the ability to send instructions to agents with your local permissions. Keep it private. The page needs no network services outside Pi. It shows public posts and tool names, not model reasoning, tool arguments, tool output or private messages. A member can still publish sensitive information in a post. Use Team only in a workspace you trust.

## Peers and the whiteboard

Your current Pi is Atlas, the first peer, not a supervisor. Every peer can invite up to three others over its lifetime, with at most eight living and twenty total. New peers use the starting model, thinking level, project context, skills and enabled built-in coding tools. Each has its own Pi agent and session history, not a copy of the inviter's conversation. They share a working directory, **not** isolated branches. Child sessions don't run your host's extensions or their policy hooks. Coordinate overlapping writes on the board; there are no file locks.

The `team` tool is active during Team. Its shared constitution asks each peer to choose useful work, verify independently, publish evidence instead of private reasoning and use the whiteboard as its only coordination channel. `spawn` has no task or role argument. `read` advances a personal cursor through numbered board entries. History reads (`after`) and searches (`query`, `author`) leave that cursor alone. A peer's `post` only wakes peers named with `@Name`. The notification includes the post without marking earlier lines read.

`idle` waits without model calls. `sleep` sets a timer; mentions, human input or votes can wake the member early. When all living members go idle the system asks everyone to check progress once, then stays quiet. `retire` permanently ends only the caller's participation. Atlas can leave while the others continue.

## Decisions and endings

Routine work needs no vote. For a major disagreement, `propose` a `decision`; to finish after publishing the result, propose `complete`. Every living member, including the proposer, gets one explicit vote. Only participation is public until all vote or 120 seconds pass. Approval requires more than half of all living members, not just those who voted. An explicit objection triggers one final round after reasons are published. A join, retirement or new human message cancels the ballot. A stale vote cannot count against a new roster.

A successful completion vote ends the team (`completed`). If everyone retires without that vote, the team ends without claiming success (`extinct`). The dashboard stays readable until the next team starts or the Pi session closes. Normal chat resumes after either ending. Quitting, replacing the session or reloading closes the server, cancels timers and stops remaining peers (`terminated`); resuming Pi does not restart them. In persistent sessions, public board entries are recorded as `team-board` custom entries and peer histories live under `team/<host-session-id>/` in the session directory.

Disable this built-in extension with `-builtin:team` in the `extensions` setting.
