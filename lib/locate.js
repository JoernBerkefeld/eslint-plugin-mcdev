'use strict';
import vm from 'node:vm';

/**
 * Finds the attribute of a metadata file that made a validation rule fail.
 *
 * Rules only say "passed" or "failed". So a failed rule is run again with an item that records
 * which attributes are read and that can hide some of them from the rule.
 */

/**
 * @typedef {object} Position
 * @property {number} line 1-based
 * @property {number} column 1-based
 * @property {number} [endLine] 1-based
 * @property {number} [endColumn] 1-based, exclusive
 */

/** @typedef {string[]} AttributePath for example ["activities", "0", "type"] */

/** Words that can appear in any message, for example "key" or "Name". */
const PLAIN_WORD = /^[A-Z]?[a-z]*$/;

/**
 * Runs code that may never end: a rule that looks for an attribute can loop forever once that
 * attribute is hidden.
 *
 * @param {number} limit milliseconds for all calls together
 * @returns {<T>(callback: () => T) => T} runs a callback, throws when the time is used up
 */
export function createTimeLimit(limit) {
    const context = vm.createContext({});
    const script = new vm.Script('callback()');
    const deadline = performance.now() + limit;
    return (callback) => {
        const timeout = Math.floor(deadline - performance.now());
        if (timeout < 1) {
            throw new Error('time limit reached');
        }
        context.callback = callback;
        return script.runInContext(context, { timeout });
    };
}

/**
 * @param {string} text linted text
 * @param {number} start offset of the first character to mark
 * @param {number} end offset after the last one
 * @returns {Position} the same as lines and columns
 */
function toPosition(text, start, end) {
    const before = text.slice(0, start).split('\n');
    const upToEnd = text.slice(0, end).split('\n');
    return {
        line: before.length,
        column: before.at(-1).length + 1,
        endLine: upToEnd.length,
        endColumn: upToEnd.at(-1).length + 1,
    };
}

/**
 * @param {string} text linted text
 * @returns {Position} the whole text without the white space around it
 */
export function locateWholeText(text) {
    return toPosition(text, text.length - text.trimStart().length, text.trimEnd().length);
}

/**
 * Maps every attribute of a JSON text to its place. A simple value is marked together with its
 * attribute name, an object or array only by its name.
 *
 * @param {string} text valid JSON
 * @returns {(path: AttributePath) => Position|undefined} place of an attribute or of its closest existing parent, undefined when there is none
 */
export function createLocator(text) {
    const tokens = text.matchAll(/"(?:[^"\\]|\\.)*"|[[\]{}]|[^\s[\]{}:,"]+/g).toArray();
    /** @type {Map.<string, {start: number, end: number}>} */
    const ranges = new Map();
    let index = 0;
    /**
     * @param {AttributePath} path path of the value that starts at the current token
     * @param {RegExpExecArray} [nameToken] the attribute name in front of the value
     * @returns {{start: number, end: number}} what to mark for the value
     */
    const readValue = (path, nameToken) => {
        const token = tokens[index++];
        const first = nameToken ?? token;
        let range = { start: first.index, end: token.index + token[0].length };
        if (token[0] === '{' || token[0] === '[') {
            const isObject = token[0] === '{';
            let firstChild;
            for (let count = 0; tokens[index][0] !== (isObject ? '}' : ']'); count++) {
                const childName = isObject ? tokens[index++] : undefined;
                const key = childName ? JSON.parse(childName[0]) : String(count);
                const child = readValue([...path, key], childName);
                firstChild ??= child;
            }
            range.end = tokens[index++].index + 1;
            if (nameToken) {
                range = { start: first.index, end: first.index + first[0].length };
            } else if (firstChild) {
                // a list entry has no name of its own
                range = firstChild;
            }
        }
        ranges.set(JSON.stringify(path), range);
        return range;
    };
    readValue([]);
    ranges.delete('[]');

    return (path) => {
        for (let length = path.length; length > 0; length--) {
            const range = ranges.get(JSON.stringify(path.slice(0, length)));
            if (range) {
                return toPosition(text, range.start, range.end);
            }
        }
    };
}

/**
 * Remembers which attributes were read, in the order of their last read, and hides attributes.
 */
export class AttributeRecorder {
    /** @type {Map.<string, AttributePath>} */
    reads = new Map();
    /** @type {Set.<string>} */
    hidden = new Set();

