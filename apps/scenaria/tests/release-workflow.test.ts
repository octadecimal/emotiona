import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

export const DEPLOY_ENABLED_VAR = 'SCENARIA_DEV_DEPLOY_ENABLED';

const EXPECTED_PATHS = [
  'github.repository',
  'github.event_name',
  'github.ref',
  'needs.check.result',
  'needs.recovery.result',
  `vars.${DEPLOY_ENABLED_VAR}`,
] as const;

type GuardPath = (typeof EXPECTED_PATHS)[number];

export interface GuardClause {
  path: GuardPath;
  literal: string;
}

export interface DeployGuardContext {
  github: { repository: string; event_name: string; ref: string };
  needs: { check: { result: string }; recovery: { result: string } };
  vars: Record<string, string | undefined>;
}

export interface DeployGuardOverrides {
  github?: Partial<DeployGuardContext['github']>;
  needs?: {
    check?: Partial<DeployGuardContext['needs']['check']>;
    recovery?: Partial<DeployGuardContext['needs']['recovery']>;
  };
  vars?: Record<string, string | undefined>;
}

const plansWorkflowUrl = new URL('../.github/workflows/plans.yml', import.meta.url);
const CLAUSE_PATTERN = /^([A-Za-z_][A-Za-z0-9_.]*)\s*==\s*'([^']*)'$/;

function indentOf(line: string): number {
  let n = 0;
  while (n < line.length && line[n] === ' ') n += 1;
  return n;
}

export function readPlansWorkflow(): string {
  return readFileSync(plansWorkflowUrl, 'utf8');
}

