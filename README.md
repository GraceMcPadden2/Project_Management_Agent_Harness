# ⚙️ Harness - AI Project Management Dashboard

A lightweight, beautiful Kanban-style project manager for assigning work to AI agents and tracking progress in real-time.

## Features

- 🎯 **Kanban Board** - Drag stories across Backlog → In Progress → Done
- 👤 **Agent Assignment** - Assign stories to AI agents
- ▶️ **One-Click Launch** - Start Claude Code sessions directly from Harness
- 📊 **Auto-Progression** - Stories move to Done when agents report completion
- 💾 **File-Based Storage** - No database needed, stories.json is your source of truth
- 🎨 **Beautiful Dark UI** - Modern, responsive design

## Getting Started

### Prerequisites

- Node.js 16+ and npm
- Claude Code (for running agent sessions)

### Installation

```bash
cd /Users/grace/Harness
npm install
```

### Running Both Servers

The easiest way is to use Claude Code's launch configuration:

```bash
# In Claude Code, type:
/run harness-server   # Terminal 1
/run harness-client   # Terminal 2 (opens at http://localhost:3002)
```

Or manually:

```bash
# Terminal 1 - Backend
cd server && npm run dev

# Terminal 2 - Frontend
cd client && npm start
```

**Backend:** http://localhost:3001  
**Frontend:** http://localhost:3002

## Usage

### 1. Create a Story

Click **+ New Story** and fill in:
- **Title** - What needs to be done
- **Description** - Details and requirements

### 2. Assign to an Agent

Click **+ Assign agent** on the story card and type the agent name (e.g., `claude-auth-agent`).

Once assigned, a **▶ Start** button appears.

### 3. Start Agent Session

Click the **▶ Start** button to automatically launch a Claude Code session with:
- Story ID passed as `--story-id`
- Task title passed as `--task`
- Story automatically moves to "In Progress"

The agent session will start in Claude Code with all needed information.

### 4. Agent Reports Completion

Agent runs this to report progress:

```bash
curl -X POST http://localhost:3001/api/stories/{story-id}/progress \
  -H "Content-Type: application/json" \
  -d '{
    "status": "done",
    "prLink": "https://github.com/owner/repo/pull/123",
    "notes": "Implementation complete with tests"
  }'
```

### 5. Track Progress in Real-Time

The dashboard polls every 2 seconds and shows:
- Animated progress bar with percentage
- Status label (backlog, in-progress, done)
- Notes/logs from the agent
- PR link (clickable when available)
- Last updated timestamp

**To send progress updates with logs:**
```bash
curl -X POST http://localhost:3001/api/stories/{story-id}/progress \
  -H "Content-Type: application/json" \
  -d '{
    "status": "in-progress",
    "percentComplete": 35,
    "notes": "✓ Set up environment\n✓ Created configuration\n⟳ Implementing core features..."
  }'
```

The notes will display in the detail modal in a monospace font, showing logs from your agent.

**Or use the helper script:**
```bash
./update-progress.sh 6c1d9243-3fa1-476f-9568-13a1b5c72642 50 "✓ Step 1\n✓ Step 2\n⟳ Step 3..."
```

**Parameters:**
- Story ID (required)
- Percent complete (optional, default 50)
- Notes/logs (optional)

## API Reference

### GET /api/stories

Fetch all stories.

```bash
curl http://localhost:3001/api/stories
```

### POST /api/stories

Create a new story.

```bash
curl -X POST http://localhost:3001/api/stories \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Build auth system",
    "description": "JWT tokens with refresh",
    "status": "backlog"
  }'
```

### PATCH /api/stories/:id

Update a story (status, notes, PR link, etc.).

```bash
curl -X PATCH http://localhost:3001/api/stories/{id} \
  -H "Content-Type: application/json" \
  -d '{
    "status": "in-progress",
    "agent": "claude-auth-agent"
  }'
```

### POST /api/stories/:id/progress

Agent reports progress (what agents use).

```bash
curl -X POST http://localhost:3001/api/stories/{id}/progress \
  -H "Content-Type: application/json" \
  -d '{
    "status": "in-progress",
    "percentComplete": 50,
    "notes": "Implementing JWT token generation"
  }'
```

**Parameters:**
- `status`: `"backlog"`, `"in-progress"`, `"done"`
- `percentComplete`: 0-100 (optional, overrides default)
- `notes`: Text update from agent
- `prLink`: GitHub PR URL

