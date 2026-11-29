/**
 * Runs on aistudio.google.com ONLY after the user pressed "Sign in with Google"
 * in SocialMod (a 15-minute flag). It watches for the Gemini API key the user
 * creates, then asks before handing it to the extension, so Gemini connects
 * with no copy/paste. Nothing happens on this page otherwise.
 */
(async () => {
  const KEY_RE = /AIza[0-9A-Za-z_-]{35}/;
  const { geminiConnectUntil } = await chrome.storage.local.get('geminiConnectUntil');
  if (!geminiConnectUntil || Date.now() > Number(geminiConnectUntil)) return;

  const ar = (document.documentElement.lang || navigator.language || '').toLowerCase().startsWith('ar');
  const t = ar
    ? {
        found: 'تم إنشاء مفتاح Gemini. استخدمه في SocialMod؟',
        use: 'استخدمه',
        dismiss: 'لا',
        checking: 'جاري التحقق...',
        done: 'تم ربط Gemini بنجاح. يمكنك إغلاق هذه الصفحة.',
        fail: 'لم يُقبل المفتاح: ',
        hint: 'اضغط "Create API key" وسيلتقط SocialMod المفتاح تلقائياً.',
      }
    : {
        found: 'A Gemini key was created. Use it in SocialMod?',
        use: 'Use it',
        dismiss: 'No',
        checking: 'Checking...',
        done: 'Gemini connected. You can close this page.',
        fail: 'Key not accepted: ',
        hint: 'Press "Create API key" and SocialMod will pick the key up automatically.',
      };

  // Small banner in a closed shadow root: the page cannot read or restyle it
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.innerHTML = `
    <style>
      .bar { position: fixed; z-index: 2147483647; bottom: 20px; left: 50%; transform: translateX(-50%);
        max-width: 560px; width: calc(100vw - 32px); box-sizing: border-box; display: flex; gap: 10px; align-items: center;
        padding: 12px 14px; border-radius: 14px; background: #16161a; color: #f5f5f7; border: 1px solid rgba(255,255,255,0.14);
        box-shadow: 0 16px 48px rgba(0,0,0,0.45); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
      .msg { flex: 1; }
      button { border: 0; border-radius: 10px; padding: 8px 14px; font: inherit; font-weight: 600; cursor: pointer; }
      .use { background: #0095f6; color: #fff; }
      .no { background: transparent; color: #c7c7cc; border: 1px solid rgba(255,255,255,0.18); }
      button:focus-visible { outline: 2px solid #4cb5f9; outline-offset: 2px; }
      [hidden] { display: none !important; }
    </style>
    <div class="bar" role="status" dir="${ar ? 'rtl' : 'ltr'}">
      <span class="msg"></span>
      <button class="use" type="button" hidden></button>
      <button class="no" type="button" hidden></button>
    </div>`;
  const msg = shadow.querySelector('.msg') as HTMLElement;
  const useBtn = shadow.querySelector('.use') as HTMLButtonElement;
  const noBtn = shadow.querySelector('.no') as HTMLButtonElement;
  useBtn.textContent = t.use;
  noBtn.textContent = t.dismiss;
  msg.textContent = t.hint;
  document.documentElement.appendChild(host);

  let offered = '';
  const rejected = new Set<string>();

  const scan = (): string | null => {
    // Visible text first, then form fields (keys are often shown in read-only inputs)
    const text = document.body?.innerText || '';
    const m = text.match(KEY_RE);
    if (m) return m[0];
    for (const el of Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea'))) {
      const v = el.value?.match(KEY_RE);
      if (v) return v[0];
    }
    return null;
  };

  const timer = setInterval(() => {
    if (Date.now() > Number(geminiConnectUntil)) {
      clearInterval(timer);
      host.remove();
      return;
    }
    const key = scan();
    if (!key || key === offered || rejected.has(key)) return;
    offered = key;
    msg.textContent = t.found;
    useBtn.hidden = false;
    noBtn.hidden = false;
  }, 1000);

  noBtn.addEventListener('click', () => {
    rejected.add(offered);
    offered = '';
    useBtn.hidden = true;
    noBtn.hidden = true;
    msg.textContent = t.hint;
  });

  useBtn.addEventListener('click', async () => {
    const key = offered;
    if (!key) return;
    useBtn.disabled = true;
    msg.textContent = t.checking;
    const res = await chrome.runtime.sendMessage({ action: 'GEMINI_KEY_CAPTURED', key }).catch((e) => ({ ok: false, error: String(e) }));
    if (res?.ok) {
      clearInterval(timer);
      msg.textContent = t.done;
      useBtn.hidden = true;
      noBtn.hidden = true;
      setTimeout(() => host.remove(), 8000);
    } else {
      useBtn.disabled = false;
      msg.textContent = t.fail + String(res?.error || '').slice(0, 120);
    }
  });
})();
