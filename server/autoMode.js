// Auto mode: run a project's defined stories in dependency order, merge each PR once it passes the
// merge check, and send work back to its agent when it doesn't. These are the pure decisions; the
// server wires them to GitHub and the agents.
const { isGoal, ACTIVE_AGENT } = require('./graph');

const AUTO_PARALLEL = 1; // one agent at a time: later stories build on merged code and conflicts stay rare
const AUTO_MAX_SEND_BACKS = 3;
const AUTO_MAX_RETRIES = 2; // agent crashes or pushes that failed

// What to do with a finished story's PR: merge, wait, accept, send back, or pause for a person.
function mergeVerdict(pr) {
  if (pr.state === 'MERGED') return { action: 'accept' };
  if (pr.state === 'CLOSED') return { action: 'pause', reason: 'its pull request was closed without merging' };
  if (pr.isDraft) return { action: 'pause', reason: 'its pull request is a draft' };
  if (pr.mergeable === 'CONFLICTING') return { action: 'sendBack', problem: 'conflicts', reason: `it conflicts with ${pr.baseBranch}` };
  if (pr.failing.length) {
    return { action: 'sendBack', problem: 'checks', reason: `${pr.failing.map((c) => c.name).join(', ')} failed` };
  }
  if (pr.pending.length || pr.mergeable === 'UNKNOWN') return { action: 'wait' };
  if (pr.mergeStateStatus === 'BLOCKED') return { action: 'pause', reason: 'GitHub won’t merge it yet (branch protection may need a review)' };
  return { action: 'merge' };
}

// The instructions an agent gets when its PR is sent back. `logs` maps a failing check name to its log tail.
function sendBackFeedback(verdict, pr, logs = {}) {
  if (verdict.problem === 'conflicts') {
    return [
      `Auto mode could not merge your pull request: it has merge conflicts with \`${pr.baseBranch}\`, which moved on while you worked.`,
      `Run \`git fetch origin\` and \`git merge origin/${pr.baseBranch}\`, resolve every conflict so both your change and the new work on \`${pr.baseBranch}\` keep working, and commit the merge.`,
      `Then make sure the project still builds and its tests pass.`,
    ].join('\n');
  }
  return [
    `Auto mode could not merge your pull request because these CI checks failed:`,
    ...pr.failing.map((c) => `- ${c.name}${c.url ? ` (${c.url})` : ''}`),
    ``,
    ...Object.entries(logs).flatMap(([name, log]) => [`End of the failing log for ${name}:`, '```', log, '```', ``]),
    `Reproduce the failures locally, fix the cause (not the test), and make sure everything passes before you finish.`,
  ].join('\n');
}

// Stories auto mode can start now, best first. A defined story with defined sub-stories is run through
// those sub-stories; one whose sub-stories are all still ideas runs as a whole, with them as its checklist.
function readyToRun(graph, projectId) {
  const runnable = (s) =>
    !isGoal(s) &&
    s.projectId === projectId &&
    s.repo &&
    !s.agentStatus &&
    !s.planning &&
    graph.effectiveStatus(s) === 'backlog' &&
    !graph.childrenOf(s.id).some((c) => c.status !== 'idea') &&
    !graph.blockersOf(s).length &&
    !graph.activeRelative(s);
  const depth = (s) => graph.ancestorsOf(s).length;
  return graph.all.filter(runnable).sort((a, b) => depth(a) - depth(b) || a.createdAt.localeCompare(b.createdAt));
}

// Agents of this project that are working right now.
const activeIn = (all, projectId) => all.filter((s) => s.projectId === projectId && ACTIVE_AGENT.includes(s.agentStatus));

// Why auto mode stopped when there's nothing left it can do on its own.
function idleReason(graph, projectId) {
  const work = graph.all.filter((s) => s.projectId === projectId && !isGoal(s) && !s.parentId);
  const left = work.filter((s) => graph.effectiveStatus(s) !== 'accepted');
  if (!left.length) return { finished: true, note: `Finished: all ${work.length} stories are accepted.` };
  const ideas = graph.all.filter((s) => s.projectId === projectId && !isGoal(s) && s.status === 'idea' && !graph.childrenOf(s.id).length);
  const stuck = graph.all.filter((s) => s.projectId === projectId && ['failed', 'stopped', 'interrupted'].includes(s.agentStatus));
  const parts = [];
  if (stuck.length) parts.push(`${stuck.map((s) => `“${s.title}”`).join(', ')} stopped or failed`);
  if (ideas.length) parts.push(`${ideas.length} ${ideas.length === 1 ? 'idea needs' : 'ideas need'} marking defined`);
  return { finished: false, note: `Nothing left it can run: ${parts.length ? parts.join('; ') : `${left.length} stories are waiting on something`}.` };
}

module.exports = { AUTO_PARALLEL, AUTO_MAX_SEND_BACKS, AUTO_MAX_RETRIES, mergeVerdict, sendBackFeedback, readyToRun, activeIn, idleReason };
