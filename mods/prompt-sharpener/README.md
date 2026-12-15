# prompt-sharpener

Turns rough prompts into clear, complete briefs so the agent does the right job on the first try, by the fastest and cheapest path.

## Two layers

1. **Always on (no extra model calls).** A short protocol in the system prompt. Before acting, Claude turns each request into a brief: goal, deliverable, done-when, constraints, missing details, fastest path. On real tasks the reply opens with a one-to-three-line **Brief:** so you can catch a misread early. Quick questions skip it.
2. **On demand: `/sharpen <rough prompt>`.** One Sonnet call rewrites the prompt in full (Goal, Context, Deliverable, Requirements, Done when, Fastest path, Verify, Open questions), shows the token cost, and sends the result as your prompt.

## Commands

| Command | What it does |
| --- | --- |
| `/sharpen <rough prompt>` | Rewrite it in full and send it |
| `/sharpen --draft <rough prompt>` | Rewrite it and show it, without sending |
| `/sharpener on` / `off` | Turn the always-on brief on or off (remembered across sessions) |
| `/sharpener` | Show usage and the current state |

The status line shows `✦ sharpener on` while the always-on layer is active.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install prompt-sharpener --marketplace mwest304/hackingtool-plugin
```

From a shell:

```
claude plugin install prompt-sharpener --marketplace mwest304/hackingtool-plugin
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session). In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `mwest304/hackingtool-plugin`, then Add plugin.

The repository must be readable by your GitHub account, and a private repository needs a git credential for github.com on the machine (an SSH key, or `gh auth login` then `gh auth setup-git`).

## Develop

`claude plugin validate mods/prompt-sharpener` checks it; `claude plugin test mods/prompt-sharpener` runs the tests in `tests/`.
