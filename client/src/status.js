// One place for story statuses: their order, labels and colors.
// The server stores "Defined" as 'backlog'. `effectiveStatus` comes from the server and
// accounts for parents that take their status from their sub-stories.

export const STATUSES = [
  { id: 'idea', label: 'Idea', color: '#64748b' },
  { id: 'backlog', label: 'Defined', color: '#94a3b8' },
  { id: 'in-progress', label: 'In progress', color: '#f59e0b' },
  { id: 'done', label: 'Done', color: '#10b981' },
  { id: 'accepted', label: 'Accepted', color: '#a855f7' },
];

export const GOAL_COLOR = '#17a398';

const META = Object.fromEntries(STATUSES.map((s) => [s.id, s]));

export const isGoal = (item) => item?.kind === 'goal';

export const statusOf = (story) => story.effectiveStatus || story.status;

export const statusMeta = (story) => META[statusOf(story)] || META.backlog;

// Has this item stopped holding anything up?
export const isSatisfied = (item) => (isGoal(item) ? !!item.reached : statusOf(item) === 'accepted');

export const childrenOf = (id, all) => all.filter((s) => s.parentId === id);

// Stories with no sub-stories: the units that count toward "done".
export const leafStories = (stories) => {
  const parents = new Set(stories.map((s) => s.parentId).filter(Boolean));
  return stories.filter((s) => !isGoal(s) && !parents.has(s.id));
};
