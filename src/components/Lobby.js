// The ambient lobby — Herd's home surface. Not a meeting screen: a calm,
// passive view of which of your people are *around* right now, per herd. The
// research behind the pivot is explicit that presence must feel like an open
// door, never a ringing phone — so there are no alerts here, just a quiet
// roster and a single clear action per herd (drop into a live session, or open
// one). Mobile-first.
import { useState } from "react";

const css = `
  @import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');

  .l, .l * { box-sizing: border-box; margin: 0; padding: 0; }
  .l {
    --bg: #0d0f14; --surf: #151820; --surf2: #1c202c; --surf3: #232738;
    --bdr: rgba(255,255,255,0.06); --bdr2: rgba(255,255,255,0.13);
    --accent: #6c8fff; --accent2: #a78bfa; --green: #34d399; --red: #f87171;
    --t1: rgba(255,255,255,0.93); --t2: rgba(255,255,255,0.50); --t3: rgba(255,255,255,0.28);
    --sans: 'Plus Jakarta Sans', system-ui, sans-serif;
    font-family: var(--sans); background: var(--bg); color: var(--t1);
    width: 100%; min-height: 100dvh; display: flex; flex-direction: column;
    overscroll-behavior: none; -webkit-tap-highlight-color: transparent;
  }
  @keyframes lblink { 0%,100%{opacity:1} 50%{opacity:0.25} }

  .l-top {
    flex-shrink: 0; height: 56px; display: flex; align-items: center; justify-content: space-between;
    padding: 0 18px; border-bottom: 1px solid var(--bdr); background: var(--surf);
  }
  .l-logo { display: flex; align-items: center; gap: 9px; font-size: 16px; font-weight: 700; letter-spacing: -0.3px; }
  .l-logo-icon {
    width: 30px; height: 30px; border-radius: 9px;
    background: linear-gradient(135deg, var(--accent), var(--accent2));
    display: flex; align-items: center; justify-content: center;
  }
  .l-user { display: flex; align-items: center; gap: 10px; font-size: 13px; color: var(--t2); }
  .l-logout {
    width: 30px; height: 30px; border-radius: 8px; display: flex; align-items: center; justify-content: center;
    border: 1px solid var(--bdr2); background: var(--surf2); color: var(--t2); cursor: pointer;
  }
  .l-logout:active { opacity: 0.6; }
  .l-logout svg { width: 14px; height: 14px; }

  .l-body {
    flex: 1; min-height: 0; overflow-y: auto;
    padding: 20px 16px calc(env(safe-area-inset-bottom, 0px) + 24px);
    display: flex; flex-direction: column; gap: 14px;
    max-width: 560px; width: 100%; margin: 0 auto;
  }
  .l-h { font-size: 13px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: var(--t3); margin: 4px 2px -2px; }

  /* ── Herd card ── */
  .l-card {
    background: var(--surf); border: 1px solid var(--bdr); border-radius: 16px;
    padding: 16px 16px 14px; display: flex; flex-direction: column; gap: 12px;
    transition: border-color 0.2s;
  }
  .l-card.live { border-color: rgba(52,211,153,0.4); box-shadow: 0 0 0 1px rgba(52,211,153,0.15), 0 10px 30px rgba(52,211,153,0.07); }
  .l-card-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
  .l-name { font-size: 16px; font-weight: 700; letter-spacing: -0.2px; }
  .l-state { font-size: 12px; font-weight: 500; color: var(--t2); margin-top: 3px; display: flex; align-items: center; gap: 6px; }
  .l-livedot { width: 7px; height: 7px; border-radius: 50%; background: var(--green); animation: lblink 1.6s ease-in-out infinite; flex-shrink: 0; }

  .l-avatars { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; }
  .l-av {
    width: 30px; height: 30px; border-radius: 50%; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    font-size: 12px; font-weight: 700; color: #fff;
    border: 2px solid var(--surf);
  }
  .l-av.me { outline: 2px solid var(--accent); outline-offset: 1px; }
  .l-av-more { background: var(--surf3); color: var(--t2); }

  .l-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .l-btn {
    flex: 1; min-width: 120px;
    display: flex; align-items: center; justify-content: center; gap: 7px;
    padding: 12px; border-radius: 11px; border: 1px solid var(--bdr2); background: var(--surf2);
    font-family: var(--sans); font-size: 14px; font-weight: 700; color: var(--t1);
    cursor: pointer; transition: transform 0.12s, opacity 0.15s; -webkit-appearance: none;
  }
  .l-btn:active:not(:disabled) { transform: scale(0.98); }
  .l-btn:disabled { opacity: 0.4; pointer-events: none; }
  .l-btn svg { width: 16px; height: 16px; }
  .l-btn.join { background: linear-gradient(135deg, var(--green), #10b981); border: none; color: #04120c; }
  .l-btn.start { background: linear-gradient(135deg, var(--accent), var(--accent2)); border: none; color: #fff; }
  .l-btn.ghost { flex: 0 0 auto; min-width: 0; padding: 12px 14px; color: var(--t2); }

  .l-new {
    display: flex; align-items: center; justify-content: center; gap: 8px;
    padding: 14px; border-radius: 14px; cursor: pointer; margin-top: 2px;
    border: 1px dashed var(--bdr2); background: transparent; color: var(--t2);
    font-family: var(--sans); font-size: 14px; font-weight: 600; -webkit-appearance: none;
  }
  .l-new:active { opacity: 0.6; }
  .l-new svg { width: 16px; height: 16px; }

  /* ── Empty state ── */
  .l-empty { text-align: center; padding: 36px 20px; display: flex; flex-direction: column; align-items: center; gap: 16px; }
  .l-empty-icon {
    width: 64px; height: 64px; border-radius: 20px;
    background: linear-gradient(135deg, var(--accent), var(--accent2));
    display: flex; align-items: center; justify-content: center;
    box-shadow: 0 12px 36px rgba(108,143,255,0.3);
  }
  .l-empty h2 { font-size: 21px; font-weight: 800; letter-spacing: -0.5px; }
  .l-empty p { font-size: 14px; color: var(--t2); line-height: 1.6; max-width: 320px; }

  .l-quiet { text-align: center; font-size: 12.5px; color: var(--t3); margin-top: 8px; }
  .l-quiet button { background: none; border: none; color: var(--accent); font-family: var(--sans); font-size: 12.5px; font-weight: 600; cursor: pointer; }
  .l-err { font-size: 12.5px; color: var(--red); text-align: center; font-weight: 500; }

  @media (prefers-reduced-motion: no-preference) {
    @keyframes lin { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
    .l-card, .l-empty { animation: lin 0.4s cubic-bezier(0.22,1,0.36,1); }
  }
`;

