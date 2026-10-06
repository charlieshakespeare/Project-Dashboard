import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import ProgramReviewDashboard, { ShareView, ProgramHub } from "./ProgramReviewDashboard.jsx";
import { useRoute } from "./router.js";
import * as db from "./db.js";

const ACCENT = "#92D050";

// /share/:token is public — resolve it before any auth/session check below, so a
// signed-out (or signed-in, doesn't matter) visitor never hits the login gate or the
// authenticated app shell. This check must hold as a standing guarantee, not just on
// first load — using useRoute() (rather than a one-off window.location.pathname read)
// means it's re-evaluated on every client-side navigation too, so nothing inside the
// authenticated app could ever client-route its way past this gate into a share URL.
const SHARE_PATH = /^\/share\/([^/]+)\/?$/;
const PROGRAM_PATH = /^\/program\/([^/]+)\/?$/;

export default function App() {
  const path = useRoute();
  const shareMatch = path.match(SHARE_PATH);
  if (shareMatch) return <ShareView token={decodeURIComponent(shareMatch[1])} />;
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

  const programMatch = path.match(PROGRAM_PATH);
  if (programMatch) {
    return <ProgramReviewDashboard session={session} onSignOut={onSignOut} isAdmin={access.isAdmin} programId={decodeURIComponent(programMatch[1])} />;
  }
  // Land here after sign-in (and on any other path) — pick a program, then go to /program/:id.
  return <ProgramHub onSignOut={onSignOut} isAdmin={access.isAdmin} />;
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
        {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
      </div>
    </div>
  );
}
