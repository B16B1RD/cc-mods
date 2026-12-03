import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const USAGE = {
  startedAt: 0,
  context: { tokens: 170000, window: 200000, percent: 85 },
  rateLimits: [{ kind: 'five_hour', percentUsed: 92 }],
  cost: { usd: 1.23 },
}

test('toasts once per threshold crossed', async ($, on) => {
  const toasts: string[] = []
  on('ui.toast', async (_$, e) => (toasts.push(e.text), { value: undefined }))
  on('clock.now', async () => ({ value: 0 }))
  on('session.measure', async (_$, e) => ({ changed: e.changed }))
  const measure = { ...USAGE, changed: [] }
  await $.session.measure(measure)
  await $.session.measure(measure)
  expect(toasts).toEqual(['Context 85% used (past 80%)', '5h limit 92% used (past 90%)'])
})

for (const surface of ['terminal', 'desktop'] as const) {
  test(`pane draws figures on ${surface}`, async ($, on) => {
    on('session.usage', async () => ({ value: USAGE }))
    on('clock.now', async () => ({ value: 0 }))
    const ui = await $.ui.mount({ plugin: 'usage-panel', surface, component: 'Pane', props: {}, requestId: 'usage-panel' } as never)
    expect(await ui.find({ text: '$1.23' })).toBeDefined()
    expect(await ui.find({ text: /92%/ })).toBeDefined()
  })
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`band draws a compact two-line row on ${surface}`, async ($, on) => {
    on('session.usage', async () => ({ value: USAGE }))
    on('clock.now', async () => ({ value: 0 }))
    const ui = await $.ui.mount({ plugin: 'usage-panel', surface, component: 'AbovePrompt', props: {} } as never)
    expect(await ui.find({ text: /85%/ })).toBeDefined()
    expect(await ui.find({ text: /5h/ })).toBeDefined()
    expect(await ui.find({ text: '$1.23' })).toBeDefined()
  })
}

const BAND = { plugin: 'usage-panel', surface: 'terminal', component: 'AbovePrompt', props: {} } as never

type Env = Parameters<TestBody>

const engine = (on: Env[1], model: string, settings: Record<string, unknown>) => {
  on('command.register', async () => ({ value: { command: 'usage-panel' } }))
  on('session.start', async (_$, e) => ({ cwd: e.cwd }))
  on('session.root', async () => ({ value: '/' }))
  on('session.model', async () => ({ value: model }))
  on('settings.read', async () => ({ value: settings }))
  on('process.run', async () => ({ deny: 'no process in tests' }))
  on('ui.log', async () => ({ value: undefined }))
  on('session.usage', async () => ({ value: USAGE }))
  return mock.clock(on)
}

const SETTINGS = { effortLevel: 'xhigh', modelSettings: { 'claude-opus-5-5': { effortLevel: 'medium' } } }

test('the first drawing shows the display name and the per-model effort', async ($, on) => {
  const clock = engine(on, 'claude-opus-5-5', SETTINGS)
  const ui = await $.ui.mount(BAND)
  await clock.settle()
  expect(await ui.find({ text: /Opus 5\.5/ })).toBeDefined()
  expect(await ui.find({ text: /\(medium\)/ })).toBeDefined()
  expect(await ui.find({ text: /xhigh/ })).toBeUndefined()
})

test('a model without its own setting falls back to the top-level effort', async ($, on) => {
  const clock = engine(on, 'claude-opus-4-8', SETTINGS)
  const ui = await $.ui.mount(BAND)
  await clock.settle()
  expect(await ui.find({ text: /Opus 4\.8/ })).toBeDefined()
  expect(await ui.find({ text: /\(xhigh\)/ })).toBeDefined()
})

// 帯の行数: 折り返しの単位にしている flexWrap の Box を数える
const rowsOf = (el: unknown): number => {
  const n = el as { props?: { flexWrap?: string }; children?: unknown[] } | string | null
  if (!n || typeof n !== 'object') return 0
  const self = n.props?.flexWrap === 'wrap' ? 1 : 0
  return self + (n.children ?? []).reduce<number>((a, c) => a + rowsOf(c), 0)
}

for (const [columns, rows] of [[200, 1], [80, 2]] as const) {
  test(`band takes ${rows} row(s) at ${columns} columns`, async ($, on) => {
    const clock = engine(on, 'claude-opus-5-5', SETTINGS)
    const ui = await $.ui.mount({ ...(BAND as object), props: { bodyColumns: columns } } as never)
    await clock.settle()
    expect(rowsOf(await ui.drawn())).toBe(rows)
  })
}
