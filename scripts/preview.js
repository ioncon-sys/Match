// Builds dist/preview.html: the phone page with a stand-in for the sheet and sample groceries,
// so it can be opened straight from disk (or shared as a picture of the real thing).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const logic = ['src/Util.js', 'src/Formulas.js', 'src/Layout.js', 'src/Match.js', 'src/Sources.js', 'src/WebApp.js'].map(read).join('\n');
const stub = '<script>\n(function () {\n' + logic + '\n' + read('web/preview-stub.js') + '\n})();\n</' + 'script>\n';
const flag = '<aside class="container preview-flag" aria-label="About this preview"><p class="band">A preview with sample groceries. Nothing you do here is saved.</p></aside>\n';
let page = read('web/page.html');
const mark = '<script>\n(function () {\n  \'use strict\';';
if (!page.includes(mark) || !page.includes('<main ')) throw new Error('web/page.html changed shape; update scripts/preview.js');
page = page.replace('</style>', '.preview-flag { margin-top: var(--space-md); }\n</style>')
  .replace('<main ', () => flag + '<main ').replace(mark, () => stub + mark); // functions, so "$" in the code is not read as a pattern
// The preview is also what gets shared as a link: it says what it is, and drops the tag only Apps Script needs.
const title = 'Price Match preview (sample groceries)';
const search = 'A preview of a phone-first grocery price-match page, filled with sample groceries. It has a shopping list, ' +
  'a form for adding a flyer deal to an item, and a till screen listing the ad prices to show a cashier. Tap an item, ' +
  'tick things off and try saving a deal; nothing is saved. Plain black on white with ruled rows and one teal accent. ' +
  'Also called a shopping list app, an ad match tracker or a price matching checklist.';
if (!/<title>[^<]*<\/title>\n/.test(page) || !page.includes('<base target="_top">\n')) throw new Error('web/page.html head changed; update scripts/preview.js');
page = page.replace(/<title>[^<]*<\/title>\n/, () => '<title>' + title + '</title>\n<meta name="claude:search" content="' + search + '">\n')
  .replace('<base target="_top">\n', '');
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'preview.html'), page);
console.log('dist/preview.html written');
