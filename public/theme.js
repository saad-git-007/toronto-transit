// Before first paint, so the page never flashes the other theme
(function () {
  var d = document.documentElement, t = 'auto';
  try { t = JSON.parse(localStorage.getItem('theme')) || 'auto'; } catch (e) {}
  d.dataset.theme = t === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t;
})();
