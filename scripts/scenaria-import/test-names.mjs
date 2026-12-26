// A reporter for `node --test` that writes the name and result of every test as JSON.
// Use: node --test --test-reporter=<this file> --test-reporter-destination=names.json
export default async function* names(source) {
  const tests = [];
  const parents = new Map();
  for await (const { type, data } of source) {
    if (type === 'test:start') {
      // A test starts after its parent, and one file's tests are reported in order.
      const stack = (parents.get(data.file) ?? []).slice(0, data.nesting);
      stack.push(data.name);
      parents.set(data.file, stack);
      tests.push({ file: data.file, name: stack.join(' > '), nesting: data.nesting, last: data.name });
    } else if (type === 'test:pass' || type === 'test:fail') {
      const test = tests.find(item => !item.result && item.file === data.file && item.nesting === data.nesting && item.last === data.name);
      if (!test) throw new Error(`No start was reported for ${data.name}`);
      test.result = type === 'test:fail' && !data.todo ? 'failed' : data.skip !== undefined ? 'skipped' : data.todo !== undefined ? 'todo' : 'passed';
    }
  }
  yield JSON.stringify(tests.map(({ file, name, result }) => ({ file, name, result })));
}
