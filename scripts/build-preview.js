'use strict';
// Bundles the interface into one standalone HTML file for previewing in a browser,
// before anything is released. In a browser, Planner saves to localStorage.
// Usage: node scripts/build-preview.js [outFile]
const fs = require('fs');
const path = require('path');

const dir = path.join(__dirname, '..', 'src', 'renderer');
const out = process.argv[2] || path.join(__dirname, '..', 'dist', 'Planner-preview.html');
let html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(dir, 'styles.css'), 'utf8');
const js = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
html = html
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, '')
  .replace('<title>Planner</title>', '<title>Planner preview</title>\n<meta name="claude:search" content="A preview of the Planner to-do app. Add lists as side-by-side panels, add tasks, tick them off, and drag tasks between lists. Minimal rounded interface with a sidebar and dark mode.">')
  .replace('<link rel="stylesheet" href="styles.css">', () => `<style>\n${css}</style>`)
  .replace('<script src="emoji.js"></script>', () => `<script>\n${fs.readFileSync(path.join(dir, 'emoji.js'), 'utf8')}</script>`)
  .replace('<script src="app.js"></script>', () => `<script>\n${js}</script>`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log('Preview written to', out);
