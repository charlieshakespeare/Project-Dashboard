import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import ProgramReviewDashboard, { ShareView, ProgramHub } from "./ProgramReviewDashboard.jsx";
import { useRoute } from "./router.js";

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
  const path = useRoute();

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <div className="p-8 text-gray-400 text-sm">Loading…</div>;
  if (!session) return <LoginScreen />;

  const onSignOut = () => supabase.auth.signOut();
  const programMatch = path.match(PROGRAM_PATH);
  if (programMatch) {
    return <ProgramReviewDashboard session={session} onSignOut={onSignOut} programId={decodeURIComponent(programMatch[1])} />;
  }
  // Land here after sign-in (and on any other path) — pick a program, then go to /program/:id.
  return <ProgramHub onSignOut={onSignOut} />;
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
