# CI deploy

The `deploy` job in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)
sends each green `main` release to the VPS and activates it there.
It joins the tailnet as an ephemeral node tagged `tag:ci` and streams
`emotiona-release.tar.gz` over SSH to the `emotiona-deploy` forced command
described in [`deploy/vps/README.md`](../vps/README.md).

The job is skipped until the repository variable `EMOTIONA_DEPLOY_ENABLED` is
`true`. Leave it unset until hosting/8 authorizes the first deploy.

## Owner setup

Do these once, in this order. Nothing here goes into Git. The tailnet policy
comes first, so the OAuth client never exists while `tag:ci` could reach more
than SSH on the server.

### 1. Narrow the tailnet policy

Before adding anything, make sure no rule would also apply to `tag:ci`:

- **Allow-all rules.** The default policy has a grant with `"src": ["*"]` and
  `"dst": ["*"]`. `*` includes tagged nodes, so `tag:ci` could then reach every
  port on every machine. Narrow its `src` to `autogroup:member` (or to named
  users).
- **Other rules naming tags.** Any rule whose `src` is `autogroup:tagged`, `*`,
  or a group that contains `tag:ci` also applies to CI nodes.
- **SSH rules.** CI uses OpenSSH, not Tailscale SSH. No entry in the `ssh`
  section should list `tag:ci` or `*` as its source.
- **Tailnet Lock.** If Tailnet Lock is on, the OAuth client cannot add nodes;
  tell the coordinator, because the job would need a pre-signed key instead.

### 2. Add the CI rule

Add the following to the tailnet policy file, merging each key into the one
that already exists, and save. The server is named by its tailnet IP through a
`hosts` alias, so the rule cannot match any other machine.

```jsonc
"tagOwners": {
  "tag:ci": ["autogroup:admin"],
},
"hosts": {
  "emotiona-vps": "100.69.210.5",
},
"grants": [
  // GitHub Actions deploys reach only SSH, over TCP, on the Emotiona server.
  { "src": ["tag:ci"], "dst": ["emotiona-vps"], "ip": ["tcp:22"] },
],
"tests": [
  {
    "src": "tag:ci",
    "accept": ["100.69.210.5:22"],
    "deny": ["100.69.210.5:80", "100.69.210.5:443", "100.69.210.5:8080"],
  },
],
```

The `tests` block makes the save fail if `tag:ci` can reach the server's web
ports, which catches an allow-all rule that step 1 missed.

### 3. Tailscale OAuth client

Only after the policy above is saved, open **Settings → Trust credentials**
(OAuth clients) in the Tailscale admin console and create a client for GitHub
Actions:

- **Scope:** `auth_keys` with write access. Grant no other scope.
- **Tags:** `tag:ci` only.

Copy the client ID and secret into the GitHub environment in step 4. The job
uses `tailscale/github-action` v4.4.0, pinned to commit
`064b10558093f38325e838ddea35486bdc6b1d5c`. It creates an ephemeral,
pre-approved node for each run and logs it out when the job ends, so CI nodes
disappear from the machine list by themselves.

### 4. GitHub `production` environment

In the repository's **Settings → Environments**, create `production`:

- **Deployment branches and tags:** "Selected branches and tags", with the
  single rule `main`. Pull request runs then cannot read its secrets.
- **Required reviewers and wait timer:** none, so merges deploy unattended.

Environment secrets:

| Secret                    | Value                                                             |
| ------------------------- | ----------------------------------------------------------------- |
| `TS_OAUTH_CLIENT_ID`      | The OAuth client ID from step 3.                                  |
| `TS_OAUTH_SECRET`         | The OAuth client secret from step 3.                              |
| `EMOTIONA_DEPLOY_SSH_KEY` | The whole private key file `~/.ssh/emotiona_deploy_ed25519`.      |

Set the key from a file so it is never printed or pasted:

```sh
gh secret set EMOTIONA_DEPLOY_SSH_KEY --env production < ~/.ssh/emotiona_deploy_ed25519
```

The key must have no passphrase. Its public fingerprint, from
`ssh-keygen -lf ~/.ssh/emotiona_deploy_ed25519.pub`, is
`SHA256:h3fma2jbyopf62Jw8msEjAOzKXkzUP4o6IL2+bAYZWU`.

Environment variables (not secrets, because neither value is sensitive):

| Variable                      | Value                                                        |
| ----------------------------- | ------------------------------------------------------------ |
| `EMOTIONA_DEPLOY_HOST`        | `100.69.210.5`                                               |
| `EMOTIONA_DEPLOY_KNOWN_HOSTS` | One line: `100.69.210.5 ssh-ed25519 <base64 host key>`       |

