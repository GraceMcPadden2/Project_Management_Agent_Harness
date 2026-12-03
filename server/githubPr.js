const { run } = require('./agentRunner');

const GH_ENV = { ...process.env, GH_HOST: 'github.com' };

function parsePr(prLink) {
  const m = prLink?.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/);
  return m && { owner: m[1], repo: m[2], number: m[3] };
}

async function fetchPrActivity(prLink) {
  const pr = parsePr(prLink);
  if (!pr) throw new Error(`Not a GitHub pull request URL: ${prLink}`);

  const view = JSON.parse(
    await run('gh', ['pr', 'view', prLink, '--json', 'state,mergedAt,reviewDecision,comments,reviews'], { env: GH_ENV })
  );
  const lineComments = JSON.parse(
    await run('gh', ['api', `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}/comments`, '--paginate'], { env: GH_ENV })
  );

  const comments = [
    ...view.comments.map((c) => ({
      id: `gh-${c.url}`,
      source: 'github',
      kind: 'comment',
      author: c.author?.login || 'unknown',
      body: c.body,
      t: c.createdAt,
      url: c.url,
    })),
    ...view.reviews
      .filter((r) => r.body?.trim() || r.state !== 'COMMENTED')
      .map((r) => ({
        id: `gh-review-${r.author?.login}-${r.submittedAt}`,
        source: 'github',
        kind: 'review',
        reviewState: r.state,
        author: r.author?.login || 'unknown',
        body: r.body || '',
        t: r.submittedAt,
      })),
    ...lineComments.map((c) => ({
      id: `gh-line-${c.id}`,
      source: 'github',
      kind: 'line',
      author: c.user?.login || 'unknown',
      body: c.body,
      path: c.path,
      line: c.line ?? c.original_line,
      t: c.created_at,
      url: c.html_url,
    })),
  ];

  return {
    prState: view.state,
    mergedAt: view.mergedAt,
    reviewDecision: view.reviewDecision || null,
    githubComments: comments.sort((a, b) => a.t.localeCompare(b.t)),
  };
}

async function postPrComment(prLink, body) {
  await run('gh', ['pr', 'comment', prLink, '--body', body], { env: GH_ENV });
}

// What GitHub says about merging a PR: open/merged, conflicts, and its CI checks grouped by outcome.
const FAILED = ['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'];
async function prMergeStatus(prLink) {
  const view = JSON.parse(
    await run('gh', ['pr', 'view', prLink, '--json', 'state,mergedAt,mergeable,mergeStateStatus,isDraft,baseRefName,statusCheckRollup'], { env: GH_ENV })
  );
  const checks = (view.statusCheckRollup || []).map((c) =>
    c.__typename === 'StatusContext'
      ? { name: c.context, result: c.state === 'EXPECTED' ? 'PENDING' : c.state, url: c.targetUrl }
      : { name: c.name, result: c.status === 'COMPLETED' ? c.conclusion : 'PENDING', url: c.detailsUrl }
  );
  return {
    state: view.state,
    mergedAt: view.mergedAt,
    mergeable: view.mergeable,
    mergeStateStatus: view.mergeStateStatus,
    isDraft: view.isDraft,
    baseBranch: view.baseRefName,
    failing: checks.filter((c) => FAILED.includes(c.result)),
    pending: checks.filter((c) => c.result === 'PENDING'),
  };
}

// The end of a failed GitHub Actions job's log, so the agent can see why it failed. Best effort.
async function failedLogTail(check, maxChars = 3000) {
  const runId = check.url?.match(/\/actions\/runs\/(\d+)/)?.[1];
  if (!runId) return null;
  const repo = check.url.match(/github\.com\/([^/]+\/[^/]+)\//)?.[1];
  try {
    const log = await run('gh', ['run', 'view', runId, '--repo', repo, '--log-failed'], { env: GH_ENV });
    return log.slice(-maxChars);
  } catch {
    return null;
  }
}

// Squash-merge, falling back to a merge commit for repositories that don't allow squashing.
async function mergePr(prLink) {
  try {
    await run('gh', ['pr', 'merge', prLink, '--squash', '--delete-branch'], { env: GH_ENV });
  } catch (error) {
    if (!/squash/i.test(error.message)) throw error;
    await run('gh', ['pr', 'merge', prLink, '--merge', '--delete-branch'], { env: GH_ENV });
  }
}

module.exports = { fetchPrActivity, postPrComment, prMergeStatus, failedLogTail, mergePr };
