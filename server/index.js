const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { listRepos, startAgent, stopAgent } = require('./agentRunner');
const { authStatus, startLogin } = require('./githubAuth');

const app = express();
const PORT = process.env.PORT || 3001;
const MAX_LOGS = 400;

app.use(cors());
app.use(express.json());

const storiesFile = path.join(__dirname, 'stories.json');
if (!fs.existsSync(storiesFile)) fs.writeFileSync(storiesFile, '[]');

const readStories = () => JSON.parse(fs.readFileSync(storiesFile, 'utf8'));
const writeStories = (stories) => fs.writeFileSync(storiesFile, JSON.stringify(stories, null, 2));
const findStory = (id) => readStories().find((s) => s.id === id);

function updateStory(id, updates) {
  let updated = null;
  const stories = readStories().map((s) => {
    if (s.id !== id) return s;
    updated = { ...s, ...updates, updatedAt: new Date().toISOString() };
    return updated;
  });
  writeStories(stories);
  return updated;
}

function appendLog(id, msg) {
  const story = findStory(id);
  if (!story) return;
  const logs = [...(story.logs || []), { t: new Date().toISOString(), msg }].slice(-MAX_LOGS);
  updateStory(id, { logs });
}

const ACTIVE = ['preparing', 'running', 'publishing'];
writeStories(readStories().map((s) => (ACTIVE.includes(s.agentStatus) ? { ...s, agentStatus: 'interrupted' } : s)));

async function launch(story, feedback) {
  await startAgent(story, {
    feedback,
    log: (msg) => appendLog(story.id, msg),
    update: (updates) => updateStory(story.id, updates),
  });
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

app.get('/api/stories', (req, res) => {
  res.json(readStories());
});

app.post('/api/stories', async (req, res) => {
  const { title, description, status = 'backlog', repo = null, autoStart = false } = req.body;
  if (!title?.trim()) return res.status(400).json({ error: 'Title is required' });

  const now = new Date().toISOString();
  const story = {
    id: uuidv4(), title, description, status, repo,
    agent: 'claude', prLink: null, logs: [], createdAt: now, updatedAt: now,
  };
  writeStories([...readStories(), story]);

  if (autoStart && repo) {
    try {
      await launch(story);
    } catch (error) {
      appendLog(story.id, `❌ ${error.message}`);
    }
  }
  res.status(201).json(findStory(story.id));
});

app.patch('/api/stories/:id', (req, res) => {
  const updated = updateStory(req.params.id, req.body);
  if (!updated) return res.status(404).json({ error: 'Story not found' });
  res.json(updated);
});

app.delete('/api/stories/:id', (req, res) => {
  stopAgent(req.params.id);
  writeStories(readStories().filter((s) => s.id !== req.params.id));
  res.status(204).send();
});

app.post('/api/stories/:id/progress', (req, res) => {
  const { id } = req.params;
  const story = findStory(id);
  if (!story) return res.status(404).json({ error: 'Story not found' });

  const { status, notes, prLink, percentComplete } = req.body;
  const updates = {};
  if (status) updates.status = status;
  if (notes !== undefined) updates.notes = notes;
  if (prLink) updates.prLink = prLink;
  if (percentComplete !== undefined) updates.percentComplete = percentComplete;
  if (status === 'in-progress' && !story.startedAt) updates.startedAt = new Date().toISOString();
  if (status === 'done' && !story.completedAt) updates.completedAt = new Date().toISOString();

  updateStory(id, updates);
  if (notes) appendLog(id, `📈 ${percentComplete !== undefined ? `${percentComplete}% · ` : ''}${notes}`);
  res.json(findStory(id));
});

app.post('/api/stories/:id/start-session', async (req, res) => {
  const story = findStory(req.params.id);
  if (!story) return res.status(404).json({ error: 'Story not found' });

  const feedback = req.body?.feedback?.trim();
  if (feedback) {
    updateStory(story.id, { status: 'in-progress', percentComplete: 0, completedAt: null, todos: [] });
    appendLog(story.id, `📝 Requested changes: ${feedback}`);
  }
  try {
    await launch(findStory(story.id), feedback);
    res.json({ success: true });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

app.post('/api/stories/:id/stop-session', (req, res) => {
  if (!stopAgent(req.params.id)) return res.status(404).json({ error: 'No agent running for this story' });
  res.json({ success: true });
});

app.listen(PORT, () => {
  console.log(`Harness server running on http://localhost:${PORT}`);
});
