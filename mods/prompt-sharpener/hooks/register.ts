import type { EngineInterface, Register } from 'claude-code'

// Three parts:
//  1. The brief (always on, no extra model calls): a short protocol in the
//     system prompt, so every request becomes a sharp brief before work starts.
//  2. The brain: a folder of markdown files about the person, the business and
//     how we work. Its core files ride in the system prompt; the rest are named
//     there so Claude reads them when a task needs them.
//  3. `/sharpen <rough prompt>`: one side call rewrites the prompt in full,
//     with the whole brain as context, shows it, and sends it.

const BRIEF_KEY = 'enabled'
const BRAIN_KEY = 'brainEnabled'
const BRIEF_SECTION = 'prompt-sharpener:brief'
const BRAIN_SECTION = 'prompt-sharpener:brain'
const REWRITE_MODEL = 'sonnet'

// Where the brain is looked for, first match wins: $CLAUDE_BRAIN_DIR,
// ~/.claude/brain, ../blackridge-brain (beside the working folder, as a cloud
// session clones it), ~/blackridge-brain. A brain folder holds INDEX.md.
const BRAIN_ENV = 'CLAUDE_BRAIN_DIR'
const BRAIN_MARKER = 'INDEX.md'
const INBOX = '99-inbox/inbox.md'
// Core files load on every request; keep them short.
const isCore = (path: string) => path === 'INDEX.md' || /^0[12]-/.test(path)
const CORE_CAP = 16_000
const FULL_CAP = 80_000

const BRIEF = `## Prompt Sharpener
Before acting on each user request, silently turn it into a sharp brief: the real goal (the outcome, not the activity), the exact deliverable, what "done" looks like, hard constraints, missing details, and the fastest, lowest-cost path (fewest tool calls, cheapest method that is good enough, reuse before rebuild).
- For a request with real work in it (multi-step, building, research, or writing something to keep), open the reply with a compact brief so the user can catch a misread early:
  **Brief:** <goal> → <deliverable> · **Done when:** <criteria> · **Path:** <2-4 steps>
  One to three lines. Skip it for quick questions, chat, and follow-ups whose intent is plain.
- If a missing detail would change the result and a wrong guess would waste real work, ask first: one short question with your recommended default. Otherwise state the assumption in the brief and proceed.
- Execute against the brief, and check the result against "Done when" before reporting.`

const REWRITER = `You rewrite a person's rough request into a precise prompt for a capable AI agent (Claude Code) that can read and edit files, run commands, search the web, and use connected apps. The agent already has the conversation so far, so leave references like "the site" or "what we discussed" as they are.

Rules:
- Keep the person's intent exactly. Never invent facts, numbers, names, prices or requirements. When a missing detail matters, either state a sensible default marked "Assume:" or list it under Open questions. Do not guess silently.
- When a brain is provided, pull in the facts from it that change the result: prices (with the math when sizes are given), contact details, standards, preferences, and which skill or file to follow. Pick what applies; never paste the whole brain. Items marked [fill in] or [confirm] are unsettled: list them under Open questions when they matter.
- Every line must change what the agent does. No filler, no praise, no preamble.
- Fix spelling and grammar silently.
- For construction or home-improvement work, cover what applies: scope, measurements, materials, budget, timeline, permits or code, and the audience (client, crew, supplier).
- For anything factual, tell the agent to verify claims and say when something is unverified.

Reply with the rewritten prompt only, in this structure (drop a section that would be empty):

Goal: one sentence, the outcome rather than the activity.
Context: what the agent needs to know from the request and the brain.
Deliverable: the exact output: format, where it goes, length.
Requirements:
- the must-haves and constraints
Done when:
- checkable acceptance criteria
Fastest path: 2-5 steps with the least time, cost and tool calls; name what to skip.
Verify: how to confirm the result is right.
Open questions: only real blockers.`

