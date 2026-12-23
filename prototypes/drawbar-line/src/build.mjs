// Regenerates every mockup: node prototypes/drawbar-line/src/build.mjs
import { writeFileSync } from 'node:fs'
import { doc } from './lib.mjs'
import { SCREENS, LIVE } from './screens.mjs'
import { build } from './pages.mjs'
const root = new URL('../', import.meta.url)
for (const s of SCREENS) if (s.id) writeFileSync(new URL(`screens/${s.id}.html`, root), doc(s.t, s.h + (s.live ? LIVE : '')))
build(root, SCREENS)
console.log(SCREENS.filter((s) => s.id).length, 'screens written')
