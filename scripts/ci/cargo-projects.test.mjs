// Nx cannot see Cargo, so each crate's project.json repeats what Cargo knows. These
// tests compare the two. They compile nothing, so the quick checks run them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, matchesGlob, posix, relative } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { productJobs } from './route-table.mjs';
import { trackedFiles } from './watched-paths.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const nxBin = fileURLToPath(import.meta.resolve('nx'));
const scratch = mkdtempSync(join(tmpdir(), 'cargo-projects-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const read = (file) => readFileSync(join(root, file), 'utf8');
const run = (command, args) => execFileSync(command, args, {
  cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NX_DAEMON: 'false', NX_NO_CLOUD: 'true' },
});
const nx = (...args) => run(process.execPath, [nxBin, ...args]);
const cargoFiles = ['Cargo.toml', 'Cargo.lock', 'rust-toolchain.toml'];
const files = trackedFiles(root);

const crates = JSON.parse(run('cargo', ['metadata', '--no-deps', '--locked', '--format-version=1'])).packages.map((crate) => ({
  name: crate.name,
  folder: relative(root, crate.manifest_path).replaceAll('\\', '/').replace(/\/Cargo\.toml$/, ''),
  uses: crate.dependencies.filter((dependency) => dependency.path).map((dependency) => dependency.name).sort(),
}));
const folders = crates.map(({ folder }) => folder).sort();

test('each crate is one Nx project that names the crates it uses', () => {
  for (const { name, folder, uses } of crates) {
    const project = JSON.parse(read(`${folder}/project.json`));
    assert.equal(project.name, name);
    assert.deepEqual([...project.implicitDependencies ?? []].sort(), uses, name);
    for (const [target, { command }] of Object.entries(project.targets)) {
      assert.match(command, new RegExp(` -p ${name}( |$)`), `${name}:${target}`);
    }
    // Checks compile the crates it uses, so their files are inputs too.
    for (const target of ['lint', 'typecheck']) {
      assert.equal(project.targets[target].inputs.includes('^cargoCrate'), uses.length > 0, `${name}:${target}`);
    }
  }
});

test('the caches of the compiled API watch every crate', () => {
  const binCache = /const crateFolders = \[([^\]]*)\]/.exec(read('apps/emotiona/studio/e2e/bin-cache.ts'))[1];
  assert.deepEqual([...binCache.matchAll(/"([^"]+)"/g)].map((match) => match[1]).sort(), folders);
  const hashed = [...read('.github/workflows/ci.yml').matchAll(/hashFiles\(([^)]*)\)/g)].filter(([, list]) => list.includes('/api/**'));
  assert.ok(hashed.length > 0);
  for (const [, list] of hashed) {
    for (const folder of folders) assert.ok(list.includes(`'${folder}/**'`), `${folder} is not in hashFiles(${list})`);
  }
});

test('every file that Rust code includes from outside its crate is an input', () => {
  let outside = 0;
  for (const { name, folder, uses } of crates) {
    const { namedInputs } = JSON.parse(read(`${folder}/project.json`));
    const inputs = namedInputs.cargoCompile.filter((input) => input.startsWith('{workspaceRoot}/'))
      .map((input) => input.replace('{workspaceRoot}/', ''));
    const inside = [folder, ...crates.filter((crate) => uses.includes(crate.name)).map((crate) => crate.folder)];
    for (const file of files.filter((path) => path.startsWith(`${folder}/`) && path.endsWith('.rs'))) {
      for (const [, path] of read(file).matchAll(/include_(?:str|bytes)!\(\s*"([^"]+)"/g)) {
        const target = posix.join(posix.dirname(file), path);
        assert.ok(files.includes(target), `${file} includes ${path}, which is not tracked`);
        if (inside.some((crate) => target.startsWith(`${crate}/`))) continue;
        outside += 1;
        assert.ok(inputs.some((input) => matchesGlob(target, input)), `${name} does not declare ${target}, which ${file} includes`);
      }
    }
  }
  assert.ok(outside > 0, 'found no included file');
});

