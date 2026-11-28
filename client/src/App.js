import React, { useState, useEffect } from 'react';
import axios from 'axios';
import KanbanBoard from './components/KanbanBoard';
import './App.css';

function App() {
  const [stories, setStories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showNewStory, setShowNewStory] = useState(false);
  const [newStoryForm, setNewStoryForm] = useState({ title: '', description: '' });

  const API_URL = process.env.REACT_APP_API_URL || 'http://localhost:3001/api';

  useEffect(() => {
    fetchStories();
    // Only poll if no input field is focused
    const interval = setInterval(() => {
      if (document.activeElement?.className !== 'agent-input') {
        fetchStories();
      }
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  const fetchStories = async () => {
    try {
      const response = await axios.get(`${API_URL}/stories`);
      setStories(response.data);
      setLoading(false);
    } catch (error) {
      console.error('Failed to fetch stories:', error);
    }
  };

  const handleCreateStory = async () => {
    if (!newStoryForm.title.trim()) return;

    try {
      await axios.post(`${API_URL}/stories`, {
        title: newStoryForm.title,
        description: newStoryForm.description,
        status: 'backlog',
      });
      setNewStoryForm({ title: '', description: '' });
      setShowNewStory(false);
      await fetchStories();
    } catch (error) {
      console.error('Failed to create story:', error);
    }
  };

  const handleUpdateStory = async (id, updates) => {
    try {
      await axios.patch(`${API_URL}/stories/${id}`, updates);
      await fetchStories();
    } catch (error) {
      console.error('Failed to update story:', error);
    }
  };

  const handleDeleteStory = async (id) => {
    try {
      await axios.delete(`${API_URL}/stories/${id}`);
      await fetchStories();
    } catch (error) {
      console.error('Failed to delete story:', error);
    }
  };

  if (loading) {
    return <div className="app-loading">Loading Harness...</div>;
  }

  return (
    <div className="app">
      <header className="app-header">
        <div className="header-content">
          <h1>⚙️ Harness</h1>
          <p>AI Project Management</p>
        </div>
        <button className="btn-new-story" onClick={() => setShowNewStory(!showNewStory)}>
          + New Story
        </button>
      </header>

      {showNewStory && (
        <div className="new-story-modal">
          <input
            type="text"
            placeholder="Story title..."
            value={newStoryForm.title}
            onChange={(e) => setNewStoryForm({ ...newStoryForm, title: e.target.value })}
            className="input-title"
          />
          <textarea
            placeholder="Description (optional)..."
            value={newStoryForm.description}
            onChange={(e) => setNewStoryForm({ ...newStoryForm, description: e.target.value })}
            className="input-description"
          />
          <div className="modal-actions">
            <button className="btn-primary" onClick={handleCreateStory}>
              Create
            </button>
            <button className="btn-secondary" onClick={() => setShowNewStory(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <main className="app-main">
        <KanbanBoard
          stories={stories}
          onUpdateStory={handleUpdateStory}
          onDeleteStory={handleDeleteStory}
        />
      </main>
    </div>
  );
}

export default App;