### POST /api/stories/:id/start-session

Start a Claude Code session for a story with an assigned agent.

```bash
curl -X POST http://localhost:3001/api/stories/{id}/start-session
```

**Response:**
```json
{
  "success": true,
  "message": "Started Claude Code session for \"Story Title\""
}
```

**Requirements:**
- Story must have an agent assigned
- Spawns background process: `npx claude-code --story-id=<id> --task=<title>`

### DELETE /api/stories/:id

Delete a story.

```bash
curl -X DELETE http://localhost:3001/api/stories/{id}
```

## Story Data Model

```json
{
  "id": "uuid",
  "title": "Setup API documentation",
  "description": "Create OpenAPI spec",
  "status": "in-progress",
  "agent": "claude-docs-agent",
  "percentComplete": 60,
  "notes": "Documenting all endpoints",
  "prLink": "https://github.com/owner/repo/pull/123",
  "startedAt": "2026-11-27T10:30:00.000Z",
  "completedAt": null,
  "createdAt": "2026-11-27T10:00:00.000Z",
  "updatedAt": "2026-11-27T10:30:00.000Z"
}
```

## Workflow Example

**Step 1: Create story**
```
Title: Setup logging system
Description: Add structured logging with Winston, integrate with DataDog
```

**Step 2: Assign agent**
```
Agent: claude-logging-agent
```

**Step 3: Get command**
Click 🚀, copy command:
```bash
npx claude-code --story-id="abc123" --task="Setup logging system"
```

**Step 4: Run in Claude Code**
Agent works on the task, then reports:
```bash
curl -X POST http://localhost:3001/api/stories/abc123/progress \
  -H "Content-Type: application/json" \
  -d '{
    "status": "done",
    "prLink": "https://github.com/myapp/main/pull/456",
    "notes": "Integrated Winston with DataDog, all logs streaming in real-time"
  }'
```

**Step 5: Monitor Dashboard**
You see progress bar jump to 100%, PR link appears, notes display, story moves to Done column.

## Project Structure

```
harness/
├── server/
│   ├── index.js           # Express API server
│   ├── stories.json       # Data storage
│   └── package.json
├── client/
│   ├── src/
│   │   ├── App.js         # Main React app
│   │   ├── components/
│   │   │   ├── KanbanBoard.js
│   │   │   ├── KanbanColumn.js
│   │   │   ├── StoryCard.js
│   │   │   └── AgentCommandModal.js
│   │   └── index.js
│   └── package.json
└── .claude/
    └── launch.json        # Launch config
```

## Customization

### Change Port Numbers

Edit `.claude/launch.json`:

```json
{
  "configurations": [
    {
      "name": "harness-server",
      "port": 3001
    },
    {
      "name": "harness-client",
      "port": 3000
    }
  ]
}
```

### Change Poll Interval

In `client/src/App.js`, adjust the interval:

```javascript
const interval = setInterval(fetchStories, 2000); // 2 seconds
```

### Add More Columns

Edit `client/src/components/KanbanBoard.js`:

```javascript
const columns = [
  { id: 'backlog', title: 'Backlog', color: '#64748b' },
  { id: 'in-progress', title: 'In Progress', color: '#f59e0b' },
  { id: 'review', title: 'Review', color: '#8b5cf6' },  // Add this
  { id: 'done', title: 'Done', color: '#10b981' },
];
```

## Tips & Tricks

### Keyboard Shortcuts

- **Escape** - Cancel input dialogs
- **Enter** - Confirm agent assignment, create story

### Live Development

The app auto-reloads when you edit React components. Backend changes require server restart.

### Debugging

**Check server logs:**
```bash
# Terminal with server running
# Should see: "Harness server running on http://localhost:3001"
```

**Check browser console:**
Press `Cmd+Option+J` (Mac) or `Ctrl+Shift+J` (Windows) in browser.

**View stories.json:**
```bash
cat server/stories.json
```

## Next Steps

- [ ] Webhook notifications when stories complete
- [ ] Multi-user support with authentication
- [ ] Story comments and history
- [ ] Integration with GitHub PRs (auto-link on PR title match)
- [ ] Slack/Discord notifications
- [ ] Time tracking and burndown charts

## License

MIT - Use freely for AI project management!

---

Built with ❤️ for managing AI agents doing work. Questions? Check the API docs above.
