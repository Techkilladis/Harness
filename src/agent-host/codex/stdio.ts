import { stdioJsonRpc } from '../json-rpc/stdio'
import type { SpawnCodex } from './protocol'

/** Runs the user's codex.exe as `codex app-server`. */
export const stdioCodex = (codexPath: string): SpawnCodex => stdioJsonRpc({ name: 'Codex', path: codexPath, args: ['app-server'] })
