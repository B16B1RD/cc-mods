import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register, SessionRateLimit } from 'claude-code'

import type { Info } from '../types'

const PANE = 'usage-panel'
const tick = atom({ plugin: 'usage-panel', key: 'tick' } as const, { at: 0 })

const info = atom({ plugin: 'usage-panel', key: 'info' } as const, null)

const THRESHOLDS = [80, 90]
const LABELS: Record<string, string> = { five_hour: '5h', seven_day: 'weekly' }

const fmt = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}m` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : `${n}`

// claude-opus-5-5 → Opus 5.5（起動時のバナーや /model と同じ表記）。読めない ID はそのまま出す
const displayModel = (id: string) => {
  const m = id.match(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/)
  if (!m) return id
  const [, name = '', major, minor] = m
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${major}${minor ? `.${minor}` : ''}`
}

const bar = (pct: number, width = 20) => {
  const filled = Math.round((Math.min(100, Math.max(0, pct)) / 100) * width)
  return '█'.repeat(filled) + '░'.repeat(width - filled)
}

const level = (pct: number) => (pct >= 90 ? 'red' : pct >= 70 ? 'yellow' : 'green')

const untilReset = (iso: string | undefined, now: number) => {
  if (!iso) return ''
  const mins = Math.max(0, Math.round((Date.parse(iso) - now) / 60000))
  const d = Math.floor(mins / 1440)
  const h = Math.floor((mins % 1440) / 60)
  const m = mins % 60
  return d > 0 ? `${d}d${h}h` : h > 0 ? `${h}h${String(m).padStart(2, '0')}m` : `${m}m`
}

const run = async ($: Engine, argv: string[], cwd: string) => {
  try {
    const r = await $.process.run(argv, { cwd, timeoutMs: 5000 })
    return r.exitCode === 0 ? r.stdout.trim() : undefined
  } catch {
    return undefined
  }
}

// git / gh / 設定は描画のたびに叩かず、節目ごとに取り直して atom に置く
const attempt = async <T,>($: Engine, what: string, f: () => Promise<T>): Promise<T | undefined> => {
  try {
    return await f()
  } catch (err) {
    $.ui.log(`usage-panel: ${what} failed: ${String(err)}`)
    return undefined
  }
}

// git / gh / 設定は描画のたびに叩かず、節目ごとに取り直して atom に置く。
// 1 つの取得が失敗しても残りは表示できるよう、項目ごとに失敗を握って記録する
let refreshing: Promise<void> | undefined
const refreshInfo = ($: Engine) =>
  (refreshing ??= (async () => {
    const root = (await attempt($, 'session.root', () => $.session.root())) ?? (await attempt($, 'session.cwd', () => $.session.cwd())) ?? '.'
    const top = (await run($, ['git', 'rev-parse', '--show-toplevel'], root)) ?? root
    const branch =
      (await run($, ['git', 'branch', '--show-current'], root)) ||
      (await run($, ['git', 'rev-parse', '--short', 'HEAD'], root))
    const status = await run($, ['git', 'status', '--porcelain'], root)
    const settings = ((await attempt($, 'settings.read', () => $.settings.read())) ?? {}) as {
      alwaysThinkingEnabled?: boolean
      effortLevel?: string
      modelSettings?: Record<string, { effortLevel?: string } | undefined>
    }
    const prev = await read($, info)
    const model = (await attempt($, 'session.model', () => $.session.model())) ?? prev?.model ?? '?'
    const base: Info = {
      model,
      // 同じモデルなら実際のターンで観測した値を保ち、まだなければ設定値（モデル別の値が最上位に勝つ）
      effort: prev?.model === model ? prev.effort : (settings.modelSettings?.[model]?.effortLevel ?? settings.effortLevel),
      project: top.split('/').pop() ?? top,
      branch: branch || undefined,
      isDirty: !!status,
      ghUser: prev?.ghUser,
      isThinking: settings.alwaysThinkingEnabled === true,
    }
    await update($, info, () => base)
    // gh はネットワークを使い遅いので、先に他を出してから後追いで埋める
    const gh = await run($, ['gh', 'api', 'user', '--jq', '.login', '--cache', '1h'], root)
    if (gh) await update($, info, i => (i ? { ...i, ghUser: gh } : i))
  })()
    .catch(err => $.ui.log(`usage-panel: refresh failed: ${String(err)}`))
    .finally(() => {
    refreshing = undefined
  }))

