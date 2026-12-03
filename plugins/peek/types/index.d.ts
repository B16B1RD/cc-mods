declare module 'claude-code' {
  interface PluginState {
    peek: {
      paths: Shaped<string[]>
      selected: Shaped<string | null>
    }
  }
}
export type PeekPath = string
