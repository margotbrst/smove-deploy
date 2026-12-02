/**
 * First-visit consent for the SMOVE web app. Every page calls `await smoveConsent()` before
 * asking for location or motion sensors. Choice is stored on this phone only.
 */
(() => {
  const KEY = 'smove-consent-v1';
  const css = `
    .smv-overlay { position: fixed; inset: 0; background: rgba(18,22,20,.55); z-index: 1000; display: flex; align-items: flex-end; justify-content: center; }
    .smv-sheet { background: #fff; color: #1E2420; width: 100%; max-width: 520px; max-height: 92vh; overflow: auto; border-radius: 24px 24px 0 0;
      padding: 24px 20px calc(env(safe-area-inset-bottom) + 20px); font-family: Inter, system-ui, -apple-system, sans-serif; }
    @media (min-width: 600px) { .smv-overlay { align-items: center; } .smv-sheet { border-radius: 24px; } }
    .smv-sheet h2 { font: 700 24px Lexend, system-ui; margin: 0 0 6px; }
    .smv-sheet p { color: #5E6660; font-size: 15px; line-height: 1.45; margin: 0 0 14px; }
    .smv-sheet ul { list-style: none; padding: 0; margin: 0 0 16px; display: grid; gap: 12px; }
    .smv-sheet li { display: grid; grid-template-columns: 36px 1fr; gap: 10px; font-size: 15px; line-height: 1.4; }
    .smv-sheet li b { display: block; }
    .smv-ico { width: 36px; height: 36px; border-radius: 18px; background: #EAF3E8; display: grid; place-items: center; }
    .smv-note { background: #FFF4E5; border-left: 4px solid #C2410C; border-radius: 12px; padding: 10px 14px; font-size: 14px; color: #1E2420; margin-bottom: 16px; }
    .smv-btns { display: grid; gap: 10px; }
    .smv-btns button { min-height: 52px; border-radius: 999px; border: 0; font: 600 16px Inter, system-ui; cursor: pointer; }
    .smv-yes { background: #2F6B3C; color: #fff; } .smv-no { background: #EAF3E8; color: #1E2420; }
    .smv-sheet a { color: #2F6B3C; font-weight: 600; }`;

  function show(resolve) {
    if (!document.getElementById('smv-style')) {
      const s = document.createElement('style'); s.id = 'smv-style'; s.textContent = css; document.head.appendChild(s);
    }
    const o = document.createElement('div');
    o.className = 'smv-overlay';
    o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-labelledby', 'smv-title');
    o.innerHTML = `
      <div class="smv-sheet">
        <h2 id="smv-title">Before you ride</h2>
        <p>SMOVE finds smoother, safer routes for e-scooters, bikes and skateboards in Turin, with the help of other riders.</p>
        <ul>
          <li><span class="smv-ico" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2F6B3C" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/></svg></span><span><b>Your location, only while you use SMOVE</b>To plan routes from where you are and guide you.</span></li>
          <li><span class="smv-ico" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2F6B3C" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2 8 2 2-2 2 2 2-2 2"/><path d="m22 8-2 2 2 2-2 2 2 2"/><rect width="8" height="14" x="8" y="5" rx="1"/></svg></span><span><b>Motion sensors, only during a ride</b>From “Start ride” to “End ride”, your phone feels potholes. The signal is processed on your phone.</span></li>
          <li><span class="smv-ico" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#2F6B3C" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg></span><span><b>Anonymous by design</b>Only a point and a few numbers are shared, never your trip, and never within 200 m of where you start or stop.</span></li>
        </ul>
        <div class="smv-note">Follow Italian traffic rules: helmet, speed limits, no sidewalks. SMOVE suggests smoother routes but can't promise a road is 100% safe.</div>
        <div class="smv-btns">
          <button class="smv-yes" type="button">I agree</button>
          <button class="smv-no" type="button">Not now</button>
        </div>
        <p style="margin:14px 0 0;text-align:center"><a href="/privacy">Read the privacy policy</a></p>
      </div>`;
    document.body.appendChild(o);
    const done = (ok) => { localStorage.setItem(KEY, ok ? 'yes' : 'no'); o.remove(); resolve(ok); };
    o.querySelector('.smv-yes').onclick = () => done(true);
    o.querySelector('.smv-no').onclick = () => done(false);
    o.querySelector('.smv-yes').focus();
  }

  /** Resolves true when the rider agreed. Asks on the first visit; `force` asks again after "Not now". */
  window.smoveConsent = (force = false) => new Promise((resolve) => {
    const v = localStorage.getItem(KEY);
    if (v === 'yes') return resolve(true);
    if (v === 'no' && !force) return resolve(false);
    const go = () => show(resolve);
    document.body ? go() : addEventListener('DOMContentLoaded', go);
  });
  window.smoveConsentGiven = () => localStorage.getItem(KEY) === 'yes';
  window.smoveResetConsent = () => localStorage.removeItem(KEY);
})();
