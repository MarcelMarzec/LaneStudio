/**
 * Run in the reader's browser: the keys a page names, as their computer has them. The documents write a Mac's (`⌘K`), and
 * `Alt` and `Ctrl` for the keys held as you click.
 */
function keysHere() {
  const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
  const names = { '⌘': 'Ctrl+', '⌥': 'Alt+', '⇧': 'Shift+' };
  for (const code of document.querySelectorAll('.sl-markdown-content :not(pre) > code')) {
    const text = code.textContent;
    if (mac && (text === 'Alt' || text === 'Ctrl')) code.textContent = text === 'Alt' ? '⌥' : '⌘';
    else if (!mac && /^[⌘⌥⇧]+[^⌘⌥⇧]+$/.test(text)) code.textContent = text.replace(/[⌘⌥⇧]/g, key => names[key]);
  }
}

export const keysScript = `${keysHere};document.addEventListener('DOMContentLoaded', keysHere);`;
