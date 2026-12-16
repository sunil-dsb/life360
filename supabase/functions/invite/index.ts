// SafeCordon public invite landing page.
//
// Serves a small HTML page for links of the form:
//   https://<project-ref>.supabase.co/functions/v1/invite/<token>
//
// Valid invites show the circle name and an "Open in SafeCordon" button that
// deep-links into the app (safecordon://join/<token>). Invalid, expired, or
// revoked tokens show an explanatory page. No data beyond the circle name and
// validity is exposed (via the anon-safe preview_circle_invite RPC).
//
// Deploy (from the repo root, once linked to the project):
//   supabase functions deploy invite --no-verify-jwt
//
// Optional env: PLAY_STORE_URL -- when set, the page shows a "Get the app"
// link under the open button. Set it with `supabase secrets set`.

const APP_SCHEME = "safecordon";
// Invite tokens are 32 random bytes hex-encoded (see migration 0004).
const TOKEN_RE = /^[a-f0-9]{64}$/i;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

interface PreviewRow {
  circle_id: string | null;
  circle_name: string | null;
  is_valid: boolean;
  expires_at: string | null;
}

async function previewInvite(token: string): Promise<PreviewRow | null> {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) return null;

  try {
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/preview_circle_invite`, {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_token: token }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const row = Array.isArray(data) ? data[0] : data;
    return (row as PreviewRow) ?? null;
  } catch {
    return null;
  }
}

function page(title: string, body: string): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    background: linear-gradient(160deg, #240047 0%, #4b2188 60%, #7c3aed 130%);
    color: #ffffff; padding: 24px;
  }
  .card {
    width: 100%; max-width: 400px; text-align: center;
    background: rgba(255,255,255,0.08); border-radius: 20px; padding: 32px 24px;
  }
  .logo { font-size: 28px; font-weight: 800; letter-spacing: -0.5px; margin-bottom: 8px; }
  .sub { opacity: 0.75; font-size: 14px; margin-bottom: 24px; }
  h1 { font-size: 22px; margin: 0 0 8px; }
  p { margin: 0 0 24px; opacity: 0.85; font-size: 15px; line-height: 1.5; }
  a.button {
    display: block; background: #7c3aed; color: #fff; text-decoration: none;
    font-weight: 600; font-size: 16px; padding: 14px 20px; border-radius: 999px;
  }
  a.store { display: inline-block; margin-top: 16px; color: #d8c9ff; font-size: 14px; }
  .fine { margin-top: 20px; font-size: 12px; opacity: 0.6; }
</style>
</head>
<body>
  <main class="card">
    <div class="logo">SafeCordon</div>
    <div class="sub">Your private family map</div>
    ${body}
  </main>
</body>
</html>`;
  return new Response(html, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);
  const segments = url.pathname.split("/").filter(Boolean);
  const token = segments[segments.length - 1] ?? "";

  if (!TOKEN_RE.test(token)) {
    return page(
      "Invalid invite link",
      `<h1>This invite link isn't valid</h1>
       <p>The link may be incomplete. Ask the person who invited you to send it again, or open SafeCordon and enter the invite code manually.</p>`,
    );
  }

  const preview = await previewInvite(token);
  const playStoreUrl = Deno.env.get("PLAY_STORE_URL") ?? "";
  const storeLink = playStoreUrl
    ? `<a class="store" href="${escapeHtml(playStoreUrl)}">Don't have the app? Get SafeCordon</a>`
    : "";

  if (!preview || !preview.is_valid || !preview.circle_name) {
    return page(
      "Invite no longer valid",
      `<h1>This invite is no longer valid</h1>
       <p>It may have expired or been revoked by a circle admin. Ask them for a fresh invite link or code.</p>
       ${storeLink}`,
    );
  }

  const circleName = escapeHtml(preview.circle_name);
  const expires = preview.expires_at
    ? new Date(preview.expires_at).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : null;

  return page(
    `Join ${preview.circle_name} on SafeCordon`,
    `<h1>You're invited to join ${circleName}</h1>
     <p>Open SafeCordon to see ${circleName} on your private family map.${expires ? ` This invite expires ${escapeHtml(expires)}.` : ""}</p>
     <a class="button" href="${APP_SCHEME}://join/${encodeURIComponent(token)}">Open in SafeCordon</a>
     ${storeLink}
     <div class="fine">Only circle members can see each other's locations.</div>`,
  );
});
