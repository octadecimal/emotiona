import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

void test('Scenaria workers pick distinct ports outside the automatic range', () => {
  const moduleUrl = new URL('./scenaria-test-port.ts', import.meta.url).href;
  const script = `
    import { freePort } from ${JSON.stringify(moduleUrl)};
    const ports = await Promise.all([freePort(), freePort()]);
    console.log(ports.join(' '));
  `;
  const ports = [undefined, '0', '1'].flatMap(index => execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8', env: { ...process.env, TEST_PARALLEL_INDEX: index },
  }).trim().split(' ').map(Number));

  assert.ok(ports.every(port => port > 1024 && port < 32768), `Ports in the automatic range: ${ports.join(', ')}`);
  assert.equal(new Set(ports).size, ports.length);
});

void test('a Scenaria port block wraps and exhausts without reissuing ports', async t => {
  const previousIndex = process.env.TEST_PARALLEL_INDEX;
  process.env.TEST_PARALLEL_INDEX = '19';
  t.after(() => {
    if (previousIndex === undefined) delete process.env.TEST_PARALLEL_INDEX;
    else process.env.TEST_PARALLEL_INDEX = previousIndex;
  });
  t.mock.method(Math, 'random', () => 0.5);
  const { freePort } = await import('./scenaria-test-port.ts');

  const blockStart = 32_240;
  const midpoint = 32_496;
  const blockEnd = 32_752;
  const first = await freePort();
  assert.ok(first >= midpoint && first < blockEnd, 'starts in the upper half of the block');
  const ports = new Set([first]);
  for (let attempt = 1; attempt <= 512; attempt++) {
    let port: number;
    try {
      port = await freePort();
    } catch (error) {
      assert.match(String(error), /Scenaria test port block .* is exhausted/);
      assert.ok([...ports].some(port => port < midpoint), 'wraps to the lower half before exhausting the block');
      return;
    }
    assert.ok(port >= blockStart && port < blockEnd, 'stays inside the worker block');
    assert.ok(!ports.has(port), `reissued port ${port}`);
    ports.add(port);
  }
  assert.fail('issued more ports than the block holds');
});
