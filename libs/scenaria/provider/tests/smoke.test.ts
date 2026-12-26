import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { z } from 'zod';
import { CropTransform } from '../../contracts/index.ts';
import { createComfyProvider, ProviderError } from '../index.ts';
import { recordSmoke } from '../smoke-record.ts';
import { endpoint } from './endpoint.ts';
import { promiseOf } from '../../testing/async.ts';

const size = { width: 32, height: 32 };
const input = {
  requestId: 'prop', workflow: { id: 'biref-cut', version: 'v4' },
  operation: { kind: 'extract' as const, dimensions: size, sourceId: 'painting', region: { x: 0, y: 0, ...size } },
};

void test('smoke records the request before dispatch and keeps the provider matte beside the processed prop', async t => {
  const root = mkdtempDisposableSync(join(tmpdir(), 'scenaria-proof-'));
  t.after(() => root.remove());
  const read = (suffix: string) => readFileSync(join(root.path, 'prop' + suffix));
  const matte = await sharp({ create: { ...size, channels: 3, background: '#777' } }).png().toBuffer();
  const { origin, requests } = await endpoint(t, matte, 'flux1-dev-fp8.safetensors');
  const source = new Uint8Array(32 * 32 * 4).fill(255);
  const provider = createComfyProvider(origin, { resolve: () => promiseOf(() => ({ source })) });
  await recordSmoke(root.path, input, async () => {
    assert.deepEqual(JSON.parse(read('-request.json').toString()), input);
    return provider.run(input, new AbortController().signal);
  });
  const record = z.object({ outcome: z.string(), lightingClearance: z.string(), crop: CropTransform })
    .parse(JSON.parse(read('.json').toString()));
  assert.equal(record.outcome, 'success');
  assert.equal(record.lightingClearance, 'tight');
  assert.deepEqual(record.crop.region, input.operation.region);
  assert.deepEqual(read('-original.png'), matte);
  assert.notDeepEqual(read('.png'), matte);
  assert.equal(requests.filter(r => r.pathname === '/prompt').length, 1);
});

void test('smoke retains the request and failure without retrying or fabricating a PNG', async t => {
  const root = mkdtempDisposableSync(join(tmpdir(), 'scenaria-proof-'));
  t.after(() => root.remove());
  const error = new ProviderError('interrupted', 'Lost response');
  let calls = 0;
  await assert.rejects(recordSmoke(root.path, input, () => {
    return promiseOf(() => {
      calls++;
      throw error;
    });
  }), e => e === error);
  assert.equal(calls, 1);
  const read = (name: string): unknown => JSON.parse(readFileSync(join(root.path, name), 'utf8'));
  assert.deepEqual(read('prop-request.json'), input);
  const record = z.object({ outcome: z.string(), error: z.object({ kind: z.string(), message: z.string() }) }).parse(read('prop.json'));
  assert.equal(record.outcome, 'error');
  assert.equal(record.error.kind, 'interrupted');
  assert.equal(record.error.message, error.message);
  assert.equal(existsSync(join(root.path, 'prop-original.png')), false);
});

void test('smoke preserves the original concept PNG before running the layer requests', async t => {
  const root = mkdtempDisposableSync(join(tmpdir(), 'scenaria-proof-'));
  t.after(() => root.remove());
  const png = await sharp({ create: { ...size, channels: 3, background: '#468' } }).png().toBuffer();
  const { provider } = await endpoint(t, png, 'flux1-dev-fp8.safetensors');
  const concept = {
    requestId: 'painting', workflow: { id: 'flux-concept', version: 'v1' },
    operation: { kind: 'concept' as const, dimensions: size, prompt: 'Coast', references: [] },
  };
  await recordSmoke(root.path, concept, () => provider.run(concept, new AbortController().signal));
  assert.deepEqual(readFileSync(join(root.path, 'painting-original.png')), png);
});

function smoke(args: string[], ci: string) {
  return spawnSync(process.execPath, ['../../libs/scenaria/provider/layer-smoke.ts', ...args], {
    encoding: 'utf8', env: { ...process.env, CI: ci, SCENARIA_COMFY_ORIGIN: ci ? 'http://127.0.0.1:1' : '' },
  });
}

void test('layer smoke refuses live CI and missing opt-in before dispatch', () => {
  for (const [args, ci] of [[['--live'], 'true'], [[], ''], [['--live'], '']] as const) {
    const run = smoke([...args], ci);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /explicit local smoke/);
  }
});

void test('offline smoke validates both documented prompt sets and current workflows', () => {
  const proof = readFileSync(new URL('../layer-proof.md', import.meta.url), 'utf8');
  const run = smoke(['--dry-run'], 'true');
  assert.equal(run.status, 0, run.stderr);
  for (const line of proof.split(/\r?\n/)) {
    if (line.startsWith('> ')) assert.ok(run.stdout.includes(line.slice(2)), line);
  }
  for (const theme of ['harbor', 'desert']) {
    for (const [operation, workflow, version] of [
      ['corrected', 'guided-mask', 'v2'], ['tight', 'flux-plate', 'v6'],
      ['left', 'biref-cut', 'v4'], ['empty', 'flux-empty', 'v2'],
      ['variant', 'flux-variant', 'v4'], ['frame-variant', 'flux-variant', 'v1'],
    ] as const) {
      const expected = theme + '-' + operation + ' ' + workflow + '/' + version;
      assert.ok(run.stdout.includes(expected + ' '), expected);
    }
  }
  for (const seed of [718203, 718204, 718205, 718206, 718207, 718208, 718209, 718210]) {
    assert.ok(run.stdout.includes(String(seed)));
  }
});
