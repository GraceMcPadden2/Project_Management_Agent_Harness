import React from 'react';
import KanbanColumn from './KanbanColumn';
import './KanbanBoard.css';

const COLUMNS = [
  { id: 'backlog', title: 'Backlog', color: '#64748b' },
  { id: 'in-progress', title: 'In Progress', color: '#f59e0b' },
  { id: 'done', title: 'Done', color: '#10b981' },
  { id: 'accepted', title: 'Accepted', color: '#a855f7' },
];

function KanbanBoard({ stories, ...cardProps }) {
  return (
    <div className="kanban-board">
      {COLUMNS.map((column) => (
        <KanbanColumn
          key={column.id}
          column={column}
          stories={stories.filter((story) => story.status === column.id)}
          {...cardProps}
        />
      ))}
    </div>
  );
}

export default KanbanBoard;
