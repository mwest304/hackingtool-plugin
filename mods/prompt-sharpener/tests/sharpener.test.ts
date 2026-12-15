import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

// Nothing sits beneath the plugin: each hook here stands for the engine.
const BASE = [
  { id: 'intro', text: 'You are Claude Code.', scope: 'shared' as const },
]

const RUN = {
  origin: { kind: 'composer' as const },
  presentation: { isFullscreen: false, columns: 80 },
}

const usage = (input: number, output: number) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
})

const COMPOSE = {
  model: 'claude-opus-5-5',
  promptModel: 'claude-opus-5-5',
  surfaces: ['desktop' as const],
  tools: ['Bash'],
  outputStyle: null,
  traits: [],
}

const ROOT = '/home/m/.claude/brain'

const BRAIN: Record<string, string> = {
  'INDEX.md': '# Brain Index\n> Purpose: map · Updated: 2026-12-01 · Status: confirmed',
  '01-me/profile.md': '# Profile\nName: Michael West',
  '02-working-together/chip.md': '# Chip\nCall sign: Chip',
  '03-business/blackridge/pricing.md':
    '# Pricing\n> Purpose: prices · Updated: 2026-12-01 · Status: needs input\n| Decks | 25.00 / sq ft |',
  '03-business/syntrix/company.md': '# Syntrix\nBasic 299 setup',
  '99-inbox/inbox.md': '# Inbox\n> Purpose: unfiled · Updated: 2026-12-01 · Status: confirmed',
}

// The environment and file system as the engine would answer them.
const mountBrain = (on: On, files: Record<string, string> | null) => {
  const writes: { path: string; text: string }[] = []
  mock.env(on, { HOME: '/home/m' })
  mock.store(on)

  on('fs.exists', (_, e) => ({
    value: files !== null && e.path === `${ROOT}/INDEX.md`,
  }))
  on('fs.stat', (_, e) => ({
    value: { kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false, realPath: e.path },
  }))
  on('fs.list', (_, e) => {
    const rel = e.path === ROOT ? '' : e.path.slice(ROOT.length + 1)
    const names = new Map<string, 'file' | 'dir'>()

    for (const path of Object.keys(files ?? {})) {
      if (rel !== '' && !path.startsWith(`${rel}/`)) {
        continue
      }
      const rest = rel === '' ? path : path.slice(rel.length + 1)
      const [head, ...tail] = rest.split('/')
      names.set(head ?? '', tail.length > 0 ? 'dir' : 'file')
    }

    return {
      value: [...names].map(([name, kind]) => ({ name, kind, size: 1, mtimeMs: 0, isLink: false })),
    }
  })
  on('fs.read', (_, e) => ({ value: (files ?? {})[e.path.slice(ROOT.length + 1)] ?? '' }))
  on('fs.write', (_, e) => {
    writes.push({ path: e.path, text: e.text })

    return { value: undefined }
  })

  return writes
}

test('the brief protocol is added to the system prompt by default', async ($, on) => {
  mountBrain(on, null)
  on('prompt.compose', () => ({ sections: BASE }))

  const { sections } = await $.prompt.compose(COMPOSE)

  expect(sections.map(section => section.id)).toEqual(['intro', 'prompt-sharpener:brief'])
  expect(sections[1]?.text).toMatch(/Brief:/)
})

test('/sharpener off drops the protocol; on brings it back', async ($, on) => {
  mountBrain(on, null)
  on('prompt.compose', () => ({ sections: BASE }))

  const off = await $.command.run({ ...RUN, command: 'sharpener', args: 'off' })
  expect(off.text).toMatch(/off/)
  expect((await $.prompt.compose(COMPOSE)).sections.length).toBe(1)

  await $.command.run({ ...RUN, command: 'sharpener', args: 'on' })
  expect((await $.prompt.compose(COMPOSE)).sections.length).toBe(2)
})

test('the brain core rides in the system prompt; the rest is named, not pasted', async ($, on) => {
  mountBrain(on, BRAIN)
  on('prompt.compose', () => ({ sections: BASE }))

  const { sections } = await $.prompt.compose(COMPOSE)
  const brain = sections.find(section => section.id === 'prompt-sharpener:brain')

  expect(brain?.text).toMatch(/Name: Michael West/)
  expect(brain?.text).toMatch(/Call sign: Chip/)
  expect(brain?.text).toMatch(/\/home\/m\/\.claude\/brain\/03-business\/blackridge\/pricing\.md/)
  expect(brain?.text).not.toMatch(/25\.00 \/ sq ft/)
})

