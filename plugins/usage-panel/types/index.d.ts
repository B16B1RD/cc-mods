export type Tick = { at: number }
export type Info = {
  model: string
  effort?: string
  project: string
  branch?: string
  isDirty: boolean
  ghUser?: string
  isThinking: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'usage-panel': { tick: Tick; info: Info | null }
  }
}
