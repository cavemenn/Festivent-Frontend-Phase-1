import { useEffect, useState, useCallback } from 'react';
import { supabase, API_BASE } from './supabaseClient';
import './App.css';

async function apiFetch(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json();
  if (!json.success) {
    // Backend error envelope is { status, title, detail } (matches ABC's
    // own convention) — .detail is the human-readable message, .title is
    // the short category (e.g. "Not Found").
    const err = new Error(json.error?.detail || json.error?.title || 'Request failed');
    err.title = json.error?.title;
    err.status = json.error?.status;
    throw err;
  }
  return json;
}

function AuthScreen({ onAuthed }) {
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const path = mode === 'signup' ? '/auth/signup' : '/auth/login';
      const body = { email, password };
      const json = await apiFetch(path, { method: 'POST', body });
      // Our own backend already talked to Supabase and confirmed success —
      // that's the source of truth for the UI transition, not a round trip
      // through the Supabase SDK's own async event. Hand the session to our
      // client-side Supabase instance too so it stays in sync (needed for
      // things like the Google OAuth button later), but don't block on it:
      // waiting on setSession()'s own onAuthStateChange event here would
      // make login fragile to timing on the SDK's side for no real benefit.
      supabase.auth.setSession({
        access_token: json.data.session.access_token,
        refresh_token: json.data.session.refresh_token,
      }).catch((err) => console.warn('supabase client session sync failed:', err.message));
      onAuthed(json.data.session);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function googleLogin() {
    await supabase.auth.signInWithOAuth({ provider: 'google' });
  }

  return (
    <div className="card">
      <h2>{mode === 'signup' ? 'Create an account' : 'Welcome back'}</h2>
      <form onSubmit={submit}>
        <input placeholder="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input
          placeholder="password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {mode === 'signup' ? 'Sign up' : 'Log in'}
        </button>
      </form>
      <hr />
      <button className="ghost" onClick={googleLogin} type="button">
        Continue with Google
      </button>
      <button className="ghost" type="button" onClick={() => setMode(mode === 'signup' ? 'login' : 'signup')}>
        {mode === 'signup' ? 'Already have an account? Log in' : "Don't have an account? Sign up"}
      </button>
    </div>
  );
}

function EventForm({ initial, token, onDone, onCancel }) {
  const [form, setForm] = useState(
    initial || { title: '', description: '', event_date: '', location: '', category: '' }
  );
  const [error, setError] = useState('');
  const isEdit = !!initial;

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      if (isEdit) {
        await apiFetch(`/events/${initial.id}`, { method: 'PATCH', body: form, token });
      } else {
        await apiFetch('/events', { method: 'POST', body: form, token });
      }
      onDone();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="card">
      <h3>{isEdit ? 'Edit event' : 'New event'}</h3>
      <form onSubmit={submit}>
        <input
          placeholder="title"
          value={form.title}
          onChange={(e) => setForm({ ...form, title: e.target.value })}
          required
        />
        <textarea
          placeholder="description"
          value={form.description || ''}
          onChange={(e) => setForm({ ...form, description: e.target.value })}
        />
        <input
          type="date"
          value={form.event_date}
          onChange={(e) => setForm({ ...form, event_date: e.target.value })}
          required
        />
        <input
          placeholder="location"
          value={form.location || ''}
          onChange={(e) => setForm({ ...form, location: e.target.value })}
        />
        <input
          placeholder="category"
          value={form.category || ''}
          onChange={(e) => setForm({ ...form, category: e.target.value })}
        />
        {error && <p className="error">{error}</p>}
        <div className="form-actions">
          <button type="submit">{isEdit ? 'Save' : 'Create'}</button>
          <button type="button" className="ghost" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}

