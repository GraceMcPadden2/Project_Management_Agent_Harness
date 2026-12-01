import React from 'react';
import { childrenOf, isGoal, statusMeta, statusOf } from '../status';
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

export const isFinished = (story) => ['done', 'accepted'].includes(statusOf(story));

export const statusLabel = (story) => {
  if (isGoal(story)) return story.reached ? 'Reached' : 'Not reached';
  if (statusOf(story) === 'accepted') return story.prState === 'MERGED' ? 'Accepted · merged' : 'Accepted';
  if (story.agentStatus) return AGENT_LABELS[story.agentStatus];
  return statusMeta(story).label;
};

export const progressOf = (story) => (isFinished(story) ? 100 : story.percentComplete || 0);

export const progressColor = (story) => (story.agentStatus === 'failed' && !isFinished(story) ? '#ef4444' : statusMeta(story).color);

// What still holds this story up, including what its parent stories wait on (computed by the server).
export const blockersOf = (story, all = []) => (story.blockerIds || []).map((id) => all.find((s) => s.id === id)).filter(Boolean);

// 'blocked' while anything it waits on is unfinished; 'ready' once its own dependencies are all accepted.
export const readiness = (story) => {
  if (isGoal(story) || statusOf(story) !== 'backlog' || story.agentStatus) return null;
  if (story.blockerIds?.length) return 'blocked';
  return story.dependsOn?.length ? 'ready' : null;
};

export const commentCount = (story) => (story.comments?.length || 0) + (story.githubComments?.length || 0);

function StoryCard({ story, allStories, showRepo, onOpen, onDelete, onStart, onStop, onAccept, onDefine }) {
  const active = isAgentActive(story);
  const state = readiness(story);
  const blockers = state === 'blocked' ? blockersOf(story, allStories) : [];
  const status = statusOf(story);
  const parent = story.parentId && allStories.find((s) => s.id === story.parentId);
  const subCount = childrenOf(story.id, allStories).length;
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

      {(parent || subCount > 0) && (
        <div className="hierarchy-chips">
          {parent && <span className="hierarchy-chip">↳ Part of {parent.title}</span>}
          {subCount > 0 && <span className="hierarchy-chip">{subCount} sub-{subCount === 1 ? 'story' : 'stories'}</span>}
        </div>
      )}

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
        ) : status === 'done' ? (
          <button className="btn-accept" onClick={stop(onAccept)}>
            ✓ Accept
          </button>
        ) : status === 'idea' ? (
          <button className="btn-define" onClick={stop(onDefine)} title="Ideas can't be run. Mark it defined once it says enough for an agent to build.">
            Mark defined
          </button>
        ) : status !== 'accepted' ? (
          <button
            className="btn-start-session"
            onClick={stop(onStart)}
            disabled={!story.repo || state === 'blocked'}
            title={
              !story.repo ? 'Pick a repository first' : state === 'blocked' ? `Waiting on: ${blockers.map((b) => b.title).join(', ')}` : 'Run a Claude agent on this story'
            }
          >
            ▶ {story.agentStatus ? 'Retry' : subCount ? `Run all ${subCount}` : 'Start agent'}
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
