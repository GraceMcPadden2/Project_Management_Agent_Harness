import React, { useState } from 'react';
import './Projects.css';

function NewProject({ repos, onCreate }) {
  const [name, setName] = useState('');
  const [goals, setGoals] = useState('');
  const [repoMode, setRepoMode] = useState('existing');
  const [repo, setRepo] = useState('');
  const [newRepoName, setNewRepoName] = useState('');
  const [isPrivate, setIsPrivate] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const repoReady = repoMode === 'existing' ? !!repo : /^[A-Za-z0-9._-]+$/.test(newRepoName);
  const canSubmit = name.trim() && goals.trim() && repoReady && !submitting;

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onCreate({
        name,
        goals,
        ...(repoMode === 'existing' ? { repo } : { newRepo: { name: newRepoName, isPrivate } }),
      });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not create the project');
      setSubmitting(false);
    }
  };

  return (
    <div className="panel">
      <h2 className="panel-title">New project</h2>
      <p className="panel-subtitle">
        Describe what you want to build. Claude reads the repository, asks a few questions to sharpen the goals, then drafts user stories for you to review.
      </p>

      <label className="field">
        <span>Project name</span>
        <input className="input-title" value={name} onChange={(e) => setName(e.target.value)} placeholder="Habit tracker" autoFocus />
      </label>

      <label className="field">
        <span>Goals and context</span>
        <textarea
          className="input-description goals-input"
          value={goals}
          onChange={(e) => setGoals(e.target.value)}
          placeholder="What should exist when this is done? Who is it for? Any tech choices, constraints, or things to avoid?"
        />
      </label>

      <div className="field">
        <span>Repository</span>
        <div className="segmented">
          <button className={repoMode === 'existing' ? 'on' : ''} onClick={() => setRepoMode('existing')}>
            Use existing
          </button>
          <button className={repoMode === 'new' ? 'on' : ''} onClick={() => setRepoMode('new')}>
            Create new
          </button>
        </div>
        {repoMode === 'existing' ? (
          <select className="repo-select full" value={repo} onChange={(e) => setRepo(e.target.value)}>
            <option value="">Choose a repository…</option>
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {r.isPrivate ? ' 🔒' : ''}
              </option>
            ))}
          </select>
        ) : (
          <div className="new-repo-row">
            <input
              className="input-title"
              value={newRepoName}
              onChange={(e) => setNewRepoName(e.target.value)}
              placeholder="habit-tracker"
            />
            <label className="autostart-toggle">
              <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
              Private
            </label>
          </div>
        )}
        {repoMode === 'new' && newRepoName && !repoReady && (
          <p className="field-hint warn">Use letters, numbers, dots, dashes, or underscores.</p>
        )}
        {repoMode === 'new' && <p className="field-hint">Created on your GitHub account with a README so agents have a branch to work from.</p>}
      </div>

      {error && <div className="banner-error inline">{error}</div>}

      <div className="modal-actions">
        <button className="btn-primary" onClick={submit} disabled={!canSubmit}>
          {submitting ? 'Creating…' : 'Create project'}
        </button>
      </div>
    </div>
  );
}

export default NewProject;
