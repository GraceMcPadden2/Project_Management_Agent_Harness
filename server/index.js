const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { listRepos, createRepo, startAgent, stopAgent } = require('./agentRunner');
const { authStatus, startLogin } = require('./githubAuth');
const { generateQuestions, generateStories, inferDependencies, breakDownStory, planVersionStories } = require('./planner');
const { fetchPrActivity, postPrComment, prMergeStatus, failedLogTail, mergePr } = require('./githubPr');
const auto = require('./autoMode');
const { StoryGraph, isGoal, newlyReady, goalsInOrder, linkVersionPlan, COMPUTED_FIELDS } = require('./graph');

const app = express();
const PORT = process.env.PORT || 3001;
const MAX_LOGS = 400;

app.use(cors());
app.use(express.json());

function jsonStore(name) {
  const file = path.join(__dirname, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, '[]');
  const all = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const save = (items) => fs.writeFileSync(file, JSON.stringify(items, null, 2));
  return {
    all,
    save,
    find: (id) => all().find((item) => item.id === id),
    update(id, updates) {
      let updated = null;
      save(all().map((item) => {
        if (item.id !== id) return item;
        updated = { ...item, ...updates, updatedAt: new Date().toISOString() };
        return updated;
      }));
      return updated;
    },
  };
}

const stories = jsonStore('stories.json');
const projects = jsonStore('projects.json');

function appendLog(id, msg) {
  const story = stories.find(id);
  if (!story) return;
  const logs = [...(story.logs || []), { t: new Date().toISOString(), msg }].slice(-MAX_LOGS);
  stories.update(id, { logs });
}

const ACTIVE = ['preparing', 'running', 'publishing'];
stories.save(stories.all().map((s) => (ACTIVE.includes(s.agentStatus) ? { ...s, agentStatus: 'interrupted' } : s)));
const INTERRUPTED = 'Interrupted by a server restart. Try again.';
projects.save(projects.all().map((p) => (p.planning ? { ...p, planning: null, planningError: INTERRUPTED } : p)));
stories.save(stories.all().map((s) => (s.planning ? { ...s, planning: null, planningError: INTERRUPTED } : s)));

async function launch(story, feedback) {
  const project = story.projectId ? projects.find(story.projectId) : null;
  const context = new StoryGraph(stories.all()).promptContext(story, project);
  await startAgent({ ...story, ...context }, {
    feedback,
    log: (msg) => appendLog(story.id, msg),
    update: (updates) => {
      stories.update(story.id, updates);
      // An agent finished, failed or stopped: auto mode decides what happens next.
      if (updates.agentStatus && !ACTIVE.includes(updates.agentStatus) && story.projectId) setImmediate(() => autoTick(story.projectId));
    },
  });
}

function createStory({ title, description, repo = null, projectId = null, dependsOn = [], id = uuidv4(), status = 'backlog', parentId = null, kind }) {
  const now = new Date().toISOString();
  const story = kind === 'goal'
    ? { id, kind, title, description, projectId, dependsOn, createdAt: now, updatedAt: now }
    : {
        id, title, description, status, repo, projectId, parentId, dependsOn,
        agent: 'claude', prLink: null, logs: [], createdAt: now, updatedAt: now,
      };
  stories.save([...stories.all(), story]);
  return story;
}

async function launchQuietly(story) {
  try {
    await launch(story);
  } catch (error) {
    appendLog(story.id, `❌ ${error.message}`);
  }
}

const blockerText = (blockers) => blockers.map((b) => `"${b.title}"`).join(', ');

// Start the story now if nothing blocks it; otherwise flag it to start once its dependencies are accepted.
async function startWhenReady(story) {
  const blockers = new StoryGraph(stories.all()).blockersOf(story);
  if (!blockers.length) return launchQuietly(story);
  stories.update(story.id, { autoStart: true });
  appendLog(story.id, `⏳ Will start automatically once ${blockerText(blockers)} ${blockers.length === 1 ? 'is' : 'are'} accepted`);
}

