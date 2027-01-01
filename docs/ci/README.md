# Check every pull request: step by step

This guide makes your Git server run two ESLint plugins on every pull request (GitLab: merge request):

- [`eslint-plugin-mcdev`](https://www.npmjs.com/package/eslint-plugin-mcdev) checks the metadata files (`*-meta.json`) against your [mcdev](https://github.com/Accenture/sfmc-devtools) validation rules.
- [`eslint-plugin-sfmc`](https://www.npmjs.com/package/eslint-plugin-sfmc) checks AMPscript and server-side JavaScript (SSJS).

It has two parts:

1. **[Prepare the project](#part-1-prepare-the-project)** on your computer. This part is the same for everybody.
2. **Set up the check on your Git server.** Pick your page:

| Who runs the checks?                                           | Guide                                      |
| -------------------------------------------------------------- | ------------------------------------------ |
| GitHub (GitHub Actions)                                        | [GitHub](github.md)                        |
| GitLab (GitLab CI/CD)                                          | [GitLab](gitlab.md)                        |
| Bitbucket Cloud (Bitbucket Pipelines)                          | [Bitbucket](bitbucket.md)                  |
| Bitbucket Data Center                                          | [Jenkins and other CI servers](jenkins.md) |
| Jenkins, Azure Pipelines or others, for code on any Git server | [Jenkins and other CI servers](jenkins.md) |

## Which one do I have?

- The address of your repository tells you the Git server: `github.com`, `gitlab.com`, `bitbucket.org`, or an address of your company.
- Look into the main folder of the repository. A `Jenkinsfile` means Jenkins, `azure-pipelines.yml` means Azure Pipelines, `.github/workflows/` means GitHub Actions, `.gitlab-ci.yml` means GitLab CI/CD, and `bitbucket-pipelines.yml` means Bitbucket Pipelines.
- Open an older pull request. If a check ran there, its link shows which system ran it.
- Nothing found? Ask the team that looks after your repositories: "Which CI system may our repository use?" Some companies only allow one, for example Jenkins.

## Which access rights do I need?

Adding the files needs little. **Switching the check on and making it block the merge usually needs an administrator of the repository.** Find that person before you start.

| Step                            | GitHub                                        | GitLab                     | Bitbucket Cloud | Jenkins                                         |
| ------------------------------- | --------------------------------------------- | -------------------------- | --------------- | ----------------------------------------------- |
| Add the files in a pull request | Write                                         | Developer                  | Write           | write access on the Git server                  |
| Allow checks to run             | Admin (on by default on github.com)           | Maintainer (on by default) | Admin, once     | Jenkins rights to create a job and a credential |
| Make the check block the merge  | Admin                                         | Maintainer                 | Admin           | the same as for your Git server                 |
| Plan needed to block the merge  | Private repositories: Pro, Team or Enterprise | Any                        | Premium         | the same as for your Git server                 |

The check needs **no Marketing Cloud login**. It only reads files in the repository. Never add `.mcdev-auth.json` to Git or to your CI system for it.

## Part 1: Prepare the project

Do this on a new branch, in the main folder of your project (the one with `.mcdevrc.json`).

### 1. Check Node.js

```bash
node --version
```

You need 22.22.2 or newer in version 22, or 24.15 or newer. This is what mcdev 10 requires.

### 2. Bring the project up to date

```bash
mcdev upgrade
```

With mcdev 10 this creates `package.json`, `eslint.config.js` and installs `eslint-plugin-sfmc`. A project that is already on your mcdev version needs no changes here.

### 3. Install eslint-plugin-mcdev and the matching mcdev

Look up `"version"` in `.mcdevrc.json`. Put that number into the first command, here 10.3.2:

```bash
npm install --save-dev --save-exact mcdev@10.3.2
npm install --save-dev eslint-plugin-mcdev
```

The check uses the mcdev version **inside the project**, not the one you installed globally. Both commands are needed even if mcdev already works on your computer. `--save-exact` stops npm from moving to another version on its own.

### 4. Add the plugin to `eslint.config.js`

Add the two marked lines and keep everything else:

```js
import sfmc from 'eslint-plugin-sfmc';
import mcdev from 'eslint-plugin-mcdev'; // <-- new

export default [
  // ... what is already there
  ...mcdev.configs.recommended, // <-- new
  ...sfmc.configs.recommended,
  ...sfmc.configs.embedded,
  // ... what is already there
];
```

Does the file contain `ignores: ['retrieve/**']` in a block without `files`? Then nothing in `retrieve/` is checked. Remove that entry.

### 5. Choose which mcdev rules block

Open `.mcdevrc.json` and look at `options.validation.deploy`. Only rules set to `"error"` block a pull request. New mcdev projects have all rules on `"warn"`, so **with the default settings mcdev's rules never block anything**. Change the ones you care about:

```json
"deploy": {
  "noGuidKeys": "error",
  "noRootFolder": "error",
  "noAmpscriptHtmlTag": "warn"
}
```

`deploy` also controls `mcdev deploy`. To be stricter only in pull requests, add a block named `eslint` next to it. See [Which rules run, and how strict](../../README.md#which-rules-run-and-how-strict).

### 6. Run the check

```bash
npx eslint .
```

This is the exact command your Git server will run. Get it to finish without errors:

- **`mcdev … is installed in this project, but .mcdevrc.json says …`**: run the command from the message.
- **`mcdev/rules-file-error`, `mcdev/config-error` or `mcdev/parse-error`**: a file is broken. Fix it first.
- **`Parsing error`**: the code has a syntax error. Fix it, or exclude the file with an `ignores` entry.
- **Many findings in old code**: see the next step.

### 7. Optional: park the old findings

You do not have to clean up years of old code first. This saves all current errors as "known", so that only new ones block a pull request:

```bash
npx eslint . --suppress-all
```

Commit the new file `eslint-suppressions.json`. Good to know:

- Warnings, syntax errors and a wrong mcdev version are not parked.
- When somebody fixes a parked finding, the check asks to run `npx eslint . --prune-suppressions`. Run it and commit the changed file.
- **If the check also reports a wrong mcdev version, fix that first.** Otherwise `--prune-suppressions` deletes all your parked mcdev findings.

### 8. Commit

Commit these files and push the branch:

- `package.json` **and `package-lock.json`** (the check cannot install anything without the second one)
- `eslint.config.js`
- `.mcdevrc.json`, if you changed it
- `eslint-suppressions.json`, if you created it

Do not commit `node_modules/` or `.mcdev-auth.json`.

Now continue with your Git server: [GitHub](github.md) · [GitLab](gitlab.md) · [Bitbucket](bitbucket.md) · [Jenkins and others](jenkins.md)

## Only AMPscript and SSJS, without mcdev

You can use this guide with `eslint-plugin-sfmc` alone. In part 1, replace steps 2 to 5 with:

```bash
npm init -y
npm install --save-dev eslint eslint-plugin-sfmc
```

and create `eslint.config.mjs`:

```js
import sfmc from 'eslint-plugin-sfmc';

export default [...sfmc.configs.recommended, ...sfmc.configs.embedded];
```

Everything else stays the same.

## Keep mcdev in step

The mcdev version in `package.json` and the one in `.mcdevrc.json` have to be the same. If they differ, rules and metadata types can differ from what your team uses, so the check fails and tells you what to run.

- **After every `mcdev upgrade`**, run `npm install --save-dev --save-exact mcdev@<version in .mcdevrc.json>` and commit both changes together.
- **Dependabot or Renovate**: exclude `mcdev` from automatic updates. They change `package.json` but not `.mcdevrc.json`.

## Rules for the CI command

- **Check the whole project, not only changed files.** A result can depend on other files, for example on the code next to a `*-meta.json`, on `.mcdev-validations.js` or on `.mcdevrc.json`. 5,700 files took about 16 seconds in our test.
- **Do not use `--cache`**, for the same reason.
- **Warnings do not block.** Add `--max-warnings 0` if they should.

## Something does not work

| What you see                                                     | What to do                                                                                                  |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `npm ci` says that `package-lock.json` is missing or not in sync | Run `npm install` on your computer and commit `package-lock.json`.                                          |
| `npm ci` cannot reach `registry.npmjs.org`                       | Your company blocks it or uses its own registry. Ask for its address and how to sign in from CI.            |
| `EBADENGINE` or errors that mention the Node.js version          | The CI system uses an old Node.js. Use version 24.                                                          |
| `eslint: not found`, or `eslint` is downloaded first             | `npm ci` did not run before, or `NODE_ENV=production` is set. Use `npm ci --include=dev`.                   |
| The check is green although it should fail                       | The rule is set to `"warn"`, `"off"` or not at all. Or the finding is parked in `eslint-suppressions.json`. |
| Green on your computer, red in CI                                | Run `npm ci` and `npx eslint .` again on your computer. Commit what is still uncommitted.                   |
