// Herd's front door. Guest-first by design: the default path is "type your
// name, you're in" — no account, no password, no friction. Signing in or
// creating an account is an opt-in upgrade tucked behind a link, not a wall.
// Mobile-first (this is where the users are): big tap targets, 16px inputs to
// stop iOS auto-zoom, no mouse-dependent flourishes.
import React, { useState } from "react";
import { login, signup, guest } from "../auth";

const css = `
  .a, .a * { box-sizing: border-box; margin: 0; padding: 0; }
  .a {
    font-family: var(--sans);
    background: radial-gradient(1100px 620px at 50% -12%, rgba(231,185,128,0.10), transparent 62%), var(--bg);
    color: var(--t1);
    width: 100%; min-height: 100dvh;
    display: flex; align-items: center; justify-content: center;
    padding: 24px; position: relative; overflow: hidden;
  }

  /* Soft warm light pooling behind the card — lamplight, not neon. */
  .a-orb { position: absolute; border-radius: 50%; filter: blur(100px); opacity: 0.32; pointer-events: none; }
  .a-orb.o1 { width: 460px; height: 460px; background: radial-gradient(circle, #E7B980 0%, transparent 70%); top: -150px; left: -110px; }
  .a-orb.o2 { width: 420px; height: 420px; background: radial-gradient(circle, #D79355 0%, transparent 70%); bottom: -130px; right: -90px; }
  @media (prefers-reduced-motion: no-preference) {
    @keyframes drift1 { 0%,100% { transform: translate(0,0); } 50% { transform: translate(60px, 40px); } }
    @keyframes drift2 { 0%,100% { transform: translate(0,0); } 50% { transform: translate(-50px, -30px); } }
    .a-orb.o1 { animation: drift1 16s ease-in-out infinite; }
    .a-orb.o2 { animation: drift2 20s ease-in-out infinite; }
    @keyframes cardIn { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
    .a-card { animation: cardIn 0.5s cubic-bezier(0.22, 1, 0.36, 1); }
  }

  .a-card {
    width: 100%; max-width: 384px;
    background: rgba(31, 24, 19, 0.74);
    backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px);
    border: 1px solid var(--bdr2); border-radius: 22px;
    padding: 34px 28px; position: relative;
    box-shadow: var(--sh-card), inset 0 1px 0 rgba(255,238,224,0.06);
  }

  .a-logo { display: flex; align-items: center; gap: 11px; margin-bottom: 16px; }
  .a-logo-icon {
    width: 42px; height: 42px; border-radius: 13px; flex-shrink: 0;
    background: linear-gradient(135deg, var(--gold), var(--gold2));
    display: flex; align-items: center; justify-content: center;
    box-shadow: var(--sh-gold);
  }
  .a-logo-icon svg { fill: var(--gold-ink); }
  .a-title {
    font-family: var(--serif);
    font-size: 30px; font-weight: 600; letter-spacing: -0.3px;
    background: linear-gradient(100deg, #FFF6EA 10%, #F3D9B4 60%, #E7B980 95%);
    -webkit-background-clip: text; background-clip: text;
    -webkit-text-fill-color: transparent; color: transparent;
  }
  .a-sub { font-size: 14.5px; color: var(--t2); margin-bottom: 24px; line-height: 1.6; }

  .a-form { display: flex; flex-direction: column; gap: 12px; }
  .a-label { font-size: 10px; font-weight: 600; letter-spacing: 0.07em; text-transform: uppercase; color: var(--t3); margin-bottom: -6px; }
  .a-input {
    width: 100%; background: var(--surf2); border: 1px solid var(--bdr2); border-radius: 11px;
    padding: 13px 15px; font-family: inherit; font-size: 16px; font-weight: 500;
    color: var(--t1); outline: none; transition: border-color 0.15s, box-shadow 0.15s;
    -webkit-appearance: none;
  }
  .a-input::placeholder { color: var(--t3); }
  .a-input:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(231,185,128,0.14); }
  .a-btn {
    margin-top: 6px; padding: 14px; border-radius: 12px; border: none;
    background: linear-gradient(135deg, var(--gold), var(--gold2));
    font-family: inherit; font-size: 15px; font-weight: 700; color: var(--gold-ink);
    letter-spacing: 0.2px;
    cursor: pointer; transition: opacity 0.15s, transform 0.12s, box-shadow 0.2s;
    box-shadow: var(--sh-gold);
  }
  .a-btn:active:not(:disabled) { transform: scale(0.98); }
  .a-btn:disabled { opacity: 0.4; cursor: default; }
  .a-err { font-size: 12.5px; color: var(--red); line-height: 1.4; }
  .a-switch { margin-top: 18px; font-size: 13px; color: var(--t2); text-align: center; }
  .a-switch button {
    background: none; border: none; font-family: inherit; font-size: 13px;
    font-weight: 600; color: var(--accent); cursor: pointer; padding: 0 0 0 5px;
  }
  .a-divider { display: flex; align-items: center; gap: 10px; margin: 20px 0 4px; color: var(--t3); font-size: 11px; }
  .a-divider::before, .a-divider::after { content: ""; flex: 1; height: 1px; background: var(--bdr2); }
`;