// Accepting a story someone ran directly also accepts its unfinished sub-stories: they were its plan.
async function markAccepted(id, acceptedAt, msg) {
  const before = stories.all();
  const updated = stories.update(id, { status: 'accepted', acceptedAt });
  appendLog(id, msg);
  for (const sub of new StoryGraph(before).descendantsOf(id).filter((s) => s.status !== 'accepted')) {
    stories.update(sub.id, { status: 'accepted', acceptedAt, autoStart: false, coveredBy: id });
    appendLog(sub.id, `✓ Accepted as part of "${updated.title}"`);
  }
  for (const dependent of newlyReady(before, stories.all())) {
    stories.update(dependent.id, { autoStart: false });
    appendLog(dependent.id, '🔓 Everything it waits on is accepted, starting agent');
    await launchQuietly(stories.find(dependent.id));
  }
  return stories.find(id);
}

// Check a create (id = null) or an update against the rest of the graph. Returns an error message or null.
function validateChange(id, changes) {
  const all = stories.all();
  const current = id ? all.find((s) => s.id === id) : null;
  const next = { dependsOn: [], ...current, ...changes, id: id || uuidv4() };

  if (changes.dependsOn !== undefined) {
    if (!Array.isArray(changes.dependsOn)) return 'dependsOn must be a list of story ids';
    for (const depId of changes.dependsOn) {
      if (depId === next.id) return 'A story cannot depend on itself';
      if (!all.some((s) => s.id === depId)) return 'Unknown story in dependsOn';
    }
  }
  if (changes.parentId) {
    const parent = all.find((s) => s.id === changes.parentId);
    if (!parent) return 'Unknown parent story';
    if (isGoal(parent) || isGoal(next)) return 'Goals cannot have sub-stories or be one';
    if (parent.id === next.id || new StoryGraph(all).descendantsOf(next.id).some((d) => d.id === parent.id)) {
      return "A story can't go inside itself or one of its own sub-stories";
    }
    if ((parent.projectId || null) !== (next.projectId || null)) return 'A sub-story must be in the same project as its parent';
  }

  const graph = new StoryGraph(current ? all.map((s) => (s.id === id ? next : s)) : [...all, next]);
  const loop = graph.findLoopFrom(next.id);
  if (loop) return `That would make these wait on each other forever: ${loop.map((n) => `"${graph.get(n).title}"`).join(' → ')}`;
  return null;
}

// The planner refers to earlier drafts by 1-based number and to existing stories by id; store ids only.
function withDraftIds(drafts) {
  const ids = drafts.map(() => uuidv4());
  return drafts.map(({ dependsOn = [], dependsOnExisting = [], ...d }, i) => ({
    ...d,
    id: ids[i],
    dependsOn: [...new Set([
      ...dependsOn.filter((n) => n >= 1 && n <= i).map((n) => ids[n - 1]),
      ...dependsOnExisting.filter((id) => stories.find(id)),
    ])],
  }));
}

// Merge Claude's suggested links into not-yet-started stories, skipping unknown ids and anything that would form a cycle.
function applyDependencies(projectId, links) {
  let added = 0;
  for (const { id, dependsOn } of links) {
    const story = stories.find(id);
    if (!story || story.projectId !== projectId || story.status !== 'backlog' || story.agentStatus) continue;
    const next = [...(story.dependsOn || [])];
    for (const depId of dependsOn) {
      if (next.includes(depId) || stories.find(depId)?.projectId !== projectId) continue;
      if (validateChange(id, { dependsOn: [...next, depId] })) continue;
      next.push(depId);
      stories.update(id, { dependsOn: next });
      added += 1;
    }
  }
  return added;
}

function plan(projectId, kind) {
  projects.update(projectId, { planning: kind, planningError: null });
  const project = projects.find(projectId);
  const projectStories = stories.all().filter((s) => s.projectId === projectId && !isGoal(s));
  if (kind === 'dependencies') {
    inferDependencies(project, projectStories)
      .then((links) => projects.update(projectId, { planning: null, lastDependencyRun: { at: new Date().toISOString(), added: applyDependencies(projectId, links) } }))
      .catch((error) => projects.update(projectId, { planning: null, planningError: error.message }));
    return;
  }
  const task = kind === 'questions'
    ? generateQuestions(project).then((questions) => ({
        questions: questions.map((q) => ({ q, a: '' })),
        stage: 'questions',
      }))
    : generateStories(project, projectStories).then(({ brief, stories: drafts }) => ({
        brief,
        draftStories: withDraftIds(drafts),
        stage: 'stories',
      }));
  task
    .then((updates) => projects.update(projectId, { ...updates, planning: null }))
    .catch((error) => projects.update(projectId, { planning: null, planningError: error.message }));
}

