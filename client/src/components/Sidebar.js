import React from 'react';
import { leafStories, statusOf } from '../status';
import './Projects.css';

function projectStatus(project, stories) {
  if (project.planning === 'questions') return 'Drafting questions…';
  if (project.planning === 'stories') return 'Writing stories…';
  if (project.planningError) return 'Needs attention';
  if (project.stage === 'questions') return 'Answer questions';
  if (project.stage === 'stories') return 'Review stories';
  const mine = leafStories(stories.filter((s) => s.projectId === project.id));
  const done = mine.filter((s) => ['done', 'accepted'].includes(statusOf(s))).length;
  return `${done}/${mine.length} done`;
}

function Sidebar({ projects, stories, view, onSelect, githubUser, onSignIn }) {
  const busy = (p) => p.planning || stories.some((s) => s.projectId === p.id && ['preparing', 'running', 'publishing'].includes(s.agentStatus));

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <h1>⚙️ Harness</h1>
        {githubUser ? (
          <span className="github-user">@{githubUser}</span>
        ) : (
          githubUser === null && (
            <button className="btn-github" onClick={onSignIn}>
              Sign in with GitHub
            </button>
          )
        )}
      </div>

      <div className="sidebar-section">
        <div className="sidebar-heading">
          <span>Projects</span>
          <button className="btn-new-project" onClick={() => onSelect('new')} disabled={!githubUser}>
            + New
          </button>
        </div>
        <nav className="project-list">
          {projects.length === 0 && <p className="sidebar-empty">No projects yet.</p>}
          {projects.map((p) => (
            <button key={p.id} className={`project-item ${view === p.id ? 'active' : ''}`} onClick={() => onSelect(p.id)}>
              <span className="project-name">
                {p.name}
                {busy(p) && <span className="pulse-dot" />}
              </span>
              <span className="project-meta">
                {p.repo.split('/').pop()} · {projectStatus(p, stories)}
              </span>
            </button>
          ))}
        </nav>
      </div>

      <button className={`project-item all-stories ${view === 'all' ? 'active' : ''}`} onClick={() => onSelect('all')}>
        <span className="project-name">All stories</span>
        <span className="project-meta">{stories.length} across every repo</span>
      </button>
    </aside>
  );
}

export default Sidebar;
