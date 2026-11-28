import React, { useState } from 'react';
import './AgentCommandModal.css';

function AgentCommandModal({ story, onClose }) {
  const [copied, setCopied] = useState(false);

  const command = `npx claude-code --story-id="${story.id}" --task="${encodeURIComponent(story.title)}"`;

  const handleCopy = () => {
    navigator.clipboard.writeText(command);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const instructions = `Instructions for the agent:
1. Complete the task described in the story
2. When done, run this command to report completion:
   curl -X POST http://localhost:3001/api/stories/${story.id}/progress \\
     -H "Content-Type: application/json" \\
     -d '{"status":"done","prLink":"<your_pr_url>"}'`;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>🚀 Agent Command</h2>
          <button className="btn-close" onClick={onClose}>×</button>
        </div>

        <div className="modal-body">
          <div className="story-info">
            <h3>{story.title}</h3>
            {story.description && <p>{story.description}</p>}
          </div>

          <div className="command-section">
            <label>Copy and run this command in Claude Code:</label>
            <div className="command-box">
              <code>{command}</code>
              <button className="btn-copy" onClick={handleCopy}>
                {copied ? '✓ Copied' : '📋 Copy'}
              </button>
            </div>
          </div>

          <div className="instructions-section">
            <label>When complete, report progress:</label>
            <div className="instructions-box">
              <pre>{instructions}</pre>
            </div>
          </div>

          <div className="info-box">
            <p>
              <strong>Quick way to report:</strong><br/>
              <code>curl -X POST http://localhost:3001/api/stories/{story.id}/progress -H "Content-Type: application/json" -d '{"{status:\"done\",prLink:\"YOUR_PR_URL\"}"}'</code>
            </p>
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

export default AgentCommandModal;