// Claude's drafts land as ideas: nothing it invents can run until someone marks it defined.
const asIdeas = (drafts, base) => withDraftIds(drafts).map((d) => ({ ...base, id: d.id, title: d.title.trim(), description: d.description || '', dependsOn: d.dependsOn }));

async function breakDown(story, project) {
  const graph = new StoryGraph(stories.all());
  const repo = story.repo || project?.repo;
  const drafts = await breakDownStory({ project, story, context: graph.promptContext(story, project), repo });
  if (!stories.find(story.id)) return; // deleted while Claude was thinking
  for (const s of asIdeas(drafts, { status: 'idea', repo, projectId: story.projectId, parentId: story.id })) createStory(s);
}

async function planVersion(goal, project) {
  const all = stories.all();
  const graph = new StoryGraph(all);
  const mine = all.filter((s) => s.projectId === goal.projectId);
  const existing = mine.filter((s) => !isGoal(s) && !s.parentId);
  // The version starts once the milestone before it is reached. An empty milestone can never be reached, so skip those.
  const previous = (goal.dependsOn || []).map((id) => graph.get(id)).filter((g) => isGoal(g) && g.dependsOn?.length);

  const drafts = await planVersionStories({
    project,
    goal,
    milestones: goalsInOrder(mine).map((g) => ({
      title: g.title, description: g.description, reached: graph.isSatisfied(g.id), current: g.id === goal.id,
    })),
    existing: existing.map((s) => ({ id: s.id, title: s.title, status: graph.effectiveStatus(s), goal: graph.immediateGoal(s)?.title })),
    afterPrevious: previous.map((g) => g.title),
  });
  const latest = stories.find(goal.id);
  if (!latest) return;

  const existingIds = new Set(existing.map((s) => s.id));
  const link = (keepExisting) =>
    linkVersionPlan(
      stories.all(),
      goal.id,
      asIdeas(
        drafts.map((d) => ({ ...d, dependsOnExisting: keepExisting ? (d.dependsOnExisting || []).filter((id) => existingIds.has(id)) : [] })),
        { status: 'idea', repo: project.repo, projectId: project.id, parentId: null }
      ),
      previous.map((g) => g.id)
    );
  // Building on an existing story that already waits on this goal would make a loop; drop those links if so.
  const result = link(true) || link(false);
  if (!result) throw new Error('Claude’s plan would make stories wait on each other forever. Try again.');

  for (const s of result.drafts) createStory(s);
  stories.update(goal.id, { dependsOn: result.goalDeps });
}

function planInside(item) {
  const project = item.projectId ? projects.find(item.projectId) : null;
  stories.update(item.id, { planning: isGoal(item) ? 'version' : 'breakdown', planningError: null });
  (isGoal(item) ? planVersion(item, project) : breakDown(item, project))
    .then(() => stories.update(item.id, { planning: null }))
    .catch((error) => stories.update(item.id, { planning: null, planningError: error.message }));
}

app.get('/api/auth/status', async (req, res) => {
  res.json(await authStatus());
});

