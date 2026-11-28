import { useEffect, useState } from 'react';
import { getMe, logout } from './api';
import Login from './Login';

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authError, setAuthError] = useState('');
  const [activeView, setActiveView] = useState('dashboard');

  useEffect(() => {
    let cancelled = false;

    async function restoreSession() {
      try {
        const currentUser = await getMe();
        if (!cancelled) {
          setUser(currentUser);
        }
      } catch (err) {
        if (!cancelled) {
          setAuthError(err.message || 'Unable to reach server.');
        }
      } finally {
        if (!cancelled) {
          setCheckingAuth(false);
        }
      }
    }

    restoreSession();
    return () => {
      cancelled = true;
    };
  }, []);

  function handleLogin(loggedInUser) {
    setUser(loggedInUser);
    setAuthError('');
    setActiveView('dashboard');
  }

  function handleLogout() {
    logout();
    setUser(null);
    setActiveView('dashboard');
  }

  if (checkingAuth) {
    return (
      <div className="auth-wrapper">
        <p className="muted-text">Restoring session...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        {authError && (
          <div className="page-container">
            <div className="alert-error" role="alert">
              {authError}
            </div>
          </div>
        )}
        <Login onLogin={handleLogin} />
      </>
    );
  }

  const isApprover = Array.isArray(user.roles) && user.roles.includes('APPROVER');

  return (
    <div>
      <header className="navbar">
        <div className="navbar-left">
          <span className="brand">PEP Brands PO</span>
          <nav className="nav-links">
            <button
              type="button"
              className={`nav-link ${activeView === 'dashboard' ? 'active' : ''}`}
              onClick={() => setActiveView('dashboard')}
            >
              Dashboard
            </button>
            {isApprover && (
              <button
                type="button"
                className={`nav-link ${activeView === 'decided' ? 'active' : ''}`}
                onClick={() => setActiveView('decided')}
              >
                Past Decisions
              </button>
            )}
          </nav>
        </div>

        <div className="navbar-right">
          <div className="user-info">
            <span className="username">{user.username}</span>
            {user.roles?.map((role) => (
              <span key={role} className={`role-badge ${role.toLowerCase()}`}>
                {role}
              </span>
            ))}
          </div>
          <button type="button" className="btn btn-secondary" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </header>

      <main className="page-container">
        <div className="card">
          {activeView === 'dashboard' ? (
            <>
              <h2>Dashboard</h2>
              <p className="muted-text">
                Signed in as <strong>{user.username}</strong>. Purchase Order list and upload
                workflow will appear here next.
              </p>
            </>
          ) : (
            <>
              <h2>Past Decisions</h2>
              <p className="muted-text">
                Approved and rejected Purchase Orders you decided will appear here next.
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
