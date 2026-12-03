import React, { useState } from 'react';
import KanbanBoard from './KanbanBoard';
import ProjectSetup from './ProjectSetup';
import StoryGraph from './StoryGraph';
import AutoModeBar from './AutoModeBar';
import { isGoal } from '../status';
import './Projects.css';

const LAYOUT_KEY = 'harness.layout';

const loadLayout = () => {
  try {
    return localStorage.getItem(LAYOUT_KEY) === 'board' ? 'board' : 'graph';
  } catch {
    return 'graph';
  }
};

// `stories` holds this project's stories and goals.
function ProjectView({ project, stories, onPlan, onSetStage, onAccept, onCreateStory, onDeleteProject, onUpdateProject, boardProps, graphProps }) {
  const [layout, setLayout] = useState(loadLayout);
  const chooseLayout = (next) => {
    setLayout(next);
    try {
      localStorage.setItem(LAYOUT_KEY, next);
    } catch {}
  };
  // One panel under the header: null (closed), 'goals' (read) or 'edit'. Each button toggles its own mode.
  const [panel, setPanel] = useState(null);
  const [draft, setDraft] = useState(null);
  const toggle = (mode) => {
    if (mode === 'edit' && panel !== 'edit') setDraft({ name: project.name, goals: project.goals });
    setPanel(panel === mode ? null : mode);
  };
  const editing = panel === 'edit' && draft;

  const saveEdit = async () => {
    if (!draft.name.trim() || !draft.goals.trim()) return;
    const ok = await onUpdateProject({ name: draft.name.trim(), goals: draft.goals.trim() });
    if (ok !== null) setPanel('goals');
  };
  const [showNewStory, setShowNewStory] = useState(false);
  const [form, setForm] = useState({ title: '', description: '', autoStart: true });
  const repoUrl = `https://${project.repo}`;
  const inSetup = project.planning || project.stage !== 'active';

  const createStory = async () => {
    if (!form.title.trim()) return;
    await onCreateStory(form);
    setForm({ title: '', description: '', autoStart: form.autoStart });
    setShowNewStory(false);
  };

  return (
    <div className="project-view">
      <div className="project-header">
        <div>
          <h2>{project.name}</h2>
          <a className="repo-link" href={repoUrl} target="_blank" rel="noopener noreferrer">
            {project.repo.split('/').slice(1).join('/')} ↗
          </a>
        </div>
        <div className="project-actions">
          <button className={`btn-link ${panel === 'goals' ? 'active' : ''}`} onClick={() => toggle('goals')}>
            {panel === 'goals' ? 'Hide goals' : 'Goals'}
          </button>
          <button className={`btn-link ${panel === 'edit' ? 'active' : ''}`} onClick={() => toggle('edit')}>
            {panel === 'edit' ? 'Cancel edit' : '✎ Edit'}
          </button>
          {!inSetup && (
            <>
              <button className="btn-secondary" onClick={() => onPlan('dependencies')} title="Have Claude link stories that build on each other">
                Infer dependencies
              </button>
              <button className="btn-secondary" onClick={() => onPlan('stories')}>
                Plan more stories
              </button>
              <button className="btn-new-story" onClick={() => setShowNewStory(!showNewStory)}>
                + New Story
              </button>
            </>
          )}
          <button className="btn-link danger" onClick={onDeleteProject}>
            Delete
          </button>
        </div>
      </div>

      {editing && (
        <div className="goals-box goals-edit">
          <label className="field">
            <span>Project name</span>
            <input className="input-title" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </label>
          <label className="field">
            <span>Goals and context</span>
            <textarea
              className="input-description goals-input"
              value={draft.goals}
              onChange={(e) => setDraft({ ...draft, goals: e.target.value })}
              autoFocus
            />
          </label>
          <span className="field-hint">Claude uses these goals the next time you press Plan more stories or Infer dependencies. Existing stories don't change.</span>
          <div className="modal-actions">
            <button className="btn-secondary" onClick={() => setPanel(null)}>
              Cancel
            </button>
            <button className="btn-primary" onClick={saveEdit} disabled={!draft.name.trim() || !draft.goals.trim()}>
              Save
            </button>
          </div>
        </div>
      )}

      {panel === 'goals' && (
        <div className="goals-box">
          <p>{project.goals}</p>
          {project.brief && (
            <>
              <strong>Refined brief</strong>
              <p>{project.brief}</p>
            </>
          )}
          {project.questions.filter((q) => q.a).map((q, i) => (
            <p key={i} className="qa">
              <span>{q.q}</span>
              {q.a}
            </p>
          ))}
        </div>
      )}

      {!inSetup && project.planningError && <div className="banner-error inline">{project.planningError}</div>}

      {inSetup ? (
        <div className="panel">
          <ProjectSetup project={project} canCancel={stories.some((s) => !isGoal(s))} onPlan={onPlan} onSetStage={onSetStage} onAccept={onAccept} />
        </div>
      ) : (
        <>
          {showNewStory && (
            <div className="new-story-modal">
              <input
                className="input-title"
                placeholder="Story title..."
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                autoFocus
              />
              <textarea
                className="input-description"
                placeholder="What should the agent build? Include acceptance criteria."
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
              <div className="modal-actions">
                <label className="autostart-toggle">
                  <input type="checkbox" checked={form.autoStart} onChange={(e) => setForm({ ...form, autoStart: e.target.checked })} />
                  Start agent immediately
                </label>
                <button className="btn-secondary" onClick={() => setShowNewStory(false)}>
                  Cancel
                </button>
                <button className="btn-primary" onClick={createStory}>
                  Create
                </button>
              </div>
            </div>
          )}
          <AutoModeBar project={project} stories={stories} onUpdateProject={onUpdateProject} />
          <div className="segmented layout-switch" role="group" aria-label="Layout">
            <button className={layout === 'graph' ? 'on' : ''} aria-pressed={layout === 'graph'} onClick={() => chooseLayout('graph')}>
              Graph
            </button>
            <button className={layout === 'board' ? 'on' : ''} aria-pressed={layout === 'board'} onClick={() => chooseLayout('board')}>
              Board
            </button>
          </div>
          {layout === 'graph' ? (
            <StoryGraph
              project={project}
              items={stories}
              allStories={boardProps.allStories}
              onOpen={boardProps.onOpen}
              onDelete={boardProps.onDelete}
              onStart={boardProps.onStart}
              onStop={boardProps.onStop}
              onAccept={boardProps.onAccept}
              {...graphProps}
            />
          ) : (
            <KanbanBoard stories={stories} showRepo={false} {...boardProps} />
          )}
        </>
      )}
    </div>
  );
}

export default ProjectView;
