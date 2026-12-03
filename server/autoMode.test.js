const test = require('node:test');
const assert = require('node:assert/strict');
const { StoryGraph } = require('./graph');
const { mergeVerdict, sendBackFeedback, readyToRun, idleReason } = require('./autoMode');

const pr = (extra = {}) => ({ state: 'OPEN', mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', baseBranch: 'main', isDraft: false, failing: [], pending: [], ...extra });
const story = (id, extra = {}) => ({ id, title: id, status: 'backlog', dependsOn: [], projectId: 'p', repo: 'o/r', createdAt: id, ...extra });

test('a clean PR with passing checks is merged', () => {
  assert.equal(mergeVerdict(pr()).action, 'merge');
});

test('conflicts and failing checks send the work back', () => {
  assert.equal(mergeVerdict(pr({ mergeable: 'CONFLICTING' })).action, 'sendBack');
  const failed = mergeVerdict(pr({ failing: [{ name: 'test' }] }));
  assert.deepEqual([failed.action, failed.reason], ['sendBack', 'test failed']);
});

test('running checks and an unknown merge state wait; closed or protected PRs pause', () => {
  assert.equal(mergeVerdict(pr({ pending: [{ name: 'build' }] })).action, 'wait');
  assert.equal(mergeVerdict(pr({ mergeable: 'UNKNOWN' })).action, 'wait');
  assert.equal(mergeVerdict(pr({ state: 'CLOSED' })).action, 'pause');
  assert.equal(mergeVerdict(pr({ mergeStateStatus: 'BLOCKED' })).action, 'pause');
  assert.equal(mergeVerdict(pr({ state: 'MERGED' })).action, 'accept');
});

test('send-back feedback names the problem and includes failing logs', () => {
  assert.match(sendBackFeedback({ problem: 'conflicts' }, pr()), /git merge origin\/main/);
  const text = sendBackFeedback({ problem: 'checks' }, pr({ failing: [{ name: 'lint', url: 'u' }] }), { lint: 'error: no semicolon' });
  assert.match(text, /- lint \(u\)/);
  assert.match(text, /error: no semicolon/);
});

test('only defined, unblocked work units run, shallowest first', () => {
  const all = [
    story('a'),
    story('b', { dependsOn: ['a'] }), // blocked
    story('idea', { status: 'idea' }), // not defined
    story('p'), // has a defined sub-story, so run that instead
    story('p1', { parentId: 'p' }),
    story('q'), // its only sub-story is an idea: run q as a whole
    story('q1', { parentId: 'q', status: 'idea' }),
    story('busy', { agentStatus: 'running' }),
    story('other', { projectId: 'x' }),
  ];
  assert.deepEqual(readyToRun(new StoryGraph(all), 'p').map((s) => s.id), ['a', 'q', 'p1']);
});

test('auto mode says when it finished and why it stopped otherwise', () => {
  assert.equal(idleReason(new StoryGraph([story('a', { status: 'accepted' })]), 'p').finished, true);
  const stuck = idleReason(new StoryGraph([story('a', { status: 'idea' })]), 'p');
  assert.equal(stuck.finished, false);
  assert.match(stuck.note, /1 idea needs marking defined/);
});
