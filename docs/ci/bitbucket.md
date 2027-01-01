# Bitbucket Cloud: check every pull request

First finish [part 1](README.md#part-1-prepare-the-project). Use this page if your repository is on `bitbucket.org` and Bitbucket Pipelines runs your checks.

- **Bitbucket Data Center** (an address of your company) has no Pipelines. Another system has to run the check. See [Jenkins and other CI servers](jenkins.md).
- Your company uses Jenkins for a repository on `bitbucket.org`? See the same page.

## Who has to do what

| Step                             | Permission in the repository                        |
| -------------------------------- | --------------------------------------------------- |
| 1. Switch on Pipelines, once     | **Admin**. Write is not enough                      |
| 2. Add the file                  | Write                                               |
| 3. Show the check before a merge | Admin                                               |
| 3. Really **block** the merge    | Admin, and the workspace needs the **Premium** plan |

On the Free and Standard plans Bitbucket only shows a warning. Everybody can still merge.

## 1. Switch on Pipelines

An admin of the repository does this once:

1. Turn on two-step verification for your own Atlassian account if it is off. Bitbucket can ask for it here.
2. Open the repository and choose **Pipelines** in the menu.
3. If Pipelines is off, choose **Create your first pipeline**, or switch it on under **Repository settings > Pipelines > Settings**. You do not need one of the templates.

"You need to be an admin to configure Pipelines" means exactly that: ask an admin.

## 2. Add the file

Install the package that prepares the findings for Bitbucket, and commit `package.json` and `package-lock.json`:

```bash
npm install --save-dev eslint-formatter-junit
```

### The repository has no `bitbucket-pipelines.yml` yet

Create `bitbucket-pipelines.yml` in the main folder:

```yaml
image: node:24

definitions:
  caches:
    npm:
      key:
        files:
          - package-lock.json
      path: $HOME/.npm

pipelines:
  pull-requests:
    '**':
      - step:
          name: Marketing Cloud checks
          caches:
            - npm
          script:
            - npm ci
            - npx eslint . --quiet --format junit --output-file test-results/eslint.xml || { npx eslint . --quiet; exit 1; }
```

The last line writes the errors to a file for the **Tests** tab. If there are any, it runs the check again to print them in the log, and then fails. Warnings are left out, because the Tests tab would show them as failed tests. Run `npx eslint .` on your computer to see them.

### The repository already has a `bitbucket-pipelines.yml`

`pipelines:` and `definitions:` may exist only once. Add the new parts below the existing ones:

- No `pull-requests:` yet? Add it below `pipelines:`.
- There already is a `'**'` below `pull-requests:`? Add the step to its list.
- There are other patterns, for example `feature/*`? Add the step to each of them as well. The pattern looks at the branch you merge **from**.
- Another image at the top? Put `image: node:24` into the step instead of changing it.

## 3. Look at the result

Commit, push and open a pull request. It shows a build. Click it for the log and the **Tests** tab. Bitbucket lists up to 100 findings there, the log has all errors.

**No build appears?**

- Pipelines is off. See step 1.
- The pull request comes from a fork. Bitbucket does not run these.
- The branch does not contain `bitbucket-pipelines.yml`. Merge the main branch into it.
- There is a merge conflict. Bitbucket merges both branches before the check and stops if that fails.

**The build does not start because there are no minutes left?** The Free plan has 50 minutes per month, Standard 2,500 and Premium 3,500. Your own runners use none: a runner is added under **Repository settings > Pipelines > Runners**, and the step gets its labels, for example `runs-on: ['self.hosted', 'linux']`.

## 4. Make the check block the merge

An admin does this:

1. Open **Repository settings > Branch restrictions**.
2. Choose **Add a branch restriction** and enter the branch you merge into, for example `main`.
3. Open the merge checks (**Merge settings**).
4. Tick **Minimum number of successful builds for the last commit with no failed builds and no in progress builds** and choose **1**.
5. Premium only: tick **Prevent a merge with unresolved merge checks**. **Without it, or without Premium, the check is only a warning.**
6. Save, and repeat for other branches you merge into.

Bitbucket only counts builds. It cannot ask for this check by name. If other builds run for the same commit, all of them have to be green.

Pull requests without a build are then blocked as well. Branches that are older than `bitbucket-pipelines.yml` have to merge the main branch first.

**No Premium?** Agree in the team that nobody merges a red pull request, and run `npx eslint .` in the pipeline that deploys as well, before the deployment. Then a mistake cannot reach Marketing Cloud that way.

## 5. Test it

1. Create a branch and add a mistake, for example `%%[ set @a = Lookupp("x") ]%%` in an `.html` file below `retrieve/`.
2. Open a pull request. The build has to fail. With Premium, the merge has to be blocked.
3. Decline the pull request and delete the branch.

## Special cases

- **Two builds for one push:** the file also has a `default:` or `branches:` part that fits. Both are started. This is harmless but uses minutes.
- **Private npm registry:** commit an `.npmrc` with `//<registry>/:_authToken=${NPM_TOKEN}` and create a secured repository variable `NPM_TOKEN`. Never write the token itself into the file.
- **`[skip ci]` in the commit message** starts no build, so the merge check stays open.

## Message to your administrator

> Please help us set up a mandatory check for the repository `<name>`:
>
> 1. Switch on Bitbucket Pipelines.
> 2. After the first green build, add a branch restriction for `<branches>` with at least 1 successful build, and "Prevent a merge with unresolved merge checks" if we have Premium.
>
> The pipeline only reads the repository and runs `npm ci` and `npx eslint .`. It needs no access to Marketing Cloud.

## Sources

[Who can create a pipeline](https://support.atlassian.com/bitbucket-cloud/kb/user-unable-to-create-pipeline-in-bitbucket-repository/) · [Start conditions](https://support.atlassian.com/bitbucket-cloud/docs/pipeline-start-conditions/) · [Suggest or require checks before a merge](https://support.atlassian.com/bitbucket-cloud/docs/suggest-or-require-checks-before-a-merge/) · [Test reports](https://support.atlassian.com/bitbucket-cloud/docs/test-reporting-in-pipelines/) · [Limits](https://support.atlassian.com/bitbucket-cloud/docs/limitations-of-bitbucket-pipelines/)
