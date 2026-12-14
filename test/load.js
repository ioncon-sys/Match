// Loads the Apps Script source files into one shared scope, like Apps Script does.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PURE = ['Util.js', 'Formulas.js', 'Layout.js', 'Match.js', 'Picker.js', 'Sources.js', 'Recipe.js'];

module.exports = function load(extra) {
  const ctx = vm.createContext(Object.assign({ console }, extra || {}));
  for (const f of PURE) {
    const p = path.join(__dirname, '..', 'src', f);
    if (fs.existsSync(p)) vm.runInContext(fs.readFileSync(p, 'utf8'), ctx, { filename: f });
  }
  return ctx;
};
