// Applied before first paint to avoid a theme flash.
try {
  const saved = JSON.parse(localStorage.getItem('theme'));
  document.documentElement.dataset.theme = saved || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
} catch { /* keep dark */ }
