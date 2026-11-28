'use strict';
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { stripVTControlCharacters } from 'node:util';
import MetadataTypeDefinitions from 'mcdev/MetadataTypeDefinitions';
import { Util } from 'mcdev/util/util';
import { parseMetaPath, collectCodeExtractItems } from './paths.js';
import { findMcdevrc, getValidationConfig, getConfiguredRuleNames } from './mcdevrc.js';
import { getDefaultRules } from './default-rules.js';

const require = createRequire(import.meta.url);
const RULES_FILENAME = '.mcdev-validations.js';

/**
 * @typedef {object} LintMessage
 * @property {string} ruleId identifier ("mcdev/<ruleName>")
 * @property {1|2} severity ESLint severity (1 = warning, 2 = error)
 * @property {string} message failedMsg from the validation rule
 * @property {number} line line of the item's key field (1 when it cannot be located)
 * @property {number} column column of the item's key field (1 when it cannot be located)
 */

/**
 * @typedef {(definition: object, item: object, targetDirectory: string, codeExtractItemArray: object[]|null, utility: object) => object} CustomValidationFn
 */

/**
 * @typedef {object} CustomRulesFile
 * @property {CustomValidationFn|null} validation the exported validation() function
 * @property {string} [error] why the file could not be used
 */

/** @type {Map.<string, CustomRulesFile>} cache of project-root -> loaded rules file */
const customFunctionCache = new Map();

/** @type {Set.<string>} "<projectRoot>|<ruleName>" of custom rules already reported as not configured */
const unconfiguredNoticeCache = new Set();

/**
 * Synchronously loads the project's .mcdev-validations.js custom `validation()` function.
 * ESLint processors are synchronous, so we rely on Node's synchronous `require()` of ESM
 * (Node >= 22.12). Results are cached per project root for the lifetime of the process;
 * Node cannot reload an ES module, so edits need a restart of the ESLint process.
 *
 * @param {string} projectRoot directory that contains .mcdev-validations.js
 * @returns {CustomRulesFile} the custom validation function, or the reason it is unusable
 */
function loadCustomFunction(projectRoot) {
    const root = path.resolve(projectRoot);
    if (customFunctionCache.has(root)) {
        return customFunctionCache.get(root);
    }
    const customFile = path.join(root, RULES_FILENAME);
    /** @type {CustomRulesFile} */
    const result = { validation: null };
    if (fs.existsSync(customFile)) {
        try {
            const imported = require(customFile);
            if (typeof imported.validation === 'function') {
                result.validation = imported.validation;
            } else {
                result.error = 'it does not export a function named "validation"';
            }
        } catch (ex) {
            result.error = ex?.message || String(ex);
        }
    }
    customFunctionCache.set(root, result);
    return result;
}

/**
 * Clears the cached custom validation functions (useful for tests).
 *
 * @returns {void}
 */
export function clearCustomFunctionCache() {
    customFunctionCache.clear();
    unconfiguredNoticeCache.clear();
}

/**
 * Checks for a Promise-like return value. mcdev awaits validation() and passed(), an ESLint
 * processor cannot, so async rules have to be reported instead of silently passing.
 *
 * @param {unknown} value value returned by validation() or passed()
 * @returns {boolean} true when the value is thenable
 */
function isThenable(value) {
    return typeof value?.then === 'function';
}

/**
 * Finds the position of the item's key field so messages point at it instead of at 1:1.
 * The least indented match wins, because nested objects can reuse the same field name.
 *
 * @param {string} text raw JSON text of the metadata file
 * @param {string} keyField name of the type's key field
 * @returns {{line: number, column: number}} 1-based position (1:1 when not found)
 */
function locateKeyField(text, keyField) {
    const needle = JSON.stringify(keyField);
    let best = null;
    let lineNumber = 0;
    for (const line of text.split('\n')) {
        lineNumber++;
        const trimmed = line.trimStart();
        const indent = line.length - trimmed.length;
        if (
            trimmed.startsWith(needle) &&
            trimmed.slice(needle.length).trimStart().startsWith(':') &&
            (!best || indent < best.column - 1)
        ) {
            best = { line: lineNumber, column: indent + 1 };
        }
    }
    return best ?? { line: 1, column: 1 };
}

/**
 * Runs a callback while console.log is routed to stderr. Rules that log would otherwise
 * corrupt machine-readable ESLint output (`-f json`, SARIF) on stdout.
 *
 * @param {() => void} callback code that may call console.log
 * @returns {void}
 */
function withLogOnStderr(callback) {
    /* eslint-disable no-console -- console.log is swapped on purpose and restored in finally */
    const originalLog = console.log;
    console.log = console.error;
    try {
        callback();
    } finally {
        console.log = originalLog;
    }
    /* eslint-enable no-console */
}

/**
 * Tells the user once about custom rules that exist but have no setting in the active
 * validation block: mcdev (and this plugin) treat "not set" as "off", so they never run.
 *
 * @param {string} projectRoot project root, part of the once-only key
 * @param {string[]} ruleNames names returned by the custom validation()
 * @param {Set.<string>} configuredNames rule names that have a setting
 * @param {string} method active validation method
 * @returns {void}
 */
