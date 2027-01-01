import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mcdevValidation from 'mcdev/util/validations';
import MetadataTypeDefinitions from 'mcdev/MetadataTypeDefinitions';
import { Util } from 'mcdev/util/util';
import { runValidation, clearCustomFunctionCache } from '../lib/engine.js';
import { parseMetaPath, collectCodeExtractItems } from '../lib/paths.js';
import { findMcdevrc, getConfiguredRuleNames, clearRcCache } from '../lib/mcdevrc.js';
import { getDefaultRules } from '../lib/default-rules.js';
import plugin from '../lib/index.js';
import { mcdevProcessor } from '../lib/processor.js';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const DEV = path.join(FIXTURES, 'project', 'retrieve', 'R1', 'DEV');

/**
 * Lints the single data extension of one of the broken fixture projects.
 *
 * @param {string} project fixture folder name
 * @returns {object[]} ESLint messages
 */
function lintBroken(project) {
    clearRcCache();
    clearCustomFunctionCache();
    const file = path.join(
        FIXTURES,
        project,
        'retrieve',
        'R1',
        'DEV',
        'dataExtension',
        'Some_DEV.dataExtension-meta.json',
    );
    return runValidation(file, fs.readFileSync(file, 'utf8'));
}

/**
 * Lints a file of the main fixture project with the deploy settings.
 *
 * @param {...string} parts path below retrieve/R1/DEV
 * @returns {object[]} ESLint messages
 */
function lintProject(...parts) {
    clearRcCache();
    clearCustomFunctionCache();
    const file = path.join(DEV, ...parts);
    return runValidation(file, fs.readFileSync(file, 'utf8'), { method: 'deploy' });
}

test('multi-file asset: code in the key folder and in blocks/ reaches the rules', () => {
    const file = path.join(DEV, 'asset', 'email', 'Mail_DEV', 'Mail_DEV.asset-email-meta.json');
    const code = collectCodeExtractItems(file, parseMetaPath(file));
    assert.deepEqual(
        code
            .map((c) => [c.subFolder?.join('/') ?? null, c.fileName, c.fileExt])
            .toSorted((a, b) => a[1].localeCompare(b[1])),
        [
            [null, 'views.html.content', 'html'],
            ['blocks', 'views.html.slots.[main-block1]', 'html'],
            [null, 'views.preheader.content', 'amp'],
        ],
    );
    const messages = lintProject('asset', 'email', 'Mail_DEV', 'Mail_DEV.asset-email-meta.json');
    assert.deepEqual(
        messages.map((m) => m.ruleId),
        ['mcdev/onlyCBbyKey'],
    );
});

test('single-file asset only reads its own code, even when its key matches a folder name', () => {
    const file = path.join(DEV, 'asset', 'block', 'block.asset-block-meta.json');
    const code = collectCodeExtractItems(file, parseMetaPath(file));
    assert.deepEqual(
        code.map((c) => c.fileName),
        ['block'],
    );
});

test('asset key with a leading space still finds its trimmed key folder', () => {
    const file = path.join(DEV, 'asset', 'email', 'Space_DEV', ' Space_DEV.asset-email-meta.json');
    const code = collectCodeExtractItems(file, parseMetaPath(file));
    assert.deepEqual(
        code.map((c) => c.fileName),
        ['views.html.content'],
    );
});

test('non-asset key with a leading space keeps its untrimmed code file name', () => {
    const file = path.join(DEV, 'query', ' Space_DEV.query-meta.json');
    const code = collectCodeExtractItems(file, parseMetaPath(file));
    assert.deepEqual(
        code.map((c) => [c.fileName, c.fileExt]),
        [[' Space_DEV', 'sql']],
    );
});

test('a subtype or key folder named like the type does not shift bu and cred', () => {
    for (const parts of [
        ['asset', 'asset', 'Foo.asset-asset-meta.json'],
        ['asset', 'block', 'asset', 'asset.asset-block-meta.json'],
    ]) {
        const info = parseMetaPath(path.join(DEV, ...parts));
        assert.equal(info.bu, 'DEV');
        assert.equal(info.cred, 'R1');
        assert.equal(info.targetDir, DEV);
    }
    const renamed = parseMetaPath(path.join('x', 'src', 'R1', 'DEV', 'query', 'Q.query-meta.json'));
    assert.equal(renamed.bu, 'DEV');
});

test('non-asset types get their code file (query .sql)', () => {
    const file = path.join(DEV, 'query', 'Q_DEV.query-meta.json');
    const code = collectCodeExtractItems(file, parseMetaPath(file));
    assert.equal(code.length, 1);
    assert.equal(code[0].fileExt, 'sql');
    const messages = lintProject('query', 'Q_DEV.query-meta.json');
    assert.deepEqual(
        messages.map((m) => m.ruleId),
        ['mcdev/noSelectStar'],
    );
});

test('types without code files get null, binary assets an empty array', () => {
    const journey = path.join(DEV, 'journey', 'Welcome_DEV.journey-meta.json');
    assert.equal(collectCodeExtractItems(journey, parseMetaPath(journey)), null);
    const image = path.join(DEV, 'asset', 'image', 'Pic_DEV.asset-image-meta.json');
    assert.deepEqual(
        collectCodeExtractItems(
            image,
            parseMetaPath(image),
            MetadataTypeDefinitions.asset.binarySubtypes,
        ),
        [],
    );
});

