import React from 'react';
import './StoryCard.css';

export const AGENT_LABELS = {
  preparing: 'Preparing workspace',
  running: 'Agent working',
  publishing: 'Opening PR',
  done: 'PR opened',
  failed: 'Failed',
  stopped: 'Stopped',
  interrupted: 'Interrupted',
};

export const isAgentActive = (story) => ['preparing', 'running', 'publishing'].includes(story.agentStatus);

export const progressOf = (story) => {
  if (story.status === 'done') return 100;
  return story.percentComplete || 0;
};

export const progressColor = (story) => {
  if (story.agentStatus === 'failed') return '#ef4444';
  if (story.status === 'done') return '#10b981';
  if (story.status === 'in-progress') return '#f59e0b';
  return '#64748b';
};

function StoryCard({ story, showRepo, onOpen, onDelete, onStart, onStop }) {
  const active = isAgentActive(story);
  const lastLog = story.logs?.[story.logs.length - 1];
  const stop = (fn) => (e) => {
    e.stopPropagation();
    fn();
  };

  return (
    <div className="story-card" onClick={onOpen}>
      <div className="card-header">
        <h3>{story.title}</h3>
        <button className="btn-delete" onClick={stop(onDelete)} title="Delete story">
          ×
        </button>
      </div>

      {showRepo && story.repo && <div className="repo-chip">{story.repo.split('/').slice(1).join('/')}</div>}

      {story.description && <p className="card-description">{story.description}</p>}

      {active && lastLog && <div className="card-last-log">{lastLog.msg}</div>}

      <div className="progress-bar">
        <div className="progress-fill" style={{ width: `${progressOf(story)}%`, background: progressColor(story) }} />
      </div>
      <div className="progress-label">
        {progressOf(story)}% · {story.agentStatus ? AGENT_LABELS[story.agentStatus] : story.status}
        {active && <span className="pulse-dot" />}
      </div>

      <div className="card-footer">
        {active ? (
          <button className="btn-stop-session" onClick={stop(onStop)}>
            ■ Stop
          </button>
        ) : story.status !== 'done' ? (
          <button
            className="btn-start-session"
            onClick={stop(onStart)}
            disabled={!story.repo}
            title={story.repo ? 'Run a Claude agent on this story' : 'Pick a repository first'}
          >
            ▶ {story.agentStatus ? 'Retry' : 'Start agent'}
          </button>
        ) : (
          <span />
        )}

        {story.prLink && (
          <a href={story.prLink} target="_blank" rel="noopener noreferrer" className="pr-link" onClick={(e) => e.stopPropagation()}>
            View PR ↗
          </a>
        )}
      </div>
    </div>
  );
}

export default StoryCard;
