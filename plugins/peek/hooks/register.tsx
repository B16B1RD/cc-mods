import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

const PANE = 'peek'
const TITLE = 'Peek'
const MAX_PATHS = 30
const MAX_CHARS = 90000

const paths = atom({ plugin: 'peek', key: 'paths' } as const, [] as string[], {
  shape: 'paths-1',
})
const selected = atom(
  { plugin: 'peek', key: 'selected' } as const,
  null as string | null,
  { shape: 'selected-1' },
)

// 絶対パス（/ で始まり、ディレクトリを 1 段以上含む）を拾う。
// 日本語の句読点・括弧・バッククォートは文字クラスに入らないので、そこで切れる。
const PATH_RE = /(?<![\w./-])\/(?:[\w.@+-]+\/)+[\w.@+-]+/g

export const extractPaths = (text: string): string[] =>
  [...text.matchAll(PATH_RE)].map(m => m[0].replace(/[.]+$/, ''))

const scan = async ($: EngineInterface, last: number) => {
  const messages = await $.session.messages({ last })
  if ('deny' in messages) return
  const found: string[] = []
  for (const message of messages) found.push(...extractPaths(message.text))
  if (found.length === 0) return

  // 新しく出てきた順に、実在するファイルだけ
  const files: string[] = []
  for (const path of [...new Set(found.reverse())]) {
    const stat = await $.fs.stat(path).catch(() => undefined)
    if (stat?.kind === 'file') files.push(path)
  }
  if (files.length === 0) return
  await update($, paths, list =>
    [...files, ...list.filter(p => !files.includes(p))].slice(0, MAX_PATHS),
  )
  const current = await read($, selected)
  if (current === null) await update($, selected, () => files[0])
}

const languageOf = (path: string) =>
  /\.(md|markdown)$/i.test(path) ? 'markdown' : undefined

const label = (path: string) => {
  const cut = path.lastIndexOf('/')
  return `${path.slice(cut + 1)}  —  ${path.slice(0, cut)}`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'peek',
      description: '会話に出てきたファイルを選んで中身をパネルに表示する',
    })
    return next(e)
  })

  on('command.run', { command: 'peek' }, async $ => {
    await scan($, 200)
    await $.ui.open({ id: PANE, title: TITLE })
    const count = (await read($, paths)).length
    return { text: `Peek: ${count} 件のファイルを候補にしました。` }
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) await scan($, 10).catch(() => undefined)
    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Code, Markdown, Button } = $.ui.resolve(e)
    const list = await read($, paths)
    const path = await read($, selected)

    if (list.length === 0) {
      return (
        <Box flexDirection="column">
          <Text dimColor>会話にファイルパスがまだ出ていません。</Text>
          <Text dimColor>パスが出たら /peek で開き直してください。</Text>
        </Box>
      )
    }

    let body
    let note = ''
    if (path !== null) {
      try {
        const stat = await $.fs.stat(path)
        const text = await $.fs.read(path, { length: MAX_CHARS * 4 })
        const shown = text.length > MAX_CHARS ? text.slice(0, MAX_CHARS) : text
        if (shown.length < text.length || stat.size > MAX_CHARS * 4)
          note = `（先頭 ${MAX_CHARS} 文字まで表示）`
        const updated = new Date(stat.mtimeMs + 9 * 3600 * 1000)
          .toISOString()
          .replace('T', ' ')
          .slice(0, 16)
        note = `${stat.size} bytes ・ 更新 ${updated} JST ${note}`
        body =
          languageOf(path) === 'markdown' ? (
            <Markdown text={shown.replace(/\r/g, '')} />
          ) : (
            <Code source={shown.replace(/\r/g, '')} path={path} startLine={1} />
          )
      } catch (error) {
        body = <Text color="error">読めませんでした: {String(error)}</Text>
      }
    }

    return (
      <Box flexDirection="column">
        <Text dimColor>ファイル（クリック、またはパネルにフォーカスして数字キー）</Text>
        {list.map((p, i) => (
          <Button
            key={`peek-path-${p}`}
            plain
            hotkey={i < 9 ? String(i + 1) : undefined}
            dimColor={p !== path}
            onPress={() => update($, selected, () => p)}
          >
            {p === path ? '▶ ' : '  '}
            {label(p)}
          </Button>
        ))}
        <Box flexDirection="row" gap={1}>
          <Button key="peek-reload" onPress={() => $.ui.invalidate('ui.render')}>
            再読込
          </Button>
          <Text dimColor>{note}</Text>
        </Box>
        <Text dimColor wrap="truncate-end">{path ?? ''}</Text>
        {body}
      </Box>
    )
  })
}
