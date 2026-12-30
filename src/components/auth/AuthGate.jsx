import SoundBook from '../SoundBook';
import ForestStrip from '../ForestStrip';
import { hasAccess } from '../../lib/access';
import { DEFAULT_IDENTITY, footLine } from '../../lib/appIdentity';

function Screen({ title, children }) {
  return (
    <main className="access-screen">
      <div className="access-panel">
        <div aria-hidden="true" className="sample-sky" />
        <div className="access-body">
          <SoundBook className="w-14 text-blue-500" />
          <h1 className="reader-title">{title}</h1>
          {children}
        </div>
      </div>
    </main>
  );
}

function LoginScreen({ onLogin, identity }) {
  // The tagline is written to follow the name mid-sentence ("…, an app for…"), so it starts in lower case.
  const tagline = identity.tagline.charAt(0).toUpperCase() + identity.tagline.slice(1);
  return (
    <Screen title={identity.name}>
      <p className="text-base">{tagline}</p>
      <button onClick={onLogin}>Sign in</button>
      <footer className="text-xs mt-2">{footLine(identity)}</footer>
    </Screen>
  );
}

function PendingScreen({ onLogout }) {
  return (
    <Screen title="Your account is awaiting approval">
      <p>An administrator needs to activate your account. Check back shortly.</p>
      <div className="flex flex-wrap justify-center gap-3">
        <button onClick={() => window.location.reload()}>Refresh</button>
        <button className="secondary" onClick={onLogout}>Log out</button>
      </div>
    </Screen>
  );
}

function DisabledScreen({ onLogout }) {
  return (
    <Screen title="Your access has been disabled">
      <p>Contact an administrator if you think this is a mistake.</p>
      <button onClick={onLogout}>Log out</button>
    </Screen>
  );
}

function AuthErrorScreen({ onRetry }) {
  return (
    <Screen title="Can't reach the server">
      <p>The backend isn't responding.</p>
      <button onClick={onRetry}>Retry</button>
    </Screen>
  );
}

function NoAccessScreen({ onLogout, onRetry }) {
  return (
    <Screen title="Your account is active but has no access yet">
      <p>Ask an administrator to grant Reader or Chat access.</p>
      <div className="flex flex-wrap justify-center gap-3">
        <button onClick={onRetry}>Retry</button>
        <button className="secondary" onClick={onLogout}>Log out</button>
      </div>
    </Screen>
  );
}

export function AuthGate({ darkMode, scene, state, user, children, ...props }) {
  if (state === 'active' && hasAccess(user)) return <>{children}</>;
  return (
    <div className={`relative ${darkMode ? 'reader-dark' : ''}`}>
      {/* Not while it is only finding out who is there: a signed-in person would see it flash by. */}
      {state !== 'loading' && <ForestStrip scene={scene} className="forest-behind" />}
      <AccessState state={state} {...props} />
    </div>
  );
}

function AccessState({ state, onLogin, onLogout, onRetry, identity = DEFAULT_IDENTITY }) {
  switch (state) {
    case 'active': return <NoAccessScreen onLogout={onLogout} onRetry={onRetry} />;
    case 'anonymous': return <LoginScreen onLogin={onLogin} identity={identity} />;
    case 'pending': return <PendingScreen onLogout={onLogout} />;
    case 'disabled': return <DisabledScreen onLogout={onLogout} />;
    case 'error': return <AuthErrorScreen onRetry={onRetry} />;
    default: return <Screen title="Loading…" />;
  }
}
