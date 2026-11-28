'use strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * @typedef {object} CodeExtractItem
 * @property {string[]|null} subFolder null, or ['blocks'] for slot code of multi-file assets
 * @property {string} fileName base file name without extension
 * @property {string} fileExt file extension without leading dot (html, amp, ssjs, sql, ...)
 * @property {string} content raw file content
 */

/**
 * @typedef {object} MetaPathInfo
 * @property {string} type mcdev metadata type (folder right after the BU, e.g. "asset", "journey")
 * @property {string|null} subType optional asset sub type (e.g. "block", "other") parsed from the file name
 * @property {string} bu business unit folder name (last segment of targetDir)
 * @property {string} cred credential folder name (segment before the BU)
 * @property {string} targetDir absolute path up to and including the BU folder (retrieve/<cred>/<bu>)
 * @property {string} key metadata key (file name without the ".<type>[-<subType>]-meta.json" suffix)
 */

const META_SUFFIX = '-meta.json';

/**
 * Parses a mcdev "*-meta.json" file path into its mcdev coordinates.
 * Expected layout: <root>/{retrieve|deploy}/<cred>/<bu>/<type>/.../<key>.<type>[-<subType>]-meta.json
 *
 * @param {string} filename absolute or relative path to a *-meta.json file
 * @returns {MetaPathInfo|null} parsed info or null when the path does not match the mcdev layout
 */
export function parseMetaPath(filename) {
    const absolute = path.resolve(filename);
    const base = path.basename(absolute);
    if (!base.endsWith(META_SUFFIX)) {
        return null;
    }
    // strip the "-meta.json" suffix -> "<key>.<type>[-<subType>]"
    const withoutSuffix = base.slice(0, -META_SUFFIX.length);
    const lastDot = withoutSuffix.lastIndexOf('.');
    if (lastDot === -1) {
        return null;
    }
    const key = withoutSuffix.slice(0, lastDot);
    const typeToken = withoutSuffix.slice(lastDot + 1); // "<type>" or "<type>-<subType>"
    const dashIndex = typeToken.indexOf('-');
    const type = dashIndex === -1 ? typeToken : typeToken.slice(0, dashIndex);
    if (!key || !type) {
        return null;
    }
    const subtype = dashIndex === -1 ? null : typeToken.slice(dashIndex + 1);

    // walk the path to find the "<cred>/<bu>/<type>" anchor.
    const segments = absolute.split(path.sep);
    // mcdev's layout is {retrieve|deploy}/<cred>/<bu>/<type>/...; anchoring on it keeps subtype or
    // key folders that carry the type's name (e.g. asset/asset/) from being taken for the type folder
    const anchorIndex = Math.max(segments.lastIndexOf('retrieve'), segments.lastIndexOf('deploy'));
    // renamed retrieve/deploy directories: fall back to the closest ancestor named like the type
    const typeFolderIndex =
        anchorIndex !== -1 && segments[anchorIndex + 3] === type
            ? anchorIndex + 3
            : segments.lastIndexOf(type, segments.length - 2);
    if (typeFolderIndex < 2) {
        // need at least <cred>/<bu>/<type>
        return null;
    }
    const bu = segments[typeFolderIndex - 1];
    const cred = segments[typeFolderIndex - 2];
    const targetDirectory = segments.slice(0, typeFolderIndex).join(path.sep);

    return { type, subType: subtype, bu, cred, targetDir: targetDirectory, key };
}

/**
 * Collects the code files mcdev extracted for a metadata item into mcdev's codeExtractItemArr
 * shape, mirroring what mcdev hands to validation rules during retrieve.
 *
 * mcdev writes code as `<fileName>.<type>[-<subType>]-meta.<ext>`:
 * - next to the JSON with `fileName` = key (queries, scripts, single-file assets, ...), or
 * - for multi-file assets inside `asset/<subType>/<key>/`, with slot code in `blocks/`.
 *
 * @param {string} filename absolute or relative path to the *-meta.json file
 * @param {MetaPathInfo} info parsed metadata path info
 * @param {string[]} [binarySubtypes] asset subtypes whose companion file is binary, not code
 * @returns {CodeExtractItem[]|null} extracted code; assets always get an array, other types null when no code file exists
 */
export function collectCodeExtractItems(filename, info, binarySubtypes = []) {
    const isAsset = info.type === 'asset';
    if (isAsset && binarySubtypes.includes(info.subType)) {
        return [];
    }
    const absolute = path.resolve(filename);
    const directory = path.dirname(absolute);
    // ".<type>[-<subType>]-meta" - the part between fileName and extension
    const metaToken = path.basename(absolute).slice(info.key.length, -'.json'.length);
    /** @type {CodeExtractItem[]} */
    const result = [];

    // for assets, mcdev trims the key for the folder and the code file names, but not for the JSON file name
    const trimmedKey = info.key.trim();
    const isKeyFolder =
        isAsset &&
        path.basename(directory) === trimmedKey &&
        path.basename(path.dirname(directory)) === info.subType;
    if (isKeyFolder) {
        readCodeFiles(directory, metaToken, null, result);
        readCodeFiles(path.join(directory, 'blocks'), metaToken, ['blocks'], result);
    } else {
        readCodeFiles(directory, metaToken, null, result, isAsset ? trimmedKey : info.key);
    }

    return isAsset || result.length > 0 ? result : null;
}

/**
 * Reads the code files of one directory that carry the given meta token.
 *
 * @param {string} directory directory to scan (missing directories are skipped)
 * @param {string} metaToken ".<type>[-<subType>]-meta"
 * @param {string[]|null} subFolder value for CodeExtractItem.subFolder
 * @param {CodeExtractItem[]} result output array (mutated)
 * @param {string} [onlyFileName] when set, only files with this fileName are read
 * @returns {void}
 */
function readCodeFiles(directory, metaToken, subFolder, result, onlyFileName) {
    if (!fs.existsSync(directory)) {
        return;
    }
    const entries = fs.readdirSync(directory, { withFileTypes: true });
    for (const entry of entries) {
        const tokenIndex = entry.name.lastIndexOf(metaToken + '.');
        if (!entry.isFile() || tokenIndex === -1) {
            continue;
        }
        const fileName = entry.name.slice(0, tokenIndex);
        const fileExtension = entry.name.slice(tokenIndex + metaToken.length + 1);
        if (fileExtension === 'json' || (onlyFileName !== undefined && fileName !== onlyFileName)) {
            continue;
        }
        result.push({
            subFolder,
            fileName,
            fileExt: fileExtension,
            content: fs.readFileSync(path.join(directory, entry.name), 'utf8'),
        });
    }
}