Get the known-hosts line from a machine on the tailnet and check its
fingerprint before saving it:

```sh
ssh-keyscan -t ed25519 100.69.210.5 2>/dev/null > emotiona-known-hosts
ssh-keygen -lf emotiona-known-hosts
# Must print: 256 SHA256:inKH0aEzcHCWEF6mM2DBGQVf/9Mxl+MePXpccvpW/8Y 100.69.210.5 (ED25519)
gh variable set EMOTIONA_DEPLOY_KNOWN_HOSTS --env production < emotiona-known-hosts
```

SSH runs with strict host key checking against that line only.

### 5. The switch

`EMOTIONA_DEPLOY_ENABLED` is a **repository** variable, not an environment
variable, because the job's `if` is evaluated before the environment loads.
It stays unset until hosting/8. Setting it to `true` makes the next push to
`main` deploy.

## How the job runs

The job runs only on pushes to `main`, after `release` succeeds, when
`EMOTIONA_DEPLOY_ENABLED` is `true`. Runs share the `emotiona-production`
concurrency group with `queue: max`, so they wait in order instead of
cancelling each other. [`deploy.sh`](deploy.sh) does the work:

1. `deploy.sh current` skips the run when `main` has moved past its commit.
   It runs before the job downloads the release or joins the tailnet. A failed
   GitHub API call fails the job; it never counts as superseded.
2. The job downloads the `release` job's artifact and joins the tailnet.
3. `deploy.sh activate` checks that the archive's `release.txt` is the commit
   and hashes the archive's `web/sign-in.html`. It writes the key to a private
   temporary directory that is deleted on exit, checks `main` once more, and
   streams the archive to `activate <sha>-<artifact id>` with strict host key
   checking and a 300-second limit.
4. It fails on any non-zero activation status, naming it: 1 failed and rolled
   back or had no previous release, 2 rollback failed, 64 usage, 65 archive
   rejected, 75 lock held, 126 refused, 255 SSH failure. On 0 it requires the
   last line to be
   `activated <sha>-<artifact id> release=<sha> index-sha256=<hex>`, with the
   hash of the archive's `web/sign-in.html`.
5. It polls `$PUBLIC_URL` (`https://emotiona.app`) from the runner until the
   site serves this release, for up to 90 seconds with a 5-second pause
   (`PUBLIC_CHECK_TIMEOUT` and `PUBLIC_CHECK_INTERVAL` change both). Each attempt
   needs `GET /api/health` to return exactly `{"status":"ok","release":"<sha>"}`
   and a signed-out `GET /` to hash to the archive's `web/sign-in.html`, both
   in the same attempt. Requests send `Cache-Control: no-cache`. No request or
   pause runs past the deadline.

Before step 4, the job checks the helper. The helper prints
`helper activate-release sha256=<hash>` first. The job compares that hash with
`deploy/vps/activate-release.sh` at the deploying commit. A missing line or a
different hash fails the job with exit 3 and a message to re-run
`deploy/vps/install.sh` as [`deploy/vps/README.md`](../vps/README.md) describes.
The helper still activates and verifies on its own, so the release is either
live and healthy or rolled back. If activation also failed, the job prints the
helper error as an extra line and exits with the activation status.

Exit codes of `deploy.sh activate`, besides the activation statuses above:

| Code | Meaning                                                                      |
| ---- | ---------------------------------------------------------------------------- |
| 3    | The VPS helper differs from `deploy/vps/activate-release.sh` at this commit. |
| 4    | `$PUBLIC_URL` did not serve this release before the deadline.                |

On a failed public check the error names what was last seen: the first 200
characters of the health body, that the page hash differed, or that a request
failed. The superseded skip before SSH makes no public check.

The page is set once, as `EMOTIONA_INDEX_PAGE: web/sign-in.html` in the job.
Signed-out visitors get only the sign-in page, so activation serves it at `/`
and reports its hash as `index-sha256`.

## Tests

```sh
bash deploy/ci/test-deploy.sh
```

The tests run `deploy.sh` against stub `gh`, `ssh` and `curl` programs and need
only bash, coreutils, gzip and GNU tar. They cover a `main` ref that moved before
each check, API failures, every activation status, wrong result lines, the
stale-helper check (missing line, wrong hash, with and without a failed
activation), the public checks (success, a release that propagates late, health
or page mismatches, failing requests, the deadline, no checks after a skip or a
failed activation), input validation including `PUBLIC_URL`, key file
permissions and removal, and that the key is never printed. CI runs them and
`shellcheck deploy/ci/*.sh` in the `check` job.

`actionlint` 1.7.12 does not know the `queue` concurrency key yet, so lint the
workflow with `-ignore 'unexpected key "queue" for "concurrency" section'`.
