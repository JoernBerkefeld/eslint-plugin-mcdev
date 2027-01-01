# Jenkins and other CI servers: check every pull request

First finish [part 1](README.md#part-1-prepare-the-project). Use this page if your Git server only stores the code and another system runs the checks. The Jenkins part is the same for GitHub, GitLab and Bitbucket. Only the connection and the last step differ.

- [Jenkins](#jenkins)
- [Azure Pipelines](#azure-pipelines)
- [Any other system](#any-other-system)

## Jenkins

### Who has to do what

| Step                                   | Who                                                                                                                                                  |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Find out what exists                | You, with your Jenkins team                                                                                                                          |
| 2. Connect Jenkins with the repository | Jenkins: rights to create a job and a credential. Plugins: a Jenkins administrator. Webhook: an administrator of the repository (GitLab: Maintainer) |
| 3. Add the `Jenkinsfile`               | You, with write access to the repository                                                                                                             |
| 5. Make the check block the merge      | An administrator of the repository (GitLab: Maintainer)                                                                                              |

Most users cannot do steps 2 and 5 themselves. Use the [message at the end](#message-to-your-jenkins-team).

### 1. Find out what exists

Ask your Jenkins team:

1. Is there already a **Multibranch Pipeline** or an **Organization Folder** for our repository? If yes, adding a `Jenkinsfile` can be all you need.
2. Is there already a `Jenkinsfile` in the repository? Then only add the stage from step 3 to it.
3. How do we get Node.js 24: through **Docker**, through the **NodeJS plugin** (what is the name of the tool?), or is it **installed** on a machine (what is its label)?
4. Do the machines run Linux or Windows?
5. Can they reach `registry.npmjs.org`, or do we need our own npm registry?

### 2. Connect Jenkins with the repository

Your Jenkins team creates a **Multibranch Pipeline** job. It finds pull requests on its own and reports the result back to them. It needs the plugin for your Git server:

| Git server                     | Jenkins plugin                                                                           | Sign-in for Jenkins                                                                                                         | Name of the check                                        |
| ------------------------------ | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| GitHub                         | [GitHub Branch Source](https://plugins.jenkins.io/github-branch-source/)                 | GitHub App (Commit statuses: read and write; Contents, Metadata, Pull requests: read), or a token                           | `continuous-integration/jenkins/pr-merge` or `…/pr-head` |
| GitLab                         | [GitLab Branch Source](https://plugins.jenkins.io/gitlab-branch-source/)                 | Personal access token with the scope `api`, of a user with at least Developer                                               | `jenkinsci/mr-merge` or `jenkinsci/mr-head`              |
| Bitbucket Cloud or Data Center | [Bitbucket Branch Source](https://plugins.jenkins.io/cloudbees-bitbucket-branch-source/) | Cloud: access token, API token with scopes, or OAuth consumer. App passwords no longer work. Data Center: HTTP access token | depends on the name of the job                           |

Settings that matter in the job:

- **Discover pull requests / merge requests:** choose "merged with the target branch" if you can. The check then sees the result of the merge. Do not choose "both", because everything runs twice.
- **Pull requests from forks:** only trust people with write access. Never choose "Everyone": `npm ci` and the ESLint configuration run code from the pull request on your Jenkins machine.
- **Webhook:** it tells Jenkins about a new pull request. For a Git server on the internet, Jenkins has to be reachable from there. If it is not, switch on the **periodic scan** of the job, for example every 15 minutes. Results then arrive later, but they do arrive.

### 3. Add the `Jenkinsfile`

Create `Jenkinsfile` in the main folder. Choose the version that fits the answer to question 3.

**With Docker** (needs the Docker Pipeline plugin and a machine that can run Docker):

```groovy
pipeline {
    agent {
        docker { image 'node:24' }
    }
    environment {
        // without this, npm tries to write to a folder that it may not use in the container
        npm_config_cache = "${WORKSPACE}/.npm"
    }
    stages {
        stage('Marketing Cloud checks') {
            steps {
                sh 'npm ci'
                sh 'npx eslint .'
            }
        }
    }
}
```

**With the NodeJS plugin** (replace `node-24` with the name from your Jenkins team):

```groovy
pipeline {
    agent any
    tools {
        nodejs 'node-24'
    }
    stages {
        stage('Marketing Cloud checks') {
            steps {
                sh 'npm ci'
                sh 'npx eslint .'
            }
        }
    }
}
```

**With Node.js installed on the machine:** use the second version, remove the `tools` block, and replace `agent any` with `agent { label '<label>' }`.

**On Windows machines:** write `bat` instead of `sh`.

**The repository already has a `Jenkinsfile`:** add only the stage, before the stage that deploys. To run it for pull requests only, add `when { changeRequest() }` above `steps`. If the other stages do not use Node.js, put the `agent` **and** `environment` blocks (Docker) or the `tools` block into the new stage, above `steps`.

**Optional, a list of findings in Jenkins:** with the [Warnings plugin](https://plugins.jenkins.io/warnings-ng/), replace the line `sh 'npx eslint .'` and add a `post` block to the stage:

```groovy
steps {
    sh 'npm ci'
    sh 'npx eslint . --format json --output-file eslint.json'
}
post {
    always {
        recordIssues tool: esLint(pattern: 'eslint.json')
    }
}
```

The findings are then in the warnings view of the build and no longer in the log.

### 4. Look at the result

Commit, push and open a pull request. After a while it shows the check from Jenkins with a link to the build.

| What you see                                               | What to do                                                                                           |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Nothing happens                                            | Let your Jenkins team start "Scan Repository Now" in the job. If that helps, the webhook is missing. |
| The build runs, but the pull request shows nothing         | The sign-in of Jenkins may not write a status. Compare it with the table in step 2.                  |
| `npm: not found`                                           | The machine has no Node.js. See question 3 in step 1.                                                |
| `EACCES` and a path like `/.npm`                           | The `environment` block from the Docker version is missing.                                          |
| `docker: not found`, or `docker` is not a valid agent type | The machine has no Docker, or the Docker Pipeline plugin is missing. Use one of the other versions.  |

### 5. Make the check block the merge

Do this on the Git server after the check was green once.

- **GitHub:** follow [step 3 of the GitHub page](github.md#3-make-the-check-block-the-merge), and use the name of the Jenkins check, for example `continuous-integration/jenkins/pr-merge`. Copy the name from your pull request.
- **GitLab:** tick **Pipelines must succeed** under **Settings > Merge requests**. GitLab shows the result from Jenkins as an external pipeline. If you do not use GitLab's own CI/CD, switch it off so that the two cannot get in each other's way. Merge requests without a result from Jenkins cannot be merged any more.
- **Bitbucket Cloud:** follow [step 4 of the Bitbucket page](bitbucket.md#4-make-the-check-block-the-merge). Blocking needs Premium.
- **Bitbucket Data Center:** open **Repository settings > Merge checks** and switch on **Minimum successful builds** with 1. From version 7.14 you can use **Required builds** instead, which asks for this exact build. With the Bitbucket Branch Source plugin, your Jenkins team has to switch on readable notification IDs for that.

Then test it with a mistake on purpose, for example `%%[ set @a = Lookupp("x") ]%%` in an `.html` file below `retrieve/`.

### Message to your Jenkins team

> We want a mandatory check for pull requests in `<address of the repository>`. Please help us with:
>
> 1. A Multibranch Pipeline job for this repository that finds pull requests, builds them merged with the target branch and reports the status back. Plugin: GitHub / GitLab / Bitbucket Branch Source.
> 2. A webhook from the Git server, or a periodic scan every 15 minutes.
> 3. Node.js 24 for the build: as Docker image `node:24`, through the NodeJS plugin, or installed on an agent. Please tell us which one, and the name or label.
> 4. Access to `registry.npmjs.org` or our own npm registry.
>
> The build only runs `npm ci` and `npx eslint .`. It needs no access to Marketing Cloud and deploys nothing.

## Azure Pipelines

Create `azure-pipelines.yml` in the main folder:

```yaml
trigger: none

pr:
  branches:
    include:
      - '*'

pool:
  vmImage: ubuntu-latest

steps:
  - task: UseNode@1
    inputs:
      version: '24.x'
  - script: npm ci
    displayName: Install
  - script: npx eslint .
    displayName: Marketing Cloud checks
```

Then create a pipeline from this file in Azure DevOps.

`vmImage` uses machines from Microsoft. In a new organization, a Project Collection Administrator first has to enable them by linking an Azure subscription under **Organization settings > Billing**. If you use your own machines, replace the two `pool` lines with `pool: <name of your pool>`.

What comes next depends on where the code is:

- **Azure Repos:** the `pr:` part is ignored there. Open the branch policies of the branch you merge into, add the pipeline under **Build validation** and set it to **Required**. You need the permission "Edit policies" or the role Project Administrator.
- **GitHub:** connecting needs an admin of the repository or an owner of the organization. Then require the check as in [step 3 of the GitHub page](github.md#3-make-the-check-block-the-merge), with the name shown in your pull request.
- **Bitbucket Cloud:** connecting needs an admin of the repository. Then follow [step 4 of the Bitbucket page](bitbucket.md#4-make-the-check-block-the-merge).

## Any other system

TeamCity, Bamboo, CircleCI and others work the same way. The build has to:

1. start for every new or changed pull request
2. check out the pull request, merged with the target branch if possible
3. provide Node.js 24
4. run `npm ci`
5. run `npx eslint .` and **fail if the command fails** (exit code other than 0)
6. report the result to the Git server as a status of the commit

Then make that status mandatory on the Git server, as in [step 5](#5-make-the-check-block-the-merge).

## Sources

[Multibranch Pipelines](https://www.jenkins.io/doc/book/pipeline/multibranch/) · [Docker in Pipelines](https://www.jenkins.io/doc/book/pipeline/docker/) · [Jenkins permissions](https://www.jenkins.io/doc/book/security/access-control/permissions/) · [GitLab and external CI](https://docs.gitlab.com/ci/ci_cd_for_external_repos/external_commit_statuses/) · [Bitbucket Data Center merge checks](https://confluence.atlassian.com/bitbucketserver/checks-for-merging-pull-requests-776640039.html) · [Azure Pipelines and GitHub](https://learn.microsoft.com/en-us/azure/devops/pipelines/repos/github) · [Azure Repos branch policies](https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies)
