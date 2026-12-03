// The story graph.
//
// - A story lists the items it needs first in `dependsOn`.
// - A story can be split into sub-stories (`parentId`). A sub-story also waits on
//   everything its ancestors wait on. A parent nobody has run directly takes its
//   status from its sub-stories.
// - A goal (`kind: 'goal'`) is a milestone: it depends on the stories needed to
//   reach it (and on earlier goals), and is reached once all of them are accepted.
// - Status 'idea' comes before 'backlog', which the UI shows as "Defined". Ideas
//   cannot be run.

const STARTED = ['in-progress', 'done', 'accepted'];
const ACTIVE_AGENT = ['preparing', 'running', 'publishing'];

const isGoal = (item) => item?.kind === 'goal';

function push(map, key, value) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(value);
}

class StoryGraph {
  constructor(all) {
    this.all = all;
    this.byId = new Map(all.map((s) => [s.id, s]));
    this.children = new Map();
    this.dependents = new Map();
    for (const s of all) {
      if (s.parentId) push(this.children, s.parentId, s);
      for (const d of s.dependsOn || []) push(this.dependents, d, s);
    }
    this.statusCache = new Map();
    this.satisfiedCache = new Map();
  }

  get(id) {
    return this.byId.get(id);
  }

  childrenOf(id) {
    return this.children.get(id) || [];
  }

  // Nearest parent first.
  ancestorsOf(item) {
    const out = [];
    const seen = new Set([item.id]);
    let parent = item.parentId && this.get(item.parentId);
    while (parent && !seen.has(parent.id)) {
      out.push(parent);
      seen.add(parent.id);
      parent = parent.parentId && this.get(parent.parentId);
    }
    return out;
  }

  descendantsOf(id) {
    const out = [];
    const stack = [...this.childrenOf(id)];
    const seen = new Set([id]);
    while (stack.length) {
      const s = stack.pop();
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
      stack.push(...this.childrenOf(s.id));
    }
    return out;
  }

  effectiveStatus(item) {
    if (this.statusCache.has(item.id)) return this.statusCache.get(item.id);
    this.statusCache.set(item.id, item.status); // guards against bad data looping
    const status = this.computeStatus(item);
    this.statusCache.set(item.id, status);
    return status;
  }

  computeStatus(item) {
    if (isGoal(item)) return this.isSatisfied(item.id) ? 'accepted' : 'backlog';
    const kids = this.childrenOf(item.id);
    // A story someone ran directly keeps its own status; its sub-stories were its plan.
    if (!kids.length || STARTED.includes(item.status)) return item.status;
    const statuses = kids.map((k) => this.effectiveStatus(k));
    if (statuses.every((s) => s === 'accepted')) return 'accepted';
    if (statuses.every((s) => s === 'done' || s === 'accepted')) return 'done';
    if (statuses.some((s) => STARTED.includes(s))) return 'in-progress';
    if (item.status === 'backlog') return 'backlog';
    return statuses.every((s) => s !== 'idea') ? 'backlog' : 'idea';
  }

  // Does `id` no longer hold anything up? Unknown ids (deleted stories) never block.
  isSatisfied(id) {
    if (this.satisfiedCache.has(id)) return this.satisfiedCache.get(id);
    const item = this.get(id);
    if (!item) return true;
    this.satisfiedCache.set(id, false);
    const deps = item.dependsOn || [];
    const satisfied = isGoal(item) ? deps.length > 0 && deps.every((d) => this.isSatisfied(d)) : this.effectiveStatus(item) === 'accepted';
    this.satisfiedCache.set(id, satisfied);
    return satisfied;
  }

  // Everything this item waits on: its own dependencies plus its ancestors'.
  waitsOn(item) {
    const ids = [item, ...this.ancestorsOf(item)].flatMap((n) => n.dependsOn || []);
    return [...new Set(ids)];
  }

  blockersOf(item) {
    return this.waitsOn(item)
      .filter((id) => !this.isSatisfied(id))
      .map((id) => this.get(id))
      .filter(Boolean);
  }

  // An ancestor or sub-story with an agent running, which would conflict with running `item`.
  activeRelative(item) {
    return [...this.ancestorsOf(item), ...this.descendantsOf(item.id)].find((s) => ACTIVE_AGENT.includes(s.agentStatus)) || null;
  }

  // The nearest goal this item leads into, following dependents and parents.
  immediateGoal(item) {
    const seen = new Set([item.id]);
    let frontier = [item];
    while (frontier.length) {
      const next = [];
      for (const node of frontier) {
        const parent = node.parentId ? this.get(node.parentId) : null;
        for (const m of [...(this.dependents.get(node.id) || []), ...(parent ? [parent] : [])]) {
          if (seen.has(m.id)) continue;
          seen.add(m.id);
          if (isGoal(m)) return m;
          next.push(m);
        }
      }
      frontier = next;
    }
    return null;
  }

