import React from 'react';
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

  return (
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
  );
}

export default KanbanBoard;
