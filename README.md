# ⚙️ Harness - AI Project Management Dashboard

A lightweight Kanban board where each story is worked by a headless Claude Code agent. Pick a GitHub repo, write a story, and Harness runs the agent on its own branch, streams its progress live, and opens a pull request when it finishes.

## How it works

1. **Sign in with GitHub** (github.com only) and pick a repository at the top of the page.
2. **Create a story.** With "Start agent immediately" checked, an agent starts right away; otherwise press **▶ Start agent** on the card.
3. The server clones the repo to `~/.harness/repos/`, creates a git worktree at `~/.harness/worktrees/<story-id>` on branch `harness/<title>-<id>`, and runs `claude -p` in it.
4. The card and detail view show live progress:
   - **Progress %** comes from the agent's todo list (completed / total), plus any `percentComplete` the agent reports.
   - **Live log** streams Claude's messages and every tool call (file edits, shell commands).
5. When Claude finishes, Harness commits any leftover changes, pushes the branch, opens a PR, and moves the story to **Done** with the PR link.
6. **Request changes:** open a story, describe what to fix, and press **Send changes**. The agent reruns on the same branch and the existing PR updates.

## Setup

Prerequisites: Node.js 18+, the GitHub CLI (`gh`), and the Claude Code CLI.

```bash
npm install -g @anthropic-ai/claude-code
```

```bash
claude
```

Run `/login` once inside `claude` so headless runs are authenticated, then exit.

```bash
cd server && npm install && npm run dev
```

```bash
cd client && npm install && npm start
```

Use **Sign in with GitHub** in the header, or run `gh auth login --hostname github.com` yourself. Harness only uses your github.com account; other `gh` hosts are ignored.

### Configuration (server environment variables)

| Variable | Default | Purpose |
| --- | --- | --- |
| `CLAUDE_BIN` | `claude` | Path to the Claude Code CLI |
| `HARNESS_HOME` | `~/.harness` | Where repo clones and per-story worktrees live |
| `PORT` | `3001` | API port |

## Agent permissions

Agents run with `--permission-mode acceptEdits` and these tools pre-approved: `Bash, Read, Edit, Write, Glob, Grep, TodoWrite, Skill`. Because `Bash` is allowed, an agent can run any shell command as your user inside its worktree. Only point Harness at repositories and stories you trust.

## Skills and plugins

Agents are ordinary `claude -p` runs under your user, so they load the same skills and plugins you do:

- **Every agent, every repo:** put a skill folder in `~/.claude/skills/<name>/SKILL.md`, or install a plugin with `claude plugin marketplace add owner/repo` followed by `claude plugin install <plugin>@<marketplace> --scope user`.
- **One repo only:** commit skills to that repo under `.claude/skills/<name>/SKILL.md`, or run `claude plugin install ... --scope project` inside it.

MCP tools that come with plugins are not pre-approved; add them to `ALLOWED_TOOLS` in `server/agentRunner.js` if an agent needs them.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/auth/status` | Signed-in `gh` accounts |
| POST | `/api/auth/login` | Start GitHub device login; returns `{ code, url }` |
| GET | `/api/repos` | Your github.com repositories |
| GET | `/api/stories` | All stories |
| POST | `/api/stories` | Create `{ title, description, repo, autoStart }` |
| PATCH | `/api/stories/:id` | Update fields |
| DELETE | `/api/stories/:id` | Delete (stops a running agent) |
| POST | `/api/stories/:id/start-session` | Run the agent; optional `{ feedback }` for requested changes |
| POST | `/api/stories/:id/stop-session` | Stop a running agent |
| POST | `/api/stories/:id/progress` | Report `{ percentComplete, notes }` (agents call this themselves) |

Manual progress updates still work through the helper script:

```bash
./update-progress.sh <story-id> 50 "Finished the API layer"
```

## Project structure

```
server/
  index.js          Express API and story storage (stories.json)
  agentRunner.js    Clone, worktree, headless Claude run, push, PR
  githubAuth.js     gh auth status and device-flow sign-in
client/src/
  App.js            Header (sign-in, repo picker), new story form
  components/
    KanbanBoard.js, KanbanColumn.js, StoryCard.js
    StoryDetail.js  Live log, agent plan, request-changes form
```
