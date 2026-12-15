import { setTimeout as delay } from 'node:timers/promises';

export const isSha = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{40}$/.test(value);

export const isPr = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export class MetadataLag extends Error {}

export type Wait = (milliseconds: number) => Promise<void>;

export async function retry<T>(operation: () => Promise<T>, wait: Wait = delay): Promise<T> {
  const delays = [500, 1500, 4000];
  for (const milliseconds of delays) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof MetadataLag)) throw error;
      await wait(milliseconds);
    }
  }
  return operation();
}

const commitConnection = `
  totalCount
  pageInfo { hasNextPage endCursor }
  nodes { commit { oid message parents(first: 1) { totalCount } } }
`;

const mergedPulls = `
  query MergedPulls($owner: String!, $repo: String!, $after: String) {
    repository(owner: $owner, name: $repo) {
      pullRequests(first: 50, after: $after, baseRefName: "main", states: [MERGED]) {
        totalCount
        pageInfo { hasNextPage endCursor }
        nodes {
          number baseRefName mergeCommit { oid }
          commits(first: 20) { ${commitConnection} }
        }
      }
    }
  }
`;

const pullCommits = `
  query PullCommits($owner: String!, $repo: String!, $number: Int!, $after: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        number baseRefName mergeCommit { oid }
        commits(first: 100, after: $after) { ${commitConnection} }
      }
    }
  }
`;

const previewPull = `
  query PreviewPull($owner: String!, $repo: String!, $number: Int!, $after: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        number title baseRefName headRefOid
        commits(first: 100, after: $after) { ${commitConnection} }
      }
    }
  }
`;

const mergedTitle = `
  query MergedTitle($owner: String!, $repo: String!, $number: Int!, $before: String) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        number title mergeCommit { oid }
        timelineItems(last: 100, before: $before, itemTypes: [MERGED_EVENT, RENAMED_TITLE_EVENT]) {
          pageInfo { hasPreviousPage startCursor }
          nodes {
            __typename
            ... on MergedEvent { commit { oid } }
            ... on RenamedTitleEvent { currentTitle previousTitle }
          }
        }
      }
    }
  }
`;

