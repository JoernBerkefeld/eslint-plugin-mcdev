import { describe, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Linter } from 'eslint';
import plugin from '../lib/index.js';
import { runValidation, clearCustomFunctionCache } from '../lib/engine.js';
import { AttributeRecorder, createLocator, findCause } from '../lib/locate.js';
import { clearRcCache } from '../lib/mcdevrc.js';

const DEV = fileURLToPath(new URL('fixtures/locate/retrieve/R1/DEV', import.meta.url));

/**
 * Cuts the marked part out of a text.
 *
 * @param {string} text linted text
 * @param {object} position position of a message
 * @param {number} position.line first line
 * @param {number} position.column first column
 * @param {number} position.endLine last line
 * @param {number} position.endColumn column after the last one
 * @returns {string} marked text
 */
function getMarked(text, { line, column, endLine, endColumn }) {
    const lines = text.split('\n').slice(line - 1, endLine);
    lines[lines.length - 1] = lines.at(-1).slice(0, endColumn - 1);
    lines[0] = lines[0].slice(column - 1);
    const marked = lines.join('\n');
    return marked === text.trim() ? 'whole JSON' : marked;
}

/**
 * Lints a fixture through ESLint.
 *
 * @param {...string} parts path below retrieve/R1/DEV
 * @returns {Object.<string, string>} marked text per rule
 */
function lint(...parts) {
    clearRcCache();
    clearCustomFunctionCache();
    const filename = path.join(DEV, ...parts);
    const text = fs.readFileSync(filename, 'utf8').replaceAll('\r\n', '\n');
    const config = [
        { files: ['**/*-meta.json'], plugins: { mcdev: plugin }, processor: 'mcdev/mcdev' },
    ];
    const messages = new Linter().verify(text, config, { filename });
    return Object.fromEntries(messages.map((m) => [m.ruleId.slice(6), getMarked(text, m)]));
}

/**
 * Finds the cause for a rule that is written for one item.
 *
 * @param {object} item metadata
 * @param {(item: object) => () => unknown} build returns passed()
 * @param {string} [message] message of the rule
 * @returns {string|undefined} path of the cause
 */
function find(item, build, message = 'Not allowed') {
    const recorder = new AttributeRecorder();
    const passed = build(recorder.observe(item, []));
    const earlierReads = recorder.reads.values().toArray();
    return findCause(passed, recorder, earlierReads, message)?.join('.');
}

describe('messages mark the attribute that caused them', () => {
    test('journey: own attribute, filtered item, nested attribute, copied item', () => {
        const log = mock.method(console, 'error', () => {});
        try {
            assert.deepEqual(lint('journey', 'Welcome.journey-meta.json'), {
                entryMode: '"entryMode": "NotSet"',
                skippedEntryMode: '"entryMode": "NotSet"',
                noMultipart: '"isMultipart": true',
                // structuredClone() cannot copy the recording item: key field as fallback
                cloned: '"key": "Welcome"',
                // hiding "last" makes this rule loop forever: stopped, last attribute as fallback
                walksActivities: '"last": true',
            });
            // the search for the cause does not repeat what the rule logs
            assert.equal(log.mock.callCount(), 1);
        } finally {
            log.mock.restore();
        }
    });

    test('data extension: one of several values, field in a list, missing attribute', () => {
        assert.deepEqual(lint('dataExtension', 'Gold.dataExtension-meta.json'), {
            noTestItems: '"Name": "Gold_test"',
            noPrimaryKeys: '"IsPrimaryKey": true',
            retention: '"CustomerKey": "Gold"',
        });
    });

    test('a problem in a code file marks the key field; later rules are not affected', () => {
        assert.deepEqual(lint('asset', 'block', 'Footer.asset-block-meta.json'), {
            onlyCode: '"customerKey": "Footer"',
            stripsComments: '"customerKey": "Footer"',
        });
    });
});

const noOffenders = (item) => () => item.Fields.filter((f) => f.ok === false).length === 0;
const printed = (item) => () => !JSON.stringify(item.entry).includes('bad');
const noOld = (item) => () => !('old' in item);
const hasPassed = () => false;
const readsNothing = () => hasPassed;

test('a file that is too deeply nested to search is still linted', () => {
    clearRcCache();
    clearCustomFunctionCache();
    const depth = 7000;
    const text = `{"CustomerKey":"a_test","x":${'['.repeat(depth)}${']'.repeat(depth)}}`;
    const file = path.join(DEV, 'dataExtension', 'Gold.dataExtension-meta.json');
    const messages = runValidation(file, text);
    assert.ok(messages.some((m) => m.ruleId === 'mcdev/noTestItems' && m.line === 1));
});

test('a file without a key or with broken JSON is marked as a whole', () => {
    clearRcCache();
    clearCustomFunctionCache();
    const text = '{\n    "Name": "Gold"\n}\n';
    const file = path.join(DEV, 'dataExtension', 'Gold.dataExtension-meta.json');
    const message = runValidation(file, text).find((m) => m.ruleId === 'mcdev/retention');
    assert.equal(getMarked(text, message), 'whole JSON');

    const broken = '\n{\n    "CustomerKey": "Gold",\n}\n';
    const [parseError] = runValidation(file, broken);
    assert.equal(parseError.ruleId, 'mcdev/parse-error');
    assert.equal(getMarked(broken, parseError), 'whole JSON');
});

describe('findCause', () => {
    const journey = { definitionType: 'Multistep', entryMode: 'NotSet', name: 'entry' };

    test('prefers the attribute the message names', () => {
        const message = 'entryMode needs another value, see the name';
        for (const build of [
            (item) => () => {
                const { definitionType, entryMode } = item;
                return definitionType !== 'Multistep' || ['Once', 'Multi'].includes(entryMode);
            },
            (item) => () => !(item.entryMode === 'NotSet' && item.definitionType === 'Multistep'),
            (item) => () =>
                ['Once'].includes(item.entryMode) || item.definitionType !== 'Multistep',
            (item) => {
                const mode = item.entryMode;
                return () => item.definitionType !== 'Multistep' || mode === 'Once';
            },
        ]) {
            assert.equal(find(journey, build, message), 'entryMode');
        }
    });

    test('marks the first of several offenders', () => {
        const item = { Fields: [{ ok: true }, { ok: false }, { ok: false }, { ok: true }] };
        assert.equal(find(item, noOffenders), 'Fields.1.ok');
    });

    test('copes with printed items, "in" and rules that read nothing', () => {
        assert.equal(find({ entry: { a: 'bad', b: 1 } }, printed), 'entry');
        assert.equal(find({ old: 1 }, noOld), 'old');
        assert.equal(find({}, readsNothing), undefined);
    });
});

test('createLocator handles escapes, lists, empty values and missing attributes', () => {
    const text = String.raw`{
  "a\"b": "x: {\"y\"}",
  "list": [1, { "n": -1.5e3 }, [], {}],
  "empty": {}, "last": null
}`;
    const locate = createLocator(text);
    for (const [attributePath, marked] of [
        [['a"b'], String.raw`"a\"b": "x: {\"y\"}"`],
        [['list'], '"list"'],
        [['list', '0'], '1'],
        [['list', '1'], '"n": -1.5e3'],
        [['list', '1', 'missing'], '"n": -1.5e3'],
        [['list', '2'], '[]'],
        [['empty', 'missing'], '"empty"'],
        [['last'], '"last": null'],
    ]) {
        assert.equal(getMarked(text, locate(attributePath)), marked);
    }
    assert.equal(locate(['missing']), undefined);
});
