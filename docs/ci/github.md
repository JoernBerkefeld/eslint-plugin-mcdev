# GitHub: check every pull request

First finish [part 1](README.md#part-1-prepare-the-project). Use this page if GitHub Actions runs your checks. If your company uses Jenkins for a repository on GitHub, see [Jenkins and other CI servers](jenkins.md).

## Who has to do what

| Step                                  | Role in the repository                                                           |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| 1. Add the workflow file              | Write                                                                            |
| 2. Allow GitHub Actions, if it is off | Admin. A rule of the organization can only be changed by its owner               |
| 3. Make the check block the merge     | Admin, or a custom role with "edit repository rules". **Maintain is not enough** |

Do you see **Settings** in the menu of the repository, with **Rules** or **Branches** in it? If not, you need an admin for steps 2 and 3.

## 1. Add the workflow file

Create `.github/workflows/marketing-cloud-checks.yml` with this content:

```yaml
name: Marketing Cloud checks

on:
  pull_request:

permissions:
  contents: read

jobs:
  marketing-cloud-checks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: 24
          cache: npm
      - run: npm ci
      - run: npx eslint .
```

Commit it to the branch from part 1, push, and open a pull request.

- Your repository already has other workflow files? Leave them as they are. This one works next to them. Only the job name `marketing-cloud-checks` must not exist twice.
- The push is rejected with a message about the `workflow` scope? Your access token may not change workflow files. Give a classic token the scope `workflow`, or a fine-grained token the permission "Workflows: write". You can also create the file on the GitHub website.

## 2. Look at the result

At the bottom of the pull request you see the check **marketing-cloud-checks**. Click it for the full list of findings. GitHub also shows up to 10 errors and 10 warnings directly at the changed lines.

**No check appears?**

1. Open **Settings > Actions > General** (needs Admin). "Actions permissions" must allow GitHub Actions. If the setting is greyed out, your organization decides. Ask its owner.
2. "Allow actions created by GitHub" is enough for this workflow. If only actions of your own organization are allowed, ask for `actions/checkout` and `actions/setup-node`.
3. If actions have to be pinned to a full commit SHA, replace `@v7` in both lines with the SHA of that release.
4. A pull request with a merge conflict starts no checks. Solve the conflict first.

**The check waits forever for a runner?** Your company probably uses its own runners. Replace `ubuntu-latest` with their labels, for example `runs-on: [self-hosted, linux, x64]`. You find them under **Actions > Runners**.

## 3. Make the check block the merge

Without this step a red check is only a hint: everybody can still merge.

Before you start:

- **Merge the pull request with the workflow file.** Bring the file into every other branch you want to protect as well, for example `release/*`. Otherwise pull requests without it wait forever for the check.
- The check has to have been **green once in the last 7 days**. Otherwise GitHub may not offer it.

Pull requests that were open before need **Update branch** or a new commit to start the check.

1. Open **Settings > Rules > Rulesets**.
2. Choose **New ruleset > New branch ruleset**.
3. Enter a name, for example "Marketing Cloud checks".
4. Set **Enforcement status** to **Active**. It is "Disabled" at first.
5. Under **Target branches**, add the default branch and every other branch you merge into, for example `release/*`.
6. Tick **Require status checks to pass**, type `marketing-cloud-checks` and add it with **+**. It is the name of the job, not of the workflow.
7. Choose **Create**.

Does your repository already use **Settings > Branches** with a protection rule? Then edit that rule instead: tick **Require status checks to pass before merging** and select `marketing-cloud-checks`. Administrators can still merge unless you also tick "Do not allow bypassing the above settings".

**Plan:** private repositories need GitHub Pro, Team or Enterprise for this. On the Free plan it works for public repositories only.

## 4. Test it

1. Create a branch and add a mistake, for example `%%[ set @a = Lookupp("x") ]%%` in an `.html` file below `retrieve/`.
2. Open a pull request. The check has to turn red and the merge has to be blocked.
3. Close the pull request and delete the branch.

## Special cases

- **Do not add `paths:` to the workflow.** When GitHub skips a workflow because of it, a required check stays "Pending" and blocks the merge forever.
- **Merge queue:** add `merge_group:` below `pull_request:`. Otherwise merges from the queue fail.
- **First pull request of an outside contributor:** somebody with Write access has to approve the run.
- **Private npm registry:** add `registry-url` to `setup-node` and pass the token to the `npm ci` step as `NODE_AUTH_TOKEN`. See the [setup-node documentation](https://github.com/actions/setup-node/blob/main/docs/advanced-usage.md).
- **Costs:** public repositories are free. Private repositories use the monthly allowance of your plan, and every run counts at least one minute.

### GitHub Enterprise Server (address of your company)

- GitHub Actions is off until an administrator of the server switches it on, and there are no runners from GitHub. You need the labels of your company's runners for `runs-on`.
- `actions/checkout@v7` and `actions/setup-node@v7` may be missing. Open `https://<your server>/actions` to see which versions exist, and use those.

## Message to your administrator

> Please set up a mandatory check for our repository `<name>`:
>
> 1. Allow GitHub Actions with `actions/checkout` and `actions/setup-node`.
> 2. When the workflow is merged into `<branches>` and was green once, create a branch ruleset for these branches that requires the status check `marketing-cloud-checks`.
>
> The workflow only reads the repository and runs `npm ci` and `npx eslint .`. It needs no secrets and no access to Marketing Cloud.

## Sources

[Repository roles](https://docs.github.com/en/organizations/managing-user-access-to-your-organizations-repositories/managing-repository-roles/repository-roles-for-an-organization) · [Creating rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/creating-rulesets-for-a-repository) · [Required status checks](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks) · [Actions settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository)
