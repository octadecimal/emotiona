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
