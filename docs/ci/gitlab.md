# GitLab: check every merge request

First finish [part 1](README.md#part-1-prepare-the-project). Use this page if GitLab itself runs your checks (GitLab CI/CD), on gitlab.com or on a server of your company. If GitLab only stores the code and Jenkins runs the checks, see [Jenkins and other CI servers](jenkins.md).

Everything here works with the Free plan.

## Who has to do what

| Step                              | Role in the project                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------- |
| 1. Add the job                    | Developer, in a merge request. Merging into the default branch usually needs Maintainer |
| 2. Switch on CI/CD, if it is off  | Maintainer                                                                              |
| 2. Provide a runner, if none fits | Maintainer. New group runners: Owner of the group                                       |
| 3. Make the check block the merge | Maintainer                                                                              |

You see your role in the project under **Manage > Members**.

**Quick check:** is there a **Build** menu on the left? If not, CI/CD is switched off for the project or you have no access to it.

## 1. Add the job

Install the package that prepares the findings for GitLab, and commit `package.json` and `package-lock.json`:

```bash
npm install --save-dev eslint-formatter-gitlab
```

### The project has no `.gitlab-ci.yml` yet

Create `.gitlab-ci.yml` in the main folder:

```yaml
marketing-cloud-checks:
  image: node:24
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  variables:
    ESLINT_CODE_QUALITY_REPORT: gl-codequality.json
  cache:
    key:
      files:
        - package-lock.json
    paths:
      - .npm/
  script:
    - npm ci --cache .npm --prefer-offline
    - npx eslint . --format gitlab
  artifacts:
    reports:
      codequality: gl-codequality.json
```

The job also runs on the default branch. GitLab needs that result to show which findings are new.

### The project already has a `.gitlab-ci.yml`

Add the job from above to the end of the file, and check these points:

1. **Stages.** If the file has its own `stages:` list, add a line `stage: <name from that list>` to the job. Without it the job belongs to the stage `test`, which has to exist then.
2. **Other jobs must still count.** As soon as one job runs for merge requests, GitLab starts a separate merge request pipeline, and only that one decides about the merge. Jobs without `rules` are not part of it, so **your existing tests could stop blocking merges**. Talk to the person who looks after the file before you change this. Two changes are needed. First, this block at the top:

   ```yaml
   workflow:
     rules:
       - if: $CI_PIPELINE_SOURCE == "merge_request_event"
       - if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS
         when: never
       - if: $CI_COMMIT_BRANCH
   ```

   Is there already a `workflow:` block? Then add the missing lines to it, because a second one replaces the first. The block starts no pipelines for tags. If your project builds releases from tags, add `- if: $CI_COMMIT_TAG`.

   Second, look at every other job that has to block a merge. Jobs without `rules` and `only` are fine now. A job with `rules` also needs the line `- if: $CI_PIPELINE_SOURCE == "merge_request_event"`, and a job with `only` also needs `- merge_requests`.

   **Then open a merge request and check that all your old test jobs are in its pipeline.**

3. **Included files.** The job may live in an included file, but the `rules` for merge requests have to be in a job or `workflow` in `.gitlab-ci.yml` itself. Otherwise GitLab does not start merge request pipelines.

## 2. Look at the result

Commit, push and open a merge request. It shows a pipeline with the job **marketing-cloud-checks**. Click the job for the full list of findings. The reports area of the merge request lists the new ones. In your very first merge request it can be empty, because there is no result of the default branch to compare with yet.

**No pipeline appears?** A Maintainer opens **Settings > General > Visibility, project features, permissions** and switches on **CI/CD** in the Repository section.

**The job is "stuck" or stays "pending"?** No runner takes it. Runners are the machines that do the work.

1. A Maintainer opens **Settings > CI/CD > Runners** and looks for a runner that is online.
2. On gitlab.com, **Turn on instance runners for this project** is the easiest solution.
3. If the runner has tags, add all tags the job needs to reach it, for example:

   ```yaml
   marketing-cloud-checks:
     tags:
       - docker
   ```

4. No runner at all? Ask your GitLab team for one that can start Docker images.

**"Identity verification is required" on gitlab.com?** Choose **Verify my account**, then push a new commit.

**`node` or `npm` is not found?** The runner uses a "shell" executor, so it works without the `node:24` image. Use a Docker runner through `tags`, or ask for Node.js 24 on that machine.

**The image `node:24` cannot be loaded?** Your company blocks Docker Hub. Ask for the address of its own Node.js 24 image and put it behind `image:`.

## 3. Make the check block the merge

Without this step a red pipeline is only a hint.

1. Make sure step 1 is merged into the default branch. **From now on a merge request without a pipeline cannot be merged**, and that affects every open merge request.
2. A Maintainer opens **Settings > Merge requests**.
3. Under **Merge checks**, tick **Pipelines must succeed**.
4. Leave **Skipped pipelines are considered successful** off.
5. Choose **Save changes**.

Merge requests that were open before have to get the new file first: merge the default branch into them, or rebase them.

## 4. Test it

1. Create a branch and add a mistake, for example `%%[ set @a = Lookupp("x") ]%%` in an `.html` file below `retrieve/`.
2. Open a merge request. The pipeline has to fail and the merge has to be blocked.
3. Close the merge request and delete the branch.

## Special cases

- **Do not add `rules: changes`** to this job. A merge request that changes other files would get no pipeline and could not be merged.
- **Merge requests from forks** run in the fork, with its runners. Review the code before you start such a pipeline in your own project.
- **Private npm registry:** add an `.npmrc` with `//<registry>/:_authToken=${NPM_TOKEN}` and create the CI/CD variable `NPM_TOKEN`. Never write the token itself into the file.
- **Certificate errors** during `npm ci`: your company uses its own certificate. Ask for the file and set `NODE_EXTRA_CA_CERTS` to its path.
- **Free plan on gitlab.com:** 400 minutes per month on GitLab's runners. Your own runners are not limited.

## Message to your GitLab administrator

> Please help us set up a mandatory check for the project `<name>`:
>
> 1. Switch on CI/CD for the project.
> 2. Give us a runner that can start the image `node:24` and reach `registry.npmjs.org` (or our own registry). Which tags does it have?
> 3. When the first pipeline is green, tick "Pipelines must succeed" under Settings > Merge requests.
>
> The job only reads the repository and runs `npm ci` and `npx eslint .`. It needs no access to Marketing Cloud.

## Sources

[Roles and permissions](https://docs.gitlab.com/user/permissions/) · [Merge request pipelines](https://docs.gitlab.com/ci/pipelines/merge_request_pipelines/) · [Pipelines must succeed](https://docs.gitlab.com/user/project/merge_requests/auto_merge/) · [Runners](https://docs.gitlab.com/ci/runners/runners_scope/) · [Code Quality](https://docs.gitlab.com/ci/testing/code_quality/)
