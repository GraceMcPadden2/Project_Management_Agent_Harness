import React, { useState } from 'react';
import './StoryCard.css';

function StoryCard({ story, onUpdateStory, onDeleteStory }) {
  const [showAgentInput, setShowAgentInput] = useState(false);
  const [agentValue, setAgentValue] = useState(story.agent || '');
  const [showDetail, setShowDetail] = useState(false);

  const handleAssignAgent = () => {
    if (agentValue.trim()) {
      onUpdateStory(story.id, { agent: agentValue });
      setShowAgentInput(false);
    }
  };

  const handleStartSession = async () => {
    try {
      const response = await fetch(
        `http://localhost:3001/api/stories/${story.id}/start-session`,
        { method: 'POST' }
      );

      if (response.ok) {
        console.log('Claude Code session started');
        // Trigger an immediate refresh to show the updated status
        await new Promise(resolve => setTimeout(resolve, 500));
        // The backend already updated the story status
      } else {
        const error = await response.json();
        alert(`Error: ${error.error}`);
      }
    } catch (error) {
      console.error('Failed to start session:', error);
      alert('Failed to start Claude Code session');
    }
  };

  const getProgressWidth = () => {
    if (story.percentComplete !== undefined) return story.percentComplete;
    if (story.status === 'backlog') return 20;
    if (story.status === 'in-progress') return 60;
    return 100;
  };

  const getProgressColor = () => {
    if (story.status === 'done') return '#10b981';
    if (story.status === 'in-progress') return '#f59e0b';
    return '#64748b';
  };

  return (
    <>
      <div
        className="story-card"
        onClick={() => setShowDetail(true)}
        style={{ cursor: 'pointer' }}
      >
        <div>
          <div className="card-header">
          <h3>{story.title}</h3>
          <button
            className="btn-delete"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDeleteStory(story.id);
            }}
            title="Delete story"
          >
            ×
          </button>
        </div>

        {story.description && (
          <p className="card-description">{story.description}</p>
        )}

        {story.notes && (
          <div className="card-notes">
            <strong>📝 Notes:</strong> {story.notes}
          </div>
        )}

        <div className="progress-bar">
          <div
            className="progress-fill"
            style={{
              width: `${getProgressWidth()}%`,
              background: getProgressColor(),
            }}
          />
        </div>
        <div className="progress-label">
          {getProgressWidth()}% · {story.status || 'backlog'}
        </div>

        <div className="card-footer">
          <div className="agent-section" onClick={(e) => e.stopPropagation()}>
            {!showAgentInput ? (
              <div
                className="agent-display"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowAgentInput(true);
                }}
              >
                {story.agent ? (
                  <>
                    <span className="agent-label">Agent:</span>
                    <span className="agent-name">{story.agent}</span>
                  </>
                ) : (
                  <span className="agent-placeholder">+ Assign agent</span>
                )}
              </div>
            ) : (
              <div className="agent-input-group">
                <input
                  type="text"
                  value={agentValue}
                  onChange={(e) => setAgentValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.stopPropagation();
                      handleAssignAgent();
                    }
                  }}
                  placeholder="Agent name..."
                  className="agent-input"
                  autoFocus
                />
                <button
                  className="btn-confirm"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleAssignAgent();
                  }}
                >
                  ✓
                </button>
                <button
                  className="btn-cancel"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setShowAgentInput(false);
                    setAgentValue(story.agent || '');
                  }}
                >
                  ✕
                </button>
              </div>
            )}
          </div>

          {story.agent && (
            <button
              className="btn-start-session"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                handleStartSession();
              }}
              title="Start Claude Code session"
            >
              ▶ Start
            </button>
          )}

          {story.prLink && (
            <a href={story.prLink} target="_blank" rel="noopener noreferrer" className="pr-link">
              PR
            </a>
          )}
        </div>

        {story.prLink && (
          <input
            type="text"
            value={story.prLink}
            readOnly
            className="pr-input"
            onClick={(e) => e.select()}
          />
        )}
        </div>
      </div>

      {showDetail && (
        <div className="modal-overlay" onClick={() => setShowDetail(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>{story.title}</h2>
              <button className="btn-close" onClick={() => setShowDetail(false)}>×</button>
            </div>
            <div className="modal-body">
              {story.description && (
                <div className="detail-section">
                  <strong>Description:</strong>
                  <p>{story.description}</p>
                </div>
              )}
              <div className="detail-section">
                <strong>Status:</strong> {story.status || 'backlog'}
              </div>
              <div className="detail-section">
                <strong>Progress:</strong>
                <div className="progress-display">
                  <div className="progress-bar-detail">
                    <div
                      className="progress-fill-detail"
                      style={{
                        width: `${story.percentComplete || (story.status === 'done' ? 100 : story.status === 'in-progress' ? 60 : 20)}%`,
                        background: story.status === 'done' ? '#10b981' : story.status === 'in-progress' ? '#f59e0b' : '#64748b',
                      }}
                    />
                  </div>
                  <span className="progress-text">{story.percentComplete || (story.status === 'done' ? 100 : story.status === 'in-progress' ? 60 : 20)}%</span>
                </div>
              </div>
              {story.agent && (
                <div className="detail-section">
                  <strong>Agent:</strong> {story.agent}
                </div>
              )}
              {story.notes && (
                <div className="detail-section logs-section">
                  <strong>📝 Logs & Updates:</strong>
                  <div className="logs-content">{story.notes}</div>
                </div>
              )}
              {story.updatedAt && (
                <div className="detail-section">
                  <strong>Last Updated:</strong>
                  <p>{new Date(story.updatedAt).toLocaleString()}</p>
                </div>
              )}
              {story.prLink && (
                <div className="detail-section">
                  <strong>PR:</strong> <a href={story.prLink} target="_blank" rel="noopener noreferrer">{story.prLink}</a>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default StoryCard;
