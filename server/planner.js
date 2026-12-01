const { spawn } = require('child_process');
const { CLAUDE_BIN, ensureClone } = require('./agentRunner');

function runStructured(prompt, schema, cwd) {
  return new Promise((resolve, reject) => {
    const proc = spawn(
      CLAUDE_BIN,
      [
        '-p', prompt,
        '--output-format', 'json',
        '--json-schema', JSON.stringify(schema),
        '--allowedTools', 'Read', 'Glob', 'Grep',
        '--disallowedTools', 'Bash', 'Edit', 'Write',
      ],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: process.env }
    );
    let stdout = '';
    let stderr = '';
    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => { stderr += d; });
    proc.on('error', (err) => reject(new Error(`Could not start Claude CLI (${CLAUDE_BIN}): ${err.message}`)));
    proc.on('close', () => {
      let msg;
      try {
        msg = JSON.parse(stdout);
      } catch {
        return reject(new Error(`Claude returned no result${stderr ? `: ${stderr.trim().slice(0, 300)}` : ''}`));
      }
      if (msg.is_error || !msg.structured_output) return reject(new Error(msg.result || 'Claude did not return structured output'));
      resolve(msg.structured_output);
    });
  });
}

const projectHeader = (project) => [
  `Project: ${project.name}`,
  `Repository: ${project.repo} (the current directory is a checkout of its default branch; it may be nearly empty)`,
  ``,
  `Goals from the project owner:`,
  project.goals,
];

const QUESTIONS_SCHEMA = {
  type: 'object',
  properties: { questions: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 6 } },
  required: ['questions'],
};

async function generateQuestions(project) {
  const cwd = await ensureClone(project.repo);
  const prompt = [
    `You are helping plan a software project before any code is written.`,
    ``,
    ...projectHeader(project),
    ``,
    `Skim the repository with Read, Glob, and Grep to understand what already exists.`,
    `Then ask 3 to 6 clarifying questions whose answers would most change what gets built or how the work is split into user stories.`,
    `Skip anything the goals or the repository already answer. Each question should be answerable in a sentence or two.`,
  ].join('\n');
  const { questions } = await runStructured(prompt, QUESTIONS_SCHEMA, cwd);
  return questions;
}

const STORIES_SCHEMA = {
  type: 'object',
  properties: {
    brief: { type: 'string' },
    stories: {
      type: 'array',
      minItems: 1,
      maxItems: 12,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          dependsOn: { type: 'array', items: { type: 'integer' } },
          dependsOnExisting: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'description', 'dependsOn'],
      },
    },
  },
  required: ['brief', 'stories'],
};

async function generateStories(project, existingStories) {
  const cwd = await ensureClone(project.repo);
  const answered = (project.questions || []).filter((q) => q.a?.trim());
  const prompt = [
    `You are planning work for autonomous coding agents.`,
    ``,
    ...projectHeader(project),
    ``,
    ...(answered.length ? [`Clarifications:`, ...answered.map((q) => `Q: ${q.q}\nA: ${q.a}`), ``] : []),
    ...(existingStories.length
      ? [`Stories that already exist for this project (do not duplicate them):`, ...existingStories.map((s) => `- id ${s.id}: ${s.title} [${s.status}]`), ``]
      : []),
    `Skim the repository with Read, Glob, and Grep so the stories fit the existing code.`,
    `Break the remaining work into 4 to 10 user stories. Each story is implemented by one agent as one pull request against this repository, so:`,
    `- it must be self-contained and small enough for a single focused PR;`,
    `- order them so earlier stories never depend on later ones;`,
    `- set "dependsOn" to the 1-based numbers of earlier stories in your list that must be merged first because this story builds directly on their code (empty when it can start right away). Only list real dependencies, so independent stories can run in parallel;`,
    `- set "dependsOnExisting" to the ids of existing stories above that this one needs, if any.`,
    `Title: short and imperative. Description: "As a <user>, I want <capability> so that <benefit>.", then "Acceptance criteria:" as a bulleted list, then brief implementation notes if useful.`,
    `Also write "brief": 2-3 sentences summarizing the refined project goals.`,
  ].join('\n');
  return runStructured(prompt, STORIES_SCHEMA, cwd);
}

const DEPENDENCIES_SCHEMA = {
  type: 'object',
  properties: {
    links: {
      type: 'array',
      items: {
        type: 'object',
        properties: { id: { type: 'string' }, dependsOn: { type: 'array', items: { type: 'string' } } },
        required: ['id', 'dependsOn'],
      },
    },
  },
  required: ['links'],
};

async function inferDependencies(project, projectStories) {
  const cwd = await ensureClone(project.repo);
  const prompt = [
    `You are sequencing work for autonomous coding agents. Each story below becomes one pull request against this repository.`,
    ``,
    ...projectHeader(project),
    ``,
    `Stories:`,
    ...projectStories.map((s) => `\n## id ${s.id} [${s.status}]\n${s.title}\n${(s.description || '').slice(0, 1200)}`),
    ``,
    `Skim the repository with Read, Glob, and Grep if it helps.`,
    `For every story with status "backlog", decide which other stories above must be merged before an agent can implement it, because it builds directly on their code (a module, data model, command structure, or setup it needs).`,
    `Return "links" with one entry per backlog story: its "id" and "dependsOn" (ids of stories from the list above; empty if it can start right away).`,
    `Only list direct, real dependencies so independent stories can run in parallel. Never create a cycle.`,
  ].join('\n');
  const { links } = await runStructured(prompt, DEPENDENCIES_SCHEMA, cwd);
  return links;
}

