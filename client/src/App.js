import React, { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import KanbanBoard from './components/KanbanBoard';
import StoryDetail from './components/StoryDetail';
import Sidebar from './components/Sidebar';
import NewProject from './components/NewProject';
import ProjectView from './components/ProjectView';
import { childrenOf, isGoal } from './status';
import './App.css';

const countInside = (id, all) => childrenOf(id, all).reduce((n, c) => n + 1 + countInside(c.id, all), 0);

const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:3001/api';
const VIEW_KEY = 'harness.view';

const loadView = () => {
  try {
    return localStorage.getItem(VIEW_KEY) || 'all';
  } catch {
    return 'all';
  }
};

const errorText = (error, fallback) => error.response?.data?.error || fallback;

function App() {
  const [stories, setStories] = useState([]);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [repos, setRepos] = useState([]);
  const [reposError, setReposError] = useState(null);
  const [view, setView] = useState(loadView);
  const [openStoryId, setOpenStoryId] = useState(null);
  const [githubUser, setGithubUser] = useState(undefined);
  const [login, setLogin] = useState(null);

  const fetchAll = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([axios.get(`${API_URL}/stories`), axios.get(`${API_URL}/projects`)]);
      setStories(s.data);
      setProjects(p.data);
      setLoading(false);
    } catch (error) {
      console.error('Failed to fetch data:', error);
    }
  }, []);

  useEffect(() => {
    fetchAll();
    const interval = setInterval(fetchAll, 2000);
    return () => clearInterval(interval);
  }, [fetchAll]);

  const fetchRepos = useCallback(() => {
    setReposError(null);
    axios
      .get(`${API_URL}/repos`)
      .then((res) => setRepos(res.data))
      .catch((err) => setReposError(errorText(err, 'Could not load repositories')));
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

  const selectView = (next) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {}
  };

  const startLogin = async () => {
    try {
      const res = await axios.post(`${API_URL}/auth/login`);
      setLogin(res.data);
    } catch (error) {
      alert(errorText(error, 'Could not start GitHub sign-in'));
    }
  };

  const request = async (fn, fallback) => {
    try {
      const result = await fn();
      await fetchAll();
      return result;
    } catch (error) {
      alert(errorText(error, fallback));
      return null;
    }
  };

  const createProject = async (body) => {
    const res = await axios.post(`${API_URL}/projects`, body);
    await fetchAll();
    selectView(res.data.id);
    if (body.newRepo) fetchRepos();
  };

  const deleteProject = async (project) => {
    if (!window.confirm(`Delete project "${project.name}"? Its stories stay under All stories.`)) return;
    await request(() => axios.delete(`${API_URL}/projects/${project.id}`), 'Failed to delete project');
    selectView('all');
  };

  // Returns false when the person cancels, so callers can keep their selection.
  const deleteStory = async (id) => {
    const story = stories.find((s) => s.id === id);
    const inside = countInside(id, stories);
    const what = isGoal(story) ? `goal "${story.title}"` : `"${story?.title}"${inside ? ` and the ${inside} sub-stories inside it` : ''}`;
    if (!window.confirm(`Delete ${what}?`)) return false;
    if (openStoryId === id) setOpenStoryId(null);
    await request(() => axios.delete(`${API_URL}/stories/${id}`), 'Failed to delete story');
    return true;
  };

  const callAgent = (id, action, body) => request(() => axios.post(`${API_URL}/stories/${id}/${action}`, body), `Failed to ${action}`);

  const storyUrl = (id) => `${API_URL}/stories/${id}`;
  const updateStory = (id, updates) => request(() => axios.patch(storyUrl(id), updates), 'Could not update story');

  const boardProps = {
    onOpen: setOpenStoryId,
    onDelete: deleteStory,
    onStart: (id) => callAgent(id, 'start-session'),
    onStop: (id) => callAgent(id, 'stop-session'),
    onAccept: (id) => callAgent(id, 'accept'),
    onDefine: (id) => updateStory(id, { status: 'backlog' }),
    allStories: stories,
  };

  const graphProps = {
    onCreate: (body) => request(() => axios.post(`${API_URL}/stories`, body), 'Could not add it'),
    onUpdate: updateStory,
    onPlan: (id, body) => request(() => axios.post(`${storyUrl(id)}/plan`, body), 'Claude could not start planning'),
  };

  const workStories = stories.filter((s) => !isGoal(s));

  if (loading) {
    return <div className="app-loading">Loading Harness...</div>;
  }

  const project = projects.find((p) => p.id === view);
  const openStory = stories.find((s) => s.id === openStoryId);
  const effectiveView = view === 'new' || project ? view : 'all';

  return (
    <div className="app app-shell">
      <Sidebar projects={projects} stories={workStories} view={effectiveView} onSelect={selectView} githubUser={githubUser} onSignIn={startLogin} />

      <main className="app-main">
        {reposError && <div className="banner-error inline">{reposError}</div>}

        {effectiveView === 'new' && <NewProject repos={repos} onCreate={createProject} />}

        {project && (
          <ProjectView
            key={project.id}
            project={project}
            stories={stories.filter((s) => s.projectId === project.id)}
            boardProps={boardProps}
            graphProps={graphProps}
            onDeleteProject={() => deleteProject(project)}
            onUpdateProject={(updates) => request(() => axios.patch(`${API_URL}/projects/${project.id}`, updates), 'Could not update project')}
            onPlan={(kind, questions) =>
              request(() => axios.post(`${API_URL}/projects/${project.id}/plan`, { kind, questions }), 'Could not start planning')
            }
            onSetStage={(stage) =>
              request(
                () => axios.patch(`${API_URL}/projects/${project.id}`, stage === 'active' ? { stage, draftStories: [] } : { stage }),
                'Could not update project'
              )
            }
            onAccept={(accepted, autoStart) =>
              request(() => axios.post(`${API_URL}/projects/${project.id}/accept`, { stories: accepted, autoStart }), 'Could not add stories')
            }
            onCreateStory={(form) =>
              request(
                () => axios.post(`${API_URL}/stories`, { title: form.title, description: form.description, projectId: project.id, autoStart: form.autoStart }),
                'Failed to create story'
              )
            }
          />
        )}

        {effectiveView === 'all' && (
          <>
            <div className="project-header">
              <div>
                <h2>All stories</h2>
                <span className="field-hint">Every story across your projects. Create stories from a project.</span>
              </div>
            </div>
            <KanbanBoard stories={stories} showRepo {...boardProps} />
          </>
        )}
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
          allStories={stories}
          onOpenStory={setOpenStoryId}
          onUpdate={(updates) => request(() => axios.patch(storyUrl(openStory.id), updates), 'Could not update story')}
          onStart={(opts) => callAgent(openStory.id, 'start-session', opts)}
          onStop={() => callAgent(openStory.id, 'stop-session')}
          onRequestChanges={(feedback) => callAgent(openStory.id, 'start-session', { feedback })}
          onAccept={() => callAgent(openStory.id, 'accept')}
          onSync={() => request(() => axios.post(`${storyUrl(openStory.id)}/sync`), 'GitHub sync failed')}
          onComment={async (body, postToGithub) =>
            (await request(() => axios.post(`${storyUrl(openStory.id)}/comments`, { body, postToGithub }), 'Could not add comment')) !== null
          }
          onDeleteComment={(commentId) => request(() => axios.delete(`${storyUrl(openStory.id)}/comments/${commentId}`), 'Could not delete comment')}
        />
      )}
    </div>
  );
}

export default App;
