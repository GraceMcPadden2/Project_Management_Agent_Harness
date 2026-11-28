const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { spawn } = require('child_process');

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json());

const storiesFile = path.join(__dirname, 'stories.json');

// Initialize stories file if it doesn't exist
if (!fs.existsSync(storiesFile)) {
  fs.writeFileSync(storiesFile, JSON.stringify([]));
}

// Get all stories
app.get('/api/stories', (req, res) => {
  try {
    const data = fs.readFileSync(storiesFile, 'utf8');
    const stories = JSON.parse(data);
    res.json(stories);
  } catch (error) {
    res.status(500).json({ error: 'Failed to read stories' });
  }
});

// Create a new story
app.post('/api/stories', (req, res) => {
  try {
    const { title, description, status = 'backlog' } = req.body;
    const data = fs.readFileSync(storiesFile, 'utf8');
    const stories = JSON.parse(data);

    const newStory = {
      id: uuidv4(),
      title,
      description,
      status,
      agent: null,
      prLink: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    stories.push(newStory);
    fs.writeFileSync(storiesFile, JSON.stringify(stories, null, 2));
    res.status(201).json(newStory);
  } catch (error) {
    res.status(500).json({ error: 'Failed to create story' });
  }
});

// Update a story
app.patch('/api/stories/:id', (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    const data = fs.readFileSync(storiesFile, 'utf8');
    let stories = JSON.parse(data);

    stories = stories.map((story) =>
      story.id === id
        ? { ...story, ...updates, updatedAt: new Date().toISOString() }
        : story
    );

    fs.writeFileSync(storiesFile, JSON.stringify(stories, null, 2));
    const updated = stories.find((s) => s.id === id);
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update story' });
  }
});

// Delete a story
app.delete('/api/stories/:id', (req, res) => {
  try {
    const { id } = req.params;
    const data = fs.readFileSync(storiesFile, 'utf8');
    let stories = JSON.parse(data);

    stories = stories.filter((story) => story.id !== id);
    fs.writeFileSync(storiesFile, JSON.stringify(stories, null, 2));
    res.status(204).send();
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete story' });
  }
});

// Update story progress (for agents to report back)
app.post('/api/stories/:id/progress', (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes, prLink, percentComplete } = req.body;
    const data = fs.readFileSync(storiesFile, 'utf8');
    let stories = JSON.parse(data);

    stories = stories.map((story) => {
      if (story.id === id) {
        const updates = { updatedAt: new Date().toISOString() };
        if (status) updates.status = status;
        if (notes !== undefined) updates.notes = notes;
        if (prLink) updates.prLink = prLink;
        if (percentComplete !== undefined) updates.percentComplete = percentComplete;
        if (status === 'in-progress' && !story.startedAt) {
          updates.startedAt = new Date().toISOString();
        }
        if (status === 'done' && !story.completedAt) {
          updates.completedAt = new Date().toISOString();
        }
        return { ...story, ...updates };
      }
      return story;
    });

    fs.writeFileSync(storiesFile, JSON.stringify(stories, null, 2));
    const updated = stories.find((s) => s.id === id);
    res.json(updated);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update progress' });
  }
});

// Start a Claude Code session for a story
app.post('/api/stories/:id/start-session', (req, res) => {
  try {
    const { id } = req.params;
    const data = fs.readFileSync(storiesFile, 'utf8');
    const stories = JSON.parse(data);
    const story = stories.find((s) => s.id === id);

    if (!story) {
      return res.status(404).json({ error: 'Story not found' });
    }

    if (!story.agent) {
      return res.status(400).json({ error: 'Story must have an agent assigned' });
    }

    const title = story.title;

    console.log('🚀 Starting Claude Code session for story:', id, 'task:', title);

    // Launch Claude Code - open app without special params
    // The user will see the story info in the browser
    const proc = spawn('npx', ['claude-code'], {
      stdio: 'inherit',
      env: { ...process.env },
      detached: false,
    });

    proc.on('error', (error) => {
      console.error('❌ Failed to spawn claude-code:', error.message);
    });

    proc.on('exit', (code) => {
      console.log('✓ Claude Code session ended with code:', code);
    });

    if (proc.pid) {
      console.log('✓ Claude Code process spawned (PID:', proc.pid + ')');
    }

    // Update story to in-progress immediately
    const updated = stories.map((s) =>
      s.id === id ? { ...s, status: 'in-progress', updatedAt: new Date().toISOString() } : s
    );
    fs.writeFileSync(storiesFile, JSON.stringify(updated, null, 2));

    res.json({ success: true, message: `Started Claude Code session for "${story.title}"` });
  } catch (error) {
    res.status(500).json({ error: 'Failed to start session', details: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`Harness server running on http://localhost:${PORT}`);
});
