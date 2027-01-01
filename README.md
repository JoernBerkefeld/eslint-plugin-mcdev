# eslint-plugin-mcdev

<img src="https://raw.githubusercontent.com/JoernBerkefeld/eslint-plugin-mcdev/main/images/eslint-plugin-mcdev-256.png" alt="eslint-plugin-mcdev logo" width="128" height="128">

Run your SFMC [mcdev](https://github.com/Accenture/sfmc-devtools) validation rules as ESLint diagnostics: your project's `.mcdev-validations.js` plus mcdev's built-in rules. The rules that guard `mcdev retrieve` and `mcdev deploy` then also run:

- in **CI/CD**, as a check on every pull request (GitHub, GitLab, Bitbucket, anything that can run `npx eslint`)
- in **VS Code**, live in the editor through the standard ESLint extension

The plugin does not re-implement your rules. It rebuilds mcdev's `(definition, item, targetDir, codeExtractItemArr, Util)` call from each metadata file on disk and calls your rules unchanged.

## Install

```bash
npm install --save-dev --save-exact mcdev@10.3.2
npm install --save-dev eslint eslint-plugin-mcdev
```

Replace `10.3.2` with the `version` from your `.mcdevrc.json`. Both have to be the same, see [The mcdev version has to match](#the-mcdev-version-has-to-match).

Requirements:

- Node.js `>=22.12` (the rules file is loaded with Node's synchronous `require()` of ES modules; mcdev 10 itself needs `^22.22.2 || >=24.15.0`)
- ESLint `>=9` (flat config)
- `mcdev` `>=9` installed in the project, in the version that `.mcdevrc.json` lists

## Usage

Add the preset to your `eslint.config.js` (or `eslint.config.mjs`). In a project created by `mcdev init`, append it to the generated config:

```js
import mcdev from 'eslint-plugin-mcdev';

export default [
  // ... your other configs
  ...mcdev.configs.recommended,
];
```

The preset runs on `**/retrieve/**/*-meta.json` and `**/deploy/**/*-meta.json`. For other globs, reference the processor directly:

```js
import mcdev from 'eslint-plugin-mcdev';

export default [
  {
    files: ['**/retrieve/**/*-meta.json'],
    plugins: { mcdev },
    processor: 'mcdev/mcdev',
  },
];
```

Then run:

```bash
npx eslint "retrieve/**/*-meta.json"
```

## Which rules run, and how strict

Severities come from `.mcdevrc.json`, exactly like in mcdev: `options.validation.<method>` with optional `overrides` per metadata type.

- The plugin reads the method **`eslint`**.
- If there is no `options.validation.eslint` block, it uses **`deploy`**.
- If an `eslint` block exists, only that block counts. A rule that is set under `deploy` but missing under `eslint` does not run.

```jsonc
{
  "options": {
    "validation": {
      "deploy": {
        "noGuidKeys": "error",
        "keySuffix": "error",
      },
      // optional: only add this block if ESLint should be stricter or looser than deploy
      "eslint": {
        "noGuidKeys": "warn",
        "keySuffix": "error",
      },
    },
  },
}
```

| Setting in `.mcdevrc.json` | ESLint result                                    |
| -------------------------- | ------------------------------------------------ |
| `error`                    | error                                            |
| `fix`                      | error ([why](#why-eslint---fix-changes-nothing)) |
| `warn`                     | warning                                          |
| `off` or not set           | rule does not run                                |

A rule from `.mcdev-validations.js` that has no setting anywhere in the active block is named once on stderr, so a forgotten rule does not go unnoticed. Set it to `"off"` to silence the notice.

## The mcdev version has to match

Metadata types and built-in rules come from the mcdev package inside your project, not from the one you installed globally. If its version differs from `version` in `.mcdevrc.json`, no mcdev rule runs and the check fails:

```text
mcdev 10.3.1 is installed in this project, but .mcdevrc.json says 10.3.2. No mcdev rules were run.
Run "npm install --save-dev --save-exact mcdev@10.3.2" and commit package.json and package-lock.json.
```

- On the command line the message appears once per project. In the editor and with `--concurrency` it appears on every metadata file.
- `eslint --suppress-all` cannot hide it.
- After every `mcdev upgrade`, run the install command with the new version and commit both changes together.
- Exclude `mcdev` from Dependabot and Renovate: they update `package.json`, but not `.mcdevrc.json`.
- After installing another version, run "ESLint: Restart ESLint Server" in VS Code.

## What your rules receive

| Argument             | Value                                                                   |
| -------------------- | ----------------------------------------------------------------------- |
| `definition`         | mcdev's type definition, found through the `<type>` in the file name    |
| `item`               | the parsed `*-meta.json`                                                |
| `targetDir`          | path up to the business unit folder, for example `retrieve/<cred>/<bu>` |
| `codeExtractItemArr` | the code files mcdev stored for the item (see below)                    |
| `Util`               | mcdev's `Util`                                                          |

Code files are collected the way mcdev hands them to rules during `retrieve`:

- Files next to the JSON with the same name and another extension, for example `<key>.query-meta.sql`, `<key>.script-meta.ssjs` or `<key>.asset-block-meta.html`.
- For assets stored in their own folder (`asset/<subtype>/<key>/`), every code file in that folder and in its `blocks/` subfolder, for example `views.html.content.asset-email-meta.html`.
- Assets always get an array (empty when there is no code). Other types get `null` when they have no code file.
- Binary assets (images, documents and so on) are not read.

## What gets reported

| Situation                                                                                       | ESLint result                                                      |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `passed()` returns `true`                                                                       | nothing                                                            |
| `passed()` returns `false`                                                                      | error or warning, see the table above                              |
| `passed()` returns `null`                                                                       | warning: "Item would be filtered out during deploy: …"             |
| a rule throws                                                                                   | error on that file, with the rule name and the error text          |
| `.mcdev-validations.js` cannot be loaded (syntax error, missing import, no `validation` export) | error `mcdev/rules-file-error` on every linted file                |
| `validation()` throws                                                                           | error `mcdev/rules-file-error` on that file                        |
| `validation()` or `passed()` returns a Promise                                                  | error; the plugin runs synchronously, so rules must be synchronous |
| installed mcdev differs from `version` in `.mcdevrc.json`                                       | error without a rule ID; no mcdev rule runs                        |
| `.mcdevrc.json` is not valid JSON                                                               | error `mcdev/config-error`                                         |
| metadata file is not valid JSON                                                                 | error `mcdev/parse-error`                                          |

Rule IDs are `mcdev/<ruleName>`, for example `mcdev/keySuffix`. A rule's `console.log` output is sent to stderr, so `--format json` output stays valid.

### Which attribute is marked

A message marks the attribute that made the rule fail, for example `"entryMode": "NotSet"`. Your rules do not have to do anything for that: after a rule failed, the plugin runs it again on a copy of the item, records which attributes it reads and hides them from the rule to see which one makes the difference. This does not change which rules fail.

It is a best guess. To help it, name the attribute in `failedMsg`, for example `Set entryMode to MultipleEntries`.

The item's key is marked instead, for example `"key": "Welcome"`, when

- the attribute is missing at the top level of the item,
- the problem is in a code file, for example AMPscript in an `.html` file,
- the rule works on a copy made with `structuredClone()`, or reads no attribute in `passed()`.

The whole file is marked when it has no key or is not valid JSON.

These cases report nothing, so check them when a run is unexpectedly green:

- No `*-meta.json` file is checked at all. The mcdev version is not compared then either.
- `.mcdevrc.json` has no `version`, so the version is not compared. `mcdev upgrade` adds it.
- No `.mcdevrc.json` above the file, or no `options.validation.eslint` / `options.validation.deploy` block in it.
- The file is not below `retrieve/` or `deploy/`, or its type is unknown to the installed mcdev.
- Only warnings were found: ESLint exits with 0 unless you add `--max-warnings 0`.

## Run it on every pull request

Use the same command everywhere and lint the whole `retrieve/` folder. It takes seconds even for thousands of files.

```bash
npx eslint "retrieve/**/*-meta.json" --max-warnings 0
```

Two things to avoid:

- **Do not lint only the changed files.** A result also depends on the item's code files, on `.mcdev-validations.js` and on `.mcdevrc.json`. A pull request that only changes an `.html` file or the rules would lint nothing and pass.
- **Do not use `--cache`.** ESLint's cache only looks at the JSON file, for the same reason.

Drop `--max-warnings 0` if warnings should not block the merge.

### Set it up step by step

The guides also cover the access rights you need, how to make the check block the merge, and what to ask your administrator for:

- [Start here: prepare the project](docs/ci/README.md)
- [GitHub](docs/ci/github.md)
- [GitLab](docs/ci/gitlab.md)
- [Bitbucket](docs/ci/bitbucket.md)
- [Jenkins, Azure Pipelines and other CI servers](docs/ci/jenkins.md)

They set up [`eslint-plugin-sfmc`](https://www.npmjs.com/package/eslint-plugin-sfmc) in the same step, so that AMPscript and SSJS are checked as well.

## VS Code

No extra extension is needed, only the standard [ESLint extension](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint). Tell it to lint JSON in `.vscode/settings.json` (keep any other languages you already list there):

```json
{
  "eslint.validate": ["javascript", "json"]
}
```

- Edits to an existing `.mcdevrc.json` are picked up right away.
- After editing `.mcdev-validations.js`, run "ESLint: Restart ESLint Server". Node cannot reload a module that is already loaded.
- The [SFMC Language extension](https://marketplace.visualstudio.com/items?itemName=joernberkefeld.sfmc-language) already adds `json` to `eslint.validate`. A hand-written `eslint.validate` in your own settings replaces that default, so include `"json"` there.

## Using it with eslint-plugin-sfmc

[`eslint-plugin-sfmc`](https://www.npmjs.com/package/eslint-plugin-sfmc) and this plugin work side by side: they claim different files (`*.amp` / `*.ssjs` / `*.html` versus `*-meta.json`).

Avoid a top-level `{ ignores: ['retrieve/**'] }` object without a `files` key in your ESLint config. That is a global ignore and also switches this plugin off for `retrieve/`. Put `ignores` inside the config objects it is meant for.

## Why `eslint --fix` changes nothing

The plugin finds problems, but it never changes your files. That is on purpose:

- **The item lives in Marketing Cloud.** The files under `retrieve/` are only a copy of it. If ESLint changed the copy, the check would turn green while the business unit still has the problem. The next `mcdev retrieve` would bring the old version back.
- **ESLint cannot update Marketing Cloud.** It only reads and writes files on your computer. The problem is solved when the change is deployed, and that is mcdev's job.
- **A changed file is not always enough.** If you edit a key in the file and deploy it, mcdev creates a second item instead of renaming the first one.
- **Most fixes need a decision.** Only you know what a good key or the right folder is.

How to fix a finding:

1. Correct the item in Marketing Cloud and run `mcdev retrieve`, or correct the file and run `mcdev deploy`.
2. To change a key, leave the file as it is and let mcdev rename the item, for example `mcdev deploy MyProject/DEV -m dataExtension:oldKey --changeKeyValue=newKey`. The key of an existing journey cannot be changed.
3. Retrieve the item again and commit the files. The check is green because the problem is really gone.

mcdev has its own `--fix` option, which can do more because it works with Marketing Cloud:

- **Built-in rules** do not repair anything. mcdev skips the item, so it is not saved or not deployed.
- **Your own rules** can have a `fix()` function that changes the item. With `mcdev deploy --fix` the corrected item goes to Marketing Cloud. With `mcdev retrieve --fix` only the file on your computer is corrected, and you still have to deploy it.

## Differences from mcdev

- **Code is always passed.** Older mcdev versions hand code to rules during `retrieve` only; during `deploy` and `buildDefinition` rules get `null` there. The plugin reads the code files for every linted file.
- **A rule that throws is always an error.** In mcdev that depends on the level of the rule, and older versions only log it.
- **No autofix.** `fix()` is not connected to `eslint --fix`, see [the reasons](#why-eslint---fix-changes-nothing).
- **Synchronous rules only.** mcdev awaits `validation()` and `passed()`; an ESLint processor cannot.
- **Built-in rules are a copy.** `noGuidKeys`, `noRootFolder` and `noAmpscriptHtmlTag` are mirrored from mcdev, and a test compares them with the installed mcdev on every run.

## License

MIT © Joern Berkefeld