function noticeUnconfiguredRules(projectRoot, ruleNames, configuredNames, method) {
    for (const ruleName of ruleNames) {
        const noticeKey = projectRoot + '|' + ruleName;
        if (configuredNames.has(ruleName) || unconfiguredNoticeCache.has(noticeKey)) {
            continue;
        }
        unconfiguredNoticeCache.add(noticeKey);
        // eslint-disable-next-line no-console -- stderr keeps formatter output on stdout clean
        console.error(
            `eslint-plugin-mcdev: rule "${ruleName}" from ${RULES_FILENAME} has no setting in .mcdevrc.json (options.validation.${method}) and is not run. Set it to "error", "warn" or "off".`,
        );
    }
}

/**
 * Runs mcdev's validation rules against a single metadata JSON file and maps the
 * result to ESLint messages. Reuses the project's .mcdev-validations.js plus mcdev's
 * built-in default rules, so behavior matches mcdev.
 *
 * @param {string} filename absolute or relative path to a *-meta.json file
 * @param {string} text raw JSON text of the metadata file
 * @param {object} [runtimeOptions] optional overrides
 * @param {'retrieve'|'buildDefinition'|'deploy'} [runtimeOptions.method] validation method (default: "eslint", falling back to "deploy")
 * @returns {LintMessage[]} ESLint messages (empty when all rules pass or no config applies)
 */
export function runValidation(filename, text, runtimeOptions = {}) {
    const info = parseMetaPath(filename);
    if (!info) {
        return [];
    }
    const definition = MetadataTypeDefinitions[info.type];
    if (!definition) {
        return [];
    }

    /** @type {LintMessage[]} */
    const messages = [];
    let position = { line: 1, column: 1 };
    /**
     * @param {string} ruleName part of the ruleId after "mcdev/"
     * @param {1|2} severity ESLint severity
     * @param {unknown} message text to show
     * @returns {void}
     */
    const report = (ruleName, severity, message) => {
        messages.push({
            ruleId: `mcdev/${ruleName}`,
            severity,
            message: stripVTControlCharacters(String(message)),
            ...position,
        });
    };

    let item;
    try {
        item = JSON.parse(text);
    } catch (ex) {
        report('parse-error', 2, 'Could not parse metadata JSON: ' + ex.message);
        return messages;
    }
    position = locateKeyField(text, definition.keyField);

    const rc = findMcdevrc(filename);
    if (!rc) {
        return [];
    }
    if (rc.error) {
        report('config-error', 2, 'Could not parse .mcdevrc.json: ' + rc.error);
        return messages;
    }
    const method = resolveMethod(rc.config, runtimeOptions.method);
    const validationConfig = getValidationConfig(rc.config, method, info.type);
    if (!validationConfig) {
        return [];
    }

    const codeArray = collectCodeExtractItems(
        filename,
        info,
        MetadataTypeDefinitions.asset?.binarySubtypes,
    );

    withLogOnStderr(() => {
        const customFile = loadCustomFunction(rc.dir);
        let customRules = {};
        if (customFile.error) {
            report(
                'rules-file-error',
                2,
                `Could not load ${RULES_FILENAME}, so its rules did not run: ${customFile.error}`,
            );
        } else if (customFile.validation) {
            try {
                const returned = customFile.validation(
                    definition,
                    item,
                    info.targetDir,
                    codeArray,
                    Util,
                );
                if (isThenable(returned)) {
                    throw new Error(
                        'it returned a Promise; this plugin runs synchronously and needs a plain object',
                    );
                }
                customRules = returned || {};
            } catch (ex) {
                report(
                    'rules-file-error',
                    2,
                    `validation() in ${RULES_FILENAME} failed, so its rules did not run: ${ex?.message || String(ex)}`,
                );
            }
            noticeUnconfiguredRules(
                rc.dir,
                Object.keys(customRules),
                getConfiguredRuleNames(rc.config, method),
                method,
            );
        }
        const validationRules = Object.assign(
            {},
            getDefaultRules(definition, item, codeArray, Util),
            customRules,
        );

        const skipValidation = definition.skipValidation || {};
        for (const [ruleName, rule] of Object.entries(validationRules)) {
            const severityString = validationConfig[ruleName];
            const isSkipped = Object.hasOwn(skipValidation, ruleName) && skipValidation[ruleName];
            if (!severityString || severityString === 'off' || isSkipped) {
                continue;
            }
            let passed;
            try {
                passed = rule.passed();
                if (isThenable(passed)) {
                    throw new Error(
                        'passed() returned a Promise; this plugin runs synchronously and needs true or false',
                    );
                }
            } catch (ex) {
                // a rule that cannot run has not passed: fail the lint run instead of hiding it
                report(
                    ruleName,
                    2,
                    `Validation rule "${ruleName}" threw an error: ${ex?.message || String(ex)}`,
                );
                continue;
            }
            if (passed === false) {
                // "fix" is treated as "error" because this plugin does not run mcdev's autofix.
                const isError = severityString === 'error' || severityString === 'fix';
                report(ruleName, isError ? 2 : 1, rule.failedMsg);
            } else if (passed === null) {
                report(ruleName, 1, 'Item would be filtered out during deploy: ' + rule.failedMsg);
            }
        }
    });
    return messages;
}

/**
 * Picks the validation method to read from .mcdevrc.json. An explicit method (e.g. from
 * tests) is used as-is. Otherwise the plugin prefers the dedicated `eslint` block and falls
 * back to `deploy` (the strictest built-in method).
 *
 * @param {object} rcConfig parsed .mcdevrc.json content
 * @param {string} [method] explicit validation method override
 * @returns {string} method name
 */
function resolveMethod(rcConfig, method) {
    return method ?? (rcConfig?.options?.validation?.eslint ? 'eslint' : 'deploy');
}
