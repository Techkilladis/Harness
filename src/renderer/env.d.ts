import type { HarnessApi } from '../shared/protocol'

declare global {
  interface Window {
    harness: HarnessApi
  }
}