    /**
     * @param {AttributePath} path attribute that is read
     * @returns {boolean} true if the attribute has to look as if it did not exist
     */
    #read(path) {
        const id = JSON.stringify(path);
        this.reads.delete(id);
        this.reads.set(id, path);
        return this.hidden.has(id);
    }

    /**
     * @template T
     * @param {T} value value to observe
     * @param {AttributePath} path its path
     * @returns {T} the same value, but recording
     */
    observe(value, path) {
        if (value === null || typeof value !== 'object') {
            return value;
        }
        return new Proxy(value, {
            get: (target, key, receiver) => {
                const isPresent = Reflect.has(target, key);
                if (key === 'toJSON' && !isPresent) {
                    // printing an object is one read of the object, not of everything in it
                    return () => target;
                }
                const isAttribute =
                    typeof key === 'string' &&
                    (Object.hasOwn(target, key) || !isPresent) &&
                    !(Array.isArray(target) && key === 'length');
                if (!isAttribute) {
                    return Reflect.get(target, key, receiver);
                }
                const attributePath = [...path, key];
                return this.#read(attributePath)
                    ? undefined
                    : this.observe(target[key], attributePath);
            },
            has: (target, key) =>
                typeof key === 'string' && this.#read([...path, key])
                    ? false
                    : Reflect.has(target, key),
        });
    }
}

/**
 * Removes objects and arrays that were only read to get to an attribute inside them.
 *
 * @param {Map.<string, AttributePath>} reads recorded reads
 * @returns {AttributePath[]} the attributes the rule looked at
 */
function getLeaves(reads) {
    const parents = new Set();
    for (const path of reads.values()) {
        for (let length = 1; length < path.length; length++) {
            parents.add(JSON.stringify(path.slice(0, length)));
        }
    }
    return [...reads].filter(([id]) => !parents.has(id)).map(([, path]) => path);
}

/**
 * Finds the attribute that made a rule fail:
 * 1. Attributes the message names are preferred.
 * 2. If the rule passes once an attribute is hidden, and it still looked at the last attribute, the
 * hidden one is the cause. If it did not get that far, the hidden one is only a precondition.
 * 3. Otherwise it is the attribute the rule read last, because rules stop at the first problem.
 *
 * @param {() => unknown} passed runs the rule that was built with observed values
 * @param {AttributeRecorder} recorder recorder of these values
 * @param {AttributePath[]} earlierReads attributes read while the rules were built
 * @param {string} message message of the failed rule
 * @returns {AttributePath|undefined} path of the attribute, undefined if the rule read none
 */
export function findCause(passed, recorder, earlierReads, message) {
    const run = () => {
        recorder.reads.clear();
        return passed();
    };
    recorder.hidden.clear();
    run();
    const leaves = getLeaves(recorder.reads);
    const words = new Set(message.match(/[\w-]+/g));
    const named = [...earlierReads, ...leaves].filter((path) => {
        const name = path.findLast((key) => !/^\d+$/.test(key));
        return name && !PLAIN_WORD.test(name) && words.has(name);
    });
    const candidates = named.length > 0 ? named : leaves;
    const last = candidates.at(-1);
    const lastId = JSON.stringify(last);

    /**
     * Hides the attributes, the last one first. Halving the list keeps this fast for big items.
     *
     * @param {AttributePath[]} paths attributes to hide
     * @returns {AttributePath|undefined} the attribute whose hiding made the rule pass
     */
    const hide = (paths) => {
        const ids = paths.map((path) => JSON.stringify(path));
        for (const id of ids) {
            recorder.hidden.add(id);
        }
        let hasPassed = false;
        let isComplete = false;
        try {
            hasPassed = run() === true;
            isComplete = recorder.reads.has(lastId);
        } catch {
            // the rule cannot cope with one of them missing
        }
        if (isComplete && !hasPassed) {
            return;
        }
        if (isComplete && paths.length === 1) {
            return paths[0];
        }
        for (const id of ids) {
            recorder.hidden.delete(id);
        }
        if (paths.length > 1) {
            const middle = Math.floor(paths.length / 2);
            return hide(paths.slice(middle)) ?? hide(paths.slice(0, middle));
        }
    };
    return (candidates.length > 0 && hide(candidates)) || last;
}
