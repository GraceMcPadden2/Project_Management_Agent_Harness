import React from 'react';
import { useDroppable } from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import StoryCard from './StoryCard';
import './KanbanColumn.css';

function KanbanColumn({ column, stories, onUpdateStory, onDeleteStory }) {
  const { setNodeRef } = useDroppable({
    id: column.id,
  });

  return (
    <div className="kanban-column">
      <div className="column-header" style={{ borderTopColor: column.color }}>
        <h2>{column.title}</h2>
        <span className="story-count">{stories.length}</span>
      </div>

      <SortableContext
        items={stories.map((s) => s.id)}
        strategy={verticalListSortingStrategy}
      >
        <div className="column-content" ref={setNodeRef}>
          {stories.length === 0 ? (
            <div className="empty-state">Drop stories here</div>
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
      </SortableContext>
    </div>
  );
}

export default KanbanColumn;