test('nx affected reports the crates that use a changed Rust file, Cargo file or fixture', () => {
  const affected = (file) => {
    assert.ok(files.includes(file), `${file} is not tracked`);
    return JSON.parse(nx('show', 'projects', '--affected', `--files=${file}`, '--json')).sort();
  };
  const everyCrate = ['emotiona-api', 'emotiona-chat-worker', 'emotiona-contract', 'emotiona-core', 'emotiona-export', 'emotiona-studio'];
  for (const [file, expected] of [
    ...cargoFiles.map((path) => [path, everyCrate]),
    ['apps/emotiona/chat-worker/src/main.rs', ['emotiona-chat-worker']],
    ['apps/emotiona/api/src/lib.rs', ['emotiona-api', 'emotiona-studio']],
    ['libs/emotiona/contract/src/lib.rs', ['emotiona-api', 'emotiona-chat-worker', 'emotiona-contract', 'emotiona-export', 'emotiona-studio']],
    ['libs/emotiona/core/src/lib.rs', ['emotiona-api', 'emotiona-core', 'emotiona-studio']],
    ['libs/emotiona/export/src/lib.rs', ['emotiona-api', 'emotiona-export', 'emotiona-studio']],
    ['docs/emotiona/reel-strips/v3/examples.json', ['emotiona-api', 'emotiona-core', 'emotiona-studio']],
    ['docs/emotiona/solar-ridge/reference/runs.json', ['emotiona-api', 'emotiona-core', 'emotiona-studio']],
    ['docs/emotiona/solar-ridge/service/study.json', ['emotiona-api', 'emotiona-studio']],
    ['docs/emotiona/symbol-model/v2/vectors.json', ['emotiona-api', 'emotiona-core', 'emotiona-studio']],
    ['docs/emotiona/studio-design/README.md', []],
  ]) {
    assert.deepEqual(affected(file), expected, file);
  }
});

// Every project has one product, and uses only that product and shared libraries.
function boundaryProblems({ nodes, dependencies }) {
  const products = Object.fromEntries(Object.entries(nodes).map(([name, { data }]) => [
    name, (data.tags ?? []).filter((tag) => tag.startsWith('product:')),
  ]));
  return [
    ...Object.entries(products).filter(([, tags]) => tags.length !== 1).map(([name]) => `${name} needs one product tag`),
    ...Object.entries(dependencies).flatMap(([name, edges]) => edges
      .filter(({ target }) => products[target] && ![products[name][0], 'product:shared'].includes(products[target][0]))
      .map(({ target }) => `${name} must not use ${target}`)),
  ];
}

test('a project uses only its own product and shared libraries', () => {
  const output = join(scratch, 'graph.json');
  nx('graph', `--file=${output}`);
  const { graph } = JSON.parse(readFileSync(output, 'utf8'));
  assert.deepEqual(boundaryProblems(graph), []);
  // A product with a job of its own in the route table still has a project.
  const tags = new Set(Object.values(graph.nodes).flatMap(({ data }) => data.tags ?? []));
  for (const tag of Object.keys(productJobs)) assert.ok(tags.has(tag), `no project has the tag ${tag} from route-table.mjs`);

  const change = (nodes, edges = {}) => boundaryProblems({
    nodes: { ...graph.nodes, ...nodes }, dependencies: { ...graph.dependencies, ...edges },
  });
  const project = (...list) => ({ data: { tags: list } });
  const uses = (name, target) => ({ [name]: [...(graph.dependencies[name] ?? []), { source: name, target }] });
  const shared = { shared: project('product:shared') };
  assert.deepEqual(change(shared, uses('site', 'shared')), []);
  assert.deepEqual(change({}, uses('site', 'emotiona-core')), ['site must not use emotiona-core']);
  assert.deepEqual(change({}, uses('emotiona-studio', 'site')), ['emotiona-studio must not use site']);
  assert.deepEqual(change(shared, uses('shared', 'emotiona-core')), ['shared must not use emotiona-core']);
  assert.deepEqual(change({ untagged: project(), both: project('product:site', 'product:emotiona') }), ['untagged needs one product tag', 'both needs one product tag']);
});
