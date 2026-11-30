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

export const isFinished = (story) => story.status === 'done' || story.status === 'accepted';

export const statusLabel = (story) => {
  if (story.status === 'accepted') return story.prState === 'MERGED' ? 'Accepted · merged' : 'Accepted';
  if (story.agentStatus) return AGENT_LABELS[story.agentStatus];
  return story.status;
};

export const progressOf = (story) => (isFinished(story) ? 100 : story.percentComplete || 0);

export const progressColor = (story) => {
  if (story.status === 'accepted') return '#a855f7';
  if (story.agentStatus === 'failed') return '#ef4444';
  if (story.status === 'done') return '#10b981';
  if (story.status === 'in-progress') return '#f59e0b';
  return '#64748b';
};

export const blockersOf = (story, all = []) =>
  (story.dependsOn || []).map((id) => all.find((s) => s.id === id)).filter((dep) => dep && dep.status !== 'accepted');

// 'blocked' while any dependency is not accepted; 'ready' once all are and the story has not started.
export const readiness = (story, all) => {
  if (!story.dependsOn?.length || story.status !== 'backlog' || story.agentStatus) return null;
  return blockersOf(story, all).length ? 'blocked' : 'ready';
};

export const commentCount = (story) => (story.comments?.length || 0) + (story.githubComments?.length || 0);

function StoryCard({ story, allStories, showRepo, onOpen, onDelete, onStart, onStop, onAccept }) {
  const active = isAgentActive(story);
  const state = readiness(story, allStories);
  const blockers = state === 'blocked' ? blockersOf(story, allStories) : [];
  const lastLog = story.logs?.[story.logs.length - 1];
  const comments = commentCount(story);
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

      {state && (
        <div className={`readiness readiness-${state}`} title={blockers.map((b) => b.title).join('\n')}>
          {state === 'ready'
            ? '✓ Ready · dependencies accepted'
            : `🔒 Waiting on ${blockers.length} ${blockers.length === 1 ? 'story' : 'stories'}${story.autoStart ? ' · auto-starts' : ''}`}
        </div>
      )}

      {story.description && <p className="card-description">{story.description}</p>}

      {active && lastLog && <div className="card-last-log">{lastLog.msg}</div>}

      <div className="progress-bar">
        <div className="progress-fill" style={{ width: `${progressOf(story)}%`, background: progressColor(story) }} />
      </div>
      <div className="progress-label">
        {progressOf(story)}% · {statusLabel(story)}
        {active && <span className="pulse-dot" />}
        {comments > 0 && <span className="comment-badge">💬 {comments}</span>}
      </div>

      <div className="card-footer">
        {active ? (
          <button className="btn-stop-session" onClick={stop(onStop)}>
            ■ Stop
          </button>
        ) : story.status === 'done' ? (
          <button className="btn-accept" onClick={stop(onAccept)}>
            ✓ Accept
          </button>
        ) : story.status !== 'accepted' ? (
          <button
            className="btn-start-session"
            onClick={stop(onStart)}
            disabled={!story.repo || state === 'blocked'}
            title={
              !story.repo ? 'Pick a repository first' : state === 'blocked' ? `Waiting on: ${blockers.map((b) => b.title).join(', ')}` : 'Run a Claude agent on this story'
            }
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
