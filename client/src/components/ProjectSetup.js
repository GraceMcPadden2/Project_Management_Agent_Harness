import React, { useState } from 'react';
import './Projects.css';

function QuestionsStep({ project, onPlan }) {
  const [answers, setAnswers] = useState(project.questions.map((q) => q.a || ''));
  const withAnswers = () => project.questions.map((q, i) => ({ q: q.q, a: answers[i] }));

  return (
    <>
      <h3 className="step-title">
        <span className="step-num">1</span> Refine the goals
      </h3>
      <p className="panel-subtitle">Answer what you can. Blank answers are fine; Claude will make a reasonable call.</p>
      <ol className="question-list">
        {project.questions.map((q, i) => (
          <li key={i}>
            <p>{q.q}</p>
            <textarea
              className="feedback-input"
              value={answers[i]}
              onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))}
            />
          </li>
        ))}
      </ol>
      <div className="modal-actions">
        <button className="btn-secondary" onClick={() => onPlan('questions')}>
          Ask different questions
        </button>
        <button className="btn-primary" onClick={() => onPlan('stories', withAnswers())}>
          Generate stories →
        </button>
      </div>
    </>
  );
}

function StoriesStep({ project, canCancel, onPlan, onSetStage, onAccept }) {
  const [drafts, setDrafts] = useState(project.draftStories.map((d) => ({ ...d, include: true })));
  const [expanded, setExpanded] = useState(null);
  const [autoStart, setAutoStart] = useState(false);
  const [saving, setSaving] = useState(false);
  const chosen = drafts.filter((d) => d.include && d.title.trim());
  const edit = (id, changes) => setDrafts(drafts.map((d) => (d.id === id ? { ...d, ...changes } : d)));

  const accept = async () => {
    setSaving(true);
    try {
      await onAccept(chosen.map(({ id, title, description, dependsOn }) => ({ id, title, description, dependsOn })), autoStart);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <h3 className="step-title">
        <span className="step-num">2</span> Review user stories
      </h3>
      {project.brief && <p className="brief">{project.brief}</p>}
      <p className="panel-subtitle">Edit, untick, or expand any story. Each one becomes a pull request, in this order.</p>

      <ul className="draft-list">
        {drafts.map((d, i) => (
          <li key={d.id} className={d.include ? '' : 'excluded'}>
            <div className="draft-row">
              <input type="checkbox" checked={d.include} onChange={(e) => edit(d.id, { include: e.target.checked })} />
              <span className="draft-index">{i + 1}</span>
              <input className="draft-title" value={d.title} onChange={(e) => edit(d.id, { title: e.target.value })} />
              {d.dependsOn?.length > 0 && (
                <span className="draft-deps" title="Starts after these stories are accepted">
                  after{' '}
                  {d.dependsOn.map((depId) => {
                    const j = drafts.findIndex((x) => x.id === depId);
                    return j === -1 ? null : (
                      <span key={depId} className={drafts[j].include ? '' : 'dropped'}>
                        #{j + 1}
                      </span>
                    );
                  })}
                </span>
              )}
              <button className="btn-link" onClick={() => setExpanded(expanded === d.id ? null : d.id)}>
                {expanded === d.id ? 'Hide' : 'Details'}
              </button>
            </div>
            {expanded === d.id && (
              <textarea
                className="feedback-input draft-description"
                value={d.description}
                onChange={(e) => edit(d.id, { description: e.target.value })}
              />
            )}
          </li>
        ))}
      </ul>

      <div className="modal-actions wrap">
        <label className="autostart-toggle">
          <input type="checkbox" checked={autoStart} onChange={(e) => setAutoStart(e.target.checked)} />
          Start agents now (stories with dependencies start once those are accepted)
        </label>
        {canCancel && (
          <button className="btn-secondary" onClick={() => onSetStage('active')}>
            Cancel
          </button>
        )}
        {project.questions.length > 0 && (
          <button className="btn-secondary" onClick={() => onSetStage('questions')}>
            ← Questions
          </button>
        )}
        <button className="btn-secondary" onClick={() => onPlan('stories')}>
          Regenerate
        </button>
        <button className="btn-primary" onClick={accept} disabled={!chosen.length || saving}>
          Add {chosen.length} {chosen.length === 1 ? 'story' : 'stories'} to backlog
        </button>
      </div>
    </>
  );
}

function ProjectSetup({ project, canCancel, onPlan, onSetStage, onAccept }) {
  if (project.planning) {
    return (
      <div className="planning-state">
        <div className="spinner" />
        <p>
          {project.planning === 'questions'
            ? `Claude is reading ${project.repo.split('/').slice(1).join('/')} and drafting questions…`
            : project.planning === 'dependencies'
              ? 'Claude is working out which stories depend on each other…'
              : 'Claude is writing user stories…'}
        </p>
        <span className="field-hint">This usually takes under a minute.</span>
      </div>
    );
  }

  return (
    <>
      {project.planningError && (
        <div className="banner-error inline">
          {project.planningError}
          <button className="btn-link" onClick={() => onPlan(project.stage === 'stories' || project.stage === 'active' ? 'stories' : 'questions')}>
            Try again
          </button>
        </div>
      )}
      {project.stage === 'questions' && project.questions.length > 0 && (
        <QuestionsStep key={project.questions.map((q) => q.q).join('|')} project={project} onPlan={onPlan} />
      )}
      {project.stage === 'stories' && (
        <StoriesStep
          key={project.draftStories.map((d) => d.id).join('|')}
          project={project}
          canCancel={canCancel}
          onPlan={onPlan}
          onSetStage={onSetStage}
          onAccept={onAccept}
        />
      )}
    </>
  );
}

export default ProjectSetup;