function EventBoard({ user, token, onBecomeEventer }) {
  const [tab, setTab] = useState('all');
  const [events, setEvents] = useState([]);
  const [meta, setMeta] = useState({ page: 1, totalPages: 1 });
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState({ organizer: '', category: '', from: '', to: '' });
  const [sort, setSort] = useState({ sortBy: 'event_date', order: 'asc' });
  const [editing, setEditing] = useState(null); // event object, or 'new', or null
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const params = new URLSearchParams({
        page,
        limit: 6,
        sortBy: sort.sortBy,
        order: sort.order,
      });
      if (tab === 'mine' && user) params.set('organizer', user.username);
      else if (filters.organizer) params.set('organizer', filters.organizer);
      if (filters.category) params.set('category', filters.category);
      if (filters.from) params.set('from', filters.from);
      if (filters.to) params.set('to', filters.to);

      const json = await apiFetch(`/events?${params.toString()}`);
      setEvents(json.data);
      setMeta(json.meta);
    } catch (err) {
      setError(err.message);
    }
  }, [page, filters, sort, tab, user]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleDelete(id) {
    try {
      await apiFetch(`/events/${id}`, { method: 'DELETE', token });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  if (editing) {
    return (
      <EventForm
        initial={editing === 'new' ? null : editing}
        token={token}
        onDone={() => {
          setEditing(null);
          load();
        }}
        onCancel={() => setEditing(null)}
      />
    );
  }

  return (
    <div>
      <div className="tabs">
        <button className={tab === 'all' ? 'active' : ''} onClick={() => setTab('all')}>
          All Events
        </button>
        <button className={tab === 'mine' ? 'active' : ''} onClick={() => setTab('mine')}>
          My Events
        </button>
      </div>

      <div className="filter-bar">
        {tab === 'all' && (
          <input
            placeholder="organizer"
            value={filters.organizer}
            onChange={(e) => setFilters({ ...filters, organizer: e.target.value })}
          />
        )}
        <input
          placeholder="category"
          value={filters.category}
          onChange={(e) => setFilters({ ...filters, category: e.target.value })}
        />
        <label>
          from
          <input type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        </label>
        <label>
          to
          <input type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        </label>
        <select value={sort.sortBy} onChange={(e) => setSort({ ...sort, sortBy: e.target.value })}>
          <option value="event_date">date</option>
          <option value="title">title</option>
          <option value="created_at">newest</option>
        </select>
        <select value={sort.order} onChange={(e) => setSort({ ...sort, order: e.target.value })}>
          <option value="asc">asc</option>
          <option value="desc">desc</option>
        </select>
        {user?.role === 'eventer' && <button onClick={() => setEditing('new')}>+ New event</button>}
      </div>

      {error && <p className="error">{error}</p>}

      <div className="event-grid">
        {events.length === 0 && <p>No events found.</p>}
        {events.map((ev) => (
          <div className="event-card" key={ev.id}>
            <div className="event-card-header">
              <h3>{ev.title}</h3>
              {ev.category && <span className="badge">{ev.category}</span>}
            </div>
            <span className="event-date">{ev.event_date}</span>
            {ev.location && <span className="event-location">{ev.location}</span>}
            {ev.description && <p>{ev.description}</p>}
            <span className="event-organizer">by {ev.organizer}</span>
            {user && user.username === ev.organizer && (
              <div className="event-actions">
                <button className="ghost" onClick={() => setEditing(ev)}>
                  Edit
                </button>
                <button className="danger" onClick={() => handleDelete(ev.id)}>
                  Delete
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="pagination">
        <button className="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>
          Prev
        </button>
        <span>
          Page {meta.page} of {meta.totalPages}
        </span>
        <button className="ghost" disabled={page >= meta.totalPages} onClick={() => setPage(page + 1)}>
          Next
        </button>
      </div>

      {user && user.role === 'viewer' && (
        <p style={{ textAlign: 'center', marginTop: 24 }}>
          Want to host events?{' '}
          <button className="ghost" onClick={onBecomeEventer}>
            Become an eventer
          </button>
        </p>
      )}
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(null);
  const [user, setUser] = useState(null);

  const refreshWhoami = useCallback(async (token) => {
    const json = await apiFetch('/auth/whoami', { token });
    setUser(json.data.user);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (data.session) refreshWhoami(data.session.access_token);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, sess) => {
      setSession(sess);
      if (sess) refreshWhoami(sess.access_token);
      else setUser(null);
    });
    return () => sub.subscription.unsubscribe();
  }, [refreshWhoami]);

  async function becomeEventer() {
    await apiFetch('/users/me/role', { method: 'PATCH', body: { role: 'eventer' }, token: session.access_token });
    refreshWhoami(session.access_token);
  }

  async function logout() {
    await supabase.auth.signOut();
    setSession(null);
    setUser(null);
  }

  // Called with the session our OWN backend returned, right after
  // signup/login succeeds — see the comment in AuthScreen.submit() for why
  // this doesn't wait on the Supabase SDK's own event first.
  function handleAuthed(session) {
    setSession(session);
    refreshWhoami(session.access_token);
  }

  return (
    <div className="container">
      <h1>Festivent</h1>
      {session && user ? (
        <>
          <div className="topbar">
            <span>
              signed in as <strong>{user.username}</strong>
              <span className="badge">{user.role}</span>
            </span>
            <button className="ghost" onClick={logout}>
              Log out
            </button>
          </div>
          <EventBoard user={user} token={session.access_token} onBecomeEventer={becomeEventer} />
        </>
      ) : (
        <AuthScreen onAuthed={handleAuthed} />
      )}
    </div>
  );
}