const resetAt = (iso: string | undefined, now: number) => {
  if (!iso) return '?'
  const t = Date.parse(iso)
  const d = new Date(t)
  if (t - now < 86400000) {
    const h = d.getHours()
    return `${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`
  }
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toLowerCase()
}

const duration = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60000))
  return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m` : `${m}m`
}

export const register: Register = on => {
  // 一度鳴らした閾値（リロードで消えるが、それで十分）
  const fired = new Set<string>()

  const crossed = (key: string, pct: number) => {
    const hit = THRESHOLDS.filter(t => pct >= t && !fired.has(`${key}:${t}`))
    hit.forEach(t => fired.add(`${key}:${t}`))
    return hit.length > 0 ? Math.max(...hit) : undefined
  }

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'usage-panel',
      description: 'Show context breakdown, rate limits and cost in a pane',
    })
    void refreshInfo($)
    return next(e)
  })

  on('command.run', { command: 'usage-panel' }, async $ => {
    await $.ui.open({ id: PANE, title: 'Usage' })
    return { text: 'Usage pane opened.' }
  })

  on('session.measure', async ($, e, next) => {
    const ctx = e.context.percent
    if (ctx !== undefined) {
      const t = crossed('context', ctx)
      if (t) $.ui.toast(`Context ${Math.round(ctx)}% used (past ${t}%)`)
    }
    for (const r of e.rateLimits as SessionRateLimit[]) {
      const t = crossed(r.kind, r.percentUsed)
      if (t) $.ui.toast(`${LABELS[r.kind] ?? r.kind} limit ${Math.round(r.percentUsed)}% used (past ${t}%)`)
    }
    const now = await $.clock.now()
    await update($, tick, () => ({ at: now }))
    return next(e)
  })

  // メインループのリクエストが実際に使うモデルとエフォートを拾う
  on('turn.step', async function* ($, e, next) {
    if (!e.agentId) {
      const { model } = e
      const effort = e.effort === undefined ? undefined : String(e.effort)
      void update($, info, i => (i && (i.model !== model || i.effort !== effort) ? { ...i, model, effort } : i))
    }
    return yield* next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const r = await next(e)
    void refreshInfo($)
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    await read($, tick)
    const i = await read($, info)
    if (!i) void refreshInfo($)
    const usage = await $.session.usage()
    const now = await $.clock.now()
    const { context, rateLimits, cost } = usage
    const pct = context.percent ?? 0
    const branch = i?.branch && i.branch.length > 32 ? `${i.branch.slice(0, 31)}…` : i?.branch

    // 項目は文字列の断片で持ち、描画と幅の見積もりを同じデータから出す
    type Part = { text: string; color?: string; dim?: boolean }
    type Seg = Part[]
    const SEP = ' │ '

    const first: Seg[] = [
      [
        { text: `󰚩 ${i ? displayModel(i.model) : '…'}`, color: '#0099ff' },
        ...(i?.effort ? [{ text: ` (${i.effort})`, dim: true }] : []),
      ],
      [
        { text: ` ${i?.project ?? '…'}`, color: '#56b6c2' },
        ...(branch ? [{ text: ` ( ${branch}${i?.isDirty ? '*' : ''})`, dim: true }] : []),
      ],
      ...(i?.ghUser ? [[{ text: ` ${i.ghUser}`, color: '#00af50' }]] : []),
      [
        { text: '󰍛 ' },
        { text: bar(pct, 10), color: level(pct) },
        { text: ` ${fmt(context.tokens ?? 0)}/${fmt(context.window)} ` },
        { text: `${Math.round(pct)}%`, color: level(pct) },
      ],
    ]
    const second: Seg[] = [
      ...rateLimits.map(r => [
        { text: `${LABELS[r.kind] ?? r.kind} `, dim: true },
        { text: `${bar(r.percentUsed, 10)} ${Math.round(r.percentUsed)}%`, color: level(r.percentUsed) },
        { text: ` ⟳ ${resetAt(r.resetsAt, now)}`, dim: true },
      ]),
      [{ text: `󰅐 ${duration(now - usage.startedAt)}`, color: '#e6c800' }],
      ...(cost ? [[{ text: `$${cost.usd.toFixed(2)}`, color: '#ffb055' }]] : []),
      [
        i?.isThinking
          ? { text: '◐ thinking', color: '#b48cff' }
          : { text: '◑ thinking', dim: true },
      ],
    ]

    // 端末上の表示幅（全角は 2 セル）
    const cells = (t: string) =>
      [...t].reduce((w, ch) => w + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1), 0)
    const width = (segs: Seg[]) =>
      segs.reduce((w, seg, n) => w + (n > 0 ? SEP.length : 0) + seg.reduce((a, p) => a + cells(p.text), 0), 0)

    // 項目単位で折り返す: 幅が足りないとき、項目の途中ではなく区切りで次の行へ送る
    const row = (segments: Seg[]) => (
      <Box flexDirection="row" flexWrap="wrap">
        {segments.map((seg, n) => (
          <Box flexShrink={0}>
            <Text>
              {n > 0 ? <Text dimColor>{SEP}</Text> : ''}
              {seg.map(p => (
                <Text color={p.color} dimColor={p.dim}>
                  {p.text}
                </Text>
              ))}
            </Text>
          </Box>
        ))}
      </Box>
    )

    // 幅に応じて行の組み方を変える: 全部が 1 行に収まれば 1 行、
    // 収まらなければ「モデル・場所・コンテキスト」と「利用枠・時間・費用」の 2 行に分け、
    // それでも溢れる行は項目の区切りで折り返す。枠線 2 セルと左右の余白 2 セルを引く
    const room = e.props.bodyColumns - 4
    const all = [...first, ...second]
    const lines = (
      <Box flexDirection="column" flexShrink={1}>
        {width(all) <= room ? row(all) : [row(first), row(second)]}
      </Box>
    )

    // 会話との区切り: 上に 1 行空け、帯全体を枠線で囲む
    return (
      <Box marginTop={1} borderStyle="round" borderColor="#0099ff" paddingX={1}>
        {lines}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    await read($, tick)
    const cols = e.viewport?.columns ?? 60
    const usage = await $.session.usage({ breakdown: 'summary', columns: cols })
    const now = await $.clock.now()
    const { context, rateLimits, cost } = usage
    const bd = context.breakdown
    const pct = context.percent ?? 0
    const elapsed = Math.round((now - usage.startedAt) / 60000)

    return (
      <Box flexDirection="column">
        <Text bold>Context</Text>
        <Text>
          <Text color={level(pct)}>{bar(pct)}</Text> {Math.round(pct)}%{'  '}
          <Text dimColor>
            {fmt(context.tokens ?? 0)}/{fmt(context.window)}
            {bd?.autoCompactThreshold ? `  compact at ${fmt(bd.autoCompactThreshold)}` : ''}
          </Text>
        </Text>
        {bd?.gridRows.map(row => (
          <Text>
            {row.map(sq => (
              <Text color={sq.color}>{sq.isFilled ? (sq.squareFullness >= 0.7 ? '⛁ ' : '⛀ ') : '⛶ '}</Text>
            ))}
          </Text>
        ))}
        {bd?.categories
          .filter(c => c.tokens > 0)
          .map(c => (
            <Text>
              <Text color={c.color}>■</Text> {c.name}{' '}
              <Text dimColor>
                {fmt(c.tokens)} ({((c.tokens / context.window) * 100).toFixed(1)}%)
              </Text>
            </Text>
          ))}
        <Text> </Text>
        <Text bold>Rate limits</Text>
        {rateLimits.length === 0 && <Text dimColor>No reading yet.</Text>}
        {rateLimits.map(r => (
          <Text>
            {(LABELS[r.kind] ?? r.kind).padEnd(7)}
            <Text color={level(r.percentUsed)}>{bar(r.percentUsed, 16)}</Text>{' '}
            {Math.round(r.percentUsed)}%
            <Text dimColor> ⟳ {untilReset(r.resetsAt, now)}</Text>
          </Text>
        ))}
        <Text> </Text>
        <Text bold>Session</Text>
        <Text>
          {cost ? `$${cost.usd.toFixed(2)}` : '—'}
          <Text dimColor>  {elapsed >= 60 ? `${Math.floor(elapsed / 60)}h${String(elapsed % 60).padStart(2, '0')}m` : `${elapsed}m`}</Text>
        </Text>
      </Box>
    )
  })
}