function record(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Invalid GitHub response for ${context}`);
  }
  return value as Record<string, unknown>;
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

type Page = { nodes: unknown[]; total: number; next: string | null };

function page(value: unknown, context: string): Page {
  const { nodes, totalCount, pageInfo } = record(value, context);
  const { hasNextPage, endCursor } = record(pageInfo, context);
  if (!Array.isArray(nodes) || !count(totalCount) || typeof hasNextPage !== 'boolean') {
    throw new Error(`Invalid GitHub pagination for ${context}`);
  }
  if (hasNextPage && (typeof endCursor !== 'string' || endCursor.length === 0 || nodes.length === 0)) {
    throw new Error(`Invalid GitHub cursor for ${context}`);
  }
  return { nodes, total: totalCount, next: hasNextPage ? endCursor as string : null };
}

async function collect(
  context: string,
  nextPage: (after: string | null) => Promise<Page>,
): Promise<unknown[]> {
  let cursor: string | null = null;
  let total: number | undefined;
  const cursors = new Set<string>();
  const nodes: unknown[] = [];
  do {
    const next = await nextPage(cursor);
    total ??= next.total;
    if (next.total !== total) throw new MetadataLag(`GitHub count changed for ${context}`);
    nodes.push(...next.nodes);
    cursor = next.next;
    if (cursor !== null) {
      if (cursors.has(cursor)) throw new Error(`GitHub repeated a page for ${context}`);
      cursors.add(cursor);
    }
    if (nodes.length > total || (cursor !== null && nodes.length >= total)) {
      throw new Error(`Invalid GitHub count for ${context}`);
    }
  } while (cursor !== null);
  if (nodes.length !== total) throw new MetadataLag(`Incomplete GitHub pages for ${context}`);
  return nodes;
}

export type MergedPull = {
  pr: number;
  sha: string;
  initialCommits: unknown;
};

type PullCommit = { sha: string; subject: string; merge: boolean };

function commits(nodes: unknown[], context: string): PullCommit[] {
  if (nodes.length === 0) throw new MetadataLag(`Missing original commits for ${context}`);
  const seen = new Set<string>();
  return nodes.map((node) => {
    const { oid, message, parents } = record(record(node, context).commit, context);
    const parentCount = record(parents, context).totalCount;
    if (!isSha(oid) || typeof message !== 'string' || message.includes('\0') || !count(parentCount)) {
      throw new Error(`Invalid original commit for ${context}`);
    }
    if (seen.has(oid)) throw new Error(`Duplicate original commit ${oid} for ${context}`);
    seen.add(oid);
    // messageHeadline can truncate long subjects.
    return { sha: oid, subject: message.split(/\r?\n/, 1)[0] ?? '', merge: parentCount > 1 };
  });
}

function titleOf(title: unknown, context: string): string {
  if (typeof title !== 'string' || title.trim().length === 0 || /[\r\n\0]/.test(title)) {
    throw new Error(`Invalid GitHub title for ${context}`);
  }
  return title;
}

export function github(
  repository: string,
  token: string | undefined,
  request: typeof fetch = fetch,
) {
  const [owner, repo] = repository.split('/');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Expected GITHUB_REPOSITORY as owner/repo');

  async function query(
    document: string,
    context: string,
    variables: { after?: string | null; before?: string | null; number?: number },
  ): Promise<Record<string, unknown>> {
    if (!token) throw new Error('GITHUB_TOKEN is required to read release pull requests');
    let response: Response;
    try {
      response = await request('https://api.github.com/graphql', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'user-agent': 'emotiona-release-history',
        },
        redirect: 'error',
        body: JSON.stringify({ query: document, variables: { owner, repo, ...variables } }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new MetadataLag(`GitHub request failed for ${context}`);
    }
    if (!response.ok) {
      const status = response.status;
      const ErrorType = status === 403 || status === 408 || status === 429 || status >= 500 ? MetadataLag : Error;
      throw new ErrorType(`GitHub HTTP ${status} for ${context}`);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new MetadataLag(`Invalid GitHub JSON for ${context}`);
    }
    const { data, errors } = record(payload, context);
    if (errors !== undefined) {
      if (!Array.isArray(errors)) throw new Error(`Invalid GitHub errors for ${context}`);
      if (errors.length > 0) {
        const transient = new Set(['RATE_LIMITED', 'INTERNAL', 'SERVICE_UNAVAILABLE', 'NOT_FOUND']);
        const ErrorType = errors.every((error) => transient.has(String(record(error, context).type))) ? MetadataLag : Error;
        throw new ErrorType(`GitHub GraphQL query failed for ${context}`);
      }
    }
    return record(record(data, context).repository, context);
  }

  return {
    async merged(prefix: ReadonlySet<string>, context: string): Promise<MergedPull[]> {
      const nodes = await collect(context, async (after) =>
        page((await query(mergedPulls, context, { after })).pullRequests, context),
      );
      return nodes.flatMap((node) => {
        const { number, baseRefName, mergeCommit, commits: initialCommits } = record(node, context);
        if (!isPr(number) || typeof baseRefName !== 'string') {
          throw new Error(`Invalid merged PR for ${context}`);
        }
        // A missing merge SHA cannot satisfy its integration. Reconciliation retries the missing mapping.
        if (baseRefName !== 'main' || mergeCommit === null) return [];
        const sha = record(mergeCommit, `#${number}`).oid;
        if (!isSha(sha)) throw new Error(`Invalid merge SHA for #${number}`);
        return prefix.has(sha) ? [{ pr: number, sha, initialCommits }] : [];
      });
    },

    async originals(pull: MergedPull, useInitial: boolean): Promise<PullCommit[]> {
      const { pr, sha } = pull;
      const context = `#${pr} at ${sha}`;
      const nodes = await collect(context, async (after) => {
        if (after === null && useInitial) return page(pull.initialCommits, context);
        const { pullRequest } = await query(pullCommits, context, { after, number: pr });
        if (pullRequest === null) throw new MetadataLag(`Missing GitHub PR ${context}`);
        const { number, baseRefName, mergeCommit, commits: connection } = record(pullRequest, context);
        if (mergeCommit === null) throw new MetadataLag(`Missing GitHub merge SHA for ${context}`);
        if (number !== pr || baseRefName !== 'main' || record(mergeCommit, context).oid !== sha) {
          throw new Error(`GitHub PR metadata disagrees with ${context}`);
        }
        return page(connection, context);
      });
      return commits(nodes, context);
    },

    async titleAtMerge({ pr, sha }: MergedPull): Promise<string> {
      const context = `title for #${pr} at ${sha}`;
      let title: string | undefined;
      let before: string | null = null;
      const cursors = new Set<string>();
      // Walk back through renames so edits to a merged PR cannot rewrite its release.
      do {
        const { pullRequest } = await query(mergedTitle, context, { before, number: pr });
        if (pullRequest === null) throw new MetadataLag(`Missing GitHub ${context}`);
        const pull = record(pullRequest, context);
        if (pull.number !== pr || pull.mergeCommit === null || record(pull.mergeCommit, context).oid !== sha) {
          throw new MetadataLag(`GitHub PR metadata disagrees with ${context}`);
        }
        title ??= titleOf(pull.title, context);
        const timeline = record(pull.timelineItems, context);
        const { hasPreviousPage, startCursor } = record(timeline.pageInfo, context);
        if (!Array.isArray(timeline.nodes) || typeof hasPreviousPage !== 'boolean') {
          throw new Error(`Invalid GitHub timeline for ${context}`);
        }
        for (const node of timeline.nodes.slice().reverse()) {
          const event = record(node, context);
          if (event.__typename === 'MergedEvent' && event.commit !== null && record(event.commit, context).oid === sha) {
            return title;
          }
          if (event.__typename === 'RenamedTitleEvent') {
            if (title !== titleOf(event.currentTitle, context)) throw new MetadataLag(`GitHub title history changed for ${context}`);
            title = titleOf(event.previousTitle, context);
          }
        }
        if (!hasPreviousPage) break;
        if (typeof startCursor !== 'string' || !startCursor || cursors.has(startCursor) || timeline.nodes.length === 0) {
          throw new Error(`Invalid GitHub timeline cursor for ${context}`);
        }
        cursors.add(startCursor);
        before = startCursor;
      } while (true);
      throw new MetadataLag(`Missing merge event for ${context}`);
    },

    async preview(pr: number, head: string) {
      const context = `preview #${pr}`;
      let title: string | undefined;
      const nodes = await collect(context, async (after) => {
        const { pullRequest } = await query(previewPull, context, { after, number: pr });
        if (pullRequest === null) throw new MetadataLag(`Missing GitHub PR ${context}`);
        const pull = record(pullRequest, context);
        if (pull.number !== pr || pull.baseRefName !== 'main') {
          throw new Error(`GitHub ${context} does not target main`);
        }
        if (pull.headRefOid !== head) throw new MetadataLag(`GitHub ${context} head does not match ${head}`);
        const pageTitle = titleOf(pull.title, context);
        title ??= pageTitle;
        if (title !== pageTitle) throw new MetadataLag(`GitHub title changed for ${context}`);
        return page(pull.commits, context);
      });
      const originals = commits(nodes, context);
      if (originals.at(-1)?.sha !== head) {
        throw new MetadataLag(`GitHub commit list for ${context} does not end at pinned head ${head}`);
      }
      return { title: titleOf(title, context), originals };
    },
  };
}
