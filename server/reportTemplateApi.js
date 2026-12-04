import { createClient } from "@supabase/supabase-js";
import { requestTemplateSuggestions, supportsProvider } from "./reportTemplateProviders.js";

const maxBodyBytes = 96_000;

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) return null;
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export async function reportTemplateApi(request, response, env) {
  const json = (status, value) => {
    response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(JSON.stringify(value));
  };
  if (request.method !== "POST") return json(405, { error: "Method not allowed." });

  const token = request.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return json(401, { error: "Sign in to use AI import." });
  if (Number(request.headers["content-length"]) > maxBodyBytes) {
    return json(413, { error: "This document has too much section information for AI import." });
  }

  let body;
  try {
    body = "body" in request ? request.body : await readBody(request);
    if (!body || Buffer.byteLength(JSON.stringify(body)) > maxBodyBytes) {
      return json(413, { error: "This document has too much section information for AI import." });
    }
  } catch {
    return json(400, { error: "The import request was invalid." });
  }

  const { projectId, provider, apiKey, sections } = body;
  if (typeof projectId !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(projectId)
    || !supportsProvider(provider) || typeof apiKey !== "string" || !/^\S{1,1024}$/.test(apiKey)
    || !Array.isArray(sections) || sections.length < 1 || sections.length > 60) {
    return json(400, { error: "Check the API key and document, then try again." });
  }

  const { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key } = env;
  if (!url || !key) return json(503, { error: "The dashboard server needs its Supabase URL and publishable key to check project access." });
  try {
    const caller = createClient(url, key, {
      global: {
        headers: { Authorization: `Bearer ${token}` },
        fetch: (input, options) => fetch(input, { ...options, signal: AbortSignal.timeout(6_000) }),
      },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error: authError } = await caller.auth.getUser(token);
    if (authError?.status >= 500 || authError?.status === 0) {
      return json(503, { error: "The dashboard server couldn't reach Supabase to verify your session." });
    }
    if (authError || !data?.user) return json(401, { error: "Sign in again to use AI import." });

    const { data: canEdit, error: permissionError } = await caller.rpc("can_edit_project", { p_project: projectId });
    if (permissionError) return json(503, { error: "The dashboard server couldn't verify project edit access." });
    if (canEdit !== true) return json(403, { error: "You need project edit access to use AI import." });
  } catch {
    return json(503, { error: "The dashboard server couldn't check project access." });
  }

  try {
    return json(200, { suggestions: await requestTemplateSuggestions({ provider, apiKey, sections }) });
  } catch (error) {
    return json(502, { error: error instanceof Error ? error.message : "AI import failed." });
  }
}
