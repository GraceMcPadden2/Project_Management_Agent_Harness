import React, { useState } from 'react';
import KanbanBoard from './KanbanBoard';
import ProjectSetup from './ProjectSetup';
import './Projects.css';

function ProjectView({ project, stories, onPlan, onSetStage, onAccept, onCreateStory, onDeleteProject, boardProps }) {
  const [showGoals, setShowGoals] = useState(false);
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
          <button className="btn-link" onClick={() => setShowGoals(!showGoals)}>
            {showGoals ? 'Hide goals' : 'Goals'}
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

      {showGoals && (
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
          <ProjectSetup project={project} canCancel={stories.length > 0} onPlan={onPlan} onSetStage={onSetStage} onAccept={onAccept} />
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
          <KanbanBoard stories={stories} showRepo={false} {...boardProps} />
        </>
      )}
    </div>
  );
}

export default ProjectView;
