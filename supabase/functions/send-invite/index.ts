// send-invite
//
// Sends the invitation / access-granted email for one address via Microsoft Graph
// (see ../_shared/graph.ts — Graph itself is not configured yet; this function will
// fail with a clear error until those secrets are set).
//
// JWT verification stays on (the default) — this runs with the CALLER'S session,
// not the service role, and invite_email_payload()'s own is_app_admin() check is
// the real gate: a non-admin caller gets rejected by Postgres, not by this function.

import { createClient } from "npm:@supabase/supabase-js@2";
import { sendMail } from "../_shared/graph.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const esc = (s: unknown) => String(s ?? "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const auth = req.headers.get("Authorization");
  if (!auth) return json({ error: "Not signed in" }, 401);

  let email: string;
  try { ({ email } = await req.json()); } catch { return json({ error: "Bad request" }, 400); }
  if (!email) return json({ error: "Email required" }, 400);

  // Caller's JWT, NOT the service role: the RPC's own is_app_admin() check is the gate.
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
  });

  const { data: p, error } = await sb.rpc("invite_email_payload", { p_email: email });
  if (error) return json({ error: error.message }, 400);

  try {
    const { subject, html } = buildEmail(p);
    await sendMail({ to: p.email, subject, html });
  } catch (e) {
    console.error("send-invite graph failure", e);
    return json({ error: "Email could not be sent. Check the platform mailbox configuration." }, 502);
  }

  if (p.kind === "invite") {
    const { error: recErr } = await sb.rpc("record_invite_sent", { p_email: p.email });
    if (recErr) console.warn("record_invite_sent failed", recErr.message); // email already sent; don't fail the request
  }
  return json({ ok: true, kind: p.kind });
});

function buildEmail(p: { kind: string; email: string; inviter: string | null; access: { program: string; projects: string[] }[] }) {
  const appUrl = Deno.env.get("APP_URL")!;
  const inviter = p.inviter ? esc(p.inviter) : "An administrator";
  const subject = p.kind === "invite"
    ? "You've been invited to the XBURO Project Dashboard"
    : "You've been given access to the XBURO Project Dashboard";
  const lead = p.kind === "invite"
    ? `${inviter} has invited you to the XBURO Project Dashboard. Your access will be ready as soon as you sign in.`
    : `${inviter} has given you access to the XBURO Project Dashboard.`;

  const accessHtml = p.access?.length
    ? p.access.map((a) => `
        <tr><td style="padding:8px 0 2px;font-family:'Segoe UI Semibold','Segoe UI',Arial,sans-serif;font-size:14px;color:#000;">${esc(a.program)}</td></tr>
        ${a.projects.length
          ? a.projects.map((n) => `<tr><td style="padding:2px 0 2px 14px;font-family:'Segoe UI Light','Segoe UI',Arial,sans-serif;font-size:14px;color:#000;">${esc(n)}</td></tr>`).join("")
          : `<tr><td style="padding:2px 0 2px 14px;font-family:'Segoe UI Light','Segoe UI',Arial,sans-serif;font-size:13px;color:#666;">Program access</td></tr>`}`).join("")
    : `<tr><td style="font-family:'Segoe UI Light','Segoe UI',Arial,sans-serif;font-size:14px;color:#000;">No specific projects have been assigned yet. You'll see programs shared with all of XBURO.</td></tr>`;

  const html = `<!doctype html><html><body style="margin:0;background:#fff;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fff;">
    <tr><td align="center" style="padding:24px 16px;">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
        <tr><td style="border-top:4px solid #92D050;padding-top:20px;font-family:'Segoe UI Semibold','Segoe UI',Arial,sans-serif;font-size:20px;color:#000;">XBURO Project Dashboard</td></tr>
        <tr><td style="padding:16px 0;font-family:'Segoe UI Light','Segoe UI',Arial,sans-serif;font-size:15px;line-height:1.5;color:#000;">${lead}</td></tr>
        <tr><td style="padding:4px 0 8px;font-family:'Segoe UI Semibold','Segoe UI',Arial,sans-serif;font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#666;">Your access</td></tr>
        <tr><td><table role="presentation" cellpadding="0" cellspacing="0">${accessHtml}</table></td></tr>
        <tr><td style="padding:24px 0 8px;">
          <a href="${esc(appUrl)}" style="display:inline-block;background:#000;color:#fff;text-decoration:none;font-family:'Segoe UI Semibold','Segoe UI',Arial,sans-serif;font-size:14px;padding:10px 18px;border-radius:4px;">Open the dashboard</a>
        </td></tr>
        <tr><td style="padding:8px 0 0;font-family:'Segoe UI Light','Segoe UI',Arial,sans-serif;font-size:13px;color:#666;">Sign in with your XBURO Microsoft account.</td></tr>
      </table>
    </td></tr>
  </table></body></html>`;
  return { subject, html };
}
