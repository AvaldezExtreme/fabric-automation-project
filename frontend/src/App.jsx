import React, { useState, useEffect } from 'react';
import Login from './pages/Login';
import Upload from './pages/Upload';
import Configure from './pages/Configure';
import Review from './pages/Review';
import Export from './pages/Export';
import Visualization from './pages/Visualization';
import tokenService from './services/tokenService.js';
import Join from './pages/Join';
import { AdminPanel, ChangePasswordPanel } from './components/AccountsPanel.jsx';
import { ToolsPanel } from './components/ToolsPanel.jsx';
import { HelpPanel } from './components/HelpPanel.jsx';
import apiService from './services/apiService.js';
import './styles/ExtremeTheme.css';
import './styles/App.css';
import './styles/Themes.css';
import './styles/Flow.css';
import { COPYRIGHT, BUILT_WITH } from './utils/about.js';

function App() {
  const [authenticated, setAuthenticated] = useState(false);
  const [user, setUser] = useState(null);
  const [currentStep, setCurrentStep] = useState(0);
  // Steps actually opened this session - an optional step that was jumped
  // past (Topology) shows as skipped, not as done.
  const [visited, setVisited] = useState(() => new Set([0]));
  // Bumped whenever a project is opened or reset, so the step on screen
  // remounts with the new data (section open/closed state, drafts, etc).
  const [loadSeq, setLoadSeq] = useState(0);
  useEffect(() => {
    setVisited(v => (v.has(currentStep) ? v : new Set(v).add(currentStep)));
  }, [currentStep]);
  const [theme, setTheme] = useState(() => {
    // Get theme from localStorage or default to 'light'.
    // 'extreme' theme retired - migrate anyone who had it selected.
    const saved = localStorage.getItem('app-theme');
    return saved === 'dark' ? 'dark' : 'light';
  });
  const [showThemeMenu, setShowThemeMenu] = useState(false);
  const [accountsPanel, setAccountsPanel] = useState(null); // 'admin' | 'password' | null
  const [data, setData] = useState({
    file: null,
    vlanCount: 0,
    switches: [],
    serialMap: {},
    settings: {},
    skipSerials: false,
    districtName: ''
  });
  const [error, setError] = useState(null);
  // Friendly (non-error) note, e.g. after an older project was sent back
  // to Configure to pick up options added since it was saved
  const [notice, setNotice] = useState(null);
  // True while a step page has an unsaved inline edit open (e.g. Review's
  // edit mode) - used to warn before navigating away
  const [editingInProgress, setEditingInProgress] = useState(false);

  const confirmLeaveEdit = () => {
    if (!editingInProgress) return true;
    const leave = window.confirm(
      'You have an unsaved edit in progress.\n\n' +
      '• OK = leave this page WITHOUT saving (your edit will be lost)\n' +
      '• Cancel = stay here so you can 💾 Save or Cancel your edit first'
    );
    if (leave) setEditingInProgress(false);
    return leave;
  };

  // Apply theme to document
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('app-theme', theme);
  }, [theme]);

  // Check for existing token on mount
  useEffect(() => {
    const existingToken = tokenService.getToken();
    const existingUser = tokenService.getUser();

    if (existingToken && existingUser && tokenService.isTokenValid()) {
      setUser(existingUser);
      setAuthenticated(true);
      // The token looks fine locally - make sure the server still accepts it
      // (a 401 here fires token-expired via the interceptor)
      apiService.verifyToken().catch(() => {});
    } else if (existingToken) {
      // Token expired, clear it
      tokenService.clearToken();
    }
  }, []);

  // Listen for token expiration events
  useEffect(() => {
    const handleTokenExpired = () => {
      handleLogout();
      setError('Session expired. Please login again.');
    };

    window.addEventListener('token-expired', handleTokenExpired);
    return () => window.removeEventListener('token-expired', handleTokenExpired);
  }, []);

  // v2.20 workflow (item 4, phase 2): Validate merged into Review, Test &
  // Verify removed (it only showed placeholder passes), serials moved to the
  // download step. Saved projects carry stepName; older files are mapped by
  // LEGACY_STEP_MAP below.
  const steps = [
    {
      name: 'Start',
      label: 'Start',
      icon: '/icons/fabric.svg',
      component: Upload,
      description: 'Design a new fabric, bring your FACE Excel file, or try the sample'
    },
    {
      name: 'Design',
      label: 'Design',
      icon: '/icons/stack.svg',
      component: Configure,
      description: 'How sites connect, uplinks, routing and system settings'
    },
    {
      name: 'Review',
      label: 'Review & Validate',
      icon: '/icons/shield.svg',
      component: Review,
      description: 'Check every switch - errors must be fixed before download'
    },
    {
      name: 'Topology',
      label: 'Topology',
      optional: true,
      icon: '/icons/cloud-mesh.svg',
      component: Visualization,
      description: 'Optional - interactive diagram and PDF export'
    },
    {
      name: 'Download',
      label: 'Serials & Download',
      icon: '/icons/switch.svg',
      component: Export,
      description: 'Serial numbers, then the configuration package'
    }
  ];

  const handleLogin = (userData) => {
    setUser(userData);
    setAuthenticated(true);
  };

  const handleLogout = async () => {
    try {
      // Call logout API to invalidate session (optional, for audit logs) -
      // only with a token; without one it can only fail
      if (tokenService.getToken()) await apiService.logout();
    } catch (err) {
      // Ignore errors, logout anyway
    } finally {
      // Clear token and user
      tokenService.clearToken();

      // Reset state
      setAuthenticated(false);
      setUser(null);
      setCurrentStep(0);
      setVisited(new Set([0]));
      setData({
        file: null,
        vlanCount: 0,
        switches: [],
        serialMap: {},
        settings: {},
        skipSerials: false,
        districtName: ''
      });
      setError(null);
    }
  };

  const handleThemeChange = (newTheme) => {
    setTheme(newTheme);
    setShowThemeMenu(false);
  };

  // ===== PROJECT SAVE / OPEN (Tier 3.2) =====
  // Projects live as local files on the user's PC - FACE stores nothing
  // server-side, so customer network data never leaves their machine.
  const handleSaveProject = () => {
    const project = {
      faceProject: true,
      projectVersion: 2,
      appVersion: 'v2.22 (V2612101)',
      savedAt: new Date().toISOString(),
      currentStep,
      stepName: steps[currentStep].name,
      data
    };
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (data.districtName || 'Project').replace(/[^A-Za-z0-9-_]+/g, '') || 'Project';
    a.href = url;
    a.download = `FACE-${safeName}-${new Date().toISOString().split('T')[0]}.face.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleOpenProject = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = ''; // allow re-opening the same file later
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const project = JSON.parse(ev.target.result);
        if (!project.faceProject || !project.data || !Array.isArray(project.data.switches)) {
          throw new Error('not a FACE project file');
        }
        if (data.switches.length > 0 &&
            !window.confirm('Opening a project will replace your current work. Continue?')) {
          return;
        }
        setData(project.data);
        setLoadSeq(n => n + 1);
        // v2.20+ files name their step; older files saved an index into the
        // 7-step flow (Start, Configure, Review, Download, Validate, Topology,
        // Test) - map it onto Start, Design, Review & Validate, Topology,
        // Serials & Download
        const LEGACY_STEP_MAP = [0, 1, 2, 4, 2, 3, 4];
        const byName = project.stepName ? steps.findIndex(st => st.name === project.stepName) : -1;
        const rawStep = byName >= 0 ? byName
          : (project.projectVersion || 1) < 2 ? (LEGACY_STEP_MAP[project.currentStep || 0] ?? 0)
          : (project.currentStep || 0);
        const savedStep = Math.min(Math.max(rawStep, 0), steps.length - 1);
        // Saved before v2.14 (no interconnect choice yet) and past Design:
        // send it back once so the onboarding gateway / uplinks get applied -
        // otherwise its configs would be generated without them
        const needsConfigure = savedStep > 1 && !(project.data.settings || {}).siteInterconnect;
        setVisited(new Set([0]));
        setCurrentStep(needsConfigure ? 1 : savedStep);
        setNotice(needsConfigure
          ? 'This project was saved with an earlier version of FACE, so we brought you back to Design. Two sections were added since: "How are the sites connected?" and "Onboarding gateway & uplinks". Check them, then continue to Review & Validate. Your switches, serials and settings are unchanged.'
          : null);
        setError(null);
      } catch (err) {
        setError(`Could not open project: ${err.message}`);
      }
    };
    reader.readAsText(file);
  };

  // A file dropped outside a drop zone would make the browser download or
  // open it (and leave FACE) - swallow those; FileDropZone handles real drops
  useEffect(() => {
    const block = (e) => {
      if (e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files')) e.preventDefault();
    };
    window.addEventListener('dragover', block);
    window.addEventListener('drop', block);
    return () => {
      window.removeEventListener('dragover', block);
      window.removeEventListener('drop', block);
    };
  }, []);

  // Warn before losing unsaved work on refresh/close
  useEffect(() => {
    const warn = (e) => {
      if (data.switches.length > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [data.switches.length]);

  const handleStepNext = (newData) => {
    setData(newData);
    setError(null);
    setNotice(null);
    if (currentStep < steps.length - 1) {
      setCurrentStep(currentStep + 1);
    }
  };

  const handleGoTo = (name, newData) => {
    const idx = steps.findIndex(st => st.name === name);
    if (idx < 0) return;
    if (newData) setData(newData);
    setError(null);
    setNotice(null);
    setCurrentStep(idx);
  };

  const handleStepBack = () => {
    if (!confirmLeaveEdit()) return;
    setError(null);
    if (currentStep > 0) {
      setCurrentStep(currentStep - 1);
    }
  };

  const handleReset = () => {
    setCurrentStep(0);
    setVisited(new Set([0]));
    setNotice(null);
    setLoadSeq(n => n + 1);
    setData({
      file: null,
      vlanCount: 0,
      switches: [],
      serialMap: {},
      settings: {},
      skipSerials: false,
      districtName: ''
    });
    setError(null);
  };

  const handleError = (errorMsg) => {
    setError(errorMsg);
  };

  // Single-use invite links land here before any login
  const joinMatch = window.location.pathname.match(/^\/join\/([A-Za-z0-9_-]+)\/?$/);
  if (joinMatch && !authenticated) {
    return <Join token={joinMatch[1]} onJoined={handleLogin} />;
  }

  if (!authenticated) {
    return <Login onLoginSuccess={handleLogin} />;
  }

  const CurrentComponent = steps[currentStep].component;
  const currentStepData = steps[currentStep];

  // Platform ONE style header - follows the app theme (charcoal in dark,
  // clean light bar in light) and sized to match the EP1 portal bar
  const hdrDark = theme === 'dark';
  const headerBarStyle = {
    background: hdrDark ? '#26282E' : '#ffffff',
    padding: '0 24px',
    borderBottom: `1px solid ${hdrDark ? '#3a3d45' : '#e5e7eb'}`,
    boxShadow: hdrDark ? 'none' : '0 1px 3px rgba(0,0,0,0.06)'
  };
  const wordmarkColor = hdrDark ? 'white' : '#1f2937';
  const chipColor = hdrDark ? '#cfd2d9' : '#4b5563';
  const headerCircle = {
    width: '40px', height: '40px', borderRadius: '50%',
    background: hdrDark ? '#3a3d45' : '#f3f4f6',
    color: hdrDark ? '#e5e7eb' : '#374151',
    border: 'none', cursor: 'pointer', fontSize: '17px',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center'
  };

  return (
    <div className="app-container">
      {/* Header - Extreme Platform ONE style: flat charcoal bar, wordmark,
          context chip, round controls. Blends with the corporate portal. */}
      <header className="app-header" style={headerBarStyle}>
        <div className="header-content" style={{ minHeight: '68px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '16px', minWidth: 0 }}>
            {/* Logo square */}
            <div style={{
              width: '42px', height: '42px', borderRadius: '10px', flexShrink: 0,
              background: '#7519F9', display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'white', fontWeight: 800, fontSize: '25px', fontFamily: "'DM Sans', sans-serif"
            }}>E</div>
            {/* Wordmark - FACE's own identity (no product-brand trademarks) */}
            <div style={{ color: wordmarkColor, fontSize: '20px', whiteSpace: 'nowrap', letterSpacing: '0.2px' }}>
              <span style={{ fontWeight: 800 }}>Extreme</span>
              <span style={{ fontWeight: 300, marginLeft: '7px' }}>FACE</span>
              <span style={{ opacity: 0.4, margin: '0 12px' }}>|</span>
            </div>
            {/* Context chip */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: chipColor, fontSize: '14.5px', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '26px', height: '26px', borderRadius: '50%', background: '#f1f5f9', border: hdrDark ? 'none' : '1px solid #e5e7eb', flexShrink: 0 }}>
                <img src="/icons/fabric.svg" alt="" style={{ width: '16px', height: '16px' }} />
              </span>
              Fabric Auto Configuration Engine{data.districtName ? ` · ${data.districtName}` : ''}
            </div>
          </div>

          {/* Right controls - flat circles, Platform ONE style */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
            {[
              null // placeholder to keep JSX tidy
            ] && null}
            <button
              onClick={handleSaveProject}
              title={data.switches.length === 0
                ? 'Save Project (start a project first)'
                : 'Save Project to your PC - your data never leaves your machine'}
              disabled={data.switches.length === 0}
              style={{ ...headerCircle, opacity: data.switches.length === 0 ? 0.35 : 1, cursor: data.switches.length === 0 ? 'not-allowed' : 'pointer' }}
            >
              💾
            </button>
            <label title="Open a saved FACE project from your PC" style={{ ...headerCircle, cursor: 'pointer' }}>
              📂
              <input type="file" accept=".json,application/json" onChange={handleOpenProject} style={{ display: 'none' }} />
            </label>

            <div className="theme-selector-wrapper">
              <button onClick={() => setShowThemeMenu(!showThemeMenu)} title="Change theme" style={headerCircle}>
                {theme === 'dark' ? '🌙' : '☀️'}
              </button>
              {showThemeMenu && (
                <div className="theme-menu">
                  <button onClick={() => handleThemeChange('light')} className={`theme-option ${theme === 'light' ? 'active' : ''}`}>
                    <span className="theme-icon">☀️</span><span>Light</span>
                  </button>
                  <button onClick={() => handleThemeChange('dark')} className={`theme-option ${theme === 'dark' ? 'active' : ''}`}>
                    <span className="theme-icon">🌙</span><span>Dark</span>
                  </button>
                </div>
              )}
            </div>

            <button onClick={() => setAccountsPanel('tools')} title="Command builder - SNMP and other one-off commands" style={headerCircle}>🧰</button>

            {user.role === 'admin' && (
              <button onClick={() => setAccountsPanel('admin')} title="Customer access - invites, users, activity" style={headerCircle}>👥</button>
            )}
            {user.role === 'customer' && (
              <button onClick={() => setAccountsPanel('password')} title="Change your password" style={headerCircle}>🔑</button>
            )}

            <button onClick={() => setAccountsPanel('help')} title="Help - how FACE works, roles and data" style={{ ...headerCircle, fontWeight: 700, fontSize: '15px' }}>?</button>

            <button onClick={handleLogout} title={`Sign out ${user.username}${user.org ? ` (${user.org})` : ''}`} style={{
              ...headerCircle,
              background: hdrDark ? '#e5e7eb' : '#26282E',
              color: hdrDark ? '#26282E' : '#ffffff',
              fontWeight: 700, fontSize: '14px'
            }}>
              {(user.username || 'U').substring(0, 2).toUpperCase()}
            </button>
          </div>
        </div>
      </header>

      {accountsPanel === 'admin' && <AdminPanel onClose={() => setAccountsPanel(null)} />}
      {accountsPanel === 'password' && <ChangePasswordPanel onClose={() => setAccountsPanel(null)} />}
      {accountsPanel === 'tools' && <ToolsPanel data={data} onClose={() => setAccountsPanel(null)} />}
      {accountsPanel === 'help' && <HelpPanel isAdmin={user.role === 'admin'} onClose={() => setAccountsPanel(null)} />}

      {/* Main Content */}
      <div className="app-main">
        {/* Sidebar - Step Indicator */}
        <aside className="app-sidebar">
          <div className="steps-container">
            <h3 className="steps-title">Workflow</h3>
            <div className="steps-list">
              {steps.map((step, idx) => {
                const skipped = step.optional && idx < currentStep && !visited.has(idx);
                return (
                <div key={idx} className="step-wrapper">
                  <button
                    onClick={() => idx <= currentStep && confirmLeaveEdit() && setCurrentStep(idx)}
                    className={`step-indicator ${
                      skipped ? 'skipped' :
                      idx < currentStep ? 'completed' :
                      idx === currentStep ? 'active' :
                      'upcoming'
                    }`}
                    disabled={idx > currentStep}
                  >
                    <div className="step-circle">
                      {skipped ? '–' : idx < currentStep ? '✓' : idx + 1}
                    </div>
                    <div className="step-label">
                      <div className="step-name">{step.label}{step.optional && <span className="step-optional">{skipped ? 'skipped' : 'optional'}</span>}</div>
                      <div className="step-desc">{step.description}</div>
                    </div>
                  </button>
                  {idx < steps.length - 1 && (
                    <div className={`step-connector ${idx < currentStep ? 'completed' : ''}`}></div>
                  )}
                </div>
                );
              })}
            </div>
          </div>

          {/* Progress */}
          <div className="progress-section">
            <h4>Progress</h4>
            <div className="progress-bar">
              <div 
                className="progress-fill" 
                style={{ width: `${((currentStep + 1) / steps.length) * 100}%` }}
              ></div>
            </div>
            <p className="progress-text">
              Step {currentStep + 1} of {steps.length}
            </p>
          </div>
        </aside>

        {/* Content Area */}
        <main className="app-content">
          {/* Error Banner */}
          {notice && (
            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', justifyContent: 'space-between', padding: '12px 16px', marginBottom: '16px', borderRadius: '8px', border: '1px solid #7519F9', borderLeft: '4px solid #7519F9', background: 'rgba(117,25,249,0.08)', color: 'var(--text-primary)', fontSize: '0.9rem' }}>
              <div>
                <span style={{ marginRight: '8px' }}>ℹ️</span>{notice}{' '}
                <button onClick={() => document.getElementById('site-interconnect')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  style={{ border: 'none', background: 'none', color: 'var(--extreme-violet, #7519F9)', fontWeight: 700, cursor: 'pointer', padding: 0, textDecoration: 'underline' }}>
                  Show me
                </button>
              </div>
              <button onClick={() => setNotice(null)} aria-label="Dismiss" style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--text-secondary)', fontSize: '1rem' }}>✕</button>
            </div>
          )}

          {error && (
            <div className="error-banner">
              <div className="error-content">
                <span className="error-icon">⚠️</span>
                <div>
                  <strong>Error:</strong> {error}
                </div>
              </div>
              <button 
                onClick={() => setError(null)}
                className="error-close"
              >
                ✕
              </button>
            </div>
          )}

          {/* Step Header */}
          <div className="step-header">
            <div>
              <h2>
                <span className="step-header-icon"><img src={currentStepData.icon} alt="" /></span>
                {currentStepData.label}
              </h2>
              <p>{currentStepData.description}</p>
            </div>
            <div className="breadcrumb">
              {steps.map((step, idx) => (
                <React.Fragment key={idx}>
                  <span className={idx === currentStep ? 'active' : ''}>
                    {step.label}
                  </span>
                  {idx < steps.length - 1 && <span className="sep">/</span>}
                </React.Fragment>
              ))}
            </div>
          </div>

          {/* Step Content */}
          <div className="step-content">
            <CurrentComponent
              key={`${currentStep}-${loadSeq}`}
              data={data}
              onNext={handleStepNext}
              onBack={handleStepBack}
              onReset={handleReset}
              onError={handleError}
              onUpdate={(newData) => setData(newData)}
              onGoTo={handleGoTo}
              onEditingChange={setEditingInProgress}
              onOpenProject={handleOpenProject}
            />
          </div>
        </main>
      </div>

      {/* Footer */}
      <footer className="app-footer">
        <div className="footer-content">
          <p>{COPYRIGHT} | FACE - Fabric Auto Configuration Engine v2.22 (V2612101) | {BUILT_WITH}</p>
          <div className="footer-links">
            <a href="/docs/" target="_blank" rel="noopener noreferrer">Documentation</a>
            <a href="/docs/feedback.html" target="_blank" rel="noopener noreferrer">Feedback</a>
            <a href="/docs/terms.html" target="_blank" rel="noopener noreferrer">Terms</a>
            <a href="/docs/privacy.html" target="_blank" rel="noopener noreferrer">Privacy</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
