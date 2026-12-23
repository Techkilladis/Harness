// Theme: ?theme=dark|light wins, then the last choice, then Windows. Click the sun/moon button or press T.
(function () {
  var q = new URLSearchParams(location.search).get('theme'), k = 'drawbar-line-theme', saved
  try { saved = localStorage.getItem(k) } catch (e) {}
  var dark = q ? q === 'dark' : saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
  function set(d) { dark = d; document.documentElement.classList.toggle('dark', d) }
  set(dark)
  function flip() { set(!dark); try { localStorage.setItem(k, dark ? 'dark' : 'light') } catch (e) {} ; dispatchEvent(new CustomEvent('themechange', { detail: dark })) }
  addEventListener('click', function (e) { if (e.target.closest('[data-theme]')) flip() })
  addEventListener('keydown', function (e) { if (e.key.toLowerCase() === 't' && !e.ctrlKey && !e.metaKey && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) flip() })
  // Keep a forced theme while clicking from screen to screen.
  if (q) addEventListener('click', function (e) { var a = e.target.closest('a[href$=".html"]'); if (a) { e.preventDefault(); location.href = a.getAttribute('href') + '?theme=' + (dark ? 'dark' : 'light') } })
})()
