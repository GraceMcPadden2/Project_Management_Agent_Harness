# ⚙️ Harness - AI Project Management Dashboard

A lightweight project manager for coding agents. Describe a project, let Claude refine the goals with you and draft user stories, then each story is worked by a headless Claude Code agent on its own branch, with live progress and a pull request at the end.

## How it works

### Projects

1. **Sign in with GitHub** (github.com only) from the sidebar.
2. **+ New project:** give it a name and your goals, then pick one of your repos or create a new one (created with a README so agents have a branch to start from).
3. **Refine the goals:** Claude reads the repo (read-only) and asks 3-6 clarifying questions. Answer what you can, or ask for different questions.
4. **Review user stories:** Claude writes a short brief and 4-10 ordered stories with acceptance criteria. Edit titles and details, untick any you don't want, then add them to the backlog, optionally starting an agent on each right away.
5. The project's board lives in the sidebar under **Projects**. Use **Plan more stories** later to have Claude draft the next batch without repeating existing ones, or **+ New Story** to add one by hand.

### Agents

1. Press **▶ Start agent** on a story, or create it with "Start agent immediately".
2. The server clones the repo to `~/.harness/repos/`, creates a git worktree at `~/.harness/worktrees/<story-id>` on branch `harness/<title>-<id>`, and runs `claude -p` in it.
3. The card and detail view show live progress:
   - **Progress %** comes from the agent's todo list (completed / total), plus any `percentComplete` the agent reports.
   - **Live log** streams Claude's messages and every tool call (file edits, shell commands).
4. When Claude finishes, Harness commits any leftover changes, pushes the branch, opens a PR, and moves the story to **Done** with the PR link.
5. **Request changes:** open a story, describe what to fix, and press **Send changes**. The agent reruns on the same branch and the existing PR updates.
6. **Accept:** press **✓ Accept** on a Done story to move it to the **Accepted** column. Merging the PR on GitHub accepts it automatically. Harness checks open PRs every 60 seconds.

### Dependencies

A story can depend on other stories. It shows **🔒 Waiting on N** until every story it depends on is accepted, and then **✓ Ready**.
- When Claude generates stories for a project, it marks which earlier stories each one builds on. The review step shows these as "after #2".
- For stories that already exist, press **Infer dependencies** on a project. Claude reads the repo and links the project's backlog stories, keeping any links you added yourself.
- In a story's detail view, use **Depends on** to add or remove dependencies. Harness rejects links that would create a cycle.
- **Start the agent automatically once all of these are accepted** starts the agent as soon as the last dependency is accepted, whether you accept it manually or its PR merges.
- On the project review step, **Start agents now** starts the stories that have no dependencies right away and queues the others the same way.
- You can't start a blocked story from its card. The detail view offers **Start anyway**.
- The agent's prompt lists the stories it builds on, with their PR links.

New branches start from the repo's default branch. Merge a dependency's PR, rather than only pressing Accept, so the dependent agent can see that code. The detail view flags dependencies that are "accepted · PR not merged".

### Comments

Each story's detail view has a **Discussion** thread.
- It shows Harness notes alongside the PR's GitHub conversation comments, reviews, and inline code comments.
- **↻ Sync GitHub** refreshes the thread right away.
- When you add a comment, tick **Also post on the pull request** to send it to GitHub as well.
- **Add to feedback** copies a comment into the request-changes box, so the agent can address reviewer notes.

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
| GET | `/api/projects` | All projects |
| POST | `/api/projects` | Create `{ name, goals, repo }` or `{ name, goals, newRepo: { name, isPrivate } }`; starts drafting questions |
| PATCH | `/api/projects/:id` | Update `name`, `goals`, `questions`, `draftStories`, or `stage` |
| DELETE | `/api/projects/:id` | Delete a project (its stories move to All stories) |
| POST | `/api/projects/:id/plan` | `{ kind: "questions" \| "stories", questions? }`: have Claude draft questions or stories |
| POST | `/api/projects/:id/accept` | `{ stories, autoStart }`: add reviewed stories to the backlog |
| GET | `/api/stories` | All stories |
| POST | `/api/stories` | Create `{ title, description, repo, autoStart }` |
| PATCH | `/api/stories/:id` | Update fields, including `dependsOn` (story ids, checked for cycles) and `autoStart` |
| DELETE | `/api/stories/:id` | Delete (stops a running agent) |
| POST | `/api/stories/:id/start-session` | Run the agent; optional `{ feedback }` for requested changes |
| POST | `/api/stories/:id/stop-session` | Stop a running agent |
| POST | `/api/stories/:id/accept` | Move a Done story to Accepted (auto-starts dependents that are now ready) |
| POST | `/api/stories/:id/sync` | Pull PR state, comments, and reviews from GitHub |
| POST | `/api/stories/:id/comments` | Add a comment `{ body, postToGithub }` |
| DELETE | `/api/stories/:id/comments/:commentId` | Delete a Harness comment |
| POST | `/api/stories/:id/progress` | Report `{ percentComplete, notes }` (agents call this themselves) |

Manual progress updates still work through the helper script:

```bash
./update-progress.sh <story-id> 50 "Finished the API layer"
```

## Project structure

```
server/
  index.js          Express API; stories.json and projects.json storage
  agentRunner.js    Clone, worktree, headless Claude run, push, PR, repo creation
  planner.js        Read-only Claude runs that draft questions and stories
  githubAuth.js     gh auth status and device-flow sign-in
client/src/
  App.js            Layout, data polling, view switching
  components/
    Sidebar.js      Projects list, All stories, GitHub sign-in
    NewProject.js   Name, goals, existing or new repo
    ProjectSetup.js Clarifying questions and story review
    ProjectView.js  Project header and board
    KanbanBoard.js, KanbanColumn.js, StoryCard.js
    StoryDetail.js  Live log, agent plan, request-changes form
```