const USAGE = `Usage:
  /sharpen <rough prompt>          rewrite it in full and send it
  /sharpen --draft <rough prompt>  rewrite it and show it, without sending
  /sharpener [on|off]              the always-on brief (now: %brief)
  /brain                           where the brain is and what it holds (now: %brain)
  /brain add <subject> <fact>      file a fact, e.g. /brain add pricing Gutters are 150.00
  /brain on | off                  load the brain or not`

type BrainFile = { path: string; text: string }
type Brain = { root: string; files: BrainFile[] }

const isOn = async ($: EngineInterface, key: string) =>
  (await $.store.get(key)) !== false

const join = (dir: string, name: string) => `${dir.replace(/\/+$/, '')}/${name}`

const today = async ($: EngineInterface) =>
  new Date(await $.clock.now()).toISOString().slice(0, 10)

const brainCandidates = async ($: EngineInterface) => {
  const home = await $.env.get('HOME')
  const chosen = await $.env.get('CLAUDE_BRAIN_DIR')
  const list: string[] = []

  if (chosen) {
    list.push(chosen.startsWith('~/') && home ? join(home, chosen.slice(2)) : chosen)
  }
  if (home) {
    list.push(join(home, '.claude/brain'))
  }
  list.push('../blackridge-brain')
  if (home) {
    list.push(join(home, 'blackridge-brain'))
  }

  return list
}

const findBrainRoot = async ($: EngineInterface) => {
  for (const dir of await brainCandidates($)) {
    try {
      if (await $.fs.exists(join(dir, BRAIN_MARKER))) {
        const stat = await $.fs.stat(dir, { resolve: true })

        return stat.realPath ?? dir
      }
    } catch {
      // An unreadable place: try the next one.
    }
  }

  return undefined
}

const listMarkdown = async (
  $: EngineInterface,
  root: string,
  rel = '',
): Promise<string[]> => {
  if (rel.split('/').length > 4) {
    return []
  }
  const entries = await $.fs.list(rel ? join(root, rel) : root)
  const found: string[] = []

  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || entry.isLink) {
      continue
    }
    const path = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.kind === 'dir') {
      found.push(...(await listMarkdown($, root, path)))
    } else if (entry.kind === 'file' && entry.name.endsWith('.md')) {
      found.push(path)
    }
  }

  return found
}

const readBrain = async ($: EngineInterface): Promise<Brain | undefined> => {
  const root = await findBrainRoot($)
  if (root === undefined) {
    return undefined
  }
  const files: BrainFile[] = []

  for (const path of await listMarkdown($, root)) {
    try {
      const text = await $.fs.read(join(root, path))
      if (typeof text === 'string') {
        files.push({ path, text: text.trim() })
      }
    } catch {
      // Skip a file that cannot be read.
    }
  }
  // INDEX.md first, then the numbered folders in order.
  files.sort((a, b) =>
    a.path === BRAIN_MARKER ? -1 : b.path === BRAIN_MARKER ? 1 : a.path.localeCompare(b.path),
  )

  return { root, files }
}

const capped = (text: string, cap: number) =>
  text.length <= cap ? text : `${text.slice(0, cap)}\n\n[cut at ${cap} characters]`

const brainSection = (brain: Brain) => {
  const core = brain.files.filter(file => isCore(file.path))
  const onDemand = brain.files.filter(file => !isCore(file.path))
  const body = core.map(file => `=== ${file.path} ===\n${file.text}`).join('\n\n')

  return `## Brain
The user's operating files live in ${brain.root}: how we operate, facts about the user, their business, their life, life, and how we work. They are the first source of truth: when a task touches a subject below, Read that file before asking the user something it may already answer. [fill in] and [confirm] mark facts that are not settled: never state them as fact.
When the user gives a new fact or a change ("remember…", a new price, a correction), update the one file that owns it per the filing rules in INDEX.md, bump its Updated date, and say which file changed. If the folder is a git checkout, commit and push the change so it is kept.

Read on demand:
${onDemand.map(file => `- ${join(brain.root, file.path)}`).join('\n')}

${capped(body, CORE_CAP)}`
}

