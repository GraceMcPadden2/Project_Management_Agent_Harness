import React from 'react';
import StoryCard from './StoryCard';
import './KanbanColumn.css';

function KanbanColumn({ column, stories, onUpdateStory, onDeleteStory }) {
  return (
    <div className="kanban-column">
      <div className="column-header" style={{ borderTopColor: column.color }}>
        <h2>{column.title}</h2>
        <span className="story-count">{stories.length}</span>
      </div>

      <div className="column-content">
        {stories.length === 0 ? (
          <div className="empty-state">No stories</div>
        ) : (
          stories.map((story) => (
            <StoryCard
              key={story.id}
              story={story}
              onUpdateStory={onUpdateStory}
              onDeleteStory={onDeleteStory}
            />
          ))
        )}
      </div>
    </div>
  );
}

export default KanbanColumn;
