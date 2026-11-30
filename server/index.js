const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { listRepos, createRepo, startAgent, stopAgent } = require('./agentRunner');
const { authStatus, startLogin } = require('./githubAuth');
const { generateQuestions, generateStories, inferDependencies } = require('./planner');
const { fetchPrActivity, postPrComment } = require('./githubPr');
const { blockersOf, createsCycle, newlyReady } = require('./dependencies');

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
projects.save(projects.all().map((p) => (p.planning ? { ...p, planning: null, planningError: 'Interrupted by a server restart. Try again.' } : p)));

async function launch(story, feedback) {
  const all = stories.all();
  const dependencies = (story.dependsOn || []).map((id) => all.find((s) => s.id === id)).filter(Boolean);
  await startAgent({ ...story, dependencies }, {
    feedback,
    log: (msg) => appendLog(story.id, msg),
    update: (updates) => stories.update(story.id, updates),
  });
}

function createStory({ title, description, repo = null, projectId = null, dependsOn = [], id = uuidv4() }) {
  const now = new Date().toISOString();
  const story = {
    id, title, description, status: 'backlog', repo, projectId, dependsOn,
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
  const blockers = blockersOf(story, stories.all());
  if (!blockers.length) return launchQuietly(story);
  stories.update(story.id, { autoStart: true });
  appendLog(story.id, `⏳ Will start automatically once ${blockerText(blockers)} ${blockers.length === 1 ? 'is' : 'are'} accepted`);
}

async function markAccepted(id, acceptedAt, msg) {
  const updated = stories.update(id, { status: 'accepted', acceptedAt });
  appendLog(id, msg);
  for (const dependent of newlyReady(id, stories.all())) {
    stories.update(dependent.id, { autoStart: false });
    appendLog(dependent.id, '🔓 All dependencies accepted, starting agent');
    await launchQuietly(stories.find(dependent.id));
  }
  return updated;
}

function validateDependencies(storyId, dependsOn) {
  if (!Array.isArray(dependsOn)) return 'dependsOn must be a list of story ids';
  const all = stories.all();
  for (const depId of dependsOn) {
    if (depId === storyId) return 'A story cannot depend on itself';
    if (!all.some((s) => s.id === depId)) return 'Unknown story in dependsOn';
    if (createsCycle(storyId, depId, all)) return `That would create a cycle with "${all.find((s) => s.id === depId).title}"`;
  }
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
      if (validateDependencies(id, [depId])) continue;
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
  const projectStories = stories.all().filter((s) => s.projectId === projectId);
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
    : generateStories(project, stories.all().filter((s) => s.projectId === projectId)).then(({ brief, stories: drafts }) => ({
        brief,
        draftStories: withDraftIds(drafts),
        stage: 'stories',
      }));
  task
    .then((updates) => projects.update(projectId, { ...updates, planning: null }))
    .catch((error) => projects.update(projectId, { planning: null, planningError: error.message }));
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
  const updated = projects.update(req.params.id, updates);
  if (!updated) return res.status(404).json({ error: 'Project not found' });
  res.json(updated);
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

app.get('/api/stories', (req, res) => {
  res.json(stories.all());
});

app.post('/api/stories', async (req, res) => {
  const { title, description, projectId = null, autoStart = false, dependsOn = [] } = req.body;
  if (!title?.trim()) return res.status(400).json({ error: 'Title is required' });
  const repo = req.body.repo || (projectId && projects.find(projectId)?.repo) || null;
  const invalid = validateDependencies(null, dependsOn);
  if (invalid) return res.status(400).json({ error: invalid });

  const story = createStory({ title, description, repo, projectId, dependsOn });
  if (autoStart && repo) await startWhenReady(story);
  res.status(201).json(stories.find(story.id));
});

const STATUSES = ['backlog', 'in-progress', 'done', 'accepted'];

app.patch('/api/stories/:id', async (req, res) => {
  if (req.body.status !== undefined && !STATUSES.includes(req.body.status)) {
    return res.status(400).json({ error: `status must be one of ${STATUSES.join(', ')}` });
  }
  if (req.body.dependsOn !== undefined) {
    const invalid = validateDependencies(req.params.id, req.body.dependsOn);
    if (invalid) return res.status(400).json({ error: invalid });
  }
  const updated = stories.update(req.params.id, req.body);
  if (!updated) return res.status(404).json({ error: 'Story not found' });
  // Turning on auto-start for a story that is already unblocked starts it right away.
  if (req.body.autoStart && updated.status === 'backlog' && !updated.agentStatus && updated.repo && !blockersOf(updated, stories.all()).length) {
    stories.update(updated.id, { autoStart: false });
    await launchQuietly(updated);
  }
  res.json(stories.find(updated.id));
});

app.delete('/api/stories/:id', (req, res) => {
  const { id } = req.params;
  stopAgent(id);
  stories.save(stories.all().filter((s) => s.id !== id).map((s) => (s.dependsOn?.includes(id) ? { ...s, dependsOn: s.dependsOn.filter((d) => d !== id) } : s)));
  res.status(204).send();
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

  const blockers = blockersOf(story, stories.all());
  if (blockers.length && story.status === 'backlog' && !req.body?.force) {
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

app.post('/api/stories/:id/accept', async (req, res) => {
  const story = stories.find(req.params.id);
  if (!story) return res.status(404).json({ error: 'Story not found' });
  if (story.status !== 'done') return res.status(400).json({ error: 'Only finished stories can be accepted' });
  res.json(await markAccepted(story.id, new Date().toISOString(), '✓ Accepted'));
});

app.listen(PORT, () => {
  console.log(`Harness server running on http://localhost:${PORT}`);
});