// "03-business/blackridge/pricing.md" -> "business/blackridge/pricing"
const plainPath = (path: string) =>
  path
    .replace(/\.md$/, '')
    .split('/')
    .map(part => part.replace(/^\d+-/, ''))
    .join('/')
    .toLowerCase()

const fileFor = (brain: Brain, subject: string) => {
  const wanted = plainPath(subject)

  return brain.files.filter(file => {
    const plain = plainPath(file.path)

    // "syntrix" names business/syntrix/company: a company's own file.
    const isCompanyFile =
      plain.endsWith('/company') && plain.split('/').slice(-2, -1)[0] === wanted

    return plain === wanted || plain.endsWith(`/${wanted}`) || isCompanyFile
  })
}

const appendFact = (text: string, line: string, date: string) => {
  const dated = text.replace(/Updated: \d{4}-\d{2}-\d{2}/, `Updated: ${date}`)

  return `${dated.replace(/\s*$/, '')}\n${line}\n`
}

const showStatus = async ($: EngineInterface) => {
  const brief = await isOn($, BRIEF_KEY)
  const brain = (await isOn($, BRAIN_KEY)) && (await findBrainRoot($)) !== undefined
  const parts = [brief ? 'sharpener on' : '', brain ? 'brain on' : ''].filter(Boolean)
  $.ui.status(parts.length > 0 ? `✦ ${parts.join(' · ')}` : undefined)
}

const usage = async ($: EngineInterface) =>
  USAGE.replace('%brief', (await isOn($, BRIEF_KEY)) ? 'on' : 'off').replace(
    '%brain',
    (await isOn($, BRAIN_KEY)) ? 'on' : 'off',
  )

