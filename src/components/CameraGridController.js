import React, { useRef, useState, useEffect, useCallback } from "react";
import { io } from "socket.io-client";
import CameraGridUI from "./CameraGridUI";
import Lobby from "./Lobby";
import Broadcaster from "../lib/broadcaster";
import { SERVER_URL, createRoom } from "../auth";
import { getHerds, addHerd, newHerdKey, herdInviteUrl } from "../herds";

// Drover (ABR broadcast server) base URL, e.g. http://localhost:8000.
// Go Live is hidden entirely when unset. ws(s):// for ingest and http(s)://
// for the watch page are both derived from this one value.
const DROVER_URL = (process.env.REACT_APP_DROVER_URL || "").replace(/\/$/, "");
const DROVER_WS = DROVER_URL.replace(/^http/, "ws");

// Stream keys must satisfy drover's STREAM_KEY_RE ([a-zA-Z0-9_-]{1,64}) —
// derived from the room name so every room maps to a stable broadcast URL.
const streamKeyForRoom = (room) => room.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 64);

// A direct peer-to-peer path only works when at least one side is reachable.
// Between two devices on the same LAN that's trivial; between a home laptop
// and a phone on mobile data — both behind NAT/CGNAT — it usually is NOT, and
// STUN alone can't fix it. A TURN relay carries the media when direct fails,
// so without one, calls to remote peers silently have no audio/video path.
//
// Precedence: env-configured TURN (your own coturn — best) → otherwise a free
// public TURN fallback so remote calls work out of the box. Public TURN is
// rate-limited and not for production traffic; set REACT_APP_TURN_URL to your
// own relay for anything real.
const PUBLIC_STUN = [
  "stun:stun.l.google.com:19302",
  "stun:stun1.l.google.com:19302",
  "stun:global.stun.twilio.com:3478",
];

// Open Relay (Metered) free public TURN — verify/replace for production.
const PUBLIC_TURN = {
  urls: [
    "turn:openrelay.metered.ca:80",
    "turn:openrelay.metered.ca:443",
    "turn:openrelay.metered.ca:443?transport=tcp",
  ],
  username: "openrelayproject",
  credential: "openrelayproject",
};

function buildIceServers() {
  const servers = [{ urls: PUBLIC_STUN }];
  const turnUrls = (process.env.REACT_APP_TURN_URL || "")
    .split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  if (turnUrls.length > 0) {
    servers.push({
      urls: turnUrls,
      username: process.env.REACT_APP_TURN_USERNAME || "",
      credential: process.env.REACT_APP_TURN_CREDENTIAL || "",
    });
  } else {
    servers.push(PUBLIC_TURN);
  }
  return servers;
}

const ICE_CONFIG = { iceServers: buildIceServers() };

const VIDEO_CONSTRAINTS = {
  width: { ideal: 1920 },
  height: { ideal: 1080 },
  frameRate: { ideal: 30, max: 60 },
};

const AUDIO_CONSTRAINTS = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  sampleRate: 48000,
  channelCount: 2,
};

const VIDEO_MAX_BITRATE = 4_000_000; // ~4 Mbps target, enough for crisp 1080p30

// Preferred codec order: VP9/AV1 give better quality per bit than VP8/H.264,
// at the cost of more CPU (no hardware encode on most devices).
const CODEC_PRIORITY = ["video/VP9", "video/AV1", "video/H264", "video/VP8"];

function sortCodecsByPriority(codecs) {
  return [...codecs].sort((a, b) => {
    const rank = (codec) => {
      const i = CODEC_PRIORITY.indexOf(codec.mimeType);
      return i === -1 ? CODEC_PRIORITY.length : i;
    };
    return rank(a) - rank(b);
  });
}

async function configureVideoSender(sender) {
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].maxBitrate = VIDEO_MAX_BITRATE;
    // Prioritize sharpness over frame rate when bandwidth gets tight.
    params.degradationPreference = "maintain-resolution";
    await sender.setParameters(params);
  } catch (err) {
    console.warn("Could not set video encoding parameters:", err);
  }
}

function preferVideoCodecs(transceiver) {
  if (!transceiver || typeof transceiver.setCodecPreferences !== "function") return;
  const caps = RTCRtpSender.getCapabilities("video");
  if (!caps) return;
  try {
    transceiver.setCodecPreferences(sortCodecsByPriority(caps.codecs));
  } catch (err) {
    console.warn("Could not set codec preferences:", err);
  }
}

