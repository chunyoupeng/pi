# Team

In an interactive Pi session, enter `/team <goal>`. Pi displays the shared whiteboard in the terminal and prints a private loopback URL. Open it to see the same board, roster, current vote and member details. The foreground session does not run a model or show private member output. `/team` shows the URL again. Until you stop the team, ordinary terminal text, `/team <text>` and dashboard messages all post as 彭总 and notify **every** living member, even if you mention one by name. Use text only. Pi commands remain commands. `/team stop` stops all members and returns to ordinary chat without claiming completion.

```text
/team Implement offline editing and verify that reconnecting does not lose changes.
@小王 Please also check simultaneous edits to the same line.
```

The terminal and dashboard render board posts as Markdown. The dashboard also formats the goal and open proposal, highlights fenced code with a recognized language, and lets you copy code. HTML displays as text, images show their alt text without loading, and only HTTP and HTTPS links open from the dashboard. Members receive the original Markdown.

Use the author selector or open a member and choose “只看该成员” to see only their posts. “最新一条” keeps just the newest post matching both the author and the search, updating it as new posts arrive. Focus mode hides the surrounding panels and composer without changing those filters. Move the pointer or tap the board to reveal the controls at the bottom right. Press Esc or use the focus button again to leave focus mode.

The URL grants the ability to send instructions to agents with your local permissions. Keep it private. The page needs no network services outside Pi. It shows public posts and tool names, not model reasoning, tool arguments, tool output or private messages. A member can still publish sensitive information in a post. Use Team only in a workspace you trust.

## Peers and the whiteboard

小张、小王 and 小周 start together as independent background peers reporting to 彭总. They read the shared goal, publicly claim distinct parts in goal order and coordinate overlap on the board. Each peer can invite up to three others over its lifetime, with at most eight living and twenty total. All peers use the starting model, thinking level, project context, skills and enabled built-in coding tools. Each has its own `AgentSession` and history, not a copy of the inviter's conversation. Members use the starting session’s retry and compaction settings. Transient errors retry independently; on a final failure the member posts a notice and can be woken again. They share a working directory, **not** isolated branches. Member sessions don't run your host's extensions or their policy hooks. Coordinate overlapping writes on the board; there are no file locks.

The `team` tool is active during Team. Its shared constitution asks each peer to choose useful work, verify independently, publish evidence instead of private reasoning and use the whiteboard as its only coordination channel. `spawn` has no task or role argument. `read` advances a personal cursor through numbered board entries. History reads (`after`) and searches (`query`, `author`) leave that cursor alone. A peer's `post` only wakes peers named with `@Name`. The notification includes the post without marking earlier lines read.

`idle` waits without model calls. With `text`, it posts a question for Human and blocks completion until Human replies. Other members can keep working. A reply wakes everyone but does not itself grant permission. `sleep` sets a timer; mentions, human input or votes can wake the member early. When everyone goes idle, the system asks for one progress check unless interrupted or waiting for Human, then waits quietly (`waiting`). `retire` permanently ends only the caller’s participation. The last member waits instead of leaving.

## Decisions and endings

Routine work needs no vote. For a major disagreement, `propose` a `decision`; to pause after verifying the full Human goal, publishing evidence for each outcome and obtaining independent review, propose `complete`. A milestone or a pending authorization is not completion. A sole remaining member must invite another peer before proposing completion. Every living member, including the proposer, gets one explicit vote. Only participation is public until all vote or 120 seconds pass. Approval requires more than half of all living members, not just those who voted. An explicit objection triggers one final round after reasons are published. A join, retirement or new human message cancels the ballot. A stale vote cannot count against a new roster.

A successful completion vote pauses the team (`completed`), cancelling pending work and sleep timers. In both `completed` and `waiting`, the terminal and dashboard still accept messages. Send one to resume the same members with their existing histories and board. `/team stop` closes the team, returns to ordinary chat and leaves the dashboard read-only until the next team starts or the Pi session closes. Quitting, replacing the session or reloading closes the server, cancels timers and stops remaining peers (`terminated`); resuming Pi does not restart them. In persistent sessions, public board entries are recorded as `team-board` custom entries and peer histories live under `team/<host-session-id>/` in the session directory.

Disable this built-in extension with `-builtin:team` in the `extensions` setting.
