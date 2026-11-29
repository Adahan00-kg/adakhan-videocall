
import { useEffect, useRef, useState } from "react";
import {
  Mic, MicOff, Video, VideoOff, PhoneOff,
  MonitorUp, Settings, Users, Copy, ShieldCheck,
  Signal, CircleUserRound
} from "lucide-react";
import "./App.css";

const SIGNALING_URL = "wss://inai-col3.fishrungames.com/signaling/";

function App() {
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream>(new MediaStream());

  const clientIdRef = useRef(Math.random().toString(36).slice(2));
  const peerIdRef = useRef("");
  const helloTimerRef = useRef<number | null>(null);

  const makingOfferRef = useRef(false);
  const ignoreOfferRef = useRef(false);
  const politeRef = useRef(false);
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);

  const [camera, setCamera] = useState(true);
  const [microphone, setMicrophone] = useState(true);
  const [status, setStatus] = useState("Starting camera...");
  const [connected, setConnected] = useState(false);
  const [time, setTime] = useState("00:00");

  const startedAtRef = useRef<number | null>(null);

  const sendMessage = (message: object) => {
    const socket = socketRef.current;

    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(message));
    }
  };

  const stopHelloTimer = () => {
    if (helloTimerRef.current !== null) {
      window.clearInterval(helloTimerRef.current);
      helloTimerRef.current = null;
    }
  };

  const sendHello = () => {
    sendMessage({
      type: "hello",
      clientId: clientIdRef.current
    });
  };

  const processPendingCandidates = async () => {
    const pc = peerRef.current;

    if (!pc?.remoteDescription) return;

    const candidates = pendingCandidatesRef.current;
    pendingCandidatesRef.current = [];

    for (const candidate of candidates) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (error) {
        if (!ignoreOfferRef.current) {
          console.error("ICE candidate error:", error);
        }
      }
    }
  };

  const createPeerConnection = () => {
    if (peerRef.current) return peerRef.current;

    const pc = new RTCPeerConnection({
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" }
      ]
    });

    peerRef.current = pc;

    const stream = localStreamRef.current;

    if (stream) {
      stream.getTracks().forEach(track => {
        pc.addTrack(track, stream);
      });
    }

    pc.onicecandidate = event => {
      if (event.candidate) {
        sendMessage({
          type: "ice-candidate",
          candidate: event.candidate
        });
      }
    };

    pc.ontrack = event => {
      const remoteStream = remoteStreamRef.current;

      if (!remoteStream.getTracks().some(
        track => track.id === event.track.id
      )) {
        remoteStream.addTrack(event.track);
      }

      if (remoteVideoRef.current) {
        remoteVideoRef.current.srcObject = remoteStream;
        void remoteVideoRef.current.play().catch(console.error);
      }

      setConnected(true);
      setStatus("Connected");
    };

    pc.onnegotiationneeded = async () => {
      try {
        if (socketRef.current?.readyState !== WebSocket.OPEN) return;

        makingOfferRef.current = true;

        await pc.setLocalDescription();

        sendMessage({
          type: "offer",
          offer: pc.localDescription
        });

        console.log("Offer sent");
      } catch (error) {
        console.error("Negotiation error:", error);
      } finally {
        makingOfferRef.current = false;
      }
    };

    pc.onconnectionstatechange = () => {
      console.log("WebRTC:", pc.connectionState);

      if (pc.connectionState === "connected") {
        setConnected(true);
        setStatus("Connected");
      } else if (pc.connectionState === "connecting") {
        setStatus("Connecting...");
      } else if (pc.connectionState === "disconnected") {
        setConnected(false);
        setStatus("Connection interrupted");
      } else if (pc.connectionState === "failed") {
        setConnected(false);
        setStatus("Connection failed");
      } else if (pc.connectionState === "closed") {
        setConnected(false);
        setStatus("Connection closed");
      }
    };

    return pc;
  };

  const handleOffer = async (offer: RTCSessionDescriptionInit) => {
    try {
      const pc = createPeerConnection();

      const collision =
        makingOfferRef.current ||
        pc.signalingState !== "stable";

      ignoreOfferRef.current = !politeRef.current && collision;

      if (ignoreOfferRef.current) {
        console.log("Offer collision: ignoring offer");
        return;
      }

      if (collision && politeRef.current) {
        await pc.setLocalDescription({ type: "rollback" });
      }

      await pc.setRemoteDescription(
        new RTCSessionDescription(offer)
      );

      await processPendingCandidates();

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      sendMessage({
        type: "answer",
        answer: pc.localDescription
      });

      console.log("Answer sent");
      setStatus("Connecting...");
    } catch (error) {
      console.error("Handle offer error:", error);
    }
  };

  const handleAnswer = async (answer: RTCSessionDescriptionInit) => {
    try {
      const pc = peerRef.current;

      if (!pc) return;

      await pc.setRemoteDescription(
        new RTCSessionDescription(answer)
      );

      await processPendingCandidates();

      console.log("Answer received");
    } catch (error) {
      console.error("Handle answer error:", error);
    }
  };

  const handleCandidate = async (candidate: RTCIceCandidateInit) => {
    const pc = peerRef.current;

    if (!pc?.remoteDescription) {
      pendingCandidatesRef.current.push(candidate);
      return;
    }

    try {
      await pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch (error) {
      if (!ignoreOfferRef.current) {
        console.error("ICE error:", error);
      }
    }
  };

  const resetPeer = () => {
    peerRef.current?.close();
    peerRef.current = null;

    pendingCandidatesRef.current = [];
    remoteStreamRef.current = new MediaStream();

    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }

    setConnected(false);
  };

  const connectSignaling = () => {
    const socket = new WebSocket(SIGNALING_URL);
    socketRef.current = socket;

    socket.onopen = () => {
      console.log("WebSocket connected");
      setStatus("Searching for participant...");

      sendHello();

      helloTimerRef.current = window.setInterval(() => {
        if (!peerIdRef.current) sendHello();
      }, 1200);
    };

    socket.onmessage = async event => {
      try {
        const message = JSON.parse(event.data);

        console.log("Signaling message:", message);

        if (message.type === "peer-left") {
          stopHelloTimer();
          peerIdRef.current = "";
          resetPeer();

          setStatus("Participant left");

          // Снова ожидаем следующего участника
          sendHello();

          helloTimerRef.current = window.setInterval(() => {
            if (!peerIdRef.current) sendHello();
          }, 1200);

          return;
        }

        if (message.type === "hello") {
          if (!message.clientId) return;

          if (message.clientId === clientIdRef.current) return;

          if (peerIdRef.current && peerIdRef.current !== message.clientId) {
            return;
          }

          const firstDiscovery = !peerIdRef.current;

          peerIdRef.current = message.clientId;
          politeRef.current = clientIdRef.current > message.clientId;

          stopHelloTimer();

          if (firstDiscovery) {
            sendHello();
            createPeerConnection();
            setStatus("Participant found — connecting...");
          }

          return;
        }

        if (message.type === "offer") {
          const offer = message.offer ?? message.description;
          if (offer) await handleOffer(offer);
          return;
        }

        if (message.type === "answer") {
          const answer = message.answer ?? message.description;
          if (answer) await handleAnswer(answer);
          return;
        }

        if (
          message.type === "ice-candidate" ||
          message.type === "candidate"
        ) {
          if (message.candidate) {
            await handleCandidate(message.candidate);
          }
        }
      } catch (error) {
        console.error("Signaling message error:", error);
      }
    };

    socket.onerror = error => {
      console.error("WebSocket error:", error);
      setStatus("Signaling server error");
    };

    socket.onclose = () => {
      stopHelloTimer();
      setStatus("Signaling disconnected");
    };
  };

  useEffect(() => {
    let cancelled = false;

    const initialize = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true
        });

        if (cancelled) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }

        localStreamRef.current = stream;

        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }

        setCamera(true);
        setMicrophone(true);

        connectSignaling();
      } catch (error) {
        console.error("Camera error:", error);
        setStatus("Camera or microphone access denied");
      }
    };

    void initialize();

    return () => {
      cancelled = true;
      stopHelloTimer();

      socketRef.current?.close();
      peerRef.current?.close();

      localStreamRef.current?.getTracks().forEach(track => {
        track.stop();
      });
    };
  }, []);

  useEffect(() => {
    if (!connected) {
      startedAtRef.current = null;
      setTime("00:00");
      return;
    }

    startedAtRef.current ??= Date.now();

    const timer = window.setInterval(() => {
      const seconds = Math.floor(
        (Date.now() - (startedAtRef.current ?? Date.now())) / 1000
      );

      const minutesText = String(Math.floor(seconds / 60)).padStart(2, "0");
      const secondsText = String(seconds % 60).padStart(2, "0");

      setTime(`${minutesText}:${secondsText}`);
    }, 1000);

    return () => window.clearInterval(timer);
  }, [connected]);

  const toggleCamera = () => {
    const track = localStreamRef.current?.getVideoTracks()[0];
    if (!track) return;

    track.enabled = !camera;
    setCamera(!camera);
  };

  const toggleMicrophone = () => {
    const track = localStreamRef.current?.getAudioTracks()[0];
    if (!track) return;

    track.enabled = !microphone;
    setMicrophone(!microphone);
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setStatus("Invite link copied");
    } catch (error) {
      console.error("Copy error:", error);
      setStatus("Unable to copy invite link");
    }
  };

  const leaveMeeting = () => {
    sendMessage({ type: "leave" });

    stopHelloTimer();

    socketRef.current?.close();
    socketRef.current = null;

    resetPeer();

    localStreamRef.current?.getTracks().forEach(track => track.stop());
    localStreamRef.current = null;

    setCamera(false);
    setMicrophone(false);
    setStatus("Call ended");
  };

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">A</div>
          <div>
            <h2>ADAKHAN</h2>
            <span>VIDEO CALL</span>
          </div>
        </div>

        <div className="sidebar-section">
          <span className="section-label">WORKSPACE</span>
          <div className="nav-item active">
            <Video size={19} />
            <span>Meeting room</span>
          </div>
          <div className="nav-item">
            <Users size={19} />
            <span>Participants</span>
          </div>
          <div className="nav-item">
            <Settings size={19} />
            <span>Settings</span>
          </div>
        </div>

        <div className="sidebar-bottom">
          <ShieldCheck size={20} />
          <div>
            <strong>Secure meeting</strong>
            <span>WebRTC connection</span>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <h1>Meeting room</h1>
            <p>Your personal video conference space</p>
          </div>
          <div className="profile">
            <div className="online-dot" />
            <span>Adakhan</span>
            <CircleUserRound size={30} />
          </div>
        </header>

        <section className="meeting-info">
          <div>
            <span className="live-dot" />
            <span>{status}</span>
          </div>
          <button className="invite-button" onClick={copyLink}>
            <Copy size={16} /> Copy invite link
          </button>
        </section>

        <section className="video-grid">
          <div className="video-card local">
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
            />
            <div className="video-label">
              <span className="label-dot" />
              You (Adakhan)
            </div>
            <div className="quality">HD</div>
          </div>

          <div className="video-card remote">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover"
              }}
            />

            {!connected && (
              <div className="waiting">
                <div className="waiting-icon">
                  <Users size={38} />
                </div>
                <h2>Waiting for someone?</h2>
                <p>Your conversation partner will appear here.</p>
                <div className="waiting-status">
                  <Signal size={15} />
                  {status}
                </div>
              </div>
            )}

            <div className="video-label">
              <span className="label-dot purple" />
              Participant
            </div>
          </div>
        </section>

        <section className="control-panel">
          <div className="control-heading">
            <div>
              <h3>Meeting controls</h3>
              <p>Manage your audio and video</p>
            </div>
            <span className="meeting-time">{time}</span>
          </div>

          <div className="controls">
            <button
              className={`control-button ${!microphone ? "disabled" : ""}`}
              onClick={toggleMicrophone}
              disabled={!localStreamRef.current}
            >
              {microphone ? <Mic /> : <MicOff />}
              <span>{microphone ? "Mute" : "Unmute"}</span>
            </button>

            <button
              className={`control-button ${!camera ? "disabled" : ""}`}
              onClick={toggleCamera}
              disabled={!localStreamRef.current}
            >
              {camera ? <Video /> : <VideoOff />}
              <span>{camera ? "Camera on" : "Camera off"}</span>
            </button>

            <button className="control-button" disabled>
              <MonitorUp />
              <span>Share screen</span>
            </button>

            <button className="end-button" onClick={leaveMeeting}>
              <PhoneOff />
              <span>Leave meeting</span>
            </button>
          </div>
        </section>

        <footer>
          <span>© 2026 Adakhan VideoCall</span>
          <span>Powered by WebRTC</span>
        </footer>
      </main>
    </div>
  );
}

export default App;
