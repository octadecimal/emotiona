import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import sharp from 'sharp';
import { OperationInput, type ConceptLayerOperation } from '../../../../libs/scenaria/contracts/index.ts';
import { createComfyProvider, selectLayerWorkflow } from '../../../../libs/scenaria/provider/index.ts';
import { endpoint } from '../../../../libs/scenaria/provider/tests/endpoint.ts';
import { prepareEdit, splitter, splitByModel } from '../../tools/trial-layers.ts';
import { runOperation } from '../../worker/index.ts';

const size = { width: 48, height: 32 };
const source = new Uint8Array(size.width * size.height * 4).fill(255);
source[0] = 33;
const checkpoint = 'flux1-dev-fp8.safetensors';
const kontext = 'flux1-dev-kontext_fp8_scaled.safetensors';
const seed = 912;
const signal = new AbortController().signal;

function request(kind: ConceptLayerOperation['kind']) {
  return OperationInput.parse({ requestId: 'stage', workflow: selectLayerWorkflow(kind), seed,
    operation: { kind, sourceId: 'painting', dimensions: size, prompt: 'A painted courtyard' } });
}

async function fixture(t: TestContext, timeoutMs?: number) {
  const png = await sharp(source, { raw: { ...size, channels: 4 } }).png().toBuffer();
  const server = await endpoint(t, png, checkpoint);
  const { fake } = server;
  fake.files.set('diffusion_models', [kontext, splitter.unet]);
  fake.files.set('text_encoders', [splitter.clip]);
  fake.files.set('vae', [splitter.vae]);
  fake.menus.unet_name.push(splitter.unet);
  fake.menus.clip_name.push(splitter.clip);
  fake.menus.vae_name.push(splitter.vae);
  const provider = createComfyProvider(server.origin, {
    localConceptLayers: true, resolve: () => Promise.resolve({ source }), ...(timeoutMs !== undefined && { timeoutMs }),
  });
  return { ...server, provider };
}

for (const kind of ['removeForeground', 'removeFrame'] as const) {
  void test(`${kind} sends the Slice 5 edit and carries its recorded workflow`, async t => {
    const { provider, submitted, uploads, requests } = await fixture(t);
    const input = request(kind);
    const result = await runOperation(provider, input, signal);
    const { prompt, client_id: client } = await submitted;
    const trial = await prepareEdit(source, size, 'A painted courtyard', seed, 'scenaria_' + client);
    assert.deepEqual(prompt, trial.graph);
    assert.deepEqual(Buffer.from(await uploads[0]!.arrayBuffer()), trial.upload?.bytes);
    assert.deepEqual(result.workflow, input.workflow);
    assert.deepEqual(result.layer?.operation, input.operation);
    assert.equal(result.layer?.additionalPictures, undefined);
    assert.equal(requests.filter(url => url.pathname === '/prompt').length, 1);
  });
}

void test('the split sends the Slice 5 upload and graph and reads all four distinct pictures in order', async t => {
  const { provider, fake, submitted, uploads } = await fixture(t);
  const { width, height } = splitter.size;
  const originals = await Promise.all([255, 150, 70, 0].map(alpha => sharp({ create: {
    width, height, channels: 4, background: { r: 22, g: 33, b: 44, alpha: alpha / 255 },
  } }).png().toBuffer()));
  fake.pictures = originals;
  const input = request('splitImage');
  const result = await runOperation(provider, input, signal);
  const { prompt, client_id: client } = await submitted;
  const prepared = new Error('Captured the runner submission');
  await assert.rejects(splitByModel(async (_name, prepare) => {
    const trial = await prepare('scenaria_' + client);
    assert.deepEqual(prompt, trial.graph);
    assert.deepEqual(Buffer.from(await uploads[0]!.arrayBuffer()), trial.upload?.bytes);
    throw prepared;
  }, 'A painted courtyard', seed, source, size), error => error === prepared);
  assert.deepEqual(result.workflow, input.workflow);
  assert.deepEqual(result.dimensions, splitter.size);
  assert.equal(result.rgba[3], 255);
  assert.deepEqual(result.layer?.original, originals[0]);
  assert.deepEqual(result.layer?.additionalPictures?.map(image => image.rgba[3]), [150, 70, 0]);
  assert.deepEqual(result.layer?.additionalPictures?.map(image => image.png), originals.slice(1));
});

void test('a split with a missing picture or duplicate filename fails before downloading', async t => {
  for (const duplicate of [false, true]) {
    await t.test(duplicate ? 'duplicate' : 'missing', async t => {
      const { provider, fake, requests } = await fixture(t);
      fake.pictures = [fake.image, fake.image, fake.image];
      fake.extraImage = duplicate;
      await assert.rejects(provider.run(request('splitImage'), signal), { kind: 'failed', message: 'Unexpected workflow output' });
      assert.equal(requests.filter(url => url.pathname === '/view').length, 0);
    });
  }
});

void test('an accepted stage that misses its deadline is interrupted without another submission', async t => {
  const { provider, fake, requests } = await fixture(t, 700);
  fake.pending = true;
  await assert.rejects(provider.run(request('removeForeground'), signal), { kind: 'interrupted', message: 'Workflow request timed out' });
  assert.equal(requests.filter(url => url.pathname === '/prompt').length, 1);
});

void test('the dependency query names missing files and retains the old probe answers', async t => {
  const { origin, provider, fake, requests } = await fixture(t);
  const edits = request('removeFrame').workflow;
  const split = request('splitImage').workflow;
  assert.deepEqual(await provider.dependencies(split), { status: 'ready', missingFiles: [] });
  const missing = [
    { workflow: edits, folder: 'checkpoints', absent: checkpoint },
    { workflow: edits, folder: 'diffusion_models', absent: kontext },
    { workflow: split, folder: 'diffusion_models', absent: splitter.unet },
    { workflow: split, folder: 'text_encoders', absent: splitter.clip },
    { workflow: split, folder: 'vae', absent: splitter.vae },
  ];
  for (const { workflow, folder, absent } of missing) {
    const files = fake.files.get(folder)!;
    fake.files.set(folder, files.filter(file => file !== absent));
    assert.deepEqual(await provider.dependencies(workflow), { status: 'missing_dependency', missingFiles: [absent] });
    assert.equal(await provider.probe(workflow), 'missing_dependency');
    fake.files.set(folder, files);
  }
  fake.files.set('text_encoders', []);
  fake.files.set('vae', []);
  assert.deepEqual(await provider.dependencies(split), { status: 'missing_dependency', missingFiles: [splitter.clip, splitter.vae] });
  await assert.rejects(provider.run(request('splitImage'), signal), {
    kind: 'missing_dependency', message: `Missing model files: ${splitter.clip}, ${splitter.vae}`,
  });
  assert.ok(!requests.some(url => url.pathname === '/prompt' || url.pathname === '/upload/image'));
  fake.offline = true;
  assert.deepEqual(await provider.dependencies(split), { status: 'offline', missingFiles: [] });
  const count = requests.length;
  assert.deepEqual(await createComfyProvider(origin).dependencies(split), { status: 'unknown_workflow', missingFiles: [] });
  assert.equal(requests.length, count);
});
