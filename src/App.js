import React, { useState } from "react";
import CameraGrid from "./components/CameraGridController";
import AuthPage from "./components/AuthPage";
import { getSession, saveSession, clearSession } from "./auth";

function App() {
  const [session, setSession] = useState(getSession);

  const handleLogout = () => {
    clearSession();
    setSession(null);
  };

  if (!session) {
    // A shared invite link (?room=…) changes the entry copy from "start a
    // hangout" to "join your friends" — the link is the whole onboarding.
    const hasInvite = Boolean(new URLSearchParams(window.location.search).get("room"));
    return (
      <AuthPage
        hasInvite={hasInvite}
        onAuth={(s) => {
          saveSession(s);
          setSession(s);
        }}
      />
    );
  }

  return <CameraGrid user={session} onLogout={handleLogout} />;
}

export default App;
