import React from 'react';
import {
  DndContext,
  DragEndEvent,
  closestCorners,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import KanbanColumn from './KanbanColumn';
import './KanbanBoard.css';

function KanbanBoard({ stories, onUpdateStory, onDeleteStory }) {
  const columns = [
    { id: 'backlog', title: 'Backlog', color: '#64748b' },
    { id: 'in-progress', title: 'In Progress', color: '#f59e0b' },
    { id: 'done', title: 'Done', color: '#10b981' },
  ];

  const getStoriesByStatus = (status) =>
    stories.filter((story) => story.status === status);

  const handleDragEnd = (event) => {
    const { active, over } = event;

    if (!over) return;

    const activeStory = stories.find((s) => s.id === active.id);
    const overStatus = over.id;

    if (activeStory && activeStory.status !== overStatus) {
      onUpdateStory(activeStory.id, { status: overStatus });
    }
  };

  return (
    <DndContext
      collisionDetection={closestCorners}
      onDragEnd={handleDragEnd}
    >
      <div className="kanban-board">
        {columns.map((column) => (
          <KanbanColumn
            key={column.id}
            column={column}
            stories={getStoriesByStatus(column.id)}
            onUpdateStory={onUpdateStory}
            onDeleteStory={onDeleteStory}
          />
        ))}
      </div>
    </DndContext>
  );
}

export default KanbanBoard;
