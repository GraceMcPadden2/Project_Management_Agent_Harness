import React from 'react';
import { isGoal, leafStories, statusOf } from '../status';

const ACTIVE = ['preparing', 'running', 'publishing'];

// What auto mode is doing right now, in a few words.
function activity(stories) {
  const working = stories.find((s) => ACTIVE.includes(s.agentStatus));
  if (working) return `Agent working on “${working.title}”`;
  const checking = stories.find((s) => s.status === 'done' && s.prLink);
  if (checking) return `Checking “${checking.title}” before merging`;
  return 'Looking for the next story';
}

function AutoModeBar({ project, stories, onUpdateProject }) {
  const work = leafStories(stories.filter((s) => !isGoal(s)));
  const accepted = work.filter((s) => statusOf(s) === 'accepted').length;
  const on = !!project.autoMode;

  const toggle = () => {
    if (
      !on &&
      !window.confirm(
        'Auto mode runs every defined story in order and merges each pull request into the main branch once it has no conflicts and its checks pass, without asking you first. Turn it on?'
      )
    ) {
      return;
    }
    onUpdateProject({ autoMode: !on });
  };

  return (
    <div className={`auto-mode-bar ${on ? 'is-on' : ''}`}>
      <button className="auto-switch" role="switch" aria-checked={on} onClick={toggle}>
        <span className="auto-switch-track" aria-hidden="true">
          <span className="auto-switch-thumb" />
        </span>
        Auto mode
      </button>
      <p className="auto-mode-status" role="status">
        {on ? (
          <>
            <span className="pulse-dot" aria-hidden="true" />
            {activity(stories)} · {accepted} of {work.length} accepted
          </>
        ) : (
          project.autoModeNote ||
          'Runs defined stories in order, merges each PR once it has no conflicts and its checks pass, and sends it back to the agent when it doesn’t.'
        )}
      </p>
    </div>
  );
}

export default AutoModeBar;