app.post('/api/auth/login', async (req, res) => {
  try {
    res.json(await startLogin());
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/repos', async (req, res) => {
  try {
    res.json(await listRepos());
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/projects', (req, res) => {
  res.json(projects.all());
});

app.post('/api/projects', async (req, res) => {
  const { name, goals, repo, newRepo } = req.body;
  if (!name?.trim() || !goals?.trim()) return res.status(400).json({ error: 'Name and goals are required' });
  if (!repo && !newRepo?.name?.trim()) return res.status(400).json({ error: 'Pick a repository or name a new one' });

  let repoId = repo;
  try {
    if (newRepo) repoId = await createRepo({ name: newRepo.name.trim(), description: name.trim(), isPrivate: newRepo.isPrivate !== false });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  const now = new Date().toISOString();
  const project = {
    id: uuidv4(), name: name.trim(), goals: goals.trim(), repo: repoId,
    stage: 'questions', planning: null, planningError: null,
    questions: [], brief: null, draftStories: [], createdAt: now, updatedAt: now,
  };
  projects.save([...projects.all(), project]);
  plan(project.id, 'questions');
  res.status(201).json(projects.find(project.id));
});

app.patch('/api/projects/:id', (req, res) => {
  const { name, goals, questions, draftStories, stage } = req.body;
  const updates = Object.fromEntries(Object.entries({ name, goals, questions, draftStories, stage }).filter(([, v]) => v !== undefined));
  if (typeof req.body.autoMode === 'boolean') {
    updates.autoMode = req.body.autoMode;
    updates.autoModeNote = req.body.autoMode ? null : 'Turned off. Agents already running will finish; nothing new starts.';
  }
  const updated = projects.update(req.params.id, updates);
  if (!updated) return res.status(404).json({ error: 'Project not found' });
  if (req.body.autoMode === true) {
    // A fresh budget of retries and send-backs each time auto mode is turned on.
    stories.save(stories.all().map((s) => (s.projectId === updated.id ? { ...s, autoSendBacks: 0, autoRetries: 0 } : s)));
    autoTick(updated.id);
  }
  res.json(projects.find(updated.id));
});

app.delete('/api/projects/:id', (req, res) => {
  projects.save(projects.all().filter((p) => p.id !== req.params.id));
  stories.save(stories.all().map((s) => (s.projectId === req.params.id ? { ...s, projectId: null } : s)));
  res.status(204).send();
});

app.post('/api/projects/:id/plan', (req, res) => {
  const project = projects.find(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  if (project.planning) return res.status(409).json({ error: 'Claude is already working on this project' });
  const kind = ['stories', 'dependencies'].includes(req.body?.kind) ? req.body.kind : 'questions';
  if (req.body?.questions) projects.update(project.id, { questions: req.body.questions });
  plan(project.id, kind);
  res.json(projects.find(project.id));
});

app.post('/api/projects/:id/accept', async (req, res) => {
  const project = projects.find(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  const accepted = (req.body?.stories || []).filter((s) => s.title?.trim());
  if (!accepted.length) return res.status(400).json({ error: 'No stories to add' });

  // Draft ids become story ids, so dependencies between drafts carry over. Drop links to drafts that were not accepted.
  const ids = new Set(accepted.map((s) => s.id).filter(Boolean));
  const created = accepted.map((s) => createStory({
    id: s.id || uuidv4(),
    title: s.title.trim(),
    description: s.description,
    repo: project.repo,
    projectId: project.id,
    dependsOn: (s.dependsOn || []).filter((id) => ids.has(id) || stories.find(id)),
  }));
  projects.update(project.id, { stage: 'active', draftStories: [] });
  if (req.body.autoStart) for (const story of created) await startWhenReady(story);
  res.status(201).json(created);
});

// Stories and goals, with fields computed from the graph (effectiveStatus, blockerIds, immediateGoalId, reached).
app.get('/api/stories', (req, res) => {
  res.json(new StoryGraph(stories.all()).annotated());
});

// 'backlog' is shown as "Defined". 'idea' comes before it and cannot be run.
const STATUSES = ['idea', 'backlog', 'in-progress', 'done', 'accepted'];

app.post('/api/stories', async (req, res) => {
  const { title, description, autoStart = false, dependsOn = [], parentId = null } = req.body;
  if (!title?.trim()) return res.status(400).json({ error: 'Title is required' });
  const kind = req.body.kind === 'goal' ? 'goal' : undefined;
  const parent = parentId ? stories.find(parentId) : null;
  const projectId = parent ? parent.projectId : req.body.projectId || null;
  if (kind && !projectId) return res.status(400).json({ error: 'A goal belongs to a project' });
  const repo = kind ? null : req.body.repo || parent?.repo || (projectId && projects.find(projectId)?.repo) || null;
  const status = req.body.status === 'idea' ? 'idea' : 'backlog';
  const invalid = validateChange(null, { dependsOn, parentId, projectId, kind });
  if (invalid) return res.status(400).json({ error: invalid });

  const story = createStory({ title: title.trim(), description, repo, projectId, dependsOn, parentId, status, kind });
  if (!kind && autoStart && repo && status === 'backlog') await startWhenReady(story);
  res.status(201).json(stories.find(story.id));
});

app.patch('/api/stories/:id', async (req, res) => {
  const current = stories.find(req.params.id);
  if (!current) return res.status(404).json({ error: 'Story not found' });
  const changes = { ...req.body };
  for (const field of [...COMPUTED_FIELDS, 'id', 'kind', 'projectId', 'planning', 'planningError']) delete changes[field];
  if (isGoal(current)) delete changes.status;
  if (changes.status !== undefined && !STATUSES.includes(changes.status)) {
    return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
  }
  if (changes.dependsOn !== undefined || changes.parentId !== undefined) {
    const invalid = validateChange(current.id, changes);
    if (invalid) return res.status(400).json({ error: invalid });
  }
  const updated = stories.update(current.id, changes);
  // Turning on auto-start for a story that is already unblocked starts it right away.
  const graph = new StoryGraph(stories.all());
  if (changes.autoStart && graph.effectiveStatus(updated) === 'backlog' && !updated.agentStatus && updated.repo && !graph.blockersOf(updated).length) {
    stories.update(updated.id, { autoStart: false });
    await launchQuietly(updated);
  }
  res.json(stories.find(updated.id));
});

// Deleting a story deletes its sub-stories too.
app.delete('/api/stories/:id', (req, res) => {
  const { id } = req.params;
  const all = stories.all();
  const gone = new Set([id, ...new StoryGraph(all).descendantsOf(id).map((s) => s.id)]);
  for (const goneId of gone) stopAgent(goneId);
  stories.save(
    all
      .filter((s) => !gone.has(s.id))
      .map((s) => (s.dependsOn?.some((d) => gone.has(d)) ? { ...s, dependsOn: s.dependsOn.filter((d) => !gone.has(d)) } : s))
  );
  res.status(204).send();
});

// Claude drafts sub-stories for a story, or the stories a goal (a version) still needs. Results arrive as ideas.
app.post('/api/stories/:id/plan', (req, res) => {
  const item = stories.find(req.params.id);
  if (!item) return res.status(404).json({ error: 'Story not found' });
  if (item.planning) return res.status(409).json({ error: 'Claude is already planning this' });
  const project = item.projectId ? projects.find(item.projectId) : null;

  if (isGoal(item)) {
    if (!project?.repo) return res.status(400).json({ error: 'This goal’s project has no repository' });
    const description = req.body?.description?.trim();
    if (description) stories.update(item.id, { description });
    else if (!item.description?.trim()) return res.status(400).json({ error: `Say what ${item.title} should deliver first` });
  } else {
    const status = new StoryGraph(stories.all()).effectiveStatus(item);
    if (item.agentStatus || !['idea', 'backlog'].includes(status)) {
      return res.status(409).json({ error: 'This story has already started, so it can’t be broken down' });
    }
    if (!item.repo && !project?.repo) return res.status(400).json({ error: 'Pick a repository first' });
  }

  planInside(stories.find(item.id));
  res.json(stories.find(item.id));
});

app.post('/api/stories/:id/progress', (req, res) => {
  const { id } = req.params;
  const story = stories.find(id);
  if (!story) return res.status(404).json({ error: 'Story not found' });

  const { status, notes, prLink, percentComplete } = req.body;
  const updates = {};
  if (status) updates.status = status;
  if (notes !== undefined) updates.notes = notes;
  if (prLink) updates.prLink = prLink;
  if (percentComplete !== undefined) updates.percentComplete = percentComplete;
  if (status === 'in-progress' && !story.startedAt) updates.startedAt = new Date().toISOString();
  if (status === 'done' && !story.completedAt) updates.completedAt = new Date().toISOString();

  stories.update(id, updates);
  if (notes) appendLog(id, `📈 ${percentComplete !== undefined ? `${percentComplete}% · ` : ''}${notes}`);
  res.json(stories.find(id));
});

app.post('/api/stories/:id/start-session', async (req, res) => {
  const story = stories.find(req.params.id);
  if (!story) return res.status(404).json({ error: 'Story not found' });
  if (isGoal(story)) return res.status(400).json({ error: 'Goals are milestones. Run the stories that lead to them.' });

  const graph = new StoryGraph(stories.all());
  const status = graph.effectiveStatus(story);
  if (status === 'idea') return res.status(409).json({ error: 'This is still an idea. Mark it defined before starting an agent.' });
  if (story.planning) return res.status(409).json({ error: 'Claude is still breaking this story down. Start it once the sub-stories arrive.' });
  const busy = graph.activeRelative(story);
  if (busy) return res.status(409).json({ error: `An agent is already working on "${busy.title}", which is part of the same story. Stop it first.` });

  const blockers = graph.blockersOf(story);
  if (blockers.length && status === 'backlog' && !req.body?.force) {
    return res.status(409).json({ error: `Waiting on ${blockerText(blockers)}. Accept ${blockers.length === 1 ? 'it' : 'them'} first, or start anyway.`, blocked: true });
  }

  const feedback = req.body?.feedback?.trim();
  if (feedback) {
    stories.update(story.id, { status: 'in-progress', percentComplete: 0, completedAt: null, todos: [] });
    appendLog(story.id, `📝 Requested changes: ${feedback}`);
  }
  try {
    await launch(stories.find(story.id), feedback);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/stories/:id/stop-session', (req, res) => {
  if (!stopAgent(req.params.id)) return res.status(404).json({ error: 'No agent running for this story' });
  res.json({ success: true });
});

async function syncStory(id) {
  const story = stories.find(id);
  if (!story?.prLink) return story;
  try {
    const activity = await fetchPrActivity(story.prLink);
    const updates = { ...activity, githubSyncedAt: new Date().toISOString(), githubSyncError: null };
    const updated = stories.update(id, updates);
    if (activity.mergedAt && updated.status === 'done') return markAccepted(id, activity.mergedAt, '🎉 PR merged on GitHub, story accepted');
    return updated;
  } catch (error) {
    return stories.update(id, { githubSyncError: error.message });
  }
}

const SYNC_INTERVAL_MS = 60 * 1000;
setInterval(async () => {
  for (const s of stories.all()) {
    if (s.prLink && s.status !== 'accepted' && !ACTIVE.includes(s.agentStatus)) await syncStory(s.id);
  }
  for (const p of projects.all()) if (p.autoMode) autoTick(p.id);
}, SYNC_INTERVAL_MS);

app.post('/api/stories/:id/sync', async (req, res) => {
  if (!stories.find(req.params.id)) return res.status(404).json({ error: 'Story not found' });
  res.json(await syncStory(req.params.id));
});

app.post('/api/stories/:id/comments', async (req, res) => {
  const story = stories.find(req.params.id);
  if (!story) return res.status(404).json({ error: 'Story not found' });
  const body = req.body?.body?.trim();
  if (!body) return res.status(400).json({ error: 'Comment is empty' });

  if (req.body.postToGithub) {
    if (!story.prLink) return res.status(400).json({ error: 'This story has no pull request yet' });
    try {
      await postPrComment(story.prLink, body);
    } catch (error) {
      return res.status(502).json({ error: error.message });
    }
    return res.status(201).json(await syncStory(story.id));
  }

  const comment = { id: uuidv4(), source: 'harness', author: 'You', body, t: new Date().toISOString() };
  res.status(201).json(stories.update(story.id, { comments: [...(story.comments || []), comment] }));
});

app.delete('/api/stories/:id/comments/:commentId', (req, res) => {
  const story = stories.find(req.params.id);
  if (!story) return res.status(404).json({ error: 'Story not found' });
  res.json(stories.update(story.id, { comments: (story.comments || []).filter((c) => c.id !== req.params.commentId) }));
});

// ---- Auto mode ----

const reviewing = new Set(); // story ids whose PR auto mode is checking
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const CHECK_POLL_MS = 20 * 1000;
const CHECK_WAIT_LIMIT_MS = 30 * 60 * 1000;

function pauseAuto(projectId, note) {
  projects.update(projectId, { autoMode: false, autoModeNote: note });
}

// Send a story back to its agent with what has to change.
async function sendBack(story, feedback, why) {
  stories.update(story.id, { status: 'in-progress', percentComplete: 0, completedAt: null, todos: [], autoSendBacks: (story.autoSendBacks || 0) + 1 });
  appendLog(story.id, `↩️ Auto mode sent it back (${(story.autoSendBacks || 0) + 1} of ${auto.AUTO_MAX_SEND_BACKS}): ${why}`);
  await launch(stories.find(story.id), feedback);
}

// The merge check: wait for CI, then merge and accept, or send the work back.
async function reviewForMerge(id) {
  if (reviewing.has(id)) return;
  reviewing.add(id);
  const startedAt = Date.now();
  let story = stories.find(id);
  try {
    let waitingLogged = false;
    for (;;) {
      story = stories.find(id);
      if (!story || story.status !== 'done' || !projects.find(story.projectId)?.autoMode) return;
      const pr = await prMergeStatus(story.prLink);
      const verdict = auto.mergeVerdict(pr);
      if (verdict.action === 'wait') {
        if (Date.now() - startedAt > CHECK_WAIT_LIMIT_MS) return pauseAuto(story.projectId, `Paused: checks on “${story.title}” were still running after 30 minutes.`);
        if (!waitingLogged) appendLog(id, '⏳ Auto mode: waiting for CI checks before merging');
        waitingLogged = true;
        await sleep(CHECK_POLL_MS);
        continue;
      }
      if (verdict.action === 'accept') return markAccepted(id, pr.mergedAt || new Date().toISOString(), '🎉 PR merged, story accepted');
      if (verdict.action === 'merge') {
        await mergePr(story.prLink);
        appendLog(id, '🤖 Auto mode: no conflicts and checks passed, merged the PR');
        return markAccepted(id, new Date().toISOString(), '✓ Accepted by auto mode');
      }
      if (verdict.action === 'pause') {
        appendLog(id, `⏸ Auto mode paused: ${verdict.reason}`);
        return pauseAuto(story.projectId, `Paused on “${story.title}”: ${verdict.reason}.`);
      }
      // sendBack
      if ((story.autoSendBacks || 0) >= auto.AUTO_MAX_SEND_BACKS) {
        appendLog(id, `⏸ Auto mode paused: ${verdict.reason}, even after ${auto.AUTO_MAX_SEND_BACKS} tries`);
        return pauseAuto(story.projectId, `Paused on “${story.title}”: ${verdict.reason}, even after ${auto.AUTO_MAX_SEND_BACKS} tries. Have a look, then turn auto mode back on.`);
      }
      const logs = {};
      for (const check of pr.failing.slice(0, 3)) {
        const tail = await failedLogTail(check);
        if (tail) logs[check.name] = tail;
      }
      return sendBack(story, auto.sendBackFeedback(verdict, pr, logs), verdict.reason);
    }
  } catch (error) {
    if (story) {
      appendLog(id, `⏸ Auto mode paused: ${error.message}`);
      pauseAuto(story.projectId, `Paused on “${story.title}”: ${error.message}`);
    }
  } finally {
    reviewing.delete(id);
    if (story?.projectId) setImmediate(() => autoTick(story.projectId));
  }
}

// One step of auto mode for a project: check finished work, retry crashed agents, start what's ready.
function autoTick(projectId) {
  const project = projects.find(projectId);
  if (!project?.autoMode) return;
  const all = stories.all();
  const mine = all.filter((s) => s.projectId === projectId && !isGoal(s));

  for (const s of mine) {
    if (s.status === 'done' && s.prLink && !ACTIVE.includes(s.agentStatus)) reviewForMerge(s.id);
  }

  for (const s of mine.filter((x) => ['failed', 'interrupted'].includes(x.agentStatus) && x.status !== 'done')) {
    if ((s.autoRetries || 0) >= auto.AUTO_MAX_RETRIES) {
      return pauseAuto(projectId, `Paused: the agent for “${s.title}” failed ${auto.AUTO_MAX_RETRIES + 1} times. Check its log, then turn auto mode back on.`);
    }
    stories.update(s.id, { autoRetries: (s.autoRetries || 0) + 1 });
    appendLog(s.id, '🔁 Auto mode: retrying after the agent stopped');
    launchQuietly(stories.find(s.id));
  }

  const graph = new StoryGraph(stories.all());
  let slots = auto.AUTO_PARALLEL - auto.activeIn(graph.all, projectId).length;
  for (const s of auto.readyToRun(graph, projectId)) {
    if (slots <= 0) break;
    slots -= 1;
    appendLog(s.id, '🤖 Auto mode: starting agent');
    launchQuietly(s);
  }

  const now = stories.all();
  const busy = now.some((s) => s.projectId === projectId && (ACTIVE.includes(s.agentStatus) || reviewing.has(s.id) || s.planning));
  if (!busy && !auto.readyToRun(new StoryGraph(now), projectId).length) pauseAuto(projectId, auto.idleReason(new StoryGraph(now), projectId).note);
}

app.post('/api/stories/:id/accept', async (req, res) => {
  const story = stories.find(req.params.id);
  if (!story) return res.status(404).json({ error: 'Story not found' });
  if (isGoal(story) || new StoryGraph(stories.all()).effectiveStatus(story) !== 'done') {
    return res.status(400).json({ error: 'Only finished stories can be accepted' });
  }
  res.json(await markAccepted(story.id, new Date().toISOString(), '✓ Accepted'));
});

app.listen(PORT, () => {
  console.log(`Harness server running on http://localhost:${PORT}`);
  for (const p of projects.all()) if (p.autoMode) autoTick(p.id); // pick up where it left off after a restart
});