  // A loop of items waiting on each other, reachable from `startId`, or null.
  // An item waits on its dependencies, its ancestors' dependencies, and its sub-stories.
  findLoopFrom(startId) {
    const state = new Map(); // 1 = on the current path, 2 = finished
    const path = [];
    const edges = (item) => [...this.waitsOn(item), ...this.childrenOf(item.id).map((c) => c.id)];
    const visit = (id) => {
      const item = this.get(id);
      if (!item) return null;
      if (state.get(id) === 1) return [...path.slice(path.indexOf(id)), id];
      if (state.get(id) === 2) return null;
      state.set(id, 1);
      path.push(id);
      for (const next of edges(item)) {
        const loop = visit(next);
        if (loop) return loop;
      }
      path.pop();
      state.set(id, 2);
      return null;
    };
    return visit(startId);
  }

  subStoryTree(id) {
    return this.childrenOf(id).map((c) => ({
      title: c.title,
      description: c.description || '',
      status: this.effectiveStatus(c),
      children: this.subStoryTree(c.id),
    }));
  }

  // What the agent is told about where this task sits in the plan.
  promptContext(item, project) {
    const goal = this.immediateGoal(item);
    return {
      projectGoal: project?.goals || null,
      immediateGoal: goal ? { title: goal.title, description: goal.description || '' } : null,
      parents: this.ancestorsOf(item)
        .reverse()
        .map((p) => ({ title: p.title, description: p.description || '' })),
      subStories: this.subStoryTree(item.id),
      dependencies: this.waitsOn(item).map((id) => this.get(id)).filter(Boolean),
    };
  }

  // Computed fields the client reads instead of re-deriving them.
  annotated() {
    return this.all.map((s) => ({
      ...s,
      effectiveStatus: this.effectiveStatus(s),
      blockerIds: isGoal(s) ? [] : this.blockersOf(s).map((b) => b.id),
      immediateGoalId: isGoal(s) ? null : this.immediateGoal(s)?.id || null,
      ...(isGoal(s) ? { reached: this.isSatisfied(s.id) } : {}),
    }));
  }
}

const COMPUTED_FIELDS = ['effectiveStatus', 'blockerIds', 'immediateGoalId', 'reached'];

// Defined stories set to auto-start that nothing blocks any more because something they wait on
// became satisfied between `beforeAll` and `afterAll`.
function newlyReady(beforeAll, afterAll) {
  const before = new StoryGraph(beforeAll);
  const after = new StoryGraph(afterAll);
  const changed = new Set(afterAll.filter((s) => after.isSatisfied(s.id) && !before.isSatisfied(s.id)).map((s) => s.id));
  return afterAll.filter(
    (s) =>
      !isGoal(s) &&
      s.autoStart &&
      !s.agentStatus &&
      after.effectiveStatus(s) === 'backlog' &&
      after.waitsOn(s).some((id) => changed.has(id)) &&
      !after.blockersOf(s).length
  );
}

// Goals in milestone order: each comes after the goals it depends on.
function goalsInOrder(all) {
  const byId = new Map(all.map((s) => [s.id, s]));
  const rank = new Map();
  const rankOf = (g, seen = new Set()) => {
    if (rank.has(g.id)) return rank.get(g.id);
    seen.add(g.id);
    const before = (g.dependsOn || []).map((id) => byId.get(id)).filter((d) => isGoal(d) && !seen.has(d.id));
    const r = before.length ? 1 + Math.max(...before.map((d) => rankOf(d, seen))) : 0;
    rank.set(g.id, r);
    return r;
  };
  return all.filter(isGoal).sort((a, b) => rankOf(a) - rankOf(b) || (a.createdAt || '').localeCompare(b.createdAt || ''));
}

// Wires stories drafted for a version into the graph. Drafts that wait on nothing wait on the milestones
// before it (`previousIds`), and drafts nothing else in the plan waits on lead into the goal.
// Returns null if the result would make anything wait on itself.
function linkVersionPlan(all, goalId, planned, previousIds) {
  const drafts = planned.map((s) => (s.dependsOn.length ? s : { ...s, dependsOn: [...previousIds] }));
  const waitedOn = new Set(drafts.flatMap((s) => s.dependsOn));
  const goal = all.find((s) => s.id === goalId);
  const goalDeps = [...new Set([...(goal.dependsOn || []), ...drafts.filter((s) => !waitedOn.has(s.id)).map((s) => s.id)])];
  const after = [...all.map((s) => (s.id === goalId ? { ...s, dependsOn: goalDeps } : s)), ...drafts];
  return new StoryGraph(after).findLoopFrom(goalId) ? null : { drafts, goalDeps };
}

module.exports = { StoryGraph, isGoal, newlyReady, goalsInOrder, linkVersionPlan, COMPUTED_FIELDS, ACTIVE_AGENT };
