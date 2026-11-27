import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = name => readFile(new URL('../' + name, import.meta.url), 'utf8');
const [script, packageText, changelog, readme] = await Promise.all([
  read('hitokoto-universal.user.js'), read('package.json'), read('CHANGELOG.md'), read('README.md'),
]);
const pkg = JSON.parse(packageText);
const scriptVersion = script.match(/^\/\/ @version\s+(\S+)/m)?.[1];
const releaseVersion = changelog.match(/^## (\d+\.\d+\.\d+)\b/m)?.[1];
assert.equal(scriptVersion, pkg.version, 'Userscript and package versions must match.');
assert.equal(releaseVersion, pkg.version, 'The first changelog release must match the package version.');
assert.ok(readme.includes(`**v${pkg.version}**`), 'README must identify the current version.');
assert.equal(pkg.license, 'MIT');
assert.match(script, /^\/\/ @license\s+MIT\b/m);
console.log(`Release metadata consistent: v${pkg.version} (MIT)`);