test('/brain off keeps the brain out of the prompt', async ($, on) => {
  mountBrain(on, BRAIN)
  on('prompt.compose', () => ({ sections: BASE }))

  await $.command.run({ ...RUN, command: 'brain', args: 'off' })
  const { sections } = await $.prompt.compose(COMPOSE)

  expect(sections.some(section => section.id === 'prompt-sharpener:brain')).toBe(false)
})

test('/brain add files a fact in its home file and bumps the date', async ($, on) => {
  const writes = mountBrain(on, BRAIN)
  const clock = mock.clock(on, { now: Date.parse('2026-12-15T12:00:00Z') })
  void clock

  const ran = await $.command.run({ ...RUN, command: 'brain', args: 'add pricing Gutters are 150.00 per house' })

  expect(ran.text).toMatch(/Filed in 03-business\/blackridge\/pricing\.md/)
  expect(writes[0]?.path).toBe(`${ROOT}/03-business/blackridge/pricing.md`)
  expect(writes[0]?.text).toMatch(/Updated: 2026-12-15/)
  expect(writes[0]?.text).toMatch(/- Gutters are 150\.00 per house \(added 2026-12-15\)\n$/)
})

test('/brain add with no home for the subject goes to the inbox', async ($, on) => {
  const writes = mountBrain(on, BRAIN)
  mock.clock(on, { now: Date.parse('2026-12-15T12:00:00Z') })

  const ran = await $.command.run({ ...RUN, command: 'brain', args: 'add suppliers Lumber from 84' })

  expect(ran.text).toMatch(/99-inbox\/inbox\.md/)
  expect(writes[0]?.text).toMatch(/- \[suppliers\] Lumber from 84 \(added 2026-12-15\)/)
})

test('/sharpen rewrites with the brain and sends the result', async ($, on) => {
  mountBrain(on, BRAIN)
  const clock = mock.clock(on)
  const sent: string[] = []
  let system = ''
  let ask = ''

  on('model.complete', (_, e) => {
    ask = e.prompt
    system = e.system ?? ''

    return {
      value: {
        isAnswered: true,
        text: 'Goal: a deck estimate.\nDone when:\n- priced by line item',
        usage: usage(900, 120),
      },
    }
  })
  on('prompt.submit', (_, e) => {
    sent.push(e.text)

    return { text: e.text }
  })

  const ran = await $.command.run({ ...RUN, command: 'sharpen', args: 'quote a deck 12x16' })
  expect(sent).toEqual([]) // nothing goes out while the command still runs
  await clock.advance(100)

  expect(ask).toMatch(/quote a deck 12x16/)
  expect(system).toMatch(/25\.00 \/ sq ft/)
  expect(sent).toEqual(['Goal: a deck estimate.\nDone when:\n- priced by line item'])
  expect(ran.text).toMatch(/Sharpened and sent \(sonnet \+ brain/)
})

test('/sharpen --draft shows the rewrite and sends nothing', async ($, on) => {
  mountBrain(on, null)
  const clock = mock.clock(on)
  const sent: string[] = []

  on('model.complete', () => ({
    value: { isAnswered: true, text: 'Goal: a deck estimate.', usage: usage(900, 40) },
  }))
  on('prompt.submit', (_, e) => {
    sent.push(e.text)

    return { text: e.text }
  })

  const ran = await $.command.run({ ...RUN, command: 'sharpen', args: '--draft quote a deck' })
  await clock.advance(1000)

  expect(sent).toEqual([])
  expect(ran.text).toMatch(/Goal: a deck estimate\./)
})

test('a failed rewrite sends nothing and says so', async ($, on) => {
  mountBrain(on, null)
  const clock = mock.clock(on)
  const sent: string[] = []

  on('model.complete', () => ({
    value: {
      isAnswered: false,
      reason: 'api-error',
      status: 529,
      error: 'overloaded',
      usage: usage(0, 0),
    },
  }))
  on('prompt.submit', (_, e) => {
    sent.push(e.text)

    return { text: e.text }
  })

  const ran = await $.command.run({ ...RUN, command: 'sharpen', args: 'quote a deck' })
  await clock.advance(1000)

  expect(sent).toEqual([])
  expect(ran.text).toMatch(/Sharpen failed/)
})
