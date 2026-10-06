// Microsoft Graph client-credentials auth + sendMail, shared by any Edge Function
// that needs to send mail as the platform mailbox (platform@xburo.com).
//
// PLACEHOLDER: the Azure AD app registration for Graph has not been set up yet.
// GRAPH_TENANT_ID / GRAPH_CLIENT_ID / GRAPH_CLIENT_SECRET / GRAPH_SENDER_EMAIL below
// are the secret names this module expects — set them for real via
// `supabase secrets set` once the app registration exists (Mail.Send application
// permission, admin-consented, for the GRAPH_SENDER_EMAIL mailbox). Until then,
// getGraphToken()/sendMail() throw a clear "not set" error instead of a confusing
// network/auth failure.

function requireEnv(name: string): string {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`${name} is not set — Graph has not been configured yet.`);
  return v;
}

let cachedToken: { value: string; expiresAt: number } | null = null;

// App-only client credentials grant — same shape as the Box CCG flow used
// elsewhere in this project, just against Microsoft's token endpoint. Cached
// in module scope so a warm function instance doesn't re-request a token on
// every call; refreshed 30s before actual expiry to avoid edge-of-expiry 401s.
export async function getGraphToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30_000) return cachedToken.value;

  const tenantId = requireEnv("GRAPH_TENANT_ID");
  const clientId = requireEnv("GRAPH_CLIENT_ID");
  const clientSecret = requireEnv("GRAPH_CLIENT_SECRET");

  const res = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
      scope: "https://graph.microsoft.com/.default",
    }),
  });
  if (!res.ok) throw new Error(`Graph token request failed: ${res.status} ${await res.text()}`);

  const json = await res.json();
  cachedToken = { value: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000 };
  return cachedToken.value;
}

// Sends as GRAPH_SENDER_EMAIL via POST /users/{sender}/sendMail.
export async function sendMail({ to, subject, html }: { to: string; subject: string; html: string }): Promise<void> {
  const sender = requireEnv("GRAPH_SENDER_EMAIL");
  const token = await getGraphToken();

  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        subject,
        body: { contentType: "HTML", content: html },
        toRecipients: [{ emailAddress: { address: to } }],
      },
      saveToSentItems: false,
    }),
  });
  if (!res.ok) throw new Error(`Graph sendMail failed: ${res.status} ${await res.text()}`);
}
