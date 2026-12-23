// Scale the live previews to their cards and keep them on the page's theme.
const shots = document.querySelectorAll('.shot')
const fit = new ResizeObserver((es) => es.forEach((e) => e.target.style.setProperty('--k', e.contentRect.width / 1440)))
shots.forEach((s) => fit.observe(s))
const paint = (dark) => shots.forEach((s) => { const f = s.firstElementChild, u = s.getAttribute('href') + '?theme=' + (dark ? 'dark' : 'light'); if (f.getAttribute('src') !== u) f.src = u })
paint(document.documentElement.classList.contains('dark'))
addEventListener('themechange', (e) => paint(e.detail))