function extractDeployDevCondition(workflowSource: string): string {
  const lines = workflowSource.replaceAll('\r\n', '\n').split('\n');
  const jobsLines = lines.flatMap((line, i) => (/^jobs:\s*(?:#.*)?$/.test(line) ? [i] : []));
  assert.equal(jobsLines.length, 1, 'Expected exactly one top-level jobs section');

  let jobLine = -1;
  let jobIndent = -1;
  for (let i = jobsLines[0]! + 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = indentOf(line);
    if (indent === 0) break;
    if (jobIndent === -1) jobIndent = indent;
    if (indent === jobIndent && /^deploy_dev:\s*(?:#.*)?$/.test(trimmed)) {
      assert.equal(jobLine, -1, 'Duplicate deploy_dev job');
      jobLine = i;
    }
  }
  assert.notEqual(jobLine, -1, 'Missing deploy_dev job');

  let fieldIndent = -1;
  let condition: string | undefined;
  for (let i = jobLine + 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = indentOf(line);
    if (indent <= jobIndent) break;
    if (fieldIndent === -1) fieldIndent = indent;
    if (indent !== fieldIndent || !trimmed.startsWith('if:')) continue;

    assert.equal(condition, undefined, 'Duplicate if field on deploy_dev');
    assert.match(trimmed, /^if:\s*>-\s*$/, `deploy_dev.if must use a bare >- block scalar, got: ${trimmed}`);

    const block: string[] = [];
    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j]!;
      if (!next.trim()) {
        block.push('');
        continue;
      }
      if (indentOf(next) <= fieldIndent) break;
      block.push(next);
    }
    while (block.length > 0 && block.at(-1) === '') block.pop();
    assert.ok(block.length > 0, 'Empty deploy_dev.if block');

    const contentIndent = indentOf(block[0]!);
    assert.ok(contentIndent > fieldIndent, 'Invalid deploy_dev.if block indentation');
    const folded = block.map(blockLine => {
      assert.ok(blockLine.trim().length > 0, 'Blank line inside deploy_dev.if block is not allowed');
      assert.equal(indentOf(blockLine), contentIndent, 'Inconsistent indentation in deploy_dev.if block');
      return blockLine.slice(contentIndent).trim();
    });
    condition = folded.join(' ');
    i += block.length;
  }

  assert.ok(condition !== undefined, 'Missing if field on deploy_dev');
  assert.ok(!condition.includes('${{') && !condition.includes('}}'), 'deploy_dev.if must not use ${{ }}');
  return condition;
}

export function parseDeployDevGuard(workflowSource: string): GuardClause[] {
  const rawClauses = extractDeployDevCondition(workflowSource).split('&&');
  assert.equal(
    rawClauses.length,
    EXPECTED_PATHS.length,
    `Expected ${EXPECTED_PATHS.length} &&-joined comparisons, got ${rawClauses.length}`,
  );
  const expected = new Set<string>(EXPECTED_PATHS);
  const seen = new Set<string>();
  return rawClauses.map(raw => {
    const match = CLAUSE_PATTERN.exec(raw.trim());
    assert.ok(match, `Unsupported clause in deploy_dev.if: ${raw.trim()}`);
    const path = match[1]!;
    assert.ok(expected.has(path) && !seen.has(path), `Unexpected or duplicate path: ${path}`);
    seen.add(path);
    return { path: path as GuardPath, literal: match[2]! };
  });
}

function resolveGuardPath(context: DeployGuardContext, path: GuardPath): string {
  if (path === 'github.repository') return context.github.repository;
  if (path === 'github.event_name') return context.github.event_name;
  if (path === 'github.ref') return context.github.ref;
  if (path === 'needs.check.result') return context.needs.check.result;
  if (path === 'needs.recovery.result') return context.needs.recovery.result;
  return context.vars[DEPLOY_ENABLED_VAR] ?? '';
}

export const allowedDeployContext: DeployGuardContext = {
  github: { repository: 'octadecimal/scenaria', event_name: 'push', ref: 'refs/heads/master' },
  needs: { check: { result: 'success' }, recovery: { result: 'success' } },
  vars: { [DEPLOY_ENABLED_VAR]: 'true' },
};

export function buildDeployGuardContext(overrides: DeployGuardOverrides = {}): DeployGuardContext {
  return {
    github: { ...allowedDeployContext.github, ...overrides.github },
    needs: {
      check: { ...allowedDeployContext.needs.check, ...overrides.needs?.check },
      recovery: { ...allowedDeployContext.needs.recovery, ...overrides.needs?.recovery },
    },
    vars: overrides.vars ? { ...overrides.vars } : { ...allowedDeployContext.vars },
  };
}

export function evaluateDeployDevGuard(
  overrides: DeployGuardOverrides = {},
  workflowSource: string = readPlansWorkflow(),
): boolean {
  const clauses = parseDeployDevGuard(workflowSource);
  const context = buildDeployGuardContext(overrides);
  return clauses.every(
    ({ path, literal }) => resolveGuardPath(context, path).toLowerCase() === literal.toLowerCase(),
  );
}

test('deploy_dev workflow guard allows only enabled master pushes on octadecimal/scenaria after green checks', () => {
  const workflow = readPlansWorkflow();
  assert.equal(evaluateDeployDevGuard({}, workflow), true);

  const denied: Array<[string, DeployGuardOverrides]> = [
    ['old repository', { github: { repository: 'octadecimal/scenerra' } }],
    ['unrelated repository', { github: { repository: 'other/scenaria' } }],
    ['pull request event', { github: { event_name: 'pull_request' } }],
    ['manual dispatch event', { github: { event_name: 'workflow_dispatch' } }],
    ['non-master branch', { github: { ref: 'refs/heads/main' } }],
    ['feature branch', { github: { ref: 'refs/heads/scenaria-rename-3' } }],
    ['tag ref', { github: { ref: 'refs/tags/v1.0.0' } }],
    ['failed check job', { needs: { check: { result: 'failure' } } }],
    ['cancelled check job', { needs: { check: { result: 'cancelled' } } }],
    ['skipped check job', { needs: { check: { result: 'skipped' } } }],
    ['failed recovery job', { needs: { recovery: { result: 'failure' } } }],
    ['cancelled recovery job', { needs: { recovery: { result: 'cancelled' } } }],
    ['skipped recovery job', { needs: { recovery: { result: 'skipped' } } }],
    ['switch unset', { vars: {} }],
    ['only the old switch on', { vars: { SCENERRA_DEV_DEPLOY_ENABLED: 'true' } }],
    ['switch false', { vars: { [DEPLOY_ENABLED_VAR]: 'false' } }],
    ['switch empty', { vars: { [DEPLOY_ENABLED_VAR]: '' } }],
    ['switch non-true string', { vars: { [DEPLOY_ENABLED_VAR]: '1' } }],
  ];
  for (const [label, overrides] of denied) {
    assert.equal(evaluateDeployDevGuard(overrides, workflow), false, `expected skip for ${label}`);
  }
});

test('deploy_dev workflow guard rejects weakened YAML forms, mixed-type comparisons, and extra operators', () => {
  const normalized = readPlansWorkflow().replaceAll('\r\n', '\n');
  const body = [
    "      github.repository == 'octadecimal/scenaria' &&",
    "      github.event_name == 'push' && github.ref == 'refs/heads/master' &&",
    "      needs.check.result == 'success' && needs.recovery.result == 'success' &&",
    `      vars.${DEPLOY_ENABLED_VAR} == 'true'`,
  ].join('\n');
  const currentIf = `    if: >-\n${body}`;
  assert.ok(normalized.includes(currentIf), 'expected checked-in deploy_dev.if block');

  const replaceIf = (replacement: string) => normalized.replace(currentIf, replacement);
  const appendIf = (suffix: string) => replaceIf(`${currentIf}\n      ${suffix}`);
  const mutations: Array<[string, string]> = [
    ['folded scalar > wrapping ${{ ... }}', replaceIf(`    if: >\n      \${{\n${body}\n      }}`)],
    ['literal scalar | wrapping ${{ ... }}', replaceIf(`    if: |\n      \${{\n${body}\n      }}`)],
    ['bare >- containing ${{ ... }}', replaceIf(`    if: >-\n      \${{\n${body}\n      }}`)],
    ['folded scalar > without chomp', replaceIf(`    if: >\n${body}`)],
    ['literal scalar |-', replaceIf(`    if: |-\n${body}`)],
    ['multi-line plain scalar adding ||', replaceIf(`    if: ${body.trimStart()}\n      || github.event_name == 'push'`)],
    ['blank line in >- block followed by ||', replaceIf(`${currentIf}\n\n      || github.event_name == 'push'`)],
    ['mixed-type || vars == null', appendIf(`|| vars.${DEPLOY_ENABLED_VAR} == null`)],
    ['mixed-type || vars == false', appendIf(`|| vars.${DEPLOY_ENABLED_VAR} == false`)],
    ['unquoted boolean literal', replaceIf(currentIf.replace("== 'true'", '== true'))],
    ['added || for unlisted event_name schedule', appendIf("|| github.event_name == 'schedule'")],
    ['parenthesized clause', replaceIf(currentIf.replace("github.repository == 'octadecimal/scenaria'", "(github.repository == 'octadecimal/scenaria')"))],
    ['function call in condition', replaceIf(currentIf.replace("needs.check.result == 'success'", 'always()'))],
    ['missing required comparison', replaceIf(currentIf.replace(" && needs.recovery.result == 'success'", ''))],
    ['extra unexpected comparison', appendIf("&& vars.EXTRA_FLAG == 'true'")],
  ];
  for (const [label, mutated] of mutations) {
    assert.throws(() => parseDeployDevGuard(mutated), `expected rejection for ${label}`);
  }
});
