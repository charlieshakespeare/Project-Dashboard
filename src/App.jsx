import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import ProgramReviewDashboard, { ShareView, ProgramHub } from "./ProgramReviewDashboard.jsx";
import { useRoute } from "./router.js";
import * as db from "./db.js";
import IroncladView from "./experimental/IroncladView.jsx";
import IroncladOverview from "./experimental/IroncladOverview.jsx";

const ACCENT = "#92D050";

// /share/:token is public — resolve it before any auth/session check below, so a
// signed-out (or signed-in, doesn't matter) visitor never hits the login gate or the
// authenticated app shell. This check must hold as a standing guarantee, not just on
// first load — using useRoute() (rather than a one-off window.location.pathname read)
// means it's re-evaluated on every client-side navigation too, so nothing inside the
// authenticated app could ever client-route its way past this gate into a share URL.
const SHARE_PATH = /^\/share\/([^/]+)\/?$/;
const PROGRAM_PATH = /^\/program\/([^/]+)\/?$/;
// Experimental Superdesign mockup — static sample data only, nothing real/sensitive,
// so (like /share) it's resolved before the auth gate. Not linked from anywhere in
// the real UI; reach it by typing the path directly.
const IRONCLAD_PATH = /^\/experimental\/ironclad\/?$/;
// Real-data version of the same experiment — reads actual program data, so (unlike
// the static mockup above) this one stays inside the auth gate, matched in
// AuthenticatedApp alongside the real /program/:id route, not here.
const IRONCLAD_PROGRAM_PATH = /^\/program\/([^/]+)\/ironclad\/?$/;

export default function App() {
  const path = useRoute();
  const shareMatch = path.match(SHARE_PATH);
  if (shareMatch) return <ShareView token={decodeURIComponent(shareMatch[1])} />;
  if (IRONCLAD_PATH.test(path)) return <IroncladView />;
  return <AuthenticatedApp />;
}

function AuthenticatedApp() {
  const [session, setSession] = useState(undefined); // undefined = still checking
  // undefined = still checking. getMyAccessStatus() itself treats "no app_users row
  // yet" the same as an explicit pending row, so access is never ambiguous once set.
  const [access, setAccess] = useState(undefined);
  const path = useRoute();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const checkAccess = async () => {
    try {
      setAccess(await db.getMyAccessStatus());
    } catch {
      // Treat a failed check the same as pending rather than crashing the app.
      setAccess({ status: "pending", isAdmin: false });
    }
  };

  useEffect(() => {
    if (!session) { setAccess(undefined); return; }
    checkAccess();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.user.id]);

  if (session === undefined) return <div className="p-8 text-gray-400 text-sm">Loading…</div>;
  if (!session) return <LoginScreen />;

  const onSignOut = () => supabase.auth.signOut();

  if (access === undefined) return <div className="p-8 text-gray-400 text-sm">Loading…</div>;
  if (access.status === "pending") return <AwaitingApproval email={session.user.email} onCheckAgain={checkAccess} onSignOut={onSignOut} />;
  if (access.status === "rejected") return <AccessDenied email={session.user.email} onSignOut={onSignOut} />;

  // Blocks the whole app, not just a banner — a temporary password must be replaced
  // before anything else happens. checkAccess() (not a local state flip) is what
  // clears this, so the gate is re-asked from the server, same as every other check here.
  if (access.mustChangePassword) {
    return <SetPasswordScreen onDone={checkAccess} onSignOut={onSignOut} />;
  }

  const ironcladProgramMatch = path.match(IRONCLAD_PROGRAM_PATH);
  if (ironcladProgramMatch) {
    return <IroncladOverview session={session} programId={decodeURIComponent(ironcladProgramMatch[1])} />;
  }

  const programMatch = path.match(PROGRAM_PATH);
  if (programMatch) {
    return <ProgramReviewDashboard session={session} onSignOut={onSignOut} isAdmin={access.isAdmin} authProvider={access.provider} programId={decodeURIComponent(programMatch[1])} />;
  }
  // Land here after sign-in (and on any other path) — pick a program, then go to /program/:id.
  return <ProgramHub onSignOut={onSignOut} isAdmin={access.isAdmin} authProvider={access.provider} />;
}