for (const [project, pattern] of [
    ['broken-syntax', /Could not load \.mcdev-validations\.js/],
    ['broken-import', /Could not load \.mcdev-validations\.js.*does-not-exist/s],
    ['no-export', /does not export a function named "validation"/],
    [
        'throwing-validation',
        /validation\(\) in \.mcdev-validations\.js failed.*no entry for this BU/,
    ],
    ['async-validation', /returned a Promise/],
]) {
    test(`unusable rules file fails the lint run (${project})`, () => {
        const messages = lintBroken(project);
        const failure = messages.find((m) => m.ruleId === 'mcdev/rules-file-error');
        assert.ok(failure, 'rules-file-error expected');
        assert.equal(failure.severity, 2);
        assert.match(failure.message, pattern);
    });
}

test('async passed() is an error, console.log goes to stderr, ANSI codes are stripped', () => {
    const log = mock.method(console, 'log', () => {});
    const error = mock.method(console, 'error', () => {});
    try {
        const messages = lintBroken('async-rule');
        assert.deepEqual(
            messages.map((m) => [m.ruleId, m.severity]),
            [
                ['mcdev/myRule', 2],
                ['mcdev/grayRule', 2],
            ],
        );
        assert.match(messages[0].message, /returned a Promise/);
        assert.equal(messages[1].message, 'gray text');
        assert.equal(log.mock.callCount(), 0);
        assert.deepEqual(error.mock.calls[0].arguments, ['noise on stdout']);
    } finally {
        log.mock.restore();
        error.mock.restore();
    }
});

test('invalid .mcdevrc.json is an error instead of a silent pass', () => {
    const messages = lintBroken('bad-rc');
    assert.equal(messages.length, 1);
    assert.equal(messages[0].ruleId, 'mcdev/config-error');
    assert.equal(messages[0].severity, 2);
});

test('messages mark the key field when the problem is in a code file', () => {
    const [message] = lintProject('query', 'Q_DEV.query-meta.json');
    assert.deepEqual([message.line, message.column], [2, 5]);
    assert.equal(message.endLine, 2);
    assert.ok(message.endColumn > 6);
});

test('custom rules without a setting are named once on stderr', () => {
    const error = mock.method(console, 'error', () => {});
    try {
        lintProject('journey', 'Welcome_DEV.journey-meta.json');
        const file = path.join(DEV, 'query', 'Q_DEV.query-meta.json');
        runValidation(file, fs.readFileSync(file, 'utf8'), { method: 'deploy' });
        const notices = error.mock.calls.map((call) => call.arguments[0]);
        assert.equal(notices.length, 1);
        assert.match(notices[0], /"notConfiguredAnywhere".*options\.validation\.deploy/);
    } finally {
        error.mock.restore();
    }
});

test('getConfiguredRuleNames includes rules that are only set in an override', () => {
    const names = getConfiguredRuleNames(
        {
            options: {
                validation: {
                    deploy: {
                        a: 'error',
                        overrides: [{ type: ['journey'], options: { b: 'warn' } }],
                    },
                },
            },
        },
        'deploy',
    );
    assert.deepEqual([...names], ['a', 'b']);
});

test('.mcdevrc.json edits are picked up without clearing the cache', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eslint-plugin-mcdev-rc-'));
    const rcFile = path.join(root, '.mcdevrc.json');
    try {
        fs.writeFileSync(rcFile, '{"options":{"validation":{"deploy":{"noGuidKeys":"warn"}}}}');
        assert.equal(findMcdevrc(root).config.options.validation.deploy.noGuidKeys, 'warn');
        fs.writeFileSync(rcFile, '{"options":{"validation":{"deploy":{"noGuidKeys":"error"}}}}');
        fs.utimesSync(rcFile, new Date(), new Date(Date.now() + 5000));
        assert.equal(findMcdevrc(root).config.options.validation.deploy.noGuidKeys, 'error');
    } finally {
        fs.unlinkSync(rcFile);
        fs.rmdirSync(root);
    }
});

test('plugin and processor report the version from package.json', () => {
    const { version } = JSON.parse(
        fs.readFileSync(path.join(FIXTURES, '..', '..', 'package.json'), 'utf8'),
    );
    assert.equal(plugin.meta.version, version);
    assert.equal(mcdevProcessor.meta.version, version);
});

test('built-in rules match the installed mcdev (drift guard)', async () => {
    const guid = '0a1b2c3d-4e5f-6a7b-8c9d-0e1f2a3b4c5d';
    const scriptTag = [{ content: '<script runat="server" language="ampscript">' }];
    const samples = [
        ['dataExtension', { CustomerKey: guid, r__folder_Path: 'Data Extensions' }, null],
        ['dataExtension', { CustomerKey: 'x', r__folder_Path: 'Synchronized Data Extensions' }],
        ['dataExtension', { CustomerKey: 'x', r__folder_Path: 'Data Extensions/Sub' }, null],
        ['automation', { key: guid, r__folder_Path: 'my automations' }, null],
        ['asset', { customerKey: 'x', r__folder_Path: 'CB', assetType: { name: 'webpage' } }, []],
        ['asset', { customerKey: 'x', r__folder_Path: 'CB' }, scriptTag],
        ['query', { key: 'x' }, scriptTag],
        ['mobilePushApp', { id: guid }, null],
    ];
    const emptyRoot = path.join(FIXTURES, 'empty');
    for (const [type, item, code = null] of samples) {
        const definition = MetadataTypeDefinitions[type];
        const expected = await mcdevValidation(
            definition,
            item,
            'retrieve/R1/DEV',
            code,
            emptyRoot,
        );
        const actual = getDefaultRules(definition, item, code, Util);
        assert.deepEqual(Object.keys(actual), Object.keys(expected));
        for (const [ruleName, expectedRule] of Object.entries(expected)) {
            const label = `${ruleName} on ${type} ${JSON.stringify(item)}`;
            assert.equal(actual[ruleName].failedMsg, expectedRule.failedMsg, label);
            assert.equal(actual[ruleName].passed(), expectedRule.passed(), label);
        }
    }
});
