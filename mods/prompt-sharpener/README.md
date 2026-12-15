# prompt-sharpener

Turns rough prompts into clear, complete briefs so the agent does the right job on the first try, by the fastest and cheapest path, using a **brain** of your own files for context.

## Three parts

1. **The brief (always on, no extra model calls).** A short protocol in the system prompt. Before acting, Claude turns each request into a brief: goal, deliverable, done-when, constraints, missing details, fastest path. Real tasks open with a one-to-three-line **Brief:** so a misread is caught early. Quick questions skip it.
2. **The brain.** A folder of markdown files: who you are, the business, life, how you process work, how you and Claude work together. Its core files (`INDEX.md`, `01-*`, `02-*`) ride in the system prompt on every request; the rest are listed there so Claude reads them when a task needs them.
3. **`/sharpen <rough prompt>`.** One Sonnet call rewrites the prompt in full with the whole brain as context (Goal, Context, Deliverable, Requirements, Done when, Fastest path, Verify, Open questions), shows the token count, and sends it as your prompt.

## Where the brain is found

First match wins, a folder holding `INDEX.md`:

1. `$CLAUDE_BRAIN_DIR` (set it in the `env` block of `~/.claude/settings.json`)
2. `~/.claude/brain`
3. `../blackridge-brain` (beside the working folder, as a cloud session clones it)
4. `~/blackridge-brain`

Keep the brain in a **private** repository and clone it to one of those places.

## Commands

| Command | What it does |
| --- | --- |
| `/sharpen <rough prompt>` | Rewrite it in full and send it |
| `/sharpen --draft <rough prompt>` | Rewrite it and show it, without sending |
| `/sharpener on` / `off` | Turn the always-on brief on or off (remembered across sessions) |
| `/sharpener` | Show usage and the current state |
| `/brain` | Where the brain is and what it holds (● every request, ○ on demand) |
| `/brain add <subject> <fact>` | File a fact in its home file, e.g. `/brain add pricing Gutters are 150.00`; no home → `99-inbox/inbox.md` |
| `/brain on` / `off` | Load the brain or not |

The status line shows `✦ sharpener on · brain on` while both are active.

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
