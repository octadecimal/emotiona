# Scenaria contributor guide

Read the [design brief](../../docs/scenaria/design/README.md) for the product decisions,
first milestone, mockups, and feasibility findings. Start planning work at the
[planning index](../../docs/plans.md), then read the relevant plans and their
dependencies.

The product is Scenaria and the repository is `octadecimal/scenaria`. Use
`scenaria` in every new name. The product's earlier name remains only where
the [rename plan](../../docs/plans/scenaria-rename.md#scope) lists an exception, such
as history, redirects and reading old recovery points.

## Backward compatibility

Avoid backward compatibility by default while Scenaria is in early development.
Update callers and tests together when changing a contract. Do not add or retain
legacy code paths, shims, or migrations solely to support earlier test builds.
If you’re unsure whether compatibility is needed, ask the owner before proceeding.
Deleting user data requires separate authorization.

## Changing generation defaults

Use successful feasibility studies as baselines for the behavior they
demonstrated. Distinguish recommendations from approved decisions. For
example, [Moonlit Cove](../../docs/scenaria/design/README.md#d10--decomposition-evidence)
generated the background and movable layers without concept pixels. It
showed that moving props revealed intact scenery. The composition still
differed from the concept after manual adjustments.

Before replacing a validated approach, compare the original method and
the alternative on the same scenes with the same acceptance criteria.
Record the inputs, manual steps, results and trade-offs in the relevant
plan. Update the design decision and its rationale before changing the
production default. Keep engineering results separate from artist acceptance.

## Checks

From the repository root, run `npm run upshot -- plans check` with Node.js 24
and npm 11 or later. The first run needs access to GitHub to fetch the revision
pinned in [package.json](package.json). For slice state and readiness, run
`npm run upshot -- plans status` and `npm run upshot -- plans ready`.

Run `node tools/check-mockups.mjs` to check local mockup links, inline resources,
and JavaScript syntax. Keep mockups self-contained using synthetic data. Record
only owner-approved states as accepted, and identify exploratory states as such.

When introducing TypeScript, enable `strict`, `noUncheckedIndexedAccess`, and
`exactOptionalPropertyTypes`. Use synthetic fixtures in CI.

Run both checks before pushing. The Plans workflow runs them on pull requests
to the protected default branch. After the first successful run and before
the first merge, add the GitHub Actions `check` job as a required status check
while preserving existing branch protection. Merge requires the owner's
explicit approval of the revision and hands-on testing for changes to behavior.
Deployment requires separate authorization. Use Conventional Commits without
attribution trailers.