const MIN_PASSWORD_LEN = 12;

// Shared by the blocking first-time flow here and the voluntary "Change password"
// dialog in ProgramReviewDashboard.jsx — not literally the same component (the two
// live in different files with different chrome around them), but the same fields,
// validation and submit behaviour.
function PasswordFields({ password, setPassword, confirm, setConfirm }) {
  return (
    <>
      <label className="block text-left mt-4">
        <div className="text-xs text-gray-500 mb-1">New password</div>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required
          className="w-full rounded border border-gray-200 px-2 py-1.5 text-sm outline-none focus:ring-1" style={{ outlineColor: ACCENT }} />
      </label>
      <label className="block text-left mt-2">
        <div className="text-xs text-gray-500 mb-1">Confirm password</div>
        <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required
          className="w-full rounded border border-gray-200 px-2 py-1.5 text-sm outline-none focus:ring-1" style={{ outlineColor: ACCENT }} />
      </label>
      <p className="mt-1 text-[11px] text-gray-400 text-left">At least {MIN_PASSWORD_LEN} characters.</p>
    </>
  );
}

function SetPasswordScreen({ onDone, onSignOut }) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [needsReauth, setNeedsReauth] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (password.length < MIN_PASSWORD_LEN) { setError(`Password must be at least ${MIN_PASSWORD_LEN} characters.`); return; }
    if (password !== confirm) { setError("Passwords don't match."); return; }
    setBusy(true);
    try {
      const { error: updErr } = await supabase.auth.updateUser({ password });
      if (updErr) {
        if (/reauthenticat/i.test(updErr.message)) { setNeedsReauth(true); return; }
        setError(updErr.message);
        return;
      }
      await db.clearMyPasswordFlag();
      await onDone();
    } finally {
      setBusy(false);
    }
  };

  if (needsReauth) {
    return (
      <div className="min-h-screen grid place-items-center bg-gray-100">
        <div className="w-full max-w-sm p-6 text-center">
          <p className="text-sm text-gray-600">Please sign out and sign in again, then set your password.</p>
          <button onClick={onSignOut} className="mt-4 w-full rounded border border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50">
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen grid place-items-center bg-gray-100">
      <form onSubmit={submit} className="w-full max-w-sm p-6 text-center">
        <div className="mx-auto grid h-9 w-9 place-items-center rounded text-sm font-semibold" style={{ background: ACCENT }}>
          XB
        </div>
        <h1 className="mt-4 text-lg font-semibold text-black">Set your password</h1>
        <p className="mt-1 text-sm text-gray-500">You signed in with a temporary password — set your own to continue.</p>
        <PasswordFields password={password} setPassword={setPassword} confirm={confirm} setConfirm={setConfirm} />
        {error && <p className="mt-2 text-xs text-red-500 text-left">{error}</p>}
        <button type="submit" disabled={busy}
          className="mt-4 w-full rounded px-3 py-2 text-sm text-black disabled:opacity-50"
          style={{ background: ACCENT, fontFamily: "'Segoe UI Semibold','Segoe UI',system-ui,sans-serif", fontWeight: 600 }}>
          {busy ? "Saving…" : "Set password"}
        </button>
        <button type="button" onClick={onSignOut} className="mt-2 w-full rounded border border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50">
          Sign out
        </button>
      </form>
    </div>
  );
}

function AwaitingApproval({ email, onCheckAgain, onSignOut }) {
  const [checking, setChecking] = useState(false);
  const recheck = async () => {
    setChecking(true);
    try { await onCheckAgain(); } finally { setChecking(false); }
  };
  return (
    <div className="min-h-screen grid place-items-center bg-gray-100">
      <div className="w-full max-w-sm p-6 text-center">
        <div className="mx-auto grid h-9 w-9 place-items-center rounded text-sm font-semibold" style={{ background: ACCENT }}>
          XB
        </div>
        <h1 className="mt-4 text-lg font-semibold text-black">Awaiting approval</h1>
        <p className="mt-1 text-sm text-gray-500">Signed in as {email}.</p>
        <p className="mt-1 text-sm text-gray-500">Your access request has been sent to an administrator.</p>
        <button onClick={recheck} disabled={checking}
          className="mt-4 w-full rounded px-3 py-2 text-sm text-black disabled:opacity-50"
          style={{ background: ACCENT, fontFamily: "'Segoe UI Semibold','Segoe UI',system-ui,sans-serif", fontWeight: 600 }}>
          {checking ? "Checking…" : "Check again"}
        </button>
        <button onClick={onSignOut} className="mt-2 w-full rounded border border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50">
          Sign out
        </button>
      </div>
    </div>
  );
}

