"use client";

import { Mic, MicOff, Phone, Video, VideoOff, Volume2, VolumeX, Wifi, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { endBackendCall, startBackendCall } from "./lib/api";
import { startCallTone, stopCallTone } from "./lib/call-tones";
import { fallbackAvatar, resolveMediaUrl } from "./lib/media";
import {
  CallSignalPayload,
  connectRealtime,
  emitCallSignal,
  getSocket,
} from "./lib/socket";

type VoiceRecognitionEvent = {
  results: ArrayLike<{ 0: { transcript: string } }>;
};

export type VoiceRecognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: VoiceRecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type VoiceRecognitionConstructor = new () => VoiceRecognition;

declare global {
  interface Window {
    SpeechRecognition?: VoiceRecognitionConstructor;
    webkitSpeechRecognition?: VoiceRecognitionConstructor;
  }
}

export type CallTarget = {
  id: number;
  userId?: string;
  name: string;
  avatar: string;
  /** Start with the camera on. The callee learns of it from the invite's call_type. */
  video?: boolean;
};

export type CallRecord = {
  id: string;
  userName: string;
  avatar: string;
  direction: "incoming" | "outgoing";
  status: "completed" | "declined" | "missed";
  duration: number;
  createdAt: string;
};

/**
 * idle → calling → (ringing on the callee) → connecting → connected → ended.
 * "connecting" covers the window between Accept and the peer connection coming
 * up; the call must survive that window rather than being torn down in it.
 */
type Phase = "idle" | "calling" | "ringing" | "connecting" | "connected" | "ended";

/** Phases in which a call exists and must not be cleaned up. */
const LIVE_PHASES: Phase[] = ["calling", "ringing", "connecting", "connected"];

/**
 * Read the live phase. Touching the ref directly lets TypeScript narrow it from
 * an earlier check, which is wrong here — the phase moves across awaits and
 * inside setPhaseNow, so the narrowed type no longer reflects reality.
 */
function readPhase(ref: { current: Phase }): Phase {
  return ref.current;
}

/** Cross-tab notice, not a call signal: this account handled the call elsewhere. */
type TabNotice = { __chatx: "call-handled"; call_id: string };

const CHANNEL_NAME = "chatx-webrtc-signaling";
const HISTORY_KEY = "chatx-call-history";
const TURN_API_URL = process.env.NEXT_PUBLIC_TURN_API_URL ?? "";
const ICE_CACHE_MS = 10 * 60 * 1000;
const MAX_RECONNECT_ATTEMPTS = 3;
// How long "connecting" may last before we treat the negotiation as stuck.
// Without this the phase can hang forever — a peer that never reaches
// "connected" also never reports "failed" on some networks — and because
// "connecting" counts as a live call, every later call is answered "busy".
const CONNECT_TIMEOUT_MS = 20000;

// Used only when /api/v1/turn is unreachable. STUN-only calls fail on symmetric NAT
// and many mobile carriers, so this is a last resort rather than the normal path.
const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

let cachedIce: { servers: RTCIceServer[]; fetchedAt: number } | null = null;

async function loadIceServers(): Promise<RTCIceServer[]> {
  if (cachedIce && Date.now() - cachedIce.fetchedAt < ICE_CACHE_MS) return cachedIce.servers;
  try {
    const response = await fetch(`${TURN_API_URL}/api/v1/turn`, { cache: "no-store" });
    if (!response.ok) throw new Error(`TURN lookup failed with ${response.status}`);
    const payload = await response.json() as { iceServers?: RTCIceServer[] };
    const servers = payload.iceServers?.length ? payload.iceServers : FALLBACK_ICE_SERVERS;
    cachedIce = { servers, fetchedAt: Date.now() };
    return servers;
  } catch {
    return FALLBACK_ICE_SERVERS;
  }
}

function formatDuration(total: number) {
  const minutes = Math.floor(total / 60).toString().padStart(2, "0");
  const seconds = (total % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

export function readCallHistory(): CallRecord[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "[]") as CallRecord[];
  } catch {
    return [];
  }
}

export default function VoiceCallSystem({
  currentUser,
  currentUserId,
  request,
  onRequestHandled,
  onHistoryChange,
}: {
  currentUser: { name: string; avatar: string };
  currentUserId?: string | null;
  request: CallTarget | null;
  onRequestHandled: () => void;
  onHistoryChange: (history: CallRecord[]) => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [otherUser, setOtherUser] = useState<CallTarget | null>(null);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(true);
  // Whether this call is a video call at all, and whether our camera is sending.
  const [videoCall, setVideoCall] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  // The peer may answer a video call audio-only (no camera, permission denied),
  // so the stage falls back to their avatar rather than a black rectangle.
  const [remoteVideoOn, setRemoteVideoOn] = useState(false);
  const [quality, setQuality] = useState("Connecting");
  const [network, setNetwork] = useState("Establishing secure connection");
  const [message, setMessage] = useState("");
  const channelRef = useRef<BroadcastChannel | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  // Read inside callbacks that must not be rebuilt when the flag changes.
  const videoCallRef = useRef(false);
  const callIdRef = useRef("");
  const backendCallIdRef = useRef("");
  const remoteUserIdRef = useRef("");
  const pendingOfferRef = useRef<RTCSessionDescriptionInit | null>(null);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const endTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const startedAtRef = useRef("");
  const durationRef = useRef(0);
  const directionRef = useRef<CallRecord["direction"]>("outgoing");
  const phaseRef = useRef<Phase>("idle");
  const otherUserRef = useRef<CallTarget | null>(null);
  const currentUserIdRef = useRef(currentUserId ?? "");

  useEffect(() => { otherUserRef.current = otherUser; }, [otherUser]);
  useEffect(() => { currentUserIdRef.current = currentUserId ?? ""; }, [currentUserId]);

  /**
   * Move phase. The ref is written synchronously because signals arrive in
   * bursts: an effect-synced ref still reported the previous phase to the very
   * next signal in the same tick, which is how an offer landing right behind its
   * invite was reprocessed as a second incoming call.
   */
  const setPhaseNow = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const clearTimers = useCallback(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (timerRef.current) clearInterval(timerRef.current);
    if (reconnectTimerRef.current) clearInterval(reconnectTimerRef.current);
    timeoutRef.current = null;
    timerRef.current = null;
    reconnectTimerRef.current = null;
  }, []);

  const closeMedia = useCallback(() => {
    peerRef.current?.close();
    peerRef.current = null;
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    // Leaving a srcObject attached keeps the camera indicator lit after hang-up.
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
  }, []);

  /**
   * finishWithMessage queues a teardown ~2s later so the reason stays readable.
   * That timer used to be uncancellable, so a failed or missed call followed
   * quickly by a new one tore the new call down moments after Accept.
   */
  const cancelPendingReset = useCallback(() => {
    if (endTimerRef.current) clearTimeout(endTimerRef.current);
    endTimerRef.current = null;
  }, []);

  const saveHistory = useCallback((record: CallRecord) => {
    const history = readCallHistory();
    const next = [record, ...history.filter((item) => item.id !== record.id)].slice(0, 100);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(next));
    onHistoryChange(next);
  }, [onHistoryChange]);

  const addHistory = useCallback((
    status: CallRecord["status"],
    direction: CallRecord["direction"],
    callId: string,
    seconds?: number,
  ) => {
    const user = otherUserRef.current;
    if (!user) return;
    saveHistory({
      id: `${callId}-${direction}`,
      userName: user.name,
      avatar: user.avatar,
      direction,
      status,
      duration: seconds ?? durationRef.current,
      createdAt: startedAtRef.current || new Date().toISOString(),
    });
  }, [saveHistory]);

  const sendSignal = useCallback((partial: Omit<CallSignalPayload, "from_user_id" | "to_user_id"> & { to_user_id?: string }) => {
    const from = currentUserIdRef.current;
    const to = partial.to_user_id || remoteUserIdRef.current;
    if (!from || !to) return false;
    const payload: CallSignalPayload = {
      ...partial,
      from_user_id: from,
      to_user_id: to,
      from_name: currentUser.name,
      from_avatar: currentUser.avatar,
      call_type: videoCallRef.current ? "video" : "audio",
    };
    const sent = emitCallSignal(payload);
    channelRef.current?.postMessage(payload);
    return sent;
  }, [currentUser.avatar, currentUser.name]);

  const waitForSocket = useCallback(async (timeoutMs = 6000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (getSocket()?.connected && currentUserIdRef.current) return true;
      await new Promise((resolve) => window.setTimeout(resolve, 150));
    }
    return Boolean(getSocket()?.connected && currentUserIdRef.current);
  }, []);

  const resetCall = useCallback(() => {
    clearTimers();
    cancelPendingReset();
    closeMedia();
    stopCallTone();
    reconnectAttemptsRef.current = 0;
    if (backendCallIdRef.current) {
      void endBackendCall(backendCallIdRef.current).catch(() => undefined);
      backendCallIdRef.current = "";
    }
    setPhaseNow("idle");
    setDuration(0);
    durationRef.current = 0;
    setMuted(false);
    setSpeakerOn(true);
    videoCallRef.current = false;
    setVideoCall(false);
    setCameraOn(true);
    setRemoteVideoOn(false);
    setQuality("Connecting");
    setNetwork("Establishing secure connection");
    setOtherUser(null);
    setMessage("");
    pendingOfferRef.current = null;
    pendingCandidatesRef.current = [];
    callIdRef.current = "";
    remoteUserIdRef.current = "";
  }, [cancelPendingReset, clearTimers, closeMedia, setPhaseNow]);

  /**
   * Start of any new call: drop leftovers from the previous one. Stale buffered
   * ICE candidates and a queued teardown from an earlier attempt would otherwise
   * be applied to — or tear down — the new call.
   */
  const armCall = useCallback(() => {
    cancelPendingReset();
    clearTimers();
    pendingOfferRef.current = null;
    pendingCandidatesRef.current = [];
    reconnectAttemptsRef.current = 0;
    setMessage("");
  }, [cancelPendingReset, clearTimers]);

  const startCallTimer = useCallback(() => {
    clearTimers();
    setDuration(0);
    timerRef.current = setInterval(async () => {
      setDuration((value) => {
        durationRef.current = value + 1;
        return value + 1;
      });
      const peer = peerRef.current;
      if (!peer) return;
      let lost = 0;
      let received = 0;
      const stats = await peer.getStats();
      stats.forEach((report) => {
        if (report.type === "inbound-rtp" && report.kind === "audio") {
          lost += Number(report.packetsLost ?? 0);
          received += Number(report.packetsReceived ?? 0);
        }
      });
      const loss = received + lost > 0 ? lost / (received + lost) : 0;
      setQuality(loss > .08 ? "Poor" : loss > .025 ? "Good" : "Excellent");
    }, 1000);
  }, [clearTimers]);

  /**
   * ICE candidates are best-effort: duplicates and ones that no longer apply are
   * normal. Applying them in a bare loop meant a single rejected candidate threw
   * and aborted the whole accept, ending a call that was about to connect.
   */
  const applyCandidate = useCallback(async (peer: RTCPeerConnection, candidate: RTCIceCandidateInit) => {
    try {
      await peer.addIceCandidate(candidate);
    } catch {
      // Ignore: connectivity is still established from the candidates that stick.
    }
  }, []);

  const drainPendingCandidates = useCallback(async (peer: RTCPeerConnection) => {
    const queued = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];
    for (const candidate of queued) await applyCandidate(peer, candidate);
  }, [applyCandidate]);

  /**
   * Open the microphone, plus the camera for a video call. A camera that is
   * missing, busy or refused must not fail the whole call — we drop to
   * audio-only and let the other side keep seeing an avatar.
   */
  const openMedia = useCallback(async (withVideo: boolean) => {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("Calls require HTTPS or localhost.");
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    let stream: MediaStream;
    if (withVideo) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio,
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
        setMessage("Camera unavailable — continuing with audio only.");
        setCameraOn(false);
      }
    } else {
      stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });
    }
    localStreamRef.current = stream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
      void localVideoRef.current.play().catch(() => undefined);
    }
    return stream;
  }, []);

  const finishWithMessage = useCallback((text: string) => {
    setMessage(text);
    setPhaseNow("ended");
    clearTimers();
    cancelPendingReset();
    closeMedia();
    stopCallTone();
    endTimerRef.current = setTimeout(resetCall, 1800);
  }, [cancelPendingReset, clearTimers, closeMedia, resetCall, setPhaseNow]);

  const stopReconnect = useCallback(() => {
    if (reconnectTimerRef.current) clearInterval(reconnectTimerRef.current);
    reconnectTimerRef.current = null;
  }, []);

  // A dropped route (wifi → mobile, a tunnel, a brief outage) leaves the peer in
  // `disconnected`/`failed`. Retry an ICE restart a few times before giving up.
  const beginReconnect = useCallback(() => {
    // Also active while "connecting": a peer that fails in the seconds right
    // after Accept is exactly the case that must retry rather than hang up.
    if (reconnectTimerRef.current) return;
    if (phaseRef.current !== "connected" && phaseRef.current !== "connecting") return;
    setNetwork("Reconnecting…");
    setQuality("Poor");
    reconnectAttemptsRef.current = 0;

    reconnectTimerRef.current = setInterval(() => {
      const peer = peerRef.current;
      if (!peer || (phaseRef.current !== "connected" && phaseRef.current !== "connecting")) {
        stopReconnect();
        return;
      }

      if (peer.connectionState === "connected") {
        stopReconnect();
        reconnectAttemptsRef.current = 0;
        setNetwork(videoCallRef.current ? "Connected · Live video" : "Connected · Live voice");
        setQuality("Good");
        return;
      }

      if (reconnectAttemptsRef.current >= MAX_RECONNECT_ATTEMPTS) {
        stopReconnect();
        sendSignal({ type: "end", call_id: callIdRef.current, to_user_id: remoteUserIdRef.current });
        addHistory("completed", directionRef.current, callIdRef.current);
        finishWithMessage("Call lost · Could not reconnect");
        return;
      }

      reconnectAttemptsRef.current += 1;
      // Only the original caller re-offers. If both sides restarted at once the two
      // offers would collide and neither would apply.
      if (directionRef.current !== "outgoing") return;

      void (async () => {
        try {
          const offer = await peer.createOffer({ iceRestart: true });
          await peer.setLocalDescription(offer);
          sendSignal({
            type: "offer",
            call_id: callIdRef.current,
            to_user_id: remoteUserIdRef.current,
            sdp: offer,
          });
        } catch {
          // The next tick retries.
        }
      })();
    }, 4000);
  }, [addHistory, finishWithMessage, sendSignal, stopReconnect]);

  const createPeer = useCallback((
    callId: string,
    remoteUserId: string,
    stream: MediaStream,
    iceServers: RTCIceServer[],
  ) => {
    const peer = new RTCPeerConnection({ iceServers });
    stream.getTracks().forEach((track) => peer.addTrack(track, stream));
    // A video call whose own camera failed still needs a video m-line, or the
    // SDP has nowhere for the other side's picture to arrive.
    if (videoCallRef.current && !stream.getVideoTracks().length) {
      peer.addTransceiver("video", { direction: "recvonly" });
    }
    peer.onicecandidate = (event) => {
      if (!event.candidate) return;
      sendSignal({
        type: "ice",
        call_id: callId,
        to_user_id: remoteUserId,
        candidate: event.candidate.toJSON(),
      });
    };
    peer.ontrack = (event) => {
      const [stream] = event.streams;
      if (!stream) return;
      remoteStreamRef.current = stream;
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = stream;
        void remoteAudioRef.current.play().catch(() => undefined);
      }
      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = stream;
        void remoteVideoRef.current.play().catch(() => undefined);
      }
      // Their camera can be toggled mid-call, so follow the track rather than
      // deciding once: `muted` here means "no frames arriving".
      const track = event.track;
      if (track.kind === "video") {
        const sync = () => setRemoteVideoOn(!track.muted && track.readyState === "live");
        sync();
        track.onmute = sync;
        track.onunmute = sync;
        track.onended = () => setRemoteVideoOn(false);
      }
    };
    peer.onconnectionstatechange = () => {
      // Only act on the peer still in use. A superseded connection firing
      // "failed" during renegotiation must not touch the live call.
      if (peerRef.current !== peer) return;
      if (peer.connectionState === "connected") {
        stopReconnect();
        reconnectAttemptsRef.current = 0;
        // Accept completes at "connecting"; the peer coming up is what makes it
        // a live call, so promote here rather than optimistically on Accept.
        if (phaseRef.current === "connecting") {
          setPhaseNow("connected");
          startCallTimer();
        }
        setNetwork(videoCallRef.current ? "Connected · Live video" : "Connected · Live voice");
        setQuality("Excellent");
      } else if (peer.connectionState === "disconnected" || peer.connectionState === "failed") {
        beginReconnect();
      }
    };
    // Some browsers surface a dead route only here, leaving connectionState
    // sitting on "connecting" — which is exactly how a call gets stuck.
    peer.oniceconnectionstatechange = () => {
      if (peerRef.current !== peer) return;
      if (peer.iceConnectionState === "failed" || peer.iceConnectionState === "disconnected") {
        beginReconnect();
      }
    };
    peerRef.current = peer;
    return peer;
  }, [beginReconnect, sendSignal, setPhaseNow, startCallTimer, stopReconnect]);

  const handleRemoteSignal = useCallback(async (data: CallSignalPayload) => {
    const me = currentUserIdRef.current;
    if (me && data.from_user_id === me) return;
    if (me && data.to_user_id && data.to_user_id !== me) return;

    const live = LIVE_PHASES.includes(phaseRef.current);

    // An ICE restart from the peer we are already talking to — renegotiate in place.
    if (data.type === "offer" && data.sdp && live
      && peerRef.current && data.call_id === callIdRef.current
      && phaseRef.current !== "ringing") {
      const peer = peerRef.current;
      // A re-sent copy of the offer we already applied is not a renegotiation.
      if (peer.remoteDescription?.sdp === data.sdp.sdp) return;
      try {
        await peer.setRemoteDescription(data.sdp);
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        sendSignal({ type: "answer", call_id: data.call_id, to_user_id: data.from_user_id, sdp: answer });
        await drainPendingCandidates(peer);
      } catch {
        // A failed renegotiation is recoverable — the reconnect loop retries.
        beginReconnect();
      }
      return;
    }

    // The callee accepted before our offer reached them: send it again.
    if (data.type === "renegotiate" && data.call_id === callIdRef.current) {
      const peer = peerRef.current;
      if (!peer || !peer.localDescription) return;
      sendSignal({
        type: "offer",
        call_id: data.call_id,
        to_user_id: data.from_user_id,
        sdp: peer.localDescription.toJSON(),
      });
      return;
    }

    // Picked up. Stop ringing and stop the missed-call timeout while the answer
    // is still being produced, so a slow Accept is never scored as missed.
    if (data.type === "accepted" && data.call_id === callIdRef.current && phaseRef.current === "calling") {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
      stopCallTone();
      setPhaseNow("connecting");
      setNetwork("Connecting…");
      return;
    }

    // Someone else calls while we are ringing or mid-call: tell them we are busy
    // instead of dropping the invite silently and letting them ring out as "missed".
    if ((data.type === "invite" || data.type === "offer")
      && live
      && data.call_id !== callIdRef.current) {
      const reallyConnected = phaseRef.current === "connected"
        && peerRef.current?.connectionState === "connected";
      // A fresh call from the very person we are supposedly already talking to
      // means our side is stale — their call never connected, or they gave up
      // and redialled. Take the new call rather than falsely reporting busy,
      // which otherwise makes the user permanently unreachable.
      if (data.from_user_id === remoteUserIdRef.current && !reallyConnected) {
        resetCall();
      } else {
        sendSignal({ type: "busy", call_id: data.call_id, to_user_id: data.from_user_id });
        return;
      }
    }

    // Invite and offer are sent back to back. Capture the offer whichever way
    // round they land, and only build the ringing screen once.
    if (data.type === "invite" || data.type === "offer") {
      if (data.type === "offer" && data.sdp && data.call_id === callIdRef.current) {
        pendingOfferRef.current = data.sdp;
        return;
      }
      if (phaseRef.current !== "idle" && phaseRef.current !== "ended") return;

      armCall();
      if (data.type === "offer" && data.sdp) pendingOfferRef.current = data.sdp;
      callIdRef.current = data.call_id;
      remoteUserIdRef.current = data.from_user_id;
      startedAtRef.current = new Date().toISOString();
      directionRef.current = "incoming";
      // The caller's call_type decides whether Accept should open our camera.
      const wantsVideo = data.call_type === "video";
      videoCallRef.current = wantsVideo;
      setVideoCall(wantsVideo);
      setCameraOn(wantsVideo);
      const caller: CallTarget = {
        id: Date.now(),
        userId: data.from_user_id,
        name: data.from_name || "ChatX User",
        // Avatars arrive as site-relative upload paths, which resolve against
        // this app's origin instead of the API's unless prefixed.
        avatar: resolveMediaUrl(data.from_avatar) ?? fallbackAvatar(data.from_name || "Caller"),
      };
      otherUserRef.current = caller;
      setOtherUser(caller);
      setPhaseNow("ringing");
      setNetwork("Incoming call");
      startCallTone("incoming");
      timeoutRef.current = setTimeout(() => {
        if (phaseRef.current !== "ringing") return;
        sendSignal({ type: "missed", call_id: data.call_id, to_user_id: data.from_user_id });
        addHistory("missed", "incoming", data.call_id, 0);
        finishWithMessage(wantsVideo ? "Missed video call" : "Missed voice call");
      }, 35000);
      return;
    }

    if (data.type === "answer" && data.sdp && (phaseRef.current === "calling" || phaseRef.current === "connecting")) {
      const peer = peerRef.current;
      if (!peer) return;
      remoteUserIdRef.current = data.from_user_id;
      try {
        // Applying an answer twice (a retried accept) throws; the call is fine.
        if (peer.signalingState !== "stable") await peer.setRemoteDescription(data.sdp);
        await drainPendingCandidates(peer);
      } catch {
        beginReconnect();
        return;
      }
      stopCallTone();
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
      // Stay in "connecting" until the peer reports connected; the state change
      // handler promotes it. Ending here would be premature.
      if (peer.connectionState !== "connected") {
        setPhaseNow("connecting");
        setNetwork("Connecting…");
      }
      return;
    }

    if (data.type === "ice" && data.candidate) {
      const peer = peerRef.current;
      if (peer?.remoteDescription) await applyCandidate(peer, data.candidate);
      else pendingCandidatesRef.current.push(data.candidate);
      return;
    }

    // Everything below tears the call down, so it must belong to *this* call.
    // A late "missed"/"end" from a previous attempt would otherwise kill a call
    // that was just accepted.
    if (data.call_id !== callIdRef.current || !live) return;

    if (data.type === "decline") {
      addHistory("declined", "outgoing", data.call_id, 0);
      finishWithMessage("Call declined");
      return;
    }

    if (data.type === "busy") {
      addHistory("declined", "outgoing", data.call_id, 0);
      finishWithMessage("User is busy on another call");
      return;
    }

    if (data.type === "missed") {
      // Already talking: a stale ring timeout on their side, not a missed call.
      if (phaseRef.current === "connected" || phaseRef.current === "connecting") return;
      addHistory("missed", phaseRef.current === "ringing" ? "incoming" : "outgoing", data.call_id, 0);
      finishWithMessage("Missed voice call");
      return;
    }

    if (data.type === "end") {
      addHistory(phaseRef.current === "connected" ? "completed" : "declined", directionRef.current, data.call_id);
      finishWithMessage("Call ended");
    }
  }, [addHistory, applyCandidate, armCall, beginReconnect, drainPendingCandidates, finishWithMessage, resetCall, sendSignal, setPhaseNow]);

  const startOutgoing = useCallback(async (target: CallTarget) => {
    if (LIVE_PHASES.includes(phaseRef.current)) return;
    onRequestHandled();
    // Drop anything left over from a previous attempt, including its queued
    // teardown — that timer firing mid-call is what ended calls seconds in.
    armCall();
    if (!target.userId && !currentUserIdRef.current) {
      finishWithMessage("Select a real chat contact to start a live call.");
      return;
    }
    if (!target.userId) {
      finishWithMessage("This contact has no user id for calling.");
      return;
    }

    const callId = crypto.randomUUID();
    callIdRef.current = callId;
    remoteUserIdRef.current = target.userId;
    startedAtRef.current = new Date().toISOString();
    directionRef.current = "outgoing";
    // Set before the first sendSignal so the invite carries call_type: "video".
    videoCallRef.current = Boolean(target.video);
    setVideoCall(Boolean(target.video));
    setCameraOn(Boolean(target.video));
    setOtherUser(target);
    otherUserRef.current = target;
    setPhaseNow("calling");
    setNetwork("Calling… waiting for answer");

    try {
      // Signalling rides the socket. Dialling before it is up dropped the invite
      // on the floor, so the callee never saw Accept/Decline and the caller just
      // rang out — say so instead of ringing into nothing.
      if (!await waitForSocket()) {
        finishWithMessage("You are offline. Reconnecting… try the call again in a moment.");
        return;
      }

      if (currentUserIdRef.current) {
        try {
          const started = await startBackendCall(target.userId);
          backendCallIdRef.current = started.id;
        } catch {
          // Continue with WebRTC even if call history API is unavailable.
        }
      }

      const [stream, iceServers] = await Promise.all([
        openMedia(Boolean(target.video)),
        loadIceServers(),
      ]);
      const peer = createPeer(callId, target.userId, stream, iceServers);
      const offer = await peer.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: Boolean(target.video),
      });
      await peer.setLocalDescription(offer);

      const invited = sendSignal({
        type: "invite",
        call_id: callId,
        to_user_id: target.userId,
        from_name: currentUser.name,
        from_avatar: currentUser.avatar,
      });
      if (!invited) {
        finishWithMessage("Could not reach the call server. Check your connection and try again.");
        return;
      }
      sendSignal({
        type: "offer",
        call_id: callId,
        to_user_id: target.userId,
        sdp: offer,
        from_name: currentUser.name,
        from_avatar: currentUser.avatar,
      });

      startCallTone("outgoing");
      timeoutRef.current = setTimeout(() => {
        // Only while still ringing. Once they pick up this must never fire.
        if (phaseRef.current !== "calling") return;
        sendSignal({ type: "missed", call_id: callId, to_user_id: target.userId });
        addHistory("missed", "outgoing", callId, 0);
        finishWithMessage("No answer · Call marked as missed");
      }, 35000);
    } catch (error) {
      finishWithMessage(error instanceof Error ? error.message : "Microphone access was denied.");
    }
  }, [addHistory, armCall, createPeer, currentUser.avatar, currentUser.name, finishWithMessage, onRequestHandled, openMedia, sendSignal, setPhaseNow, waitForSocket]);

  useEffect(() => {
    if (!request) return;
    const frame = window.requestAnimationFrame(() => { void startOutgoing(request); });
    return () => window.cancelAnimationFrame(frame);
  }, [request, startOutgoing]);

  useEffect(() => {
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channelRef.current = channel;
    channel.onmessage = ({ data }: MessageEvent<CallSignalPayload | TabNotice>) => {
      // The invite goes to every tab signed in as this user, so they all ring.
      // Once one of them answers or dismisses the call the others must stand
      // down — otherwise a forgotten tab rings on, then reports the call missed
      // or answers a later invite with "busy" on the user's behalf.
      if ((data as TabNotice).__chatx === "call-handled") {
        const notice = data as TabNotice;
        if (notice.call_id && notice.call_id === callIdRef.current && phaseRef.current === "ringing") {
          resetCall();
        }
        return;
      }
      void handleRemoteSignal(data as CallSignalPayload);
    };

    const stopRealtime = connectRealtime({
      onCallSignal: (payload) => { void handleRemoteSignal(payload); },
    });

    return () => {
      channel.close();
      stopRealtime();
      // Detach listeners only. Tearing down the peer and microphone here killed
      // any call in progress whenever this effect re-ran — including React's
      // development remount — which looked exactly like the call ending on its
      // own. Media is released by End Call / decline / finishWithMessage.
      if (!LIVE_PHASES.includes(phaseRef.current)) {
        clearTimers();
        closeMedia();
        stopCallTone();
      }
    };
  }, [clearTimers, closeMedia, handleRemoteSignal, resetCall]);

  /**
   * Watchdog for the connecting phase. Accept clears the ring timeout, so
   * without this nothing bounds negotiation: a peer that never comes up leaves
   * the call stuck in "connecting" indefinitely, and since that counts as a live
   * call every later invite is auto-answered "busy" until the page is reloaded.
   */
  useEffect(() => {
    if (phase !== "connecting") return;
    const timer = setTimeout(() => {
      if (readPhase(phaseRef) !== "connecting") return;
      const peer = peerRef.current;
      if (peer?.connectionState === "connected") return;
      if (peer) {
        // Retry rather than hang up; beginReconnect gives up on its own if the
        // restarts do not take.
        beginReconnect();
        return;
      }
      sendSignal({ type: "end", call_id: callIdRef.current, to_user_id: remoteUserIdRef.current });
      finishWithMessage("Could not connect. Please try again.");
    }, CONNECT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [phase, beginReconnect, finishWithMessage, sendSignal]);

  /**
   * The <video> elements only mount once the call is known to be a video call,
   * which can be after the streams already arrived. Re-attach whenever they
   * appear, otherwise the very first video call renders two black rectangles.
   */
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      void localVideoRef.current.play().catch(() => undefined);
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
      void remoteVideoRef.current.play().catch(() => undefined);
    }
  }, [videoCall, phase, remoteVideoOn]);

  // Real unmount (navigating away, logout) still has to release the microphone.
  useEffect(() => () => {
    if (endTimerRef.current) clearTimeout(endTimerRef.current);
    clearTimers();
    closeMedia();
    stopCallTone();
  }, [clearTimers, closeMedia]);

  async function acceptCall() {
    if (phaseRef.current !== "ringing") return;
    if (!otherUser?.userId && !remoteUserIdRef.current) return;

    const remoteId = otherUser?.userId || remoteUserIdRef.current;
    const callId = callIdRef.current;
    remoteUserIdRef.current = remoteId;

    // Enter "connecting" immediately and stop the ring timeout. Accept must not
    // leave the call in a state any timer or late signal can tear down.
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    cancelPendingReset();
    stopCallTone();
    claimCall();
    setPhaseNow("connecting");
    setNetwork("Connecting…");

    // Tell the caller we picked up so their ring timeout stops now, rather than
    // after the microphone prompt and SDP round trip.
    sendSignal({ type: "accepted", call_id: callId, to_user_id: remoteId });

    try {
      const [stream, iceServers] = await Promise.all([
        openMedia(videoCallRef.current),
        loadIceServers(),
      ]);
      // The user may have hung up during the microphone prompt.
      if (readPhase(phaseRef) !== "connecting") {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      // The offer usually arrives with the invite, but not always. Ask for it
      // rather than giving up — dropping the call here was a hang-up on Accept.
      if (!pendingOfferRef.current) {
        sendSignal({ type: "renegotiate", call_id: callId, to_user_id: remoteId });
        for (let attempt = 0; attempt < 40 && !pendingOfferRef.current; attempt += 1) {
          if (readPhase(phaseRef) !== "connecting") {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }
          if (attempt === 20) sendSignal({ type: "renegotiate", call_id: callId, to_user_id: remoteId });
          await new Promise((resolve) => window.setTimeout(resolve, 150));
        }
      }
      if (!pendingOfferRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        finishWithMessage("Could not set up the call. Ask them to call again.");
        return;
      }

      const peer = createPeer(callId, remoteId, stream, iceServers);
      await peer.setRemoteDescription(pendingOfferRef.current);
      pendingOfferRef.current = null;
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      sendSignal({ type: "answer", call_id: callId, to_user_id: remoteId, sdp: answer });
      // Best-effort: a rejected candidate must not abort the accept.
      await drainPendingCandidates(peer);
      setNetwork("Connecting… exchanging network routes");
      // Phase stays "connecting"; onconnectionstatechange promotes it to
      // "connected" once the peer is actually up, and beginReconnect covers a
      // failure in between. Nothing here ends the call.
    } catch (error) {
      const reason = error instanceof Error && /permission|denied|notallowed/i.test(error.message)
        ? "Microphone permission is required to answer calls."
        : error instanceof Error ? error.message : "Could not start the call.";
      sendSignal({ type: "end", call_id: callId, to_user_id: remoteId });
      finishWithMessage(reason);
    }
  }

  /** Stand the user's other tabs down — this one is dealing with the call. */
  function claimCall() {
    channelRef.current?.postMessage({ __chatx: "call-handled", call_id: callIdRef.current } satisfies TabNotice);
  }

  function declineCall() {
    claimCall();
    sendSignal({ type: "decline", call_id: callIdRef.current, to_user_id: remoteUserIdRef.current });
    addHistory("declined", "incoming", callIdRef.current, 0);
    resetCall();
  }

  function endCall() {
    sendSignal({ type: "end", call_id: callIdRef.current, to_user_id: remoteUserIdRef.current });
    addHistory(phase === "connected" ? "completed" : "declined", directionRef.current, callIdRef.current);
    resetCall();
  }

  function toggleMute() {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = !next; });
    setMuted(next);
  }

  function toggleSpeaker() {
    const next = !speakerOn;
    if (remoteAudioRef.current) remoteAudioRef.current.muted = !next;
    setSpeakerOn(next);
  }

  /**
   * Camera on/off. Disabling the track rather than stopping it keeps the sender
   * and the negotiated m-line in place, so turning the camera back on needs no
   * renegotiation — and the other side sees the track go muted, not disappear.
   */
  function toggleCamera() {
    const tracks = localStreamRef.current?.getVideoTracks() ?? [];
    if (!tracks.length) {
      setMessage("No camera is available on this device.");
      return;
    }
    const next = !cameraOn;
    tracks.forEach((track) => { track.enabled = next; });
    setCameraOn(next);
  }

  if (phase === "idle") return <audio ref={remoteAudioRef} autoPlay playsInline />;

  const inCall = phase === "connected" || phase === "connecting";
  // Only take over the screen with video once there is a call to show.
  const videoStage = videoCall && inCall;
  const kind = videoCall ? "Video" : "Voice";

  return (
    <div
      className={`voice-call-overlay ${phase} ${videoCall ? "is-video" : ""} ${videoStage ? "stage" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={`${kind} call`}
    >
      <audio ref={remoteAudioRef} autoPlay playsInline />
      <div className="call-backdrop" style={{ backgroundImage: `url(${otherUser?.avatar})` }} />

      {videoCall && (
        <div className="call-video-stage">
          <video ref={remoteVideoRef} className="call-remote-video" autoPlay playsInline />
          {!remoteVideoOn && (
            <div className="call-remote-off">
              <img src={otherUser?.avatar} alt="" />
              <span>{otherUser?.name}&apos;s camera is off</span>
            </div>
          )}
          <div className={`call-local-video ${cameraOn ? "" : "off"}`}>
            {/* Muted: playing our own microphone back would echo. */}
            <video ref={localVideoRef} autoPlay playsInline muted />
            {!cameraOn && <i><VideoOff /></i>}
          </div>
        </div>
      )}

      <div className="call-content">
        <div className={`call-avatar ${phase !== "connected" ? "ringing" : ""}`}>
          <img src={otherUser?.avatar} alt="" />
          <i /><b />
        </div>
        <span className="call-kicker">
          {phase === "ringing" ? `Incoming ${kind} Call`
            : phase === "calling" ? "Calling…"
              : phase === "connecting" ? "Connecting…"
                : `${kind} Call`}
        </span>
        <h2>{otherUser?.name}</h2>
        <div className="call-time">
          {phase === "connected"
            ? formatDuration(duration)
            : message || (phase === "calling" ? "Ringing… waiting for them to pick up"
              : phase === "connecting" ? "Connecting… hold on"
                : "Incoming call…")}
        </div>

        {(phase === "connected" || phase === "connecting") && (
          <div className="call-network">
            <span><Wifi /> {quality}</span>
            <small>{network}</small>
          </div>
        )}

        {message ? null : phase === "ringing" ? (
          <div className="incoming-actions">
            <button className="decline-call" onClick={declineCall}><X /><span>Decline</span></button>
            <button className="accept-call" onClick={() => { void acceptCall(); }}><Phone /><span>Accept</span></button>
          </div>
        ) : phase === "connected" || phase === "connecting" ? (
          // Controls are available while connecting too, so End always works
          // even if the peer never comes up.
          <div className="active-call-actions">
            <button className={muted ? "selected" : ""} onClick={toggleMute}>{muted ? <MicOff /> : <Mic />}<span>{muted ? "Unmute" : "Mute"}</span></button>
            {videoCall && (
              <button className={cameraOn ? "" : "selected"} onClick={toggleCamera} aria-pressed={!cameraOn}>
                {cameraOn ? <Video /> : <VideoOff />}<span>{cameraOn ? "Camera" : "Camera off"}</span>
              </button>
            )}
            <button className={speakerOn ? "selected" : ""} onClick={toggleSpeaker}>{speakerOn ? <Volume2 /> : <VolumeX />}<span>Speaker</span></button>
            <button className="end-call" onClick={endCall}><Phone /><span>End</span></button>
          </div>
        ) : (
          <button className="cancel-outgoing" onClick={endCall}><Phone /><span>Cancel</span></button>
        )}
      </div>
    </div>
  );
}