const say = (text: string) => ({ text, isTextDisplayOnly: true as const })

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sharpen',
      description: 'Rewrite a rough prompt into a precise brief and send it',
      argumentHint: '[--draft] <rough prompt>',
    })
    await $.command.register({
      name: 'sharpener',
      description: 'Turn the always-on prompt brief on or off',
      argumentHint: '[on|off]',
    })
    await $.command.register({
      name: 'brain',
      description: 'Show the brain, file a fact in it, or turn it on or off',
      argumentHint: '[add <subject> <fact> | on | off]',
    })
    await showStatus($)

    return next(e)
  })

  // The brief and the brain, placed last in the system prompt.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const sections = composed.sections.filter(
      section => section.id !== BRIEF_SECTION && section.id !== BRAIN_SECTION,
    )

    if (await isOn($, BRIEF_KEY)) {
      sections.push({ id: BRIEF_SECTION, text: BRIEF, scope: 'session' })
    }
    if (await isOn($, BRAIN_KEY)) {
      const brain = await readBrain($)
      if (brain !== undefined && brain.files.length > 0) {
        sections.push({ id: BRAIN_SECTION, text: brainSection(brain), scope: 'session' })
      }
    }

    return { sections }
  })

  on('command.run', { command: 'sharpener' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()

    if (arg === 'on' || arg === 'off') {
      await $.store.set(BRIEF_KEY, arg === 'on')
      await showStatus($)

      return say(
        arg === 'on'
          ? 'Sharpener on: every request gets turned into a brief before work starts.'
          : 'Sharpener off. /sharpen still works on demand.',
      )
    }

    return say(await usage($))
  })

  on('command.run', { command: 'brain' }, async ($, e) => {
    const args = e.args.trim()
    const verb = args.split(/\s+/)[0]?.toLowerCase() ?? ''

    if (verb === 'on' || verb === 'off') {
      await $.store.set(BRAIN_KEY, verb === 'on')
      await showStatus($)

      return say(verb === 'on' ? 'Brain on: loaded on every request.' : 'Brain off.')
    }

    const brain = await readBrain($)
    if (brain === undefined) {
      const looked = (await brainCandidates($)).map(dir => `  ${dir}`).join('\n')

      return say(
        `No brain found (a folder holding ${BRAIN_MARKER}). Looked in:\n${looked}\nSet ${BRAIN_ENV} to its folder to use another place.`,
      )
    }

    if (verb === 'add') {
      const match = /^add\s+(\S+)\s+([\s\S]+)$/i.exec(args)
      if (match === null) {
        return say('Usage: /brain add <subject> <fact>, e.g. /brain add pricing Gutters are 150.00')
      }
      const subject = match[1] ?? ''
      const fact = (match[2] ?? '').trim()
      const date = await today($)
      const homes = fileFor(brain, subject)

      if (homes.length > 1) {
        return say(
          `"${subject}" matches more than one file; name one:\n${homes.map(file => `  ${plainPath(file.path)}`).join('\n')}`,
        )
      }

      const home = homes[0]
      const inbox = brain.files.find(file => file.path === INBOX)
      const target = home ?? inbox
      const line = home ? `- ${fact} (added ${date})` : `- [${subject}] ${fact} (added ${date})`
      const path = target?.path ?? INBOX
      const text = target?.text ?? '# Inbox'

      await $.fs.write(join(brain.root, path), appendFact(text, line, date))

      return say(
        `${home ? 'Filed in' : 'No file for that subject yet; put in'} ${path}. Commit and push the brain to keep it.`,
      )
    }

    const enabled = await isOn($, BRAIN_KEY)
    const lines = brain.files.map(
      file => `  ${isCore(file.path) ? '●' : '○'} ${file.path}  (${Math.ceil(file.text.length / 1000)}k chars)`,
    )

    return say(
      `Brain ${enabled ? 'on' : 'off'}: ${brain.root}\n● loads on every request  ○ read when needed\n${lines.join('\n')}`,
    )
  })

  on('command.run', { command: 'sharpen' }, async ($, e) => {
    let rough = e.args.trim()
    const isDraft = /^--draft\b/.test(rough)

    if (isDraft) {
      rough = rough.replace(/^--draft\b/, '').trim()
    }
    if (rough.length === 0) {
      return say(await usage($))
    }

    const brain = (await isOn($, BRAIN_KEY)) ? await readBrain($) : undefined
    const brainText = brain
      ? capped(brain.files.map(file => `=== ${file.path} ===\n${file.text}`).join('\n\n'), FULL_CAP)
      : ''

    const reply = await $.model.complete({
      model: REWRITE_MODEL,
      system: brainText
        ? [
            { text: REWRITER },
            { text: `Brain (facts about the person and the business):\n\n${brainText}`, cache: true },
          ]
        : REWRITER,
      prompt: `Rough request:\n<<<\n${rough}\n>>>`,
      maxTokens: 1500,
      effort: 'medium',
      timeoutMs: 60_000,
    })

    if (!reply.isAnswered || reply.text.trim().length === 0) {
      const why = reply.isAnswered ? 'empty reply' : reply.reason

      return say(`Sharpen failed (${why}). Nothing was sent: run /sharpen again, or send the prompt as is.`)
    }

    const sharpened = reply.text.trim()
    const cost = `${REWRITE_MODEL}${brain ? ' + brain' : ''} · ${reply.usage.input_tokens + reply.usage.cache_read_input_tokens + reply.usage.cache_creation_input_tokens} in / ${reply.usage.output_tokens} out tokens`

    if (isDraft) {
      return say(`Sharpened draft (not sent; ${cost}):\n\n${sharpened}`)
    }

    // A prompt can't be sent from inside a command (it would wait on this very
    // run), so hand it to a timer that fires as soon as the command returns.
    $.clock.after(50, () => {
      void $.prompt.submit({ text: sharpened, asUser: true })
    })

    return say(`Sharpened and sent (${cost}).`)
  })
}
