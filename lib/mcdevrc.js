'use strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * @typedef {Object.<string, string>} ValidationConfig map of ruleName -> severity ("off"|"warn"|"error"|"fix")
 */

const RC_FILENAME = '.mcdevrc.json';

/**
 * @typedef {object} McdevrcResult
 * @property {string} dir directory that contains .mcdevrc.json
 * @property {object} config parsed content ({} when the file is not valid JSON)
 * @property {string} [error] set when the file could not be parsed
 * @property {number} mtimeMs modification time the cached content belongs to
 */

/** @type {Map.<string, McdevrcResult|null>} cache keyed by start directory */
const rcCache = new Map();

/**
 * Walks up from a starting path to locate the nearest .mcdevrc.json. A cached result is
 * dropped when the file changed on disk, so editors pick up config edits without a restart.
 *
 * @param {string} startPath file or directory to start searching from
 * @returns {McdevrcResult|null} the parsed rc + its directory, or null when not found
 */
export function findMcdevrc(startPath) {
    let directory = path.resolve(startPath);
    if (fs.statSync(directory, { throwIfNoEntry: false })?.isFile()) {
        directory = path.dirname(directory);
    }
    const cached = rcCache.get(directory);
    if (cached === null) {
        return null;
    }
    if (cached) {
        const stat = fs.statSync(path.join(cached.dir, RC_FILENAME), { throwIfNoEntry: false });
        if (stat?.mtimeMs === cached.mtimeMs) {
            return cached;
        }
    }
    let current = directory;
    let hasReachedRoot = false;
    while (!hasReachedRoot) {
        const candidate = path.join(current, RC_FILENAME);
        const stat = fs.statSync(candidate, { throwIfNoEntry: false });
        if (stat) {
            /** @type {McdevrcResult} */
            const found = { dir: current, config: {}, mtimeMs: stat.mtimeMs };
            try {
                found.config = JSON.parse(fs.readFileSync(candidate, 'utf8'));
            } catch (ex) {
                found.error = ex.message;
            }
            rcCache.set(directory, found);
            return found;
        }
        const parent = path.dirname(current);
        hasReachedRoot = parent === current;
        current = parent;
    }
    rcCache.set(directory, null);
    return null;
}

/**
 * Clears the internal .mcdevrc.json cache (useful for tests).
 *
 * @returns {void}
 */
export function clearRcCache() {
    rcCache.clear();
}

/**
 * Resolves the effective per-rule validation config for a given method + type, mirroring
 * mcdev's MetadataType.validation() override-merge logic (see sfmc-devtools MetadataType.js).
 *
 * @param {object} rcConfig parsed .mcdevrc.json content
 * @param {'eslint'|'retrieve'|'buildDefinition'|'deploy'} method validation method to read
 * @param {string} type mcdev metadata type used to apply overrides
 * @returns {ValidationConfig|null} merged rule->severity map, or null when no config exists for the method
 */
export function getValidationConfig(rcConfig, method, type) {
    const methodConfig = rcConfig?.options?.validation?.[method];
    if (!methodConfig) {
        return null;
    }
    // deep clone so we can mutate safely
    const validationConfig = structuredClone(methodConfig);

    const overrides = Array.isArray(validationConfig.overrides)
        ? validationConfig.overrides
        : validationConfig.overrides
          ? [validationConfig.overrides]
          : [];
    if (validationConfig.overrides) {
        delete validationConfig.overrides;
        for (const override of overrides) {
            if (
                override?.type?.includes(type) &&
                override.options &&
                Object.keys(override.options).length
            ) {
                Object.assign(validationConfig, override.options);
            }
        }
    }
    return validationConfig;
}

/**
 * Lists every rule that has a setting anywhere in a method block (top level or any override).
 *
 * @param {object} rcConfig parsed .mcdevrc.json content
 * @param {string} method validation method to read
 * @returns {Set.<string>} rule names
 */
export function getConfiguredRuleNames(rcConfig, method) {
    const { overrides, ...topLevel } = rcConfig?.options?.validation?.[method] ?? {};
    const names = new Set(Object.keys(topLevel));
    for (const override of [overrides].flat()) {
        const overrideOptions = override?.options ?? {};
        for (const name of Object.keys(overrideOptions)) {
            names.add(name);
        }
    }
    return names;
}
