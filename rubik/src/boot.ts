/**
 * Entry selection: `?size=4` boots the 4x4 mode, everything else boots the
 * 3x3 mode. Both modes live side by side and share the same UI shell.
 */
const size = new URLSearchParams(location.search).get('size') === '4' ? '4' : '3';
document.body.dataset.size = size;

for (const link of document.querySelectorAll<HTMLAnchorElement>('.mode-switch a')) {
  if (link.dataset.mode === size) {
    link.classList.add('is-active');
    link.setAttribute('aria-current', 'page');
  }
}

if (size === '4') {
  void import('./main4.ts');
} else {
  void import('./main.ts');
}
