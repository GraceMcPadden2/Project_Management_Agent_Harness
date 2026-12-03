const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { authStatus } = require('./githubAuth');

const HARNESS_HOME = process.env.HARNESS_HOME || path.join(os.homedir(), '.harness');
const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const GITHUB_HOST = 'github.com';
const GH_ENV = { ...process.env, GH_HOST: GITHUB_HOST };
const API_URL = `http://localhost:${process.env.PORT || 3001}/api`;
const ALLOWED_TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'TodoWrite', 'Skill'];

const running = new Map();

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 20 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) {
        err.message = `${cmd} ${args.slice(0, 2).join(' ')} failed: ${(stderr || err.message).trim()}`;
        return reject(err);
      }
      resolve(stdout.trim());
    });
  });
}

async function listRepos() {
  const { accounts } = await authStatus();
  const repos = [];
  if (accounts.some((a) => a.host === GITHUB_HOST)) {
    const host = GITHUB_HOST;
    const out = await run('gh', ['repo', 'list', '--limit', '200', '--json', 'nameWithOwner,url,isPrivate,updatedAt'], {
      env: GH_ENV,
    }).catch(() => '[]');
    for (const r of JSON.parse(out)) {
      repos.push({ id: `${host}/${r.nameWithOwner}`, host, name: r.nameWithOwner, url: r.url, isPrivate: r.isPrivate, updatedAt: r.updatedAt });
    }
  }
  return repos.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

const formatTokens = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

const slugify =(s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'story';

const repoLocks = new Map();

function withRepoLock(repo, fn) {
  const prev = repoLocks.get(repo) || Promise.resolve();
  const next = prev.then(fn, fn);
  repoLocks.set(repo, next.catch(() => {}));
  return next;
}

const repoDirFor = (repo) => path.join(HARNESS_HOME, 'repos', repo.replace(/\//g, '__'));

async function syncClone(repo) {
  const repoDir = repoDirFor(repo);
  if (!fs.existsSync(repoDir)) {
    fs.mkdirSync(path.dirname(repoDir), { recursive: true });
    await run('gh', ['repo', 'clone', repo, repoDir], { env: GH_ENV });
  }
  await run('git', ['-C', repoDir, 'fetch', 'origin']);
  await run('git', ['-C', repoDir, 'remote', 'set-head', 'origin', '--auto']);
  const baseBranch = (await run('git', ['-C', repoDir, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).replace(/^origin\//, '');
  return { repoDir, baseBranch };
}

function ensureClone(repo) {
  return withRepoLock(repo, async () => {
    const { repoDir, baseBranch } = await syncClone(repo);
    await run('git', ['-C', repoDir, 'checkout', '--detach', `origin/${baseBranch}`]);
    return repoDir;
  });
}

function prepareWorktree(story) {
  return withRepoLock(story.repo, async () => {
    const { repoDir, baseBranch } = await syncClone(story.repo);
    const worktree = path.join(HARNESS_HOME, 'worktrees', story.id);
    const branch = story.branch || `harness/${slugify(story.title)}-${story.id.slice(0, 8)}`;

    if (!fs.existsSync(worktree)) {
      fs.mkdirSync(path.dirname(worktree), { recursive: true });
      const branchExists = await run('git', ['-C', repoDir, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false);
      await run('git', ['-C', repoDir, 'worktree', 'add', ...(branchExists ? [worktree, branch] : ['-b', branch, worktree, `origin/${baseBranch}`])]);
    }
    return { worktree, branch, baseBranch };
  });
}

async function createRepo({ name, description, isPrivate }) {
  const args = ['repo', 'create', name, isPrivate ? '--private' : '--public', '--add-readme'];
  if (description) args.push('--description', description.slice(0, 350));
  const url = (await run('gh', args, { env: GH_ENV })).split('\n').pop();
  const match = url.match(/github\.com\/([^/\s]+\/[^/\s]+)/);
  if (!match) throw new Error(`Unexpected output from gh repo create: ${url}`);
  return `${GITHUB_HOST}/${match[1]}`;
}

const firstLine = (text) => (text || '').trim().split('\n')[0].slice(0, 200);

function checklist(subStories, depth = 0) {
  return subStories.flatMap((s) => [
    `${'  '.repeat(depth)}- [${s.status === 'accepted' ? 'x' : ' '}] ${s.title}${s.description ? `: ${firstLine(s.description)}` : ''}${s.status === 'accepted' ? ' (already accepted)' : ''}`,
    ...checklist(s.children, depth + 1),
  ]);
}

// Context goes from the widest view to the task itself: project goal, the milestone this task
// leads to, the stories it is part of, then the task and any sub-stories it covers.
function buildPrompt(story, feedback) {
  const lines = [`You are working on a task in the current git repository. Here is where it fits:`, ``];
  if (story.projectGoal) lines.push(`## Project goal`, story.projectGoal, ``);
  if (story.immediateGoal) {
    lines.push(`## Immediate goal: ${story.immediateGoal.title}`);
    if (story.immediateGoal.description) lines.push(story.immediateGoal.description);
    lines.push(`This task is one of the steps toward that milestone.`, ``);
  }
  if (story.parents?.length) {
    lines.push(`## Part of`, ...story.parents.map((p, i) => `${'  '.repeat(i)}- ${p.title}${p.description ? `: ${firstLine(p.description)}` : ''}`), ``);
  }
  lines.push(`# Your task: ${story.title}`, story.description || '', ``);
  if (story.subStories?.length) {
    lines.push(`## Sub-stories`, `Complete every unchecked sub-story in this run, as one pull request. Use them as your plan:`, ...checklist(story.subStories), ``);
  }
  const dependencies = (story.dependencies || []).filter((d) => d.kind !== 'goal');
  const milestones = (story.dependencies || []).filter((d) => d.kind === 'goal');
  if (dependencies.length || milestones.length) {
    lines.push(
      `## Builds on`,
      `This task depends on earlier work. It should already be on the base branch if its PRs were merged:`,
      ...milestones.map((g) => `- Everything in milestone ${g.title}`),
      ...dependencies.map((d) => `- ${d.title}${d.prLink ? ` (${d.prLink}${d.prState === 'MERGED' ? ', merged' : ', not merged yet'})` : ''}`),
      ``
    );
  }
  if (feedback) {
    lines.push(`## Requested changes`, `Your previous work on this task is already on this branch. Address this feedback:`, feedback, ``);
  }
  lines.push(
    `## Instructions`,
    `- Plan your work with TodoWrite and keep it updated as you finish each step.`,
    `- After each major step, report progress (0-95) with a short note:`,
    `  curl -s -X POST ${API_URL}/stories/${story.id}/progress -H 'Content-Type: application/json' -d '{"percentComplete": 40, "notes": "what you just did"}'`,
    `- Commit your work with clear messages. Do not push and do not open a pull request; that is handled for you.`,
    `- Finish with a short summary of what you changed.`
  );
  return lines.join('\n');
}

function summarizeTool(block) {
  const input = block.input || {};
  const detail = input.command || input.file_path || input.pattern || input.description || '';
  return `🔧 ${block.name}${detail ? `: ${String(detail).split('\n')[0].slice(0, 160)}` : ''}`;
}

async function startAgent(story, { log, update, feedback }) {
  if (running.has(story.id)) throw new Error('Agent already running for this story');
  if (!story.repo) throw new Error('Story has no repository selected');

  const state = { proc: null, stopped: false };
  running.set(story.id, state);

  (async () => {
    try {
      update({ agentStatus: 'preparing', status: 'in-progress', startedAt: story.startedAt || new Date().toISOString() });
      log(feedback ? `↩️ Re-running with requested changes` : `🚀 Preparing workspace for ${story.repo}`);
      const { worktree, branch, baseBranch } = await prepareWorktree(story);
      update({ branch, baseBranch, worktree, agentStatus: 'running' });
      log(`🌿 Branch ${branch} (from ${baseBranch})`);

      const head = () => run('git', ['-C', worktree, 'rev-parse', 'HEAD']);
      const clean = () => run('git', ['-C', worktree, 'status', '--porcelain']).then((out) => out === '');
      // A previous run finished its work but failed to push or open the PR. Retry just that part, without re-running Claude.
      const publishOnly = !feedback && story.pendingPublish && story.pendingPublish.head === (await head()) && (await clean());

      let summary;
      if (publishOnly) {
        log('⏭️ Work is already committed from the last run. Skipping Claude and retrying the push and PR.');
        summary = story.pendingPublish.summary;
      } else {
        const result = await runClaude(state, worktree, buildPrompt(story, feedback), log, update);
        if (state.stopped) throw new Error('Stopped by user');
        if (result.is_error) throw new Error(result.result || 'Claude reported an error');
        summary = result.result;
      }

      update({ agentStatus: 'publishing' });
      await run('git', ['-C', worktree, 'add', '-A']);
      const dirty = await run('git', ['-C', worktree, 'diff', '--cached', '--quiet']).then(() => false, () => true);
      if (dirty) await run('git', ['-C', worktree, 'commit', '-m', story.title]);
      const ahead = Number(await run('git', ['-C', worktree, 'rev-list', '--count', `origin/${baseBranch}..HEAD`]));
      if (ahead === 0) throw new Error('Agent finished without making any changes');
      update({ pendingPublish: { head: await head(), summary: summary || '' } });

      await run('git', ['-C', worktree, 'push', '-u', 'origin', branch]).catch((error) => {
        if (/without `workflow` scope/.test(error.message)) {
          throw new Error(
            'GitHub refused the push: this branch changes .github/workflows/ and your GitHub token lacks the "workflow" scope. ' +
              'Run `gh auth refresh -h github.com -s workflow` in a terminal, then press Retry. The work is already committed on the branch.'
          );
        }
        throw error;
      });
      log(`⬆️ Pushed ${ahead} commit(s) to ${branch}`);

      let prLink = story.prLink;
      if (!prLink) {
        const body = [story.description || '', '', '## Agent summary', summary || '', '', '🤖 Opened by Harness'].join('\n');
        prLink = (await run('gh', ['pr', 'create', '--base', baseBranch, '--head', branch, '--title', story.title, '--body', body], { cwd: worktree }))
          .split('\n').pop();
        log(`🔗 Opened PR ${prLink}`);
      } else {
        log(`🔗 Updated PR ${prLink}`);
      }
      update({ prLink, pendingPublish: null, agentStatus: 'done', status: 'done', percentComplete: 100, completedAt: new Date().toISOString() });
    } catch (err) {
      log(`❌ ${err.message}`);
      update({ agentStatus: state.stopped ? 'stopped' : 'failed' });
    } finally {
      running.delete(story.id);
    }
  })();
}

function runClaude(state, cwd, prompt, log, update) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      CLAUDE_BIN,
      ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits', '--allowedTools', ...ALLOWED_TOOLS],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: process.env }
    );
    state.proc = proc;
    let result = null;
    let stderr = '';

    readline.createInterface({ input: proc.stdout }).on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.type === 'assistant') {
        for (const block of msg.message?.content || []) {
          if (block.type === 'text' && block.text.trim()) log(`💬 ${block.text.trim().slice(0, 500)}`);
          if (block.type === 'tool_use') {
            if (block.name === 'TodoWrite' && Array.isArray(block.input?.todos) && block.input.todos.length) {
              const todos = block.input.todos;
              const done = todos.filter((t) => t.status === 'completed').length;
              update({ percentComplete: Math.round((done / todos.length) * 95), todos });
            } else if (!(block.name === 'Bash' && /\/progress/.test(block.input?.command || ''))) {
              log(summarizeTool(block));
            }
          }
        }
      } else if (msg.type === 'result') {
        result = msg;
        const u = msg.usage || {};
        const input = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
        const tokens = input ? ` · ${formatTokens(input)} in / ${formatTokens(u.output_tokens || 0)} out tokens` : '';
        log(`✅ Claude finished in ${Math.round((msg.duration_ms || 0) / 1000)}s${tokens}`);
      }
    });
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', (err) => reject(new Error(`Could not start Claude CLI (${CLAUDE_BIN}): ${err.message}`)));
    proc.on('close', (code) => {
      if (result) return resolve(result);
      reject(new Error(`Claude exited with code ${code}${stderr ? `: ${stderr.trim().slice(0, 300)}` : ''}`));
    });
  });
}

function stopAgent(id) {
  const state = running.get(id);
  if (!state) return false;
  state.stopped = true;
  state.proc?.kill('SIGTERM');
  return true;
}

module.exports = { listRepos, createRepo, ensureClone, startAgent, stopAgent, run, buildPrompt, CLAUDE_BIN };
