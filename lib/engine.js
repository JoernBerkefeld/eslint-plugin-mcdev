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
import { getVersionMismatch, isMismatchReportedHere } from './version.js';
import {
    AttributeRecorder,
    createLocator,
    createTimeLimit,
    findCause,
    locateWholeText,
} from './locate.js';

const require = createRequire(import.meta.url);
const RULES_FILENAME = '.mcdev-validations.js';
/** Time per file to look for the attributes to mark: short enough to not be felt in an editor. */
const CAUSE_SEARCH_MS = 200;

/**
 * @typedef {object} LintMessage
 * @property {string|null} ruleId identifier ("mcdev/<ruleName>"), null for a version mismatch
 * @property {1|2} severity ESLint severity (1 = warning, 2 = error)
 * @property {string} message failedMsg from the validation rule
 * @property {number} line line of the attribute that caused the message, or of the item's key field when it is unknown, or of the whole file when there is no key
 * @property {number} column column of that attribute
 * @property {number} [endLine] line in which the marked part ends
 * @property {number} [endColumn] column after the marked part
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
 * Stands in for every log method while the cause of a message is searched.
 *
 * @returns {void}
 */
function ignore() {}

/**
 * Runs a callback without any console output.
 *
 * @template T
 * @param {() => T} callback code that may log
 * @returns {T} result of the callback
 */
function withoutLog(callback) {
    /* eslint-disable no-console -- console is swapped on purpose and restored in finally */
    const methods = ['debug', 'error', 'info', 'log', 'warn'];
    const originals = methods.map((method) => console[method]);
    const originalLogger = Util.logger;
    for (const method of methods) {
        console[method] = ignore;
    }
    Util.logger = new Proxy({}, { get: () => ignore });
    try {
        return callback();
    } finally {
        for (const [index, method] of methods.entries()) {
            console[method] = originals[index];
        }
        Util.logger = originalLogger;
    }
    /* eslint-enable no-console */
}

/**
 * Finds the attributes that made rules fail. The rules are built a second time for it, with a copy
 * of the item that records what they read. Call it after all rules ran, because rules can share data.
 *
 * @param {{ruleName: string, message: string}[]} failures failed rules
 * @param {string} text raw JSON text of the metadata file
 * @param {object[]|null} codeArray extracted code snippets
 * @param {(item: object, codeArray: object[]|null) => object} buildRules returns all rules for an item
 * @returns {(import('./locate.js').AttributePath|undefined)[]} path of the cause per failure, undefined if it is not in this file
 */
function findCauses(failures, text, codeArray, buildRules) {
    const recorder = new AttributeRecorder();
    const runLimited = createTimeLimit(CAUSE_SEARCH_MS);
    return withoutLog(() => {
        let rules;
        try {
            const observedItem = recorder.observe(JSON.parse(text), ['item']);
            const observedCode = recorder.observe(structuredClone(codeArray), ['code']);
            rules = runLimited(() => buildRules(observedItem, observedCode));
        } catch {
            return [];
        }
        const earlierReads = recorder.reads.values().toArray();
        return failures.map(({ ruleName, message }) => {
            try {
                const cause = findCause(
                    () => runLimited(() => rules[ruleName].passed()),
                    recorder,
                    earlierReads,
                    message,
                );
                // code is in another file, so there is nothing to mark in this one
                return cause?.[0] === 'item' ? cause.slice(1) : undefined;
            } catch {
                // rules can do things that only work with the real item
            }
        });
    });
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
    const rc = findMcdevrc(filename);
    const versionMismatch = getVersionMismatch(rc);
    if (versionMismatch) {
        // another mcdev version can know other types and rules, so nothing else is checked
        return isMismatchReportedHere(rc.dir, filename)
            ? [
                  {
                      // no rule ID, so that "eslint --suppress-all" cannot hide it
                      ruleId: null,
                      severity: 2,
                      message: versionMismatch,
                      line: 1,
                      column: 1,
                  },
              ]
            : [];
    }
    const definition = MetadataTypeDefinitions[info.type];
    if (!definition) {
        return [];
    }

    /** @type {LintMessage[]} */
    const messages = [];
    let position = locateWholeText(text);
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
    /** @type {ReturnType<typeof createLocator>|undefined} */
    let locate;
    try {
        locate = createLocator(text);
    } catch {
        // extremely long texts or deeply nested lists: messages mark the whole file
    }
    // the key field, unless the attribute that caused a message is found
    position = locate?.([definition.keyField]) ?? position;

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

        /** @type {{ruleName: string, message: string, target: LintMessage}[]} */
        const failures = [];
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
            if (passed === false || passed === null) {
                const message = String(rule.failedMsg);
                if (passed === null) {
                    report(ruleName, 1, 'Item would be filtered out during deploy: ' + message);
                } else {
                    // "fix" is treated as "error" because this plugin does not run mcdev's autofix.
                    const isError = severityString === 'error' || severityString === 'fix';
                    report(ruleName, isError ? 2 : 1, message);
                }
                failures.push({ ruleName, message, target: messages.at(-1) });
            }
        }

        if (failures.length > 0) {
            const causes = findCauses(failures, text, codeArray, (observedItem, observedCode) => ({
                ...getDefaultRules(definition, observedItem, observedCode, Util),
                ...customFile.validation?.(
                    definition,
                    observedItem,
                    info.targetDir,
                    observedCode,
                    Util,
                ),
            }));
            for (const [index, cause] of causes.entries()) {
                Object.assign(failures[index].target, cause && locate?.(cause));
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
