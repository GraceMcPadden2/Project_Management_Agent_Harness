import React, { useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import AgentCommandModal from './AgentCommandModal';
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
  const [showCommandModal, setShowCommandModal] = useState(false);

  const handleAssignAgent = () => {
    if (agentValue.trim()) {
      onUpdateStory(story.id, { agent: agentValue });
      setShowAgentInput(false);
    }
  };

  const handleStartSession = async () => {
    const command = `npx claude-code --story-id="${story.id}" --task="${story.title}"`;

    // Copy command to clipboard
    try {
      await navigator.clipboard.writeText(command);
      console.log('Command copied to clipboard');
    } catch (err) {
      console.error('Failed to copy:', err);
    }

    // Move story to in-progress when starting
    onUpdateStory(story.id, { status: 'in-progress' });

    // Show the modal with instructions
    setShowCommandModal(true);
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
            <>
              <button
                className="btn-command"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setShowCommandModal(true);
                }}
                title="View full command and instructions"
              >
                🚀
              </button>
              <button
                className="btn-start-session"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleStartSession();
                }}
                title="Copy command and move to in-progress"
              >
                ▶ Start
              </button>
            </>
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

      {showCommandModal && (
        <AgentCommandModal
          story={story}
          onClose={() => setShowCommandModal(false)}
        />
      )}
    </>
  );
}

export default StoryCard;
