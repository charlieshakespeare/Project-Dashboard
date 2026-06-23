import { useEffect, useState } from "react";
import { supabase } from "./supabaseClient";
import ProgramReviewDashboard from "./ProgramReviewDashboard.jsx";

const ACCENT = "#92D050";

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = still checking

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <div className="p-8 text-gray-400 text-sm">Loading…</div>;
  if (!session) return <LoginScreen />;
  return <ProgramReviewDashboard session={session} onSignOut={() => supabase.auth.signOut()} />;
}

function LoginScreen() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (error) setError(error.message);
    else setSent(true);
  };

  return (
    <div className="min-h-screen grid place-items-center bg-gray-100">
      <form onSubmit={submit} className="w-full max-w-sm p-6 text-center">
        <div className="mx-auto grid h-9 w-9 place-items-center rounded text-sm font-semibold" style={{ background: ACCENT }}>
          XB
        </div>
        <h1 className="mt-4 text-lg font-semibold text-black">Program review dashboard</h1>
        {sent ? (
          <p className="mt-3 text-sm text-gray-500">Check {email} for a sign-in link.</p>
        ) : (
          <>
            <p className="mt-1 text-sm text-gray-500">Sign in with your work email.</p>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@company.com"
              className="mt-4 w-full rounded border border-gray-200 px-3 py-2 text-sm outline-none focus:ring-1"
              style={{ outlineColor: ACCENT }}
            />
            <button
              type="submit"
              disabled={busy || !email}
              className="mt-3 w-full rounded px-3 py-2 text-sm font-semibold text-black disabled:opacity-50"
              style={{ background: ACCENT }}
            >
              {busy ? "Sending…" : "Send magic link"}
            </button>
            {error && <p className="mt-2 text-xs text-red-500">{error}</p>}
          </>
        )}
      </form>
    </div>
  );
}
