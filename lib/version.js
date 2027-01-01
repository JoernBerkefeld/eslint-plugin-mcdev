'use strict';
import fs from 'node:fs';
import path from 'node:path';
import { isMainThread } from 'node:worker_threads';
import { Util } from 'mcdev/util/util';

/** The ESLint command line handles all files in one go; an editor shows every file on its own. */
const isEslintCli =
    isMainThread && ['eslint', 'eslint.js'].includes(path.basename(process.argv[1] ?? ''));

/** @type {Map.<string, string>} project root -> file that carries the message in a command line run */
const reportedFile = new Map();

/**
 * Compares the mcdev version installed in the project with the one in .mcdevrc.json. Rules and
 * metadata types come from the installed version, so results are only valid when both are the same.
 *
 * @param {{dir: string, config: object}|null} rc result of findMcdevrc()
 * @param {string} [installed] version of the mcdev package this plugin uses
 * @returns {string|undefined} what is wrong and how to fix it, undefined when the versions match or none is listed
 */
export function getVersionMismatch(rc, installed = Util.packageJsonMcdev.version) {
    const expected = rc?.config.version;
    if (!expected || expected === installed) {
        return;
    }
    const problem = `mcdev ${installed} is installed in this project, but .mcdevrc.json says ${expected}. No mcdev rules were run.`;
    const install = `"npm install --save-dev --save-exact mcdev@${expected}" and commit package.json and package-lock.json`;
    const isInstalledNewer = installed.localeCompare(expected, 'en', { numeric: true }) > 0;
    const solution = isInstalledNewer
        ? `To stay on ${expected}, run ${install}. To move the project to ${installed}, run "npx mcdev upgrade" and commit all files it changes.`
        : `Run ${install}.`;
    // no mcdev rule ran, so ESLint takes all parked mcdev findings for solved and suggests to delete them
    const warning = fs.existsSync(path.join(rc.dir, 'eslint-suppressions.json'))
        ? ' Do not run "--prune-suppressions" before this is fixed.'
        : '';
    return `${problem} ${solution}${warning}`;
}

/**
 * Keeps a command line run readable: the version problem is the same for every file of a
 * project, so only the first file reports it there.
 *
 * @param {string} projectRoot directory that contains .mcdevrc.json
 * @param {string} filename linted file
 * @param {boolean} [isSingleRun] true when all files are linted in one command
 * @returns {boolean} true when this file has to show the message
 */
export function isMismatchReportedHere(projectRoot, filename, isSingleRun = isEslintCli) {
    if (!isSingleRun) {
        return true;
    }
    if (!reportedFile.has(projectRoot)) {
        reportedFile.set(projectRoot, filename);
    }
    return reportedFile.get(projectRoot) === filename;
}
