// Lists the work in a Scenaria clone that no merged pull request holds. It only reads.
// Use: inventory.mjs <clone> [--details]. Without --details it prints names and counts, and no paths.
import { execFileSync } from 'node:child_process';

const [clone, mode] = process.argv.slice(2);
const git = (cwd, ...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
const lines = text => text.split('\n').filter(Boolean);
const pulls = JSON.parse(execFileSync('gh', ['pr', 'list', '--repo', 'octadecimal/scenaria', '--state', 'all', '--limit', '1000', '--json', 'number,headRefName,headRefOid,state'], { encoding: 'utf8', maxBuffer: 1 << 28 }));

// The clone's own list of remote branches is only as new as its last fetch.
const refs = text => lines(text).map(line => line.split(/\s+/)).filter(([, name]) => name !== 'refs/heads/HEAD').map(([head, name]) => `${head} ${name}`).sort().join('\n');
if (refs(git(clone, 'ls-remote', '--heads', 'origin')) !== refs(git(clone, 'for-each-ref', '--format=%(objectname) refs/heads/%(refname:lstrip=3)', 'refs/remotes/origin'))) {
  throw new Error('The remote has other branches than the clone knows. Run git fetch --prune origin in the clone first.');
}
const trees = git(clone, 'worktree', 'list', '--porcelain').trim().split(/\n\n/).map(block => ({
  path: /^worktree (.*)$/m.exec(block)[1], branch: /^branch refs\/heads\/(.*)$/m.exec(block)?.[1] ?? '(detached)', head: /^HEAD (.*)$/m.exec(block)?.[1],
}));
for (const tree of trees) {
  try {
    const status = lines(git(tree.path, 'status', '--porcelain=v1', '--untracked-files=all'));
    tree.untracked = status.filter(line => line.startsWith('??')).map(line => line.slice(3));
    tree.changed = status.filter(line => !line.startsWith('??'));
  } catch (error) { tree.error = String(error.stderr ?? error).trim().split('\n')[0]; }
}
const local = ref => lines(git(clone, 'log', '--format=%h%x09%cs%x09%s', ref, '--not', '--remotes=origin'));
const branches = lines(git(clone, 'for-each-ref', '--format=%(refname:short)', 'refs/heads', 'refs/tags'));
const unpushed = branches.map(name => ({ name, commits: local(name), pulls: pulls.filter(pull => pull.headRefName === name) })).filter(item => item.commits.length);
for (const tree of trees.filter(item => item.branch === '(detached)')) {
  const commits = local(tree.head);
  if (commits.length) unpushed.push({ name: `(detached ${tree.head.slice(0, 7)})`, commits, pulls: [] });
}
const remote = lines(git(clone, 'for-each-ref', '--format=%(objectname) %(refname:lstrip=3)', 'refs/remotes/origin')).map(line => line.split(' '))
  .filter(([, name]) => name !== 'HEAD' && name !== 'origin');
const open = remote.map(([head, name]) => {
  const own = pulls.filter(pull => pull.headRefName === name);
  const merged = own.find(pull => pull.state === 'MERGED');
  return { name, head, state: merged ? (merged.headRefOid === head ? 'merged' : `moved after #${merged.number} merged`) : own.length ? own.map(pull => `${pull.state.toLowerCase()} #${pull.number}`).join(', ') : 'no pull request' };
}).filter(item => item.state !== 'merged');
const closed = pulls.filter(pull => pull.state === 'CLOSED');
const stashes = lines(git(clone, 'stash', 'list'));

const unique = new Set(unpushed.flatMap(item => item.commits.map(line => line.split('\t')[0])));
console.log(JSON.stringify({ localBranchesAndTags: branches.length, worktrees: trees.length, unreadable: trees.filter(tree => tree.error).length, stashes: stashes.length,
  changedFiles: trees.reduce((sum, tree) => sum + (tree.changed?.length ?? 0), 0), untrackedFiles: trees.reduce((sum, tree) => sum + (tree.untracked?.length ?? 0), 0),
  localCommits: unique.size, branchesWithLocalCommits: unpushed.length, remoteBranches: remote.length, remoteWithoutMerge: open.length, closedWithoutMerge: closed.length }, null, 1));
for (const item of open) console.log(`remote ${item.name}: ${item.state}${mode ? ` ${item.head}` : ''}`);
for (const pull of closed) console.log(`closed without a merge #${pull.number}: ${pull.headRefName}${mode ? ` ${pull.headRefOid}` : ''}`);
for (const item of unpushed) {
  console.log(`local ${item.name}: ${item.commits.length} commits, ${item.pulls.map(pull => `#${pull.number} ${pull.state.toLowerCase()}`).join(', ') || 'no pull request'}`);
  if (mode) for (const line of item.commits) console.log(`    ${line}`);
}
for (const tree of trees) if (tree.error || tree.changed?.length || tree.untracked?.length) {
  console.log(`worktree ${mode ? `${tree.path} ` : ''}${tree.branch}: ${tree.error ?? `${tree.changed.length} changed, ${tree.untracked.length} untracked`}`);
  if (mode) for (const line of [...tree.changed ?? [], ...(tree.untracked ?? []).map(path => `?? ${path}`)]) console.log(`    ${line}`);
}
if (mode) for (const line of stashes) console.log(`stash ${line}`);
if (mode) for (const tree of trees) console.log(`tree ${tree.path}\t${tree.branch}\t${tree.head?.slice(0, 7)}`);
