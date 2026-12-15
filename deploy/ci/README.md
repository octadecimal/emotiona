# CI deploy

The `deploy` job in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)
sends each green `main` release to the VPS and activates it there.
It joins the tailnet as an ephemeral node tagged `tag:ci` and streams
`emotiona-release.tar.gz` over SSH to the `emotiona-deploy` forced command
described in [`deploy/vps/README.md`](../vps/README.md).

The job is skipped until the repository variable `EMOTIONA_DEPLOY_ENABLED` is
`true`. Leave it unset until hosting/8 authorizes the first deploy.

## Owner setup

Do these once, in this order. Nothing here goes into Git.

### 1. Tailscale OAuth client

In the Tailscale admin console, under **Settings → Trust credentials** (OAuth
clients), create a client for GitHub Actions:

- **Scope:** `auth_keys` with write access. Grant no other scope.
- **Tags:** `tag:ci` only. Add the `tagOwners` entry in step 2 first, or the
  console cannot offer the tag.

Copy the client ID and secret into the GitHub environment in step 3. The job
uses `tailscale/github-action` v4.4.0, pinned to commit
`064b10558093f38325e838ddea35486bdc6b1d5c`. It creates an ephemeral,
pre-approved node for each run and logs it out when the job ends, so CI nodes
disappear from the machine list by themselves.

### 2. Tailnet policy

Add the following to the tailnet policy file, merging each key into the one
that already exists. The server is named by its tailnet IP through a `hosts`
alias, so the rule cannot match any other machine.

```jsonc
"tagOwners": {
  "tag:ci": ["autogroup:admin"],
},
"hosts": {
  "emotiona-vps": "100.69.210.5",
},
"grants": [
  // GitHub Actions deploys reach only SSH on the Emotiona server.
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

If the policy still uses `acls` instead of `grants`, the equivalent rule is
`{ "action": "accept", "src": ["tag:ci"], "dst": ["emotiona-vps:22"] }`.

Then check that `tag:ci` gets nothing else:

- **Allow-all rules.** The default policy has a grant with `"src": ["*"]` and
  `"dst": ["*"]`, or an ACL with `"src": ["*"]` and `"dst": ["*:*"]`. `*`
  includes tagged nodes, so `tag:ci` could then reach every port on every
  machine. Narrow its `src` to `autogroup:member` (or to named users) before
  creating the OAuth client.
- **Other rules naming tags.** Any rule whose `src` is `autogroup:tagged`, `*`,
  or a group that contains `tag:ci` also applies to CI nodes.
- **SSH rules.** CI uses OpenSSH, not Tailscale SSH. No entry in the `ssh`
  section should list `tag:ci` or `*` as its source.
- **Tailnet Lock.** If Tailnet Lock is on, the OAuth client cannot add nodes;
  tell the coordinator, because the job would need a pre-signed key instead.

The policy file's `tests` block above fails to save if `tag:ci` can reach the
server's web ports, which catches a leftover allow-all rule.

### 3. GitHub `production` environment

In the repository's **Settings → Environments**, create `production`:

- **Deployment branches and tags:** "Selected branches and tags", with the
  single rule `main`. Pull request runs then cannot read its secrets.
- **Required reviewers and wait timer:** none, so merges deploy unattended.

Environment secrets:

| Secret                    | Value                                                             |
| ------------------------- | ----------------------------------------------------------------- |
| `TS_OAUTH_CLIENT_ID`      | The OAuth client ID from step 1.                                  |
| `TS_OAUTH_SECRET`         | The OAuth client secret from step 1.                              |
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

### 4. The switch

`EMOTIONA_DEPLOY_ENABLED` is a **repository** variable, not an environment
variable, because the job's `if` is evaluated before the environment loads.
It stays unset until hosting/8. Setting it to `true` makes the next push to
`main` deploy.