// Deterministic warm gradient per name so avatars are stable and recognizable.
function avatarStyle(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return { background: `linear-gradient(135deg, hsl(${h} 60% 55%), hsl(${(h + 40) % 360} 60% 45%))` };
}
const initials = (name) => name.trim().slice(0, 2).toUpperCase();

function Avatars({ names, me }) {
  const shown = names.slice(0, 5);
  const extra = names.length - shown.length;
  return (
    <div className="l-avatars">
      {shown.map((n, i) => (
        <div key={`${n}-${i}`} className={`l-av${n === me ? " me" : ""}`} style={avatarStyle(n)} title={n}>
          {initials(n)}
        </div>
      ))}
      {extra > 0 && <div className="l-av l-av-more">+{extra}</div>}
    </div>
  );
}

const Icon = {
  live: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 010 8.49M7.76 16.24a6 6 0 010-8.49"/></svg>,
  video: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M15 10l4.55-2.28A1 1 0 0121 8.72v6.56a1 1 0 01-1.45.89L15 14M3 8a2 2 0 012-2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>,
  link: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71"/></svg>,
  plus: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>,
  logout: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/></svg>,
};

function HerdCard({ herd, roster, me, onStart, onJoin, onCopy, copied }) {
  const around = roster.around || [];
  const inSession = roster.inSession || [];
  const live = Boolean(roster.live);
  const othersAround = around.filter((n) => n !== me);

  // What the state line says — calm and factual, never a prod.
  let state;
  if (live) {
    state = (
      <span className="l-state">
        <span className="l-livedot" />
        {inSession.length > 0 ? `${inSession.join(", ")} ${inSession.length === 1 ? "is" : "are"} hanging out` : "Live now"}
      </span>
    );
  } else if (othersAround.length > 0) {
    state = <span className="l-state">{othersAround.length} around · nothing going yet</span>;
  } else {
    state = <span className="l-state">Nobody around right now</span>;
  }

  return (
    <div className={`l-card${live ? " live" : ""}`}>
      <div className="l-card-top">
        <div>
          <div className="l-name">{herd.name}</div>
          {state}
        </div>
        {around.length > 0 && <Avatars names={around} me={me} />}
      </div>

      <div className="l-actions">
        {live ? (
          <button className="l-btn join" onClick={() => onJoin(herd)}>
            {Icon.video} Drop in{inSession.length ? ` · ${inSession.length} inside` : ""}
          </button>
        ) : (
          <button className="l-btn start" onClick={() => onStart(herd)}>
            {Icon.live} Start hanging out
          </button>
        )}
        <button className="l-btn ghost" onClick={() => onCopy(herd)} title="Copy invite link">
          {Icon.link} {copied ? "Copied ✓" : "Invite"}
        </button>
      </div>
    </div>
  );
}

