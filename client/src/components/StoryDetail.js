import React, { useEffect, useRef, useState } from 'react';
import { AGENT_LABELS, isAgentActive, progressColor, progressOf } from './StoryCard';
import './StoryCard.css';

function StoryDetail({ story, onClose, onStart, onStop, onRequestChanges }) {
  const [feedback, setFeedback] = useState('');
  const logsRef = useRef(null);
  const active = isAgentActive(story);
  const logCount = story.logs?.length || 0;

  useEffect(() => {
    const el = logsRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logCount]);

  const submitFeedback = () => {
    if (!feedback.trim()) return;
    onRequestChanges(feedback.trim());
    setFeedback('');
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>{story.title}</h2>
          <button className="btn-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">
          {story.description && (
            <div className="detail-section">
              <strong>Description</strong>
              <p>{story.description}</p>
            </div>
          )}

          <div className="detail-grid">
            <div className="detail-section">
              <strong>Repository</strong>
              <p>{story.repo || 'None selected'}</p>
            </div>
            <div className="detail-section">
              <strong>Agent</strong>
              <p>
                {story.agentStatus ? AGENT_LABELS[story.agentStatus] : 'Not started'}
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
                <strong>Pull request</strong>
                <a href={story.prLink} target="_blank" rel="noopener noreferrer">
                  {story.prLink.replace(/^https?:\/\//, '')}
                </a>
              </div>
            )}
          </div>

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

          <div className="detail-actions">
            {active ? (
              <button className="btn-stop-session" onClick={onStop}>
                ■ Stop agent
              </button>
            ) : story.branch ? (
              <div className="feedback-box">
                <textarea
                  className="feedback-input"
                  placeholder="Request changes: tell the agent what to fix. It reruns on the same branch and updates the PR."
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                />
                <div className="feedback-buttons">
                  {story.status !== 'done' && (
                    <button className="btn-secondary" onClick={onStart}>
                      Retry as-is
                    </button>
                  )}
                  <button className="btn-primary" onClick={submitFeedback} disabled={!feedback.trim()}>
                    Send changes
                  </button>
                </div>
              </div>
            ) : (
              <button className="btn-start-session" onClick={onStart} disabled={!story.repo}>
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
