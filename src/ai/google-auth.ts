/**
 * "Sign in with Google" for the Gemini API (official OAuth, no API key).
 * https://ai.google.dev/gemini-api/docs/oauth
 *
 * Uses chrome.identity.launchWebAuthFlow with the OAuth implicit flow, so it
 * works in Chrome and Edge without a client secret. Needs a one-time Google
 * Cloud OAuth client (type "Web application") whose redirect URI is
 * chrome.identity.getRedirectURL('google'); the extension ID is pinned by the
 * manifest "key", so that URI is the same on every computer.
 * Setup guide: docs/google-signin-setup.md
 */
const SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/generative-language.retriever',
];

/** Optional: put the published client ID here so users never see the setup step. */
const BUILT_IN_CLIENT_ID = '';

const CLIENT_KEY = 'googleOAuthClientId';
const STATE_KEY = 'googleAuth'; // { email, connected } in storage.local
const TOKEN_KEY = 'googleToken'; // { accessToken, expiresAt } in storage.session (memory only)

export interface GoogleAuthStatus {
  configured: boolean;
  connected: boolean;
  email?: string;
  redirectUri: string;
}

async function clientId(): Promise<string> {
  const st = await chrome.storage.local.get(CLIENT_KEY);
  return String(st[CLIENT_KEY] || BUILT_IN_CLIENT_ID || '').trim();
}

function redirectUri(): string {
  return chrome.identity.getRedirectURL('google');
}

async function authorize(interactive: boolean, loginHint?: string): Promise<{ accessToken: string; expiresAt: number }> {
  const id = await clientId();
  if (!id) throw new Error('GOOGLE_NOT_CONFIGURED');
  const state = crypto.randomUUID();
  const params = new URLSearchParams({
    client_id: id,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: SCOPES.join(' '),
    include_granted_scopes: 'true',
    state,
  });
  if (interactive) params.set('prompt', 'select_account');
  else params.set('prompt', 'none');
  if (loginHint) params.set('login_hint', loginHint);

  const finalUrl = await chrome.identity.launchWebAuthFlow({
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`,
    interactive,
  });
  if (!finalUrl) throw new Error('Sign-in was cancelled.');
  const frag = new URLSearchParams(new URL(finalUrl).hash.slice(1));
  if (frag.get('error')) throw new Error(`Google: ${frag.get('error')}`);
  if (frag.get('state') !== state) throw new Error('Google sign-in state mismatch.');
  const accessToken = frag.get('access_token');
  if (!accessToken) throw new Error('Google did not return a token.');
  const expiresAt = Date.now() + (Number(frag.get('expires_in')) || 3600) * 1000;
  await chrome.storage.session.set({ [TOKEN_KEY]: { accessToken, expiresAt } });
  return { accessToken, expiresAt };
}

export class GoogleAuth {
  public static async status(): Promise<GoogleAuthStatus> {
    const st = await chrome.storage.local.get(STATE_KEY);
    const rec = st[STATE_KEY] as { email?: string; connected?: boolean } | undefined;
    return { configured: !!(await clientId()), connected: !!rec?.connected, email: rec?.email, redirectUri: redirectUri() };
  }

  public static async setClientId(id: string): Promise<void> {
    const clean = id.trim();
    if (clean && !/^[0-9]+-[0-9a-z_]+\.apps\.googleusercontent\.com$/i.test(clean)) {
      throw new Error('That does not look like a Google OAuth client ID (…apps.googleusercontent.com).');
    }
    await chrome.storage.local.set({ [CLIENT_KEY]: clean });
  }

  public static async signIn(): Promise<GoogleAuthStatus> {
    const { accessToken } = await authorize(true);
    let email = '';
    try {
      const r = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (r.ok) email = (await r.json()).email || '';
    } catch {
      // email is cosmetic
    }
    // Prove the Gemini API accepts this token before calling it "connected"
    const probe = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!probe.ok) {
      const body = (await probe.text()).slice(0, 300);
      throw new Error(
        probe.status === 403
          ? `Gemini API refused the sign-in (403). Enable "Generative Language API" in the same Google Cloud project as the OAuth client. ${body}`
          : `Gemini API answered ${probe.status}: ${body}`
      );
    }
    await chrome.storage.local.set({ [STATE_KEY]: { email, connected: true } });
    return this.status();
  }

  /** A valid access token, refreshed silently when it expires. */
  public static async token(): Promise<string> {
    const s = await chrome.storage.session.get(TOKEN_KEY);
    const tok = s[TOKEN_KEY] as { accessToken: string; expiresAt: number } | undefined;
    if (tok && Date.now() < tok.expiresAt - 60_000) return tok.accessToken;
    const st = await this.status();
    if (!st.connected) throw new Error('GOOGLE_NOT_SIGNED_IN');
    try {
      return (await authorize(false, st.email)).accessToken;
    } catch {
      throw new Error('Google session expired. Open the extension → AI → Google Gemini → Sign in again.');
    }
  }

  public static async signOut(): Promise<void> {
    const s = await chrome.storage.session.get(TOKEN_KEY);
    const tok = s[TOKEN_KEY] as { accessToken: string } | undefined;
    if (tok?.accessToken) {
      await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tok.accessToken)}`, { method: 'POST' }).catch(
        () => undefined
      );
    }
    await chrome.storage.session.remove(TOKEN_KEY);
    await chrome.storage.local.remove(STATE_KEY);
  }
}
