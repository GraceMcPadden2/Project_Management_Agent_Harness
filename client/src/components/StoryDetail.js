import React, { useEffect, useRef, useState } from 'react';
import { blockersOf, isAgentActive, progressColor, progressOf, readiness, statusLabel } from './StoryCard';
import './StoryCard.css';

const REVIEW_LABELS = { APPROVED: 'approved', CHANGES_REQUESTED: 'requested changes', COMMENTED: 'reviewed', DISMISSED: 'review dismissed' };

function commentHeading(c) {
  if (c.source === 'harness') return 'Harness note';
  if (c.kind === 'review') return `GitHub review · ${REVIEW_LABELS[c.reviewState] || c.reviewState.toLowerCase()}`;
  if (c.kind === 'line') return `GitHub · ${c.path}${c.line ? `:${c.line}` : ''}`;
  return 'GitHub comment';
}

function asFeedback(c) {
  const where = c.kind === 'line' ? ` (${c.path}${c.line ? `:${c.line}` : ''})` : '';
  return `- ${c.author}${where}: ${c.body.trim() || REVIEW_LABELS[c.reviewState] || ''}`;
}

// Does `fromId` already (transitively) depend on `targetId`?
function reaches(fromId, targetId, all, seen = new Set()) {
  if (fromId === targetId) return true;
  if (seen.has(fromId)) return false;
  seen.add(fromId);
  const story = all.find((s) => s.id === fromId);
  return (story?.dependsOn || []).some((id) => reaches(id, targetId, all, seen));
}

