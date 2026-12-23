import { stdioJsonRpc } from '../json-rpc/stdio'
import type { SpawnAcp } from './acp'

/** Runs the user's agy.exe as `agy acp`. ACP requires the `jsonrpc` field. */
export const stdioAgy = (agyPath: string): SpawnAcp =>
  stdioJsonRpc({ name: 'Antigravity', path: agyPath, args: ['acp'], stampVersion: true })
