// SafeCordon public invite redirect.
//
// Serves links of the form:
//   https://<project-ref>.supabase.co/functions/v1/invite/<token>
//
// Supabase rewrites any text/html GET response to text/plain on the default
// *.supabase.co domain (and sandboxes it), so we don't return a landing page.
// Instead we 302 straight into the app's join screen:
//   safecordon://join/<token>
//
// On Android we use an intent:// URL so users without the app installed fall
// back to the Play Store. Expired/revoked tokens are validated and explained
// inside the app's join screen.
//
// Deploy (from the repo root, once linked to the project):
//   supabase functions deploy invite --no-verify-jwt
//
// Optional env: PLAY_STORE_URL -- Play Store link used as the Android fallback.
// Defaults to the SafeCordon store listing.

const APP_SCHEME = "safecordon";
const APP_PACKAGE = "com.safecordon.app";
const DEFAULT_PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=com.safecordon.app";
// Invite tokens are 32 random bytes hex-encoded (see migration 0004).
const TOKEN_RE = /^[a-f0-9]{64}$/i;

function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
    },
  });
}

Deno.serve((req: Request) => {
  const url = new URL(req.url);
  const segments = url.pathname.split("/").filter(Boolean);
  const token = segments[segments.length - 1] ?? "";

  if (!TOKEN_RE.test(token)) {
    return new Response(
      "This invite link isn't valid. Ask the person who invited you to send it again, or open SafeCordon and enter the invite code manually.",
      {
        status: 400,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      },
    );
  }

  const userAgent = req.headers.get("user-agent") ?? "";
  if (/Android/i.test(userAgent)) {
    const playStoreUrl = Deno.env.get("PLAY_STORE_URL") || DEFAULT_PLAY_STORE_URL;
    const intentUrl =
      `intent://join/${encodeURIComponent(token)}` +
      `#Intent;scheme=${APP_SCHEME};package=${APP_PACKAGE}` +
      `;S.browser_fallback_url=${encodeURIComponent(playStoreUrl)};end`;
    return redirect(intentUrl);
  }

  return redirect(`${APP_SCHEME}://join/${encodeURIComponent(token)}`);
});
