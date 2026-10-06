// admin-password-account
//
// Admin-only. Creates or resets a password-based ("external") account. JWT
// verification stays on: the caller's own session is checked against is_app_admin()
// FIRST, using the caller's JWT, and only after that passes does this function touch
// the service role. The service role key never reaches the frontend — it only ever
// lives in this function's own environment.

import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

function tempPassword(len = 16) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const bytes = crypto.getRandomValues(new Uint32Array(len));
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const auth = req.headers.get("Authorization");
  if (!auth) return json({ error: "Not signed in" }, 401);

  const url = Deno.env.get("SUPABASE_URL")!;
  const caller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });

  // 1. Gate: the caller must be an approved admin.
  const { data: isAdmin, error: adminErr } = await caller.rpc("is_app_admin");
  if (adminErr || isAdmin !== true) return json({ error: "Admins only" }, 403);

  // 2. Only now use the service role.
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }

  if (body.action === "create") {
    const email = String(body.email ?? "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "Invalid email address" }, 400);

    const { data: domains } = await caller.rpc("list_auto_approve_domains");
    const domain = email.split("@")[1];
    if ((domains ?? []).some((d: any) => d.domain === domain)) {
      return json({ error: "This domain signs in with Microsoft. Use an invite instead." }, 400);
    }

    const pw = tempPassword();
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email, password: pw, email_confirm: true,
      app_metadata: { created_via: "platform_admin" },
    });
    if (createErr) return json({ error: createErr.message }, 400); // e.g. already registered

    // The trigger has inserted a 'pending' app_users row. Approve with the caller's JWT so is_app_admin() is enforced.
    const { error: apprErr } = await caller.rpc("approve_user", {
      p_user: created.user.id, p_assignments: body.assignments ?? {},
    });
    if (apprErr) {
      await admin.auth.admin.deleteUser(created.user.id); // roll back the account
      return json({ error: `Could not approve: ${apprErr.message}` }, 400);
    }

    await admin.from("app_users").update({ must_change_password: true }).eq("user_id", created.user.id);
    return json({ ok: true, email, tempPassword: pw });
  }

  if (body.action === "reset") {
    const userId = String(body.userId ?? "");
    const { data: target, error: getErr } = await admin.auth.admin.getUserById(userId);
    if (getErr || !target?.user) return json({ error: "User not found" }, 404);

    // Never touch Microsoft accounts.
    const providers: string[] = target.user.app_metadata?.providers ?? [target.user.app_metadata?.provider];
    if (!providers.includes("email") || providers.includes("azure")) {
      return json({ error: "Only password accounts can be reset here" }, 400);
    }

    const pw = tempPassword();
    const { error: updErr } = await admin.auth.admin.updateUserById(userId, { password: pw });
    if (updErr) return json({ error: updErr.message }, 400);
    await admin.from("app_users").update({ must_change_password: true }).eq("user_id", userId);
    return json({ ok: true, email: target.user.email, tempPassword: pw });
  }

  return json({ error: "Unknown action" }, 400);
});
