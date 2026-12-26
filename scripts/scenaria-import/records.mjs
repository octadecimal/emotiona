// Reads and writes a record as JSON, or as a document that holds the JSON. CI runs no checks for a document.
import { readFileSync, writeFileSync } from 'node:fs';

export function write(path, title, record) {
  const json = JSON.stringify(record, null, 1);
  writeFileSync(path, path.endsWith('.md') ? `# ${title}\n\nWritten by a script on the branch \`scenaria-import\`. Do not edit it.\n\n\`\`\`json\n${json}\n\`\`\`\n` : `${json}\n`);
}

export function read(path) {
  const text = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  if (!path.endsWith('.md')) return JSON.parse(text);
  const block = /^```json\n([^]*?)\n```$/m.exec(text);
  if (!block) throw new Error(`${path} holds no record`);
  return JSON.parse(block[1]);
}
