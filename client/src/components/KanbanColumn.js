import React from 'react';
import StoryCard from './StoryCard';
import './KanbanColumn.css';

function KanbanColumn({ column, stories, allStories, showRepo, onOpen, onDelete, onStart, onStop, onAccept, onDefine }) {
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
              allStories={allStories}
              showRepo={showRepo}
              onOpen={() => onOpen(story.id)}
              onDelete={() => onDelete(story.id)}
              onStart={() => onStart(story.id)}
              onStop={() => onStop(story.id)}
              onAccept={() => onAccept(story.id)}
              onDefine={() => onDefine(story.id)}
            />
          ))
        )}
      </div>
    </div>
  );
}

export default KanbanColumn;
