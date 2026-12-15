import type { EngineInterface, Register } from 'claude-code'

// Two layers:
//  1. Always on (no extra model calls): a short protocol added to the system
//     prompt, so every request is turned into a sharp brief before work starts.
//  2. On demand: `/sharpen <rough prompt>` rewrites it in full with one cheap
//     side call, shows the result, and sends it as your prompt.

const ENABLED_KEY = 'enabled'
const SECTION_ID = 'prompt-sharpener:brief'
const REWRITE_MODEL = 'sonnet'

const PROTOCOL = `## Prompt Sharpener
Before acting on each user request, silently turn it into a sharp brief: the real goal (the outcome, not the activity), the exact deliverable, what "done" looks like, hard constraints, missing details, and the fastest, lowest-cost path (fewest tool calls, cheapest method that is good enough, reuse before rebuild).
- For a request with real work in it (multi-step, building, research, or writing something to keep), open the reply with a compact brief so the user can catch a misread early:
  **Brief:** <goal> → <deliverable> · **Done when:** <criteria> · **Path:** <2-4 steps>
  One to three lines. Skip it for quick questions, chat, and follow-ups whose intent is plain.
- If a missing detail would change the result and a wrong guess would waste real work, ask first: one short question with your recommended default. Otherwise state the assumption in the brief and proceed.
- Execute against the brief, and check the result against "Done when" before reporting.`

const REWRITER = `You rewrite a person's rough request into a precise prompt for a capable AI agent (Claude Code) that can read and edit files, run commands, search the web, and use connected apps. The agent already has the conversation so far, so leave references like "the site" or "what we discussed" as they are.

Rules:
- Keep the person's intent exactly. Never invent facts, numbers, names, prices or requirements. When a missing detail matters, either state a sensible default marked "Assume:" or list it under Open questions. Do not guess silently.
- Every line must change what the agent does. No filler, no praise, no preamble.
- Fix spelling and grammar silently.
- For construction or home-improvement work, cover what applies: scope, measurements, materials, budget, timeline, permits or code, and the audience (client, crew, supplier).
- For anything factual, tell the agent to verify claims and say when something is unverified.

Reply with the rewritten prompt only, in this structure (drop a section that would be empty):

Goal: one sentence, the outcome rather than the activity.
Context: what the agent needs to know from the request.
Deliverable: the exact output: format, where it goes, length.
Requirements:
- the must-haves and constraints
Done when:
- checkable acceptance criteria
Fastest path: 2-5 steps with the least time, cost and tool calls; name what to skip.
Verify: how to confirm the result is right.
Open questions: only real blockers.`

const USAGE = [
  'Usage:',
  '  /sharpen <rough prompt>          rewrite it in full and send it',
  '  /sharpen --draft <rough prompt>  rewrite it and show it, without sending',
  '  /sharpener [on|off]              the always-on brief (now: %s)',
].join('\n')

const isOn = async ($: EngineInterface) =>
  (await $.store.get(ENABLED_KEY)) !== false

const showStatus = ($: EngineInterface, enabled: boolean) =>
  $.ui.status(enabled ? '✦ sharpener on' : undefined)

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
    showStatus($, await isOn($))

    return next(e)
  })

  // Layer 1: the always-on protocol, placed last in the system prompt.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)

    if (!(await isOn($))) {
      return composed
    }

    return {
      sections: [
        ...composed.sections.filter(section => section.id !== SECTION_ID),
        { id: SECTION_ID, text: PROTOCOL, scope: 'session' as const },
      ],
    }
  })

  on('command.run', { command: 'sharpener' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()

    if (arg === 'on' || arg === 'off') {
      const enabled = arg === 'on'
      await $.store.set(ENABLED_KEY, enabled)
      showStatus($, enabled)

      return {
        text: enabled
          ? 'Sharpener on: every request gets turned into a brief before work starts.'
          : 'Sharpener off. /sharpen still works on demand.',
        isTextDisplayOnly: true as const,
      }
    }

    const enabled = await isOn($)

    return {
      text: USAGE.replace('%s', enabled ? 'on' : 'off'),
      isTextDisplayOnly: true as const,
    }
  })

  // Layer 2: a full rewrite on demand.
  on('command.run', { command: 'sharpen' }, async ($, e) => {
    let rough = e.args.trim()
    const isDraft = /^--draft\b/.test(rough)

    if (isDraft) {
      rough = rough.replace(/^--draft\b/, '').trim()
    }

    if (rough.length === 0) {
      return {
        text: USAGE.replace('%s', (await isOn($)) ? 'on' : 'off'),
        isTextDisplayOnly: true as const,
      }
    }

    const reply = await $.model.complete({
      model: REWRITE_MODEL,
      system: REWRITER,
      prompt: `Rough request:\n<<<\n${rough}\n>>>`,
      maxTokens: 1500,
      effort: 'medium',
      timeoutMs: 60_000,
    })

    if (!reply.isAnswered || reply.text.trim().length === 0) {
      const why = reply.isAnswered ? 'empty reply' : reply.reason

      return {
        text: `Sharpen failed (${why}). Nothing was sent: run /sharpen again, or send the prompt as is.`,
        isTextDisplayOnly: true as const,
      }
    }

    const sharpened = reply.text.trim()
    const cost = `${REWRITE_MODEL} · ${reply.usage.input_tokens} in / ${reply.usage.output_tokens} out tokens`

    if (isDraft) {
      return {
        text: `Sharpened draft (not sent; ${cost}):\n\n${sharpened}`,
        isTextDisplayOnly: true as const,
      }
    }

    // A prompt can't be sent from inside a command (it would wait on this very
    // run), so hand it to a timer that fires as soon as the command returns.
    $.clock.after(50, () => {
      void $.prompt.submit({ text: sharpened, asUser: true })
    })

    return {
      text: `Sharpened and sent (${cost}).`,
      isTextDisplayOnly: true as const,
    }
  })
}
