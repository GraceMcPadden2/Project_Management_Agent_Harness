const test = require('node:test');
const assert = require('node:assert/strict');
const { StoryGraph, newlyReady, goalsInOrder, linkVersionPlan } = require('./graph');
const { buildPrompt } = require('./agentRunner');

const story = (id, extra = {}) => ({ id, title: id, status: 'backlog', dependsOn: [], ...extra });
const goal = (id, dependsOn) => ({ id, title: id, kind: 'goal', dependsOn });

test('a parent nobody ran takes its status from its sub-stories', () => {
  const g = (statuses, own = 'backlog') =>
    new StoryGraph([story('p', { status: own }), ...statuses.map((s, i) => story(`c${i}`, { parentId: 'p', status: s }))]).effectiveStatus(
      story('p', { status: own })
    );
  assert.equal(g(['accepted', 'accepted']), 'accepted');
  assert.equal(g(['done', 'accepted']), 'done');
  assert.equal(g(['backlog', 'in-progress']), 'in-progress');
  assert.equal(g(['backlog', 'accepted']), 'in-progress');
  assert.equal(g(['idea', 'backlog'], 'idea'), 'idea');
  assert.equal(g(['backlog', 'backlog'], 'idea'), 'backlog');
  assert.equal(g(['idea'], 'backlog'), 'backlog');
});

test('a parent that was run directly keeps its own status', () => {
  const all = [story('p', { status: 'done' }), story('c', { parentId: 'p' })];
  assert.equal(new StoryGraph(all).effectiveStatus(all[0]), 'done');
});

test('sub-stories wait on what their ancestors wait on', () => {
  const all = [story('x'), story('p', { dependsOn: ['x'] }), story('c', { parentId: 'p' })];
  const graph = new StoryGraph(all);
  assert.deepEqual(graph.blockersOf(all[2]).map((b) => b.id), ['x']);
});

test('a goal is reached once everything it depends on is accepted', () => {
  const all = [story('a', { status: 'accepted' }), story('b'), goal('v1', ['a', 'b']), goal('empty', [])];
  assert.equal(new StoryGraph(all).isSatisfied('v1'), false);
  all[1].status = 'accepted';
  assert.equal(new StoryGraph(all).isSatisfied('v1'), true);
  assert.equal(new StoryGraph(all).isSatisfied('empty'), false);
});

test('the immediate goal is the nearest one a story leads into, through its parent', () => {
  const all = [story('p'), story('c', { parentId: 'p' }), story('next', { dependsOn: ['p'] }), goal('v1', ['next']), goal('v2', ['v1'])];
  const graph = new StoryGraph(all);
  assert.equal(graph.immediateGoal(all[1]).id, 'v1');
  assert.equal(graph.immediateGoal(all[2]).id, 'v1');
});

test('loops are found, including a sub-story depending on its own parent', () => {
  assert.deepEqual(new StoryGraph([story('a', { dependsOn: ['b'] }), story('b', { dependsOn: ['a'] })]).findLoopFrom('a'), ['a', 'b', 'a']);
  assert.ok(new StoryGraph([story('p'), story('c', { parentId: 'p', dependsOn: ['p'] })]).findLoopFrom('c'));
  assert.equal(new StoryGraph([story('a'), story('b', { dependsOn: ['a'] })]).findLoopFrom('b'), null);
});

test('accepting the last sub-story starts what waited on the parent', () => {
  const before = [story('p'), story('c', { parentId: 'p', status: 'done' }), story('next', { dependsOn: ['p'], autoStart: true })];
  const after = before.map((s) => (s.id === 'c' ? { ...s, status: 'accepted' } : s));
  assert.deepEqual(newlyReady(before, after).map((s) => s.id), ['next']);
  assert.deepEqual(newlyReady(before, before), []);
});

test('the prompt goes from project goal to immediate goal to the task and its sub-stories', () => {
  const all = [story('Auth', { description: 'Login and sessions' }), story('JWT tokens', { parentId: 'Auth' }), goal('v1', ['Auth'])];
  all[1].id = 'jwt';
  const graph = new StoryGraph(all);
  const prompt = buildPrompt({ ...all[0], ...graph.promptContext(all[0], { goals: 'Ship a pet simulator' }) });
  const order = ['## Project goal', 'Ship a pet simulator', '## Immediate goal: v1', '# Your task: Auth', '## Sub-stories', '- [ ] JWT tokens'];
  const positions = order.map((text) => prompt.indexOf(text));
  assert.ok(positions.every((p) => p >= 0), prompt);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions);

  const child = buildPrompt({ ...all[1], ...graph.promptContext(all[1], null) });
  assert.match(child, /## Part of\n- Auth: Login and sessions/);
  assert.match(child, /## Immediate goal: v1/);
});

test('milestones sort by what they follow, not by when they were made', () => {
  const all = [goal('v2', ['v1']), story('a'), goal('v3', ['v2']), goal('v1', ['a'])];
  assert.deepEqual(goalsInOrder(all).map((g) => g.id), ['v1', 'v2', 'v3']);
});

test('a planned version starts after the milestone before it and leads into its goal', () => {
  const all = [story('a', { status: 'accepted' }), goal('v1', ['a']), goal('v2', ['v1'])];
  const planned = [story('n1'), story('n2', { dependsOn: ['n1'] }), story('n3')];
  const { drafts, goalDeps } = linkVersionPlan(all, 'v2', planned, ['v1']);
  assert.deepEqual(drafts.map((d) => d.dependsOn), [['v1'], ['n1'], ['v1']]);
  assert.deepEqual(goalDeps, ['v1', 'n2', 'n3']); // n1 reaches v2 through n2
});

test('a version plan that would loop back into its own goal is refused', () => {
  const all = [goal('v2', []), story('later', { dependsOn: ['v2'] })];
  assert.equal(linkVersionPlan(all, 'v2', [story('n1', { dependsOn: ['later'] })], []), null);
  assert.ok(linkVersionPlan(all, 'v2', [story('n1')], []));
});
