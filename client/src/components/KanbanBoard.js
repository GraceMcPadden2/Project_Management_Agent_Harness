import React from 'react';
import KanbanColumn from './KanbanColumn';
import { STATUSES, isGoal, statusOf } from '../status';
import './KanbanBoard.css';

function KanbanBoard({ stories, ...cardProps }) {
  const cards = stories.filter((s) => !isGoal(s));
  return (
    <div className="kanban-board">
      {STATUSES.map((column) => (
        <KanbanColumn
          key={column.id}
          column={{ ...column, title: column.label }}
          stories={cards.filter((story) => statusOf(story) === column.id)}
          {...cardProps}
        />
      ))}
    </div>
  );
}

export default KanbanBoard;
