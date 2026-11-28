import { useEffect, useState } from 'react';
import { getMe, logout } from './api';
import Login from './Login';
import Dashboard from './Dashboard';
import PODetail from './PODetail';

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authError, setAuthError] = useState('');
  const [activeView, setActiveView] = useState('dashboard');
  const [selectedPoId, setSelectedPoId] = useState(null);
  const [autoEditOnOpen, setAutoEditOnOpen] = useState(false);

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
    setSelectedPoId(null);
  }

  function handleLogout() {
    logout();
    setUser(null);
    setActiveView('dashboard');
    setSelectedPoId(null);
  }

  function handleSelectPo(id, options = {}) {
    setAutoEditOnOpen(Boolean(options.autoEdit));
    setSelectedPoId(id);
  }

  function switchView(view) {
    setActiveView(view);
    setSelectedPoId(null);
    setAutoEditOnOpen(false);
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
              onClick={() => switchView('dashboard')}
            >
              Dashboard
            </button>
            {isApprover && (
              <button
                type="button"
                className={`nav-link ${activeView === 'decided' ? 'active' : ''}`}
                onClick={() => switchView('decided')}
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
        {selectedPoId ? (
          <PODetail
            poId={selectedPoId}
            user={user}
            autoEdit={autoEditOnOpen}
            backLabel={activeView === 'decided' ? 'Past Decisions' : 'Dashboard'}
            onBack={() => {
              setSelectedPoId(null);
              setAutoEditOnOpen(false);
            }}
          />
        ) : (
          <Dashboard
            user={user}
            view={activeView}
            onSelectPo={handleSelectPo}
          />
        )}
      </main>
    </div>
  );
}
