import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Util } from 'mcdev/util/util';
import { runValidation } from '../lib/engine.js';
import { clearRcCache } from '../lib/mcdevrc.js';
import { getVersionMismatch, isMismatchReportedHere } from '../lib/version.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const installed = Util.packageJsonMcdev.version;
const runRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'eslint-plugin-mcdev-version-'));
const project = path.join(runRoot, 'project');
for (const key of ['A', 'B']) {
    const folder = path.join(project, 'retrieve', 'R1', 'DEV', 'dataExtension');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(
        path.join(folder, `${key}.dataExtension-meta.json`),
        JSON.stringify({ CustomerKey: '11111111-1111-1111-1111-111111111111', Name: key }),
    );
}
const pluginUrl = pathToFileURL(path.join(ROOT, 'lib', 'index.js')).href;
fs.writeFileSync(
    path.join(project, 'eslint.config.mjs'),
    `import mcdev from ${JSON.stringify(pluginUrl)};\nexport default mcdev.configs.recommended;\n`,
);

after(() => {
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmdirSync(runRoot);
});

/**
 * Writes .mcdevrc.json with the given version.
 *
 * @param {string} [version] version to list
 * @returns {void}
 */
function setVersion(version) {
    clearRcCache();
    fs.writeFileSync(
        path.join(project, '.mcdevrc.json'),
        JSON.stringify({ version, options: { validation: { deploy: { noGuidKeys: 'error' } } } }),
    );
}

/**
 * Lints one data extension of the project.
 *
 * @param {string} key name of the item
 * @returns {object[]} ESLint messages
 */
function lint(key) {
    const file = path.join(
        project,
        'retrieve',
        'R1',
        'DEV',
        'dataExtension',
        `${key}.dataExtension-meta.json`,
    );
    return runValidation(file, fs.readFileSync(file, 'utf8'));
}

test('an older installed mcdev names the install command', () => {
    const message = getVersionMismatch({ dir: project, config: { version: '10.3.10' } }, '10.3.9');
    assert.match(message, /mcdev 10\.3\.9 is installed .* \.mcdevrc\.json says 10\.3\.10\./);
    assert.match(message, /npm install --save-dev --save-exact mcdev@10\.3\.10/);
    assert.doesNotMatch(message, /mcdev upgrade/);
});

test('a newer installed mcdev names both ways out', () => {
    const message = getVersionMismatch({ dir: project, config: { version: '10.3.9' } }, '10.3.10');
    assert.match(message, /npm install --save-dev --save-exact mcdev@10\.3\.9/);
    assert.match(message, /npx mcdev upgrade/);
});

test('with parked findings it warns about pruning them', () => {
    const file = path.join(project, 'eslint-suppressions.json');
    fs.writeFileSync(file, '{}');
    const rc = { dir: project, config: { version: '10.3.2' } };
    assert.match(getVersionMismatch(rc, '10.3.1'), /Do not run "--prune-suppressions"/);
    fs.rmSync(file);
    assert.doesNotMatch(getVersionMismatch(rc, '10.3.1'), /prune/);
});

test('same version or no listed version is fine', () => {
    assert.equal(
        getVersionMismatch({ dir: project, config: { version: '10.3.2' } }, '10.3.2'),
        undefined,
    );
    assert.equal(getVersionMismatch({ dir: project, config: {} }, '10.3.2'), undefined);
    assert.equal(getVersionMismatch(null, '10.3.2'), undefined);
});

test('a mismatch is the only message, on every file outside the command line', () => {
    setVersion('0.0.1');
    for (const key of ['A', 'B']) {
        assert.deepEqual(
            lint(key).map((m) => [m.ruleId, m.severity]),
            [[null, 2]],
        );
    }
});

test('the check stops as soon as .mcdevrc.json matches', () => {
    setVersion(installed);
    assert.deepEqual(
        lint('A').map((m) => m.ruleId),
        ['mcdev/noGuidKeys'],
    );
});

test('in one run only the first file of a project shows the message', () => {
    assert.equal(isMismatchReportedHere('/p1', 'a', true), true);
    assert.equal(isMismatchReportedHere('/p1', 'b', true), false);
    assert.equal(isMismatchReportedHere('/p1', 'a', true), true);
    assert.equal(isMismatchReportedHere('/p2', 'b', true), true);
});

test('the ESLint command fails with exactly one error, which cannot be suppressed', () => {
    setVersion('0.0.1');
    const eslint = path.join(ROOT, 'node_modules', 'eslint', 'bin', 'eslint.js');
    for (const option of ['--no-cache', '--suppress-all']) {
        const run = spawnSync(process.execPath, [eslint, '.', '--format', 'json', option], {
            cwd: project,
            encoding: 'utf8',
        });
        assert.equal(run.status, 1, run.stderr);
        const messages = JSON.parse(run.stdout).flatMap((file) => file.messages);
        assert.equal(messages.length, 1);
        assert.match(messages[0].message, /\.mcdevrc\.json says 0\.0\.1/);
    }
});
