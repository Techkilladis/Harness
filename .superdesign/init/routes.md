# Views
No router. `src/renderer/App.tsx` switches views by state.

- Agent setup: `AgentSetup.tsx`
- Project launch and workspace: `App.tsx`
- Workspace: `Dock.tsx` + `Stage.tsx`
- Stage, Canvas mode: `Canvas.tsx`

## `src/renderer/main.tsx`

```tsx
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { App } from './App'
import { UpdateCard } from './components/UpdateCard'
import './styles.css'
import './theme-store'

// The update card's view loads this same page as #update.
const isUpdateCard = location.hash === '#update'
if (isUpdateCard) document.documentElement.classList.add('update-page')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isUpdateCard ? <UpdateCard /> : <App />}
  </StrictMode>,
)

```