function AccessDenied({ email, onSignOut }) {
  return (
    <div className="min-h-screen grid place-items-center bg-gray-100">
      <div className="w-full max-w-sm p-6 text-center">
        <div className="mx-auto grid h-9 w-9 place-items-center rounded text-sm font-semibold" style={{ background: ACCENT }}>
          XB
        </div>
        <h1 className="mt-4 text-lg font-semibold text-black">Access denied</h1>
        <p className="mt-1 text-sm text-gray-500">Signed in as {email}.</p>
        <p className="mt-1 text-sm text-gray-500">Please contact your platform administrator.</p>
        <button onClick={onSignOut} className="mt-4 w-full rounded border border-gray-300 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50">
          Sign out
        </button>
      </div>
    </div>
  );
}

function LoginScreen() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // External partners are admin-created password accounts, not a sign-up flow —
  // this just reveals a signInWithPassword form; there is no signUp() call anywhere.
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const signIn = async () => {
    setBusy(true);
    setError("");
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "azure",
      options: { scopes: "email", redirectTo: window.location.origin },
    });
    if (error) {
      setBusy(false);
      setError(error.message);
    }
    // On success the browser navigates away to Microsoft's login page, so there's
    // nothing left to render here — onAuthStateChange picks up the session on return.
  };

  const signInWithEmail = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      // Generic on purpose — never confirm/deny whether the address has an account.
      setError("Email or password is incorrect.");
      setBusy(false);
    }
    // On success onAuthStateChange picks up the session; nothing left to render here either.
  };

  return (
    <div className="min-h-screen grid place-items-center bg-gray-100">
      <div className="w-full max-w-sm p-6 text-center">
        <div className="mx-auto grid h-9 w-9 place-items-center rounded text-sm font-semibold" style={{ background: ACCENT }}>
          XB
        </div>
        <h1 className="mt-4 text-lg font-semibold text-black">Program review dashboard</h1>
        <p className="mt-1 text-sm text-gray-500">Sign in with your organisation's Microsoft 365 account.</p>
        <button
          onClick={signIn}
          disabled={busy}
          className="mt-4 w-full rounded px-3 py-2 text-sm text-black disabled:opacity-50"
          style={{ background: ACCENT, fontFamily: "'Segoe UI Semibold','Segoe UI',system-ui,sans-serif", fontWeight: 600 }}
        >
          {busy ? "Redirecting…" : "Sign in with Microsoft 365"}
        </button>

        {!showEmailForm ? (
          <button type="button" onClick={() => { setShowEmailForm(true); setError(""); }}
            className="mt-4 text-xs text-gray-400 underline hover:text-gray-600">
            External partner? Sign in with email
          </button>
        ) : (
          <form onSubmit={signInWithEmail} className="mt-4 text-left">
            <label className="block">
              <div className="text-xs text-gray-500 mb-1">Email</div>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required
                className="w-full rounded border border-gray-200 px-2 py-1.5 text-sm outline-none focus:ring-1" style={{ outlineColor: ACCENT }} />
            </label>
            <label className="block mt-2">
              <div className="text-xs text-gray-500 mb-1">Password</div>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required
                className="w-full rounded border border-gray-200 px-2 py-1.5 text-sm outline-none focus:ring-1" style={{ outlineColor: ACCENT }} />
            </label>
            <button type="submit" disabled={busy}
              className="mt-3 w-full rounded px-3 py-2 text-sm text-black disabled:opacity-50"
              style={{ background: ACCENT, fontFamily: "'Segoe UI Semibold','Segoe UI',system-ui,sans-serif", fontWeight: 600 }}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
            <p className="mt-2 text-[11px] text-gray-400">Forgotten your password? Contact your XBURO administrator.</p>
          </form>
        )}
        {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
      </div>
    </div>
  );
}