export default function AuthPage({ onAuth, hasInvite = false }) {
  // "guest" is the default door; "login"/"signup" are the opt-in account flow.
  const [mode, setMode] = useState("guest");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const isGuest = mode === "guest";
  const isSignup = mode === "signup";

  const handleGuest = async (e) => {
    e.preventDefault();
    setError(""); setBusy(true);
    try {
      onAuth(await guest(name.trim()));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleAccount = async (e) => {
    e.preventDefault();
    setError(""); setBusy(true);
    try {
      const session = isSignup
        ? await signup(username.trim(), password)
        : await login(username.trim(), password);
      onAuth(session);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <style>{css}</style>
      <div className="a">
        <div className="a-orb o1" />
        <div className="a-orb o2" />

        <div className="a-card">
          <div className="a-logo">
            <div className="a-logo-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="white">
                <circle cx="8" cy="9" r="3.1" />
                <circle cx="16" cy="9" r="3.1" />
                <circle cx="12" cy="15.6" r="3.5" />
              </svg>
            </div>
            <span className="a-title">Herd</span>
          </div>

          {isGuest ? (
            <>
              <p className="a-sub">
                {hasInvite
                  ? "Your friends are waiting. What should we call you?"
                  : "Hang out on camera with your people. Just pick a name — no account needed."}
              </p>
              <form className="a-form" onSubmit={handleGuest}>
                <span className="a-label">Your name</span>
                <input
                  className="a-input"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Sam"
                  autoComplete="nickname"
                  autoCapitalize="words"
                  maxLength={24}
                  // eslint-disable-next-line jsx-a11y/no-autofocus
                  autoFocus
                />
                {error && <p className="a-err">{error}</p>}
                <button className="a-btn" type="submit" disabled={busy || !name.trim()}>
                  {busy ? "…" : hasInvite ? "Join the hangout" : "Continue"}
                </button>
              </form>
              <div className="a-divider">or</div>
              <div className="a-switch">
                Have an account?
                <button type="button" onClick={() => { setMode("login"); setError(""); }}>
                  Sign in
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="a-sub">
                {isSignup ? "Create an account to keep your herds and name across devices." : "Welcome back."}
              </p>
              <form className="a-form" onSubmit={handleAccount}>
                <span className="a-label">Username</span>
                <input
                  className="a-input"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="your-name"
                  autoComplete="username"
                  autoCorrect="off"
                  autoCapitalize="off"
                />
                <span className="a-label">Password</span>
                <input
                  className="a-input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={isSignup ? "at least 8 characters" : "password"}
                  autoComplete={isSignup ? "new-password" : "current-password"}
                />
                {error && <p className="a-err">{error}</p>}
                <button className="a-btn" type="submit" disabled={busy || !username.trim() || !password}>
                  {busy ? "…" : isSignup ? "Create account" : "Sign in"}
                </button>
              </form>
              <div className="a-switch">
                {isSignup ? "Already have an account?" : "New here?"}
                <button type="button" onClick={() => { setMode(isSignup ? "login" : "signup"); setError(""); }}>
                  {isSignup ? "Sign in" : "Create account"}
                </button>
              </div>
              <div className="a-switch">
                <button type="button" onClick={() => { setMode("guest"); setError(""); }}>
                  ← Continue as a guest instead
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
