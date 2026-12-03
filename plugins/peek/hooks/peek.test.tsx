import { expect, test } from 'claude-code/testing'

const FILES: Record<string, string> = {
  '/home/u/notes/reply-v5.md': '# 返信案\n\n本文です。',
  '/home/u/src/app.ts': 'export const x = 1\n',
}

const PANE = {
  plugin: 'peek',
  component: 'Pane',
  requestId: 'peek',
  props: {
    title: 'Peek',
    isFocused: false,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

test('拾ったパスを選ぶと中身が出る（実在しないパスは除く）', async ($, on) => {
  on('command.register', () => ({ value: { command: 'peek' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.messages', () => ({
    value: [
      { role: 'user', text: '古い: /home/u/src/app.ts を見て', toolUses: [] },
      {
        role: 'assistant',
        text: '返信案は /home/u/notes/reply-v5.md にあります。存在しない /home/u/gone.txt も。',
        toolUses: [],
      },
    ],
  }))
  on('fs.stat', (_, e) =>
    e.path in FILES
      ? { value: { kind: 'file', size: 10, mtimeMs: 0, isLink: false } }
      : { deny: 'stat failed: ENOENT' },
  )
  on('fs.read', (_, e) => ({ value: FILES[e.path] ?? '' }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ran = await $.command.run({
    command: 'peek',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 200 },
  })
  expect(ran.text).toBe('Peek: 2 件のファイルを候補にしました。')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    // 新しい方（reply-v5.md）が最初に選ばれている
    expect(
      (await ui.find({ type: 'Text', text: /^\/home\/u\/notes/ }))?.text,
    ).toBe('/home/u/notes/reply-v5.md')
    await ui.press({ key: 'peek-path-/home/u/src/app.ts' })
    expect(
      (await ui.find({ type: 'Text', text: /^\/home\/u\/src/ }))?.text,
    ).toBe('/home/u/src/app.ts')
    await ui.press({ key: 'peek-path-/home/u/notes/reply-v5.md' })
    await ui.unmount()
  }
})
