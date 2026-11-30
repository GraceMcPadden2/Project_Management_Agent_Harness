import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import KanbanBoard from './components/KanbanBoard';
import StoryDetail from './components/StoryDetail';
import './App.css';

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:3001/api';
const REPO_KEY = 'harness.selectedRepo';

const loadRepo = () => {
  try {
    return localStorage.getItem(REPO_KEY) || '';
  } catch {
    return '';
  }
};

function App() {
  const [stories, setStories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [repos, setRepos] = useState([]);
  const [reposError, setReposError] = useState(null);
  const [selectedRepo, setSelectedRepo] = useState(loadRepo);
  const [showNewStory, setShowNewStory] = useState(false);
  const [newStoryForm, setNewStoryForm] = useState({ title: '', description: '', autoStart: true });
  const [openStoryId, setOpenStoryId] = useState(null);
  const [githubUser, setGithubUser] = useState(undefined);
  const [login, setLogin] = useState(null);

  const fetchStories = useCallback(async () => {
    try {
      const response = await axios.get(`${API_URL}/stories`);
      setStories(response.data);
      setLoading(false);
    } catch (error) {
      console.error('Failed to fetch stories:', error);
    }
  }, []);

  useEffect(() => {
    fetchStories();
    const interval = setInterval(fetchStories, 2000);
    return () => clearInterval(interval);
  }, [fetchStories]);

  const fetchRepos = useCallback(() => {
    setReposError(null);
    axios
      .get(`${API_URL}/repos`)
      .then((res) => setRepos(res.data))
      .catch((err) => setReposError(err.response?.data?.error || 'Could not load repositories'));
  }, []);

  const fetchAuth = useCallback(async () => {
    const res = await axios.get(`${API_URL}/auth/status`);
    const account = res.data.accounts.find((a) => a.host === 'github.com');
    setGithubUser(account ? account.user : null);
    return account;
  }, []);

  useEffect(() => {
    fetchAuth().then((account) => account && fetchRepos()).catch(() => setGithubUser(null));
  }, [fetchAuth, fetchRepos]);

  useEffect(() => {
    if (!login) return;
    const interval = setInterval(async () => {
      const account = await fetchAuth().catch(() => null);
      if (account) {
        setLogin(null);
        fetchRepos();
      }
    }, 2000);
    return () => clearInterval(interval);
  }, [login, fetchAuth, fetchRepos]);

  const startLogin = async () => {
    try {
      const res = await axios.post(`${API_URL}/auth/login`);
      setLogin(res.data);
    } catch (error) {
      alert(error.response?.data?.error || 'Could not start GitHub sign-in');
    }
  };

  const selectRepo = (repo) => {
    setSelectedRepo(repo);
    try {
      localStorage.setItem(REPO_KEY, repo);
    } catch {}
  };

  const handleCreateStory = async () => {
    if (!newStoryForm.title.trim()) return;
    try {
      await axios.post(`${API_URL}/stories`, {
        title: newStoryForm.title,
        description: newStoryForm.description,
        status: 'backlog',
        repo: selectedRepo || null,
        autoStart: newStoryForm.autoStart && !!selectedRepo,
      });
      setNewStoryForm({ title: '', description: '', autoStart: newStoryForm.autoStart });
      setShowNewStory(false);
      await fetchStories();
    } catch (error) {
      alert(error.response?.data?.error || 'Failed to create story');
    }
  };

  const callAgent = async (id, action, body) => {
    try {
      await axios.post(`${API_URL}/stories/${id}/${action}`, body);
      await fetchStories();
    } catch (error) {
      alert(error.response?.data?.error || `Failed to ${action}`);
    }
  };

  const handleDeleteStory = async (id) => {
    const story = stories.find((s) => s.id === id);
    if (!window.confirm(`Delete "${story?.title}"?`)) return;
    await axios.delete(`${API_URL}/stories/${id}`);
    if (openStoryId === id) setOpenStoryId(null);
    await fetchStories();
  };

  if (loading) {
    return <div className="app-loading">Loading Harness...</div>;
  }

  const visibleStories = selectedRepo ? stories.filter((s) => s.repo === selectedRepo) : stories;
  const openStory = stories.find((s) => s.id === openStoryId);

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-content">
          <h1>⚙️ Harness</h1>
          <p>AI Project Management</p>
        </div>
        <div className="header-actions">
          {githubUser ? (
            <>
              <span className="github-user">@{githubUser}</span>
              <select className="repo-select" value={selectedRepo} onChange={(e) => selectRepo(e.target.value)}>
                <option value="">All repositories</option>
                {repos.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.name}
                    {repo.isPrivate ? ' 🔒' : ''}
                  </option>
                ))}
              </select>
            </>
          ) : (
            githubUser === null && (
              <button className="btn-github" onClick={startLogin}>
                Sign in with GitHub
              </button>
            )
          )}
          <button className="btn-new-story" onClick={() => setShowNewStory(!showNewStory)}>
            + New Story
          </button>
        </div>
      </header>
      {reposError && <div className="banner-error">{reposError}</div>}

      {showNewStory && (
        <div className="new-story-modal">
          <div className="new-story-repo">
            {selectedRepo ? (
              <>
                Repository: <strong>{selectedRepo}</strong>
              </>
            ) : (
              <span className="warn">Pick a repository at the top so the agent knows where to work.</span>
            )}
          </div>
          <input
            type="text"
            placeholder="Story title..."
            value={newStoryForm.title}
            onChange={(e) => setNewStoryForm({ ...newStoryForm, title: e.target.value })}
            className="input-title"
            autoFocus
          />
          <textarea
            placeholder="What should the agent build? Include acceptance criteria."
            value={newStoryForm.description}
            onChange={(e) => setNewStoryForm({ ...newStoryForm, description: e.target.value })}
            className="input-description"
          />
          <div className="modal-actions">
            <label className="autostart-toggle">
              <input
                type="checkbox"
                checked={newStoryForm.autoStart}
                disabled={!selectedRepo}
                onChange={(e) => setNewStoryForm({ ...newStoryForm, autoStart: e.target.checked })}
              />
              Start agent immediately
            </label>
            <button className="btn-secondary" onClick={() => setShowNewStory(false)}>
              Cancel
            </button>
            <button className="btn-primary" onClick={handleCreateStory}>
              Create
            </button>
          </div>
        </div>
      )}

      <main className="app-main">
        <KanbanBoard
          stories={visibleStories}
          showRepo={!selectedRepo}
          onOpen={setOpenStoryId}
          onDelete={handleDeleteStory}
          onStart={(id) => callAgent(id, 'start-session')}
          onStop={(id) => callAgent(id, 'stop-session')}
        />
      </main>

      {login && (
        <div className="modal-overlay" onClick={() => setLogin(null)}>
          <div className="login-card" onClick={(e) => e.stopPropagation()}>
            <h2>Sign in with GitHub</h2>
            <p>Copy this one-time code, then approve Harness on GitHub.</p>
            <div className="login-code">{login.code}</div>
            <div className="login-actions">
              <button className="btn-secondary" onClick={() => navigator.clipboard?.writeText(login.code)}>
                Copy code
              </button>
              <a className="btn-primary" href={login.url} target="_blank" rel="noopener noreferrer">
                Open GitHub ↗
              </a>
            </div>
            <p className="login-waiting">
              Waiting for approval<span className="pulse-dot" />
            </p>
          </div>
        </div>
      )}

      {openStory && (
        <StoryDetail
          story={openStory}
          onClose={() => setOpenStoryId(null)}
          onStart={() => callAgent(openStory.id, 'start-session')}
          onStop={() => callAgent(openStory.id, 'stop-session')}
          onRequestChanges={(feedback) => callAgent(openStory.id, 'start-session', { feedback })}
        />
      )}
    </div>
  );
}

export default App;
