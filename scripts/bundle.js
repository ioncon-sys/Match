// Builds dist/Code.gs: every file in src/ in one file, ready to paste into Apps Script.
const fs = require('fs');
const path = require('path');
const src = path.join(__dirname, '..', 'src');
const order = ['Util.js', 'Formulas.js', 'Layout.js', 'Match.js', 'Picker.js', 'Sources.js', 'Recipe.js', 'Net.js', 'Sheet.js', 'Run.js', 'Menu.js', 'WebApp.js'];
const all = fs.readdirSync(src).filter(f => f.endsWith('.js'));
const missing = all.filter(f => !order.includes(f));
if (missing.length) throw new Error('Add to bundle order: ' + missing.join(', '));
const header = '/**\n * Grocery Price Match: Google Apps Script for the price-match sheet.\n' +
  ' * Built from src/ by scripts/bundle.js. Do not edit by hand: edit src/ and rebuild.\n */\n';
// The phone page (web/page.html) rides along as one long string, so there is still one file to paste.
const page = fs.readFileSync(path.join(__dirname, '..', 'web', 'page.html'), 'utf8');
if (/[\u2028\u2029]/.test(page)) throw new Error('web/page.html holds a line-separator character; remove it.');
const body = order.map(f => '\n// ===== ' + f + ' =====\n\n' + fs.readFileSync(path.join(src, f), 'utf8')).join('') +
  '\n// ===== web/page.html =====\n\nvar PAGE_HTML = ' + JSON.stringify(page) + ';\n';
fs.mkdirSync(path.join(__dirname, '..', 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'dist', 'Code.gs'), header + body);
fs.copyFileSync(path.join(__dirname, '..', 'appsscript.json'), path.join(__dirname, '..', 'dist', 'appsscript.json'));
console.log('dist/Code.gs written (' + (header + body).split('\n').length + ' lines)');