const draftsSchema = ({ min, max, existing }) => ({
  type: 'object',
  properties: {
    stories: {
      type: 'array',
      minItems: min,
      maxItems: max,
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          dependsOn: { type: 'array', items: { type: 'integer' } },
          ...(existing ? { dependsOnExisting: { type: 'array', items: { type: 'string' } } } : {}),
        },
        required: ['title', 'description', 'dependsOn'],
      },
    },
  },
  required: ['stories'],
});

const headerFor = (project, repo) =>
  project ? projectHeader(project) : [`Repository: ${repo} (the current directory is a checkout of its default branch)`];

const firstLine = (text) => (text || '').split('\n').find((l) => l.trim()) || '';

// Splits one story into sub-stories. `context` is StoryGraph.promptContext for the story.
async function breakDownStory({ project, story, context, repo }) {
  const cwd = await ensureClone(repo);
  const existing = context.subStories;
  const prompt = [
    `You are breaking one user story into smaller sub-stories for autonomous coding agents.`,
    ``,
    ...headerFor(project, repo),
    ``,
    ...(context.immediateGoal
      ? [`Milestone this work leads to: ${context.immediateGoal.title}${context.immediateGoal.description ? ` (${firstLine(context.immediateGoal.description)})` : ''}`, ``]
      : []),
    ...(context.parents.length
      ? [`It sits inside these larger stories, outermost first:`, ...context.parents.map((p) => `- ${p.title}${p.description ? `: ${firstLine(p.description)}` : ''}`), ``]
      : []),
    ...(context.dependencies.length ? [`It builds on: ${context.dependencies.map((d) => d.title).join('; ')}`, ``] : []),
    `The story to break down:`,
    `Title: ${story.title}`,
    story.description || '(no description yet)',
    ``,
    ...(existing.length
      ? [`It already has these sub-stories. Keep them and do not repeat them:`, ...existing.map((s) => `- ${s.title} [${s.status}]`), ``]
      : []),
    `Skim the repository with Read, Glob, and Grep so the sub-stories fit the existing code.`,
    existing.length
      ? `Add 1 to 5 sub-stories covering whatever the existing ones leave out, so that together they deliver the whole story and nothing beyond it.`
      : `Split the story into 2 to 6 sub-stories that together deliver all of it and nothing beyond it.`,
    `An agent may build them all in one run, using them as its checklist, or one at a time, so:`,
    `- each must be a concrete step whose result can be checked on its own;`,
    `- order them so earlier sub-stories never depend on later ones;`,
    `- set "dependsOn" to the 1-based numbers of earlier sub-stories in your list that must be done first (empty when it can start right away). Only list real dependencies.`,
    `Title: short and imperative. Description: one or two sentences on what to build, then "Acceptance criteria:" as a short bulleted list.`,
  ].join('\n');
  const { stories } = await runStructured(prompt, draftsSchema({ min: 1, max: 6, existing: false }), cwd);
  return stories;
}

// Plans the stories a version goal still needs. `milestones` are the project's goals in order.
async function planVersionStories({ project, goal, milestones, existing, afterPrevious }) {
  const cwd = await ensureClone(project.repo);
  const prompt = [
    `You are planning the next version of a software project for autonomous coding agents.`,
    ``,
    ...projectHeader(project),
    ``,
    `Milestones, in order:`,
    ...milestones.map((m) => `- ${m.title}${m.current ? ' (the one to plan now)' : m.reached ? ' (reached)' : ''}${m.description ? `: ${firstLine(m.description)}` : ''}`),
    ``,
    `Version to plan: ${goal.title}`,
    `What it should deliver:`,
    goal.description,
    ``,
    ...(existing.length
      ? [
          `Stories that already exist for this project (do not duplicate them; those marked "→ ${goal.title}" are already part of this version):`,
          ...existing.map((s) => `- id ${s.id}: ${s.title} [${s.status}]${s.goal ? ` → ${s.goal}` : ''}`),
          ``,
        ]
      : []),
    `Skim the repository with Read, Glob, and Grep so the stories fit the existing code.`,
    `Break the work this version still needs into 2 to 8 user stories. Each story is implemented by one agent as one pull request against this repository, so:`,
    `- it must be self-contained and small enough for a single focused PR;`,
    `- order them so earlier stories never depend on later ones;`,
    `- set "dependsOn" to the 1-based numbers of earlier stories in your list that must be merged first because this story builds directly on their code (empty when it can start right away). Only list real dependencies, so independent stories can run in parallel;`,
    `- set "dependsOnExisting" to the ids of existing stories above that this one builds on directly, if any.${afterPrevious.length ? ` Everything in ${afterPrevious.join(' and ')} is finished before this version starts, so you do not need to list that work.` : ''}`,
    `Title: short and imperative. Description: "As a <user>, I want <capability> so that <benefit>.", then "Acceptance criteria:" as a bulleted list, then brief implementation notes if useful.`,
  ].join('\n');
  const { stories } = await runStructured(prompt, draftsSchema({ min: 1, max: 8, existing: true }), cwd);
  return stories;
}

module.exports = { generateQuestions, generateStories, inferDependencies, breakDownStory, planVersionStories };
