// Regenerates every mockup: node prototypes/drawbar/src/build.mjs
import { writeFileSync, existsSync } from 'node:fs'
import { doc } from './lib.mjs'
import { SCREENS } from './screens.mjs'
const root = new URL('../', import.meta.url)
for (const s of SCREENS) if (s.id) writeFileSync(new URL(`screens/${s.id}.html`, root), doc(s.t, s.h))
if (existsSync(new URL('src/pages.mjs', root))) await (await import('./pages.mjs')).build(root, SCREENS)
console.log(SCREENS.filter((s) => s.id).length, 'screens written')
