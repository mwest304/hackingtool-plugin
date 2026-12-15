import { expect, mock, test } from 'claude-code/testing'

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

test('the brief protocol is added to the system prompt by default', async ($, on) => {
  mock.store(on)
  on('prompt.compose', () => ({ sections: BASE }))

  const { sections } = await $.prompt.compose(COMPOSE)

  expect(sections.length).toBe(2)
  expect(sections[1]?.id).toBe('prompt-sharpener:brief')
  expect(sections[1]?.scope).toBe('session')
  expect(sections[1]?.text).toMatch(/Brief:/)
})

test('/sharpener off drops the protocol; on brings it back', async ($, on) => {
  mock.store(on)
  on('prompt.compose', () => ({ sections: BASE }))

  const off = await $.command.run({ ...RUN, command: 'sharpener', args: 'off' })
  expect(off.text).toMatch(/off/)
  expect((await $.prompt.compose(COMPOSE)).sections.length).toBe(1)

  await $.command.run({ ...RUN, command: 'sharpener', args: 'on' })
  expect((await $.prompt.compose(COMPOSE)).sections.length).toBe(2)
})

test('/sharpen rewrites with one model call and sends the result', async ($, on) => {
  mock.store(on)
  const clock = mock.clock(on)
  const sent: string[] = []
  let ask = ''

  on('model.complete', (_, e) => {
    ask = typeof e.prompt === 'string' ? e.prompt : ''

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
  expect(sent).toEqual(['Goal: a deck estimate.\nDone when:\n- priced by line item'])
  expect(ran.text).toMatch(/Sharpened and sent/)
})

test('/sharpen --draft shows the rewrite and sends nothing', async ($, on) => {
  mock.store(on)
  const clock = mock.clock(on)
  const sent: string[] = []

  on('model.complete', () => ({
    value: {
      isAnswered: true,
      text: 'Goal: a deck estimate.',
      usage: usage(900, 40),
    },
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
  mock.store(on)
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
