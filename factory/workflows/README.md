# Factory status

The Factory page reads one document that this app's own server builds when the page asks for it.
No workflow, no Labs setting and no other program of this app has to run first. The `factory.status`
RPC runs `collectStatus` (`lib/factory-status.ts`), keeps the answer in memory for about 20 seconds,
starts one collection at a time, and keeps the last document if a read fails, so a bad source never
blanks the page. After a failed collection it waits 30 seconds before trying again. Pull requests are
read at most every 3 minutes.

## Set up

List the projects whose pull requests to follow in `~/.infinitearch/factory/projects.json`. This file
stays out of the repo, because the repo is public. The threads, workers and worktrees come from the
app itself and need no list.

```json
{
  "mac": "A name for this Mac",
  "projects": [
    { "key": "almanac", "name": "Almanac", "repo": "example-org/almanac", "root": "almanac" }
  ]
}
```

`key` uses letters, digits and `-`. `repo` is `owner/name` on GitHub. `root` is an optional folder
name under `~/Code`; without it, the repository name is used. One bad entry refuses the whole file,
and the Factory page says so.

## What it reads

| Source                                                                           | Gives                                                                                                  |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `infinitearch-factory project list --json`                                       | each project's folder, to name a thread's project                                                      |
| `infinitearch-factory thread list --all-projects --subagents --detail=12 --json` | every thread; the 12 newest also give branch, worktree and last reply                                  |
| `infinitearch-factory workflow list --limit=50 --json`                           | this app's workflow runs                                                                               |
| `git worktree list --porcelain`, in each project folder                          | checkout names and branches                                                                            |
| `gh pr list`, for each listed project                                            | pull requests                                                                                          |
| `factory-probe`, from the agent kit                                              | crew capacity, at most every 15 minutes, one tiny paid prompt to each crew, never waited for by a read |

`infinitearch-factory` is this app's own command (`~/.local/bin/infinitearch-factory`). It signs in to
the running server as a local MCP client, so no key is stored or passed. The collector sets
`T3CODE_CLI_READ_ONLY=true`, which makes that session read-only (it can not change anything, but it can
read whatever a read-only client can: threads, projects, workflow runs and the workflow store, issues,
pull requests, CI logs and the MCP server list) and lasts 5 minutes, and starts it with a short environment: the home folder,
the app's base folder and that flag. A command that runs too long gets SIGTERM, so it can revoke its
session, and SIGKILL 3 seconds later. Each collection still leaves three revoked session rows in the
server's auth table, which the auth layer does not prune.

How a thread becomes a row:

- Every thread is an agent. A thread with a parent carries `parentKey`. Rows hold only hashed keys,
  never the app's own thread, project or worktree ids or paths.
- A subagent thread (a delegated one) is a worker, and belongs to the run of the thread that
  delegated it: that thread is listed in `runs`, named by its title, with the wave its title names.
  Its state is its stage: running is
  building, a question for the person is needs-you, completed is done, failed is failed, cancelled
  or interrupted is stopped.
- A thread that was not read in full has no worktree and no last reply: the page shows them as not
  collected.

The probe re-reads only the crews and its answers join the next collection. A "check now" can ask for
another only every 2 minutes, and that limit is kept in memory, so a restart of the server clears it.
The probe runs from `~/Code/infinitearch-agent-kit/bin`, a folder your own account can write to, which
is acceptable on a Mac with one user.

A worker that is still open is flagged as stalled after 30 minutes without an update.

A source that fails is marked in the document with a category. Its error text is never kept.

The document is built in memory and never written to disk. The Factory page reads it through the
server RPC `factory.status`. It holds no key and no thread, project or run id. Messages, titles and probe text are shortened, and anything that looks like a key is
removed. It stays under 64 KB: the oldest rows go first, and `omitted` counts them.

`apps/web/src/factory/types.ts` is the contract. Change it together with
`lib/factory-status.ts`; `apps/web/src/factory/types.test.ts` runs one against the other.

## Known limits

- The revoked `auth_sessions` rows that collector sessions leave are not pruned yet (follow-up).
- The `refresh()` limit and the 15 minute probe limit are kept in memory, so a server restart resets them.

## PR gate comments

The Foreman or Integrator posts one exact line on each factory PR:
`factory-gates: builder=<family> reviewer=<family> verdict=<PASS|FAIL|PENDING> security=<PASS|BLOCK|PENDING|NA> design=<PASS|FAIL|PENDING|NA> qa=<PASS|FAIL|PENDING|NA> spine=<yes|no>`.
Only the latest matching line is stored. Free text and unknown values are dropped or normalized.
Verdict, security, design, and QA values are case-sensitive; lowercase forms normalize to pending.

## Optional workflows

`factory-status.ts` and `factory-publish.ts` are no longer needed for the Factory page. They stay for a
Mac that wants the document written to the workflow store (`t3 workflow store list factory.`), and
`factory-publish.ts` reads that stored document, so a Mac that publishes to the others runs both. To use
them, turn on **Labs > Workflows** and copy them into the app's workflow folder, with the whole `lib`
folder, because they import it as `./lib/...`:

```sh
mkdir -p ~/.infinitearch-factory/workflows
cp -R factory/workflows/lib ~/.infinitearch-factory/workflows/
cp factory/workflows/factory-status.ts factory/workflows/factory-publish.ts ~/.infinitearch-factory/workflows/
```

A plain `t3` server uses `~/.t3/workflows` unless `T3CODE_HOME` or `T3CODE_WORKFLOWS` is set.

## Publishing to the other Macs (`factory-publish.ts`)

A workflow copies a trimmed `factory.status` to the private `factory-status` branch of
`Rla102277/ArchambaultAi`, as `<mac-label>.json`, so the other Macs can show it read-only. It runs
every 5 minutes, writes only when the stored document is newer than the last one published
(`factory.publish.at`), and skips a document marked `synthetic`. It is one-way: no Mac controls another.

1. Name this Mac with a label of `a-z`, `0-9` and `-`, up to 24 characters, in
   `~/.infinitearch/factory/mac.json` as `{ "label": "mbp" }`. Without that file the `mac` of
   `projects.json` is used when it fits the same rule. With neither, nothing is published.
2. Install both workflows as above.

The Mac's existing `gh` sign-in does the writing. If `gh` needs a sign-in (exit 4), the run ends
without publishing and tries again 5 minutes later. The file holds counts, states, crews, pull request
numbers and gates, ages and the titles of what needs you; no agent or worker message, branch or link.

`lib/other-macs.ts` has `readOtherMacs`, which reads the other Macs' files and returns each with its
age. Nothing calls it yet.