function Dependencies({ story, allStories, onUpdate, onOpenStory }) {
  const dependsOn = story.dependsOn || [];
  const deps = dependsOn.map((id) => allStories.find((s) => s.id === id)).filter(Boolean);
  const dependents = allStories.filter((s) => s.dependsOn?.includes(story.id));
  const candidates = allStories.filter(
    (s) =>
      s.id !== story.id &&
      !dependsOn.includes(s.id) &&
      (story.projectId ? s.projectId === story.projectId : s.repo === story.repo) &&
      !reaches(s.id, story.id, allStories)
  );
  const state = readiness(story, allStories);
  const notStarted = story.status === 'backlog' && !story.agentStatus;

  const storyLink = (s) => (
    <button className="dep-title" onClick={() => onOpenStory(s.id)}>
      {s.title}
    </button>
  );

  return (
    <div className="detail-section">
      <strong>Depends on</strong>
      {deps.length === 0 ? (
        <p className="logs-empty">Nothing. This story can start any time.</p>
      ) : (
        <ul className="dep-list">
          {deps.map((d) => (
            <li key={d.id}>
              <span className={`dep-status dep-${d.status}`}>{d.status === 'accepted' ? '✓' : '○'}</span>
              {storyLink(d)}
              <span className="dep-meta">
                {d.status === 'accepted' && d.prLink && d.prState !== 'MERGED' ? 'accepted · PR not merged' : statusLabel(d)}
              </span>
              {notStarted && (
                <button className="btn-delete small" title="Remove dependency" onClick={() => onUpdate({ dependsOn: dependsOn.filter((id) => id !== d.id) })}>
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {notStarted && candidates.length > 0 && (
        <select className="dep-add" value="" onChange={(e) => e.target.value && onUpdate({ dependsOn: [...dependsOn, e.target.value] })}>
          <option value="">+ Add a story this one needs…</option>
          {candidates.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
      )}
      {notStarted && deps.length > 0 && (
        <label className="autostart-toggle">
          <input type="checkbox" checked={!!story.autoStart} onChange={(e) => onUpdate({ autoStart: e.target.checked })} />
          Start the agent automatically once all of these are accepted
        </label>
      )}
      {state === 'ready' && <p className="readiness readiness-ready">✓ Ready. Every dependency is accepted.</p>}
      {dependents.length > 0 && (
        <p className="dep-unblocks">
          Unblocks:{' '}
          {dependents.map((s, i) => (
            <React.Fragment key={s.id}>
              {i > 0 && ', '}
              {storyLink(s)}
            </React.Fragment>
          ))}
        </p>
      )}
    </div>
  );
}

function StoryDetail({ story, allStories, onClose, onStart, onStop, onRequestChanges, onAccept, onComment, onDeleteComment, onSync, onUpdate, onOpenStory }) {
  const [feedback, setFeedback] = useState('');
  const [comment, setComment] = useState('');
  const [postToGithub, setPostToGithub] = useState(false);
  const [posting, setPosting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [editing, setEditing] = useState(null);
  const logsRef = useRef(null);
  const active = isAgentActive(story);
  const logCount = story.logs?.length || 0;
  const thread = [...(story.comments || []), ...(story.githubComments || [])].sort((a, b) => a.t.localeCompare(b.t));
  const canRequestChanges = !active && story.branch && story.status !== 'accepted';
  const blockers = readiness(story, allStories) === 'blocked' ? blockersOf(story, allStories) : [];

  useEffect(() => {
    const el = logsRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logCount]);

  const hasPr = !!story.prLink;
  useEffect(() => {
    if (!hasPr) return;
    setSyncing(true);
    Promise.resolve(onSync()).finally(() => setSyncing(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [story.id, hasPr]);

  const sync = async () => {
    setSyncing(true);
    await onSync();
    setSyncing(false);
  };

  const submitComment = async () => {
    if (!comment.trim()) return;
    setPosting(true);
    const ok = await onComment(comment.trim(), postToGithub && hasPr);
    setPosting(false);
    if (ok) setComment('');
  };

  const submitFeedback = () => {
    if (!feedback.trim()) return;
    onRequestChanges(feedback.trim());
    setFeedback('');
  };

  const saveEdit = async () => {
    if (!editing.title.trim()) return;
    const ok = await onUpdate({ title: editing.title.trim(), description: editing.description });
    if (ok !== null) setEditing(null);
  };

  const addToFeedback = (c) => setFeedback((prev) => (prev.trim() ? `${prev.trimEnd()}\n${asFeedback(c)}` : asFeedback(c)));

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          {editing ? (
            <input
              className="input-title edit-title"
              value={editing.title}
              onChange={(e) => setEditing({ ...editing, title: e.target.value })}
              autoFocus
            />
          ) : (
            <h2>{story.title}</h2>
          )}
          {!editing && (
            <button className="btn-link" onClick={() => setEditing({ title: story.title, description: story.description || '' })}>
              ✎ Edit
            </button>
          )}
          <button className="btn-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">
          {editing ? (
            <div className="detail-section">
              <strong>Description</strong>
              <textarea
                className="feedback-input edit-description"
                placeholder="What should the agent build? Include acceptance criteria."
                value={editing.description}
                onChange={(e) => setEditing({ ...editing, description: e.target.value })}
              />
              {(active || story.branch) && (
                <span className="field-hint">
                  {active
                    ? 'The agent is running with the old text. Your edits apply to its next run.'
                    : 'Edits apply to the next agent run. The existing branch and PR keep their current title.'}
                </span>
              )}
              <div className="feedback-buttons">
                <button className="btn-secondary" onClick={() => setEditing(null)}>
                  Cancel
                </button>
                <button className="btn-primary" onClick={saveEdit} disabled={!editing.title.trim()}>
                  Save
                </button>
              </div>
            </div>
          ) : (
            story.description && (
              <div className="detail-section">
                <strong>Description</strong>
                <p>{story.description}</p>
              </div>
            )
          )}

          <div className="detail-grid">
            <div className="detail-section">
              <strong>Repository</strong>
              <p>{story.repo || 'None selected'}</p>
            </div>
            <div className="detail-section">
              <strong>Status</strong>
              <p>
                {story.agentStatus || story.status === 'accepted' ? statusLabel(story) : 'Not started'}
                {active && <span className="pulse-dot" />}
              </p>
            </div>
            {story.branch && (
              <div className="detail-section">
                <strong>Branch</strong>
                <p className="mono">{story.branch}</p>
              </div>
            )}
            {story.prLink && (
              <div className="detail-section">
                <strong>Pull request {story.prState && <span className={`pr-state pr-${story.prState.toLowerCase()}`}>{story.prState.toLowerCase()}</span>}</strong>
                <a href={story.prLink} target="_blank" rel="noopener noreferrer">
                  {story.prLink.replace(/^https?:\/\//, '')}
                </a>
              </div>
            )}
          </div>

          <Dependencies story={story} allStories={allStories} onUpdate={onUpdate} onOpenStory={onOpenStory} />

          <div className="detail-section">
            <strong>Progress</strong>
            <div className="progress-display">
              <div className="progress-bar-detail">
                <div className="progress-fill-detail" style={{ width: `${progressOf(story)}%`, background: progressColor(story) }} />
              </div>
              <span className="progress-text">{progressOf(story)}%</span>
            </div>
          </div>

          {story.todos?.length > 0 && (
            <div className="detail-section">
              <strong>Agent plan</strong>
              <ul className="todo-list">
                {story.todos.map((todo, i) => (
                  <li key={i} className={`todo-${todo.status}`}>
                    <span className="todo-icon">{todo.status === 'completed' ? '✓' : todo.status === 'in_progress' ? '⟳' : '○'}</span>
                    {todo.content}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="detail-section logs-section">
            <strong>Live log</strong>
            <div className="logs-content" ref={logsRef}>
              {logCount === 0 ? (
                <span className="logs-empty">No activity yet. Start the agent to see its work here.</span>
              ) : (
                story.logs.map((entry, i) => (
                  <div key={i} className="log-line">
                    <span className="log-time">{new Date(entry.t).toLocaleTimeString()}</span>
                    <span>{entry.msg}</span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="detail-section">
            <div className="section-heading">
              <strong>Discussion</strong>
              {hasPr && (
                <button className="btn-link" onClick={sync} disabled={syncing}>
                  {syncing ? 'Syncing GitHub…' : '↻ Sync GitHub'}
                </button>
              )}
            </div>
            {story.githubSyncError && <p className="field-hint warn">GitHub sync failed: {story.githubSyncError}</p>}
            {thread.length === 0 ? (
              <p className="logs-empty">No comments yet{hasPr ? ' here or on the pull request' : ''}.</p>
            ) : (
              <ul className="comment-list">
                {thread.map((c) => (
                  <li key={c.id} className={`comment comment-${c.source}`}>
                    <div className="comment-meta">
                      <span className="comment-author">{c.author}</span>
                      <span className="comment-kind">{commentHeading(c)}</span>
                      <span className="comment-time">{new Date(c.t).toLocaleString()}</span>
                    </div>
                    {c.body.trim() && <p className="comment-body">{c.body}</p>}
                    <div className="comment-actions">
                      {canRequestChanges && (
                        <button className="btn-link" onClick={() => addToFeedback(c)}>
                          Add to feedback
                        </button>
                      )}
                      {c.url && (
                        <a className="btn-link" href={c.url} target="_blank" rel="noopener noreferrer">
                          Open on GitHub ↗
                        </a>
                      )}
                      {c.source === 'harness' && (
                        <button className="btn-link danger" onClick={() => onDeleteComment(c.id)}>
                          Delete
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <textarea
              className="feedback-input"
              placeholder="Add a comment…"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
            <div className="feedback-buttons">
              {hasPr && (
                <label className="autostart-toggle">
                  <input type="checkbox" checked={postToGithub} onChange={(e) => setPostToGithub(e.target.checked)} />
                  Also post on the pull request
                </label>
              )}
              <button className="btn-secondary" onClick={submitComment} disabled={!comment.trim() || posting}>
                {posting ? 'Posting…' : 'Comment'}
              </button>
            </div>
          </div>

          <div className="detail-actions">
            {active ? (
              <button className="btn-stop-session" onClick={onStop}>
                ■ Stop agent
              </button>
            ) : canRequestChanges ? (
              <div className="feedback-box">
                <strong className="feedback-label">Request changes from the agent</strong>
                <textarea
                  className="feedback-input"
                  placeholder="Tell the agent what to fix, or use “Add to feedback” on comments above. It reruns on the same branch and updates the PR."
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                />
                <div className="feedback-buttons">
                  {story.status !== 'done' && (
                    <button className="btn-secondary" onClick={() => onStart()}>
                      Retry as-is
                    </button>
                  )}
                  {story.status === 'done' && (
                    <button className="btn-accept large" onClick={onAccept}>
                      ✓ Accept story
                    </button>
                  )}
                  <button className="btn-primary" onClick={submitFeedback} disabled={!feedback.trim()}>
                    Send changes
                  </button>
                </div>
              </div>
            ) : story.status === 'accepted' ? (
              <span className="accepted-note">
                ✓ Accepted {story.acceptedAt ? new Date(story.acceptedAt).toLocaleDateString() : ''}
              </span>
            ) : blockers.length ? (
              <div className="blocked-actions">
                <span className="field-hint">Waiting on {blockers.map((b) => `“${b.title}”`).join(', ')}.</span>
                <button className="btn-secondary" onClick={() => onStart({ force: true })} disabled={!story.repo}>
                  Start anyway
                </button>
              </div>
            ) : (
              <button className="btn-start-session" onClick={() => onStart()} disabled={!story.repo}>
                ▶ Start agent
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default StoryDetail;
