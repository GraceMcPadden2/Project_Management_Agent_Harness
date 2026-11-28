import React, { useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import './StoryCard.css';

function StoryCard({ story, onUpdateStory, onDeleteStory }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useSortable({
    id: story.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    opacity: isDragging ? 0.5 : 1,
  };

  const [showAgentInput, setShowAgentInput] = useState(false);
  const [agentValue, setAgentValue] = useState(story.agent || '');

  const handleAssignAgent = () => {
    if (agentValue.trim()) {
      onUpdateStory(story.id, { agent: agentValue });
      setShowAgentInput(false);
    }
  };

  const getProgressWidth = () => {
    if (story.status === 'backlog') return 20;
    if (story.status === 'in-progress') return 60;
    return 100;
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`story-card ${isDragging ? 'dragging' : ''}`}
      {...attributes}
      {...listeners}
    >
      <div className="card-header">
        <h3>{story.title}</h3>
        <button
          className="btn-delete"
          onClick={() => onDeleteStory(story.id)}
          title="Delete story"
        >
          ×
        </button>
      </div>

      {story.description && (
        <p className="card-description">{story.description}</p>
      )}

      <div className="progress-bar">
        <div
          className="progress-fill"
          style={{
            width: `${getProgressWidth()}%`,
            background: story.status === 'done'
              ? '#10b981'
              : story.status === 'in-progress'
              ? '#f59e0b'
              : '#64748b',
          }}
        />
      </div>

      <div className="card-footer">
        <div className="agent-section">
          {!showAgentInput ? (
            <div
              className="agent-display"
              onClick={() => setShowAgentInput(true)}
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
                placeholder="Agent name..."
                className="agent-input"
                autoFocus
              />
              <button className="btn-confirm" onClick={handleAssignAgent}>
                ✓
              </button>
              <button
                className="btn-cancel"
                onClick={() => {
                  setShowAgentInput(false);
                  setAgentValue(story.agent || '');
                }}
              >
                ✕
              </button>
            </div>
          )}
        </div>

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
  );
}

export default StoryCard;