export default function Lobby({
  username,
  onLogout,
  herds = [],
  rosters = {},
  onCreateHerd,
  onStartSession,
  onJoinSession,
  onQuickHangout,
  inviteUrl,
  roomError,
  creating = false,
}) {
  const [copiedKey, setCopiedKey] = useState(null);

  const copy = (herd) => {
    const url = inviteUrl(herd);
    navigator.clipboard?.writeText(url).then(
      () => { setCopiedKey(herd.key); setTimeout(() => setCopiedKey((k) => (k === herd.key ? null : k)), 1800); },
      () => {}
    );
  };

  return (
    <>
      <style>{css}</style>
      <div className="l">
        <div className="l-top">
          <div className="l-logo">
            <div className="l-logo-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="white">
                <circle cx="8" cy="9" r="3.1" /><circle cx="16" cy="9" r="3.1" /><circle cx="12" cy="15.6" r="3.5" />
              </svg>
            </div>
            <span>Herd</span>
          </div>
          <div className="l-user">
            <span>{username}</span>
            {onLogout && <div className="l-logout" onClick={onLogout} title="Sign out">{Icon.logout}</div>}
          </div>
        </div>

        <div className="l-body">
          {herds.length === 0 ? (
            <div className="l-empty">
              <div className="l-empty-icon">
                <svg width="30" height="30" viewBox="0 0 24 24" fill="white">
                  <circle cx="8" cy="9" r="3.1" /><circle cx="16" cy="9" r="3.1" /><circle cx="12" cy="15.6" r="3.5" />
                </svg>
              </div>
              <h2>Start your first herd</h2>
              <p>A herd is your small circle. You'll see who's around, and anyone can start hanging out on video — no scheduling, no pressure.</p>
              <button className="l-btn start" style={{ maxWidth: 240 }} onClick={onCreateHerd} disabled={creating}>
                {Icon.plus} Create a herd
              </button>
              <div className="l-quiet">
                Just want a one-off call?
                <button onClick={onQuickHangout} disabled={creating}> Start a quick hangout</button>
              </div>
            </div>
          ) : (
            <>
              <div className="l-h">Your herds</div>
              {herds.map((herd) => (
                <HerdCard
                  key={herd.key}
                  herd={herd}
                  roster={rosters[herd.key] || {}}
                  me={username}
                  onStart={onStartSession}
                  onJoin={onJoinSession}
                  onCopy={copy}
                  copied={copiedKey === herd.key}
                />
              ))}
              <button className="l-new" onClick={onCreateHerd} disabled={creating}>
                {Icon.plus} New herd
              </button>
              {roomError && <div className="l-err">{roomError}</div>}
            </>
          )}
        </div>
      </div>
    </>
  );
}