export default function CameraGridController({ user, onLogout }) {
  const socketRef = useRef(null);
  const peersRef = useRef({});
  const remoteStreamsRef = useRef({}); // peerId -> MediaStream assembled from incoming tracks
  const sendersRef = useRef({}); // peerId -> { video: RTCRtpSender, audio: RTCRtpSender }
  const localStreamRef = useRef(null);
  const broadcasterRef = useRef(null);

  const [remoteStreams, setRemoteStreams] = useState([]); // [{id, stream}]
  const [usernames, setUsernames] = useState({}); // socketId -> username
  const [userId, setUserId] = useState(null);
  // Prefill the room code from a shared invite link (?room=<code>).
  const [room, setRoom] = useState(
    () => new URLSearchParams(window.location.search).get("room")?.trim() || ""
  );
  // Ambient presence: the herds you belong to, and the latest "who's around"
  // roster for each (keyed by herd). Rosters stream in over Socket.IO.
  const [herds, setHerds] = useState(getHerds);
  const [rosters, setRosters] = useState({}); // herdKey -> { around, live, code, inSession }
  const activeHerdRef = useRef(null); // herd of the session we're currently in, for presence
  const [roomError, setRoomError] = useState("");
  const [creating, setCreating] = useState(false);
  const [joined, setJoined] = useState(false);
  const [cameraStarted, setCameraStarted] = useState(false);
  // Camera/mic are OFF by default — you join as presence first and turn them on
  // when you want. These flip true when startCamera succeeds.
  const [camOn, setCamOn] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [liveState, setLiveState] = useState("idle"); // idle | connecting | live | error
  const [sharing, setSharing] = useState(false);
  const [messages, setMessages] = useState([]); // [{from, username, text, ts}]
  // localStream mirrors localStreamRef for rendering; cameraPreview is a
  // separate MediaStream wrapping the (still-live) camera track while screen
  // sharing, so the UI can show a FaceTime-style self view alongside the
  // shared screen.
  const [localStream, setLocalStream] = useState(null);
  const [cameraPreview, setCameraPreview] = useState(null);
  const [presenterId, setPresenterId] = useState(null); // remote peer currently screen sharing
  const screenTrackRef = useRef(null);
  const cameraTrackRef = useRef(null);

  // --- WebRTC Logic ---

  // Remember a peer's audio/video senders and attach whatever local tracks we
  // currently have. Senders exist even when our camera is off (the transceivers
  // are sendrecv with a null track), so turning the camera on later is just a
  // replaceTrack — no renegotiation, exactly like the screen-share swap.
  const registerSenders = useCallback((peerId, videoTx, audioTx) => {
    sendersRef.current[peerId] = { video: videoTx?.sender || null, audio: audioTx?.sender || null };
    const stream = localStreamRef.current;
    if (videoTx) {
      preferVideoCodecs(videoTx);
      const vTrack = stream?.getVideoTracks()[0];
      if (vTrack) {
        videoTx.sender.replaceTrack(vTrack).catch((e) => console.warn("replaceTrack(video) failed:", e));
        configureVideoSender(videoTx.sender);
      }
    }
    if (audioTx) {
      const aTrack = stream?.getAudioTracks()[0];
      if (aTrack) audioTx.sender.replaceTrack(aTrack).catch((e) => console.warn("replaceTrack(audio) failed:", e));
    }
  }, []);

  const createPeerConnection = useCallback(async (peerId, isInitiator) => {
    if (peersRef.current[peerId]) return peersRef.current[peerId];

    const pc = new RTCPeerConnection(ICE_CONFIG);
    peersRef.current[peerId] = pc;

    pc.onicecandidate = (e) => {
      if (e.candidate && socketRef.current) {
        socketRef.current.emit("candidate", { to: peerId, candidate: e.candidate });
      }
    };

    // Assemble incoming tracks into one MediaStream per peer. We deliberately
    // don't use e.streams[0] — it's empty on the replaceTrack path — so a peer
    // who turns their camera on mid-call shows up the same as one who had it on
    // from the start.
    pc.ontrack = (e) => {
      let rs = remoteStreamsRef.current[peerId];
      if (!rs) {
        rs = new MediaStream();
        remoteStreamsRef.current[peerId] = rs;
      }
      if (!rs.getTracks().includes(e.track)) rs.addTrack(e.track);
      setRemoteStreams((prev) =>
        prev.find((p) => p.id === peerId) ? [...prev] : [...prev, { id: peerId, stream: rs }]
      );
    };

    // The initiator declares the media shape (one sendrecv audio + video); the
    // answerer adopts it from the remote offer (handleReceiveOffer) so we never
    // get duplicate m-lines.
    if (isInitiator) {
      const videoTx = pc.addTransceiver("video", { direction: "sendrecv" });
      const audioTx = pc.addTransceiver("audio", { direction: "sendrecv" });
      registerSenders(peerId, videoTx, audioTx);
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socketRef.current.emit("offer", { to: peerId, sdp: offer });
      } catch (err) {
        console.error("Error creating offer:", err);
      }
    }

    return pc;
  }, [registerSenders]);

  // Payload is [{ id, username }] now that the signaling server authenticates
  // sockets and knows display names.
  const handleUsers = useCallback(async (users) => {
    setUsernames((prev) => {
      const next = { ...prev };
      users.forEach(({ id, username }) => { next[id] = username; });
      return next;
    });
    for (const { id } of users) {
      await createPeerConnection(id, true);
    }
  }, [createPeerConnection]);

  const handleReceiveOffer = useCallback(async ({ from, sdp }) => {
    await createPeerConnection(from, false);
    const pc = peersRef.current[from];
    if (!pc) return;
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    // setRemoteDescription created the transceivers from the offer. Find them
    // by kind, stash the senders, and attach our local tracks before answering.
    const txs = pc.getTransceivers();
    const videoTx = txs.find((t) => (t.receiver?.track?.kind || t.sender?.track?.kind) === "video");
    const audioTx = txs.find((t) => (t.receiver?.track?.kind || t.sender?.track?.kind) === "audio");
    registerSenders(from, videoTx, audioTx);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socketRef.current.emit("answer", { to: from, sdp: answer });
  }, [createPeerConnection, registerSenders]);

  const handleReceiveAnswer = useCallback(async ({ from, sdp }) => {
    const pc = peersRef.current[from];
    if (!pc) return;
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  }, []);

  const handleNewCandidate = useCallback(async ({ from, candidate }) => {
    const pc = peersRef.current[from];
    if (!pc) return;
    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (err) {
      console.warn("addIceCandidate error:", err);
    }
  }, []);

  // --- Socket Connection ---

  useEffect(() => {
    socketRef.current = io(SERVER_URL, {
      transports: ["websocket", "polling"],
      auth: { token: user.token },
    });

    socketRef.current.on("connect", () => {
      setUserId(socketRef.current.id);
      console.log("socket connected:", socketRef.current.id);
    });

    // Server rejects the handshake when the JWT is missing/expired — send the
    // user back through login rather than leaving them in a dead UI.
    socketRef.current.on("connect_error", (err) => {
      if (err && err.message === "unauthorized") {
        console.warn("socket auth failed — session expired, logging out");
        onLogout();
      }
    });

    socketRef.current.on("users", handleUsers);
    socketRef.current.on("offer", handleReceiveOffer);
    socketRef.current.on("answer", handleReceiveAnswer);
    socketRef.current.on("candidate", handleNewCandidate);

    // Ambient presence roster for one of our herds — who's around, and whether
    // a live session is going (with its join code).
    socketRef.current.on("presence:roster", (r) => {
      if (r && r.herd) setRosters((prev) => ({ ...prev, [r.herd]: r }));
    });

    // The new joiner initiates the WebRTC handshake (see users/offer flow),
    // so this event only carries their display name for the UI.
    socketRef.current.on("user-joined", ({ id, username }) => {
      setUsernames((prev) => ({ ...prev, [id]: username }));
      // Late joiners missed the original presenting event — re-announce.
      if (screenTrackRef.current) socketRef.current.emit("presenting", true);
    });

    // A peer started/stopped screen sharing — their share takes the stage.
    socketRef.current.on("presenting", ({ from, presenting }) => {
      setPresenterId((prev) => (presenting ? from : prev === from ? null : prev));
    });

    // Sender identity is attached server-side from the authed socket; the
    // sender receives their own message through this same event (no echo).
    socketRef.current.on("chat", (msg) => {
      setMessages((prev) => [...prev.slice(-199), msg]);
    });

    // Server refused the join (bad/expired code) — surface it, stay out.
    socketRef.current.on("join-error", (msg) => {
      setRoomError(msg || "Could not join that room.");
      setJoined(false);
    });

    socketRef.current.on("user-disconnected", (id) => {
      console.log("user-disconnected", id);
      const pc = peersRef.current[id];
      if (pc) pc.close();
      delete peersRef.current[id];
      delete remoteStreamsRef.current[id];
      delete sendersRef.current[id];
      setRemoteStreams((prev) => prev.filter((p) => p.id !== id));
      setPresenterId((prev) => (prev === id ? null : prev));
      setUsernames((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    });

    return () => {
      if (socketRef.current) {
        socketRef.current.disconnect();
      }
      Object.values(peersRef.current).forEach((pc) => pc && pc.close());
      peersRef.current = {};
      remoteStreamsRef.current = {};
      sendersRef.current = {};
    };
  }, [handleUsers, handleReceiveOffer, handleReceiveAnswer, handleNewCandidate, user.token, onLogout]);

  // --- Local Media Controls ---

  const startCamera = async () => {
    if (localStreamRef.current) return; // already live
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: VIDEO_CONSTRAINTS,
        audio: AUDIO_CONSTRAINTS,
      });
      // Nudges the encoder to prioritize per-frame sharpness over motion smoothness.
      stream.getVideoTracks().forEach((t) => (t.contentHint = "detail"));
      localStreamRef.current = stream;
      setLocalStream(stream);
      setCameraStarted(true);
      setCamOn(true);
      setMicOn(true);

      // Push our new tracks into every peer we're already connected to. The
      // senders already exist (sendrecv transceivers created at join), so this
      // starts sending without renegotiation — others see us appear instantly.
      const vTrack = stream.getVideoTracks()[0] || null;
      const aTrack = stream.getAudioTracks()[0] || null;
      await Promise.all(
        Object.values(sendersRef.current).map(async (s) => {
          try {
            if (s.video && vTrack) { await s.video.replaceTrack(vTrack); configureVideoSender(s.video); }
            if (s.audio && aTrack) await s.audio.replaceTrack(aTrack);
          } catch (err) {
            console.warn("replaceTrack on camera start failed:", err);
          }
        })
      );
    } catch (err) {
      console.error("getUserMedia error:", err.name, err.message);
      alert(`Camera error: ${err.message}`);
    }
  };

  // With no media yet, tapping cam or mic is the gesture that turns the camera
  // on (gets both tracks). Afterwards each toggle just flips track.enabled.
  const toggleCam = () => {
    if (!localStreamRef.current) { startCamera(); return; }
    const enabled = !camOn;
    localStreamRef.current.getVideoTracks().forEach((t) => (t.enabled = enabled));
    setCamOn(enabled);
  };

  const toggleMic = () => {
    if (!localStreamRef.current) { startCamera(); return; }
    const enabled = !micOn;
    localStreamRef.current.getAudioTracks().forEach((t) => (t.enabled = enabled));
    setMicOn(enabled);
  };

  // --- Screen share ---
  // Swaps the video track in-place: replaceTrack() on every peer's sender (no
  // renegotiation needed), and removeTrack/addTrack on the local MediaStream so
  // the PiP element and the broadcast composite both follow automatically.

  const replaceOutgoingVideoTrack = async (nextTrack) => {
    await Promise.all(
      Object.values(sendersRef.current).map(async (s) => {
        if (s.video) {
          try { await s.video.replaceTrack(nextTrack); } catch (err) { console.warn("replaceTrack failed:", err); }
        }
      })
    );
  };

  const stopScreenShare = useCallback(async () => {
    const screenTrack = screenTrackRef.current;
    const camTrack = cameraTrackRef.current;
    if (!screenTrack) return;
    screenTrack.onended = null;
    screenTrack.stop();
    const stream = localStreamRef.current;
    if (stream) {
      stream.removeTrack(screenTrack);
      if (camTrack) stream.addTrack(camTrack);
    }
    // Swap the outgoing video back to the camera track (or null if the camera
    // is off), via the same stored senders used everywhere else.
    await replaceOutgoingVideoTrack(camTrack || null);
    screenTrackRef.current = null;
    cameraTrackRef.current = null;
    setCameraPreview(null);
    setSharing(false);
    socketRef.current?.emit("presenting", false);
  }, []);

  const toggleScreenShare = async () => {
    if (sharing) return stopScreenShare();
    if (!localStreamRef.current) {
      alert("Start your camera first.");
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        audio: false,
      });
      const screenTrack = display.getVideoTracks()[0];
      screenTrack.contentHint = "text"; // favor legibility of shared content
      const stream = localStreamRef.current;
      const camTrack = stream.getVideoTracks()[0] || null;
      cameraTrackRef.current = camTrack;
      screenTrackRef.current = screenTrack;
      if (camTrack) stream.removeTrack(camTrack);
      stream.addTrack(screenTrack);
      await replaceOutgoingVideoTrack(screenTrack);
      // The browser's own "Stop sharing" bar ends the track out from under us.
      screenTrack.onended = () => stopScreenShare();
      // Camera keeps running while sharing — surface it separately so the UI
      // can show a FaceTime-style self view next to the shared screen.
      setCameraPreview(camTrack ? new MediaStream([camTrack]) : null);
      setSharing(true);
      socketRef.current?.emit("presenting", true);
    } catch (err) {
      // NotAllowedError = user dismissed the picker; not an error worth surfacing.
      if (err.name !== "NotAllowedError") console.error("getDisplayMedia error:", err);
    }
  };

  const sendChat = (text) => {
    if (socketRef.current && joined) socketRef.current.emit("chat", text);
  };

  // Reflect the current room in the URL so the tab's link is always a valid
  // invite others can open.
  const syncRoomToUrl = (code) => {
    const url = code ? `${window.location.origin}/?room=${code}` : window.location.origin + "/";
    window.history.replaceState(null, "", url);
  };

  const newRoom = async () => {
    setRoomError("");
    setCreating(true);
    try {
      const { code } = await createRoom(user.token);
      setRoom(code);
      syncRoomToUrl(code);
      return code;
    } catch (err) {
      setRoomError(err.message);
      return null;
    } finally {
      setCreating(false);
    }
  };

  // Join a room. Camera is NOT required — you drop in as presence and can turn
  // your camera on whenever. Accepts an explicit code so callers (start-hangout,
  // one-tap link) don't race React's async setRoom.
  const joinRoom = (codeArg, herdArg) => {
    setRoomError("");
    const code = (typeof codeArg === "string" ? codeArg : room).trim();
    if (!code) {
      setRoomError("No room yet — start a hangout or open an invite link.");
      return;
    }
    if (!socketRef.current) return;
    activeHerdRef.current = herdArg || null;
    setRoom(code);
    syncRoomToUrl(code);
    // Tagging the join with a herd lights up that herd's ambient presence.
    socketRef.current.emit("join-room", herdArg ? { code, herd: herdArg } : code);
    setMessages([]);
    setJoined(true);
  };

  // One tap: mint a fresh room and drop straight in (no herd — ephemeral).
  const startHangout = async () => {
    const code = await newRoom();
    if (code) joinRoom(code);
  };

  // Create a persistent herd (remembered locally; share its invite link).
  const createHerd = () => {
    const herd = { key: newHerdKey(), name: `${user.username}'s herd` };
    setHerds(addHerd(herd));
    return herd;
  };

  // Start a live session for a herd: mint a room code and drop in tagged with
  // the herd, so everyone around sees it light up and can join.
  const startHerdSession = async (herd) => {
    const code = await newRoom();
    if (code) joinRoom(code, herd.key);
  };

  // Drop into a herd's already-live session.
  const joinHerdSession = (herd) => {
    const r = rosters[herd.key];
    if (r?.live && r.code) joinRoom(r.code, herd.key);
  };

  // One-tap invite links: as soon as the socket is connected, if the URL
  // carried ?room=<code>, join it automatically — the link is the onboarding.
  const autoJoinedRef = useRef(false);
  useEffect(() => {
    if (!userId || joined || autoJoinedRef.current) return;
    const urlRoom = new URLSearchParams(window.location.search).get("room")?.trim();
    if (urlRoom) {
      autoJoinedRef.current = true;
      joinRoom(urlRoom);
    }
    // Keyed off connection state; joinRoom is a stable plain closure.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, joined]);

  // A herd invite link (?herd=<key>&h=<name>) adds you to that herd on open.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const key = p.get("herd")?.trim();
    if (key) {
      const name = p.get("h")?.trim() || "Shared herd";
      setHerds(addHerd({ key, name }));
    }
  }, []);

  // Keep the server's presence roster in sync with our herd list — re-sent on
  // (re)connect and whenever the list changes. This is what makes us "around".
  useEffect(() => {
    if (!userId || !socketRef.current) return;
    socketRef.current.emit("presence:join", { herds: herds.map((h) => h.key) });
  }, [herds, userId]);

  // --- Go Live (director mode) ---
  // This client composites the whole call and pushes one stream to drover,
  // which fans it out as an ABR HLS ladder to any number of viewers.

  const broadcastStreams = useCallback(
    () => [{ id: "local", stream: localStreamRef.current }, ...remoteStreams],
    [remoteStreams]
  );

  const goLive = () => {
    if (!joined || !DROVER_URL || broadcasterRef.current) return;
    const key = streamKeyForRoom(room.trim());
    const b = new Broadcaster(`${DROVER_WS}/ingest/${key}`, (state) => {
      setLiveState(state);
      if (state === "idle" || state === "error") broadcasterRef.current = null;
    });
    broadcasterRef.current = b;
    b.start(broadcastStreams());
  };

  const endLive = useCallback(() => {
    if (broadcasterRef.current) broadcasterRef.current.stop();
  }, []);

  // Keep the composite in sync as peers join/leave mid-broadcast.
  useEffect(() => {
    if (broadcasterRef.current) broadcasterRef.current.setStreams(broadcastStreams());
  }, [broadcastStreams]);

  // End the broadcast if the component unmounts (e.g. logout).
  useEffect(() => endLive, [endLive]);

  const leaveRoom = () => {
    if (!joined) return;
    endLive();
    if (sharing) stopScreenShare();
    Object.values(peersRef.current).forEach((pc) => pc && pc.close());
    peersRef.current = {};
    remoteStreamsRef.current = {};
    sendersRef.current = {};
    setRemoteStreams([]);
    setMessages([]);
    setPresenterId(null);
    activeHerdRef.current = null;
    socketRef.current.emit("leave-room");
    setJoined(false);
  };

  const watchUrl = joined && DROVER_URL ? `${DROVER_URL}/watch.html?key=${streamKeyForRoom(room.trim())}` : null;

  // Not in a call → the ambient lobby ("who's around"). This is the home
  // surface now, not a meeting screen you have to be invited into.
  if (!joined) {
    return (
      <Lobby
        username={user.username}
        onLogout={onLogout}
        herds={herds}
        rosters={rosters}
        onCreateHerd={createHerd}
        onStartSession={startHerdSession}
        onJoinSession={joinHerdSession}
        onQuickHangout={startHangout}
        inviteUrl={herdInviteUrl}
        roomError={roomError}
        creating={creating}
      />
    );
  }

  return (
    <CameraGridUI
      localStream={localStream}
      cameraPreview={cameraPreview}
      remoteStreams={remoteStreams}
      usernames={usernames}
      userId={userId}
      username={user.username}
      onLogout={onLogout}
      room={room}
      setRoom={setRoom}
      roomError={roomError}
      creating={creating}
      newRoom={newRoom}
      startHangout={startHangout}
      shareUrl={room ? `${window.location.origin}/?room=${room}` : null}
      joined={joined}
      cameraStarted={cameraStarted}
      startCamera={startCamera}
      joinRoom={joinRoom}
      leaveRoom={leaveRoom}
      camOn={camOn}
      micOn={micOn}
      toggleCam={toggleCam}
      toggleMic={toggleMic}
      presenterId={presenterId}
      canGoLive={Boolean(DROVER_URL)}
      liveState={liveState}
      goLive={goLive}
      endLive={endLive}
      watchUrl={watchUrl}
      sharing={sharing}
      toggleScreenShare={toggleScreenShare}
      messages={messages}
      sendChat={sendChat}
    />
  );
}