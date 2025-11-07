// ======================================================
// Doora — Voice-only, Engaging, Non-repetitive, Ollama-driven
// - Single TTS voice: Google UK English Female (fallbacks if unavailable)
// - No on-screen text or overlays
// - Greets each person once per visit, with varied phrasing
// - Silent unless new face event or user speaks
// - Uses Ollama for door decisions or free chat
// ======================================================

const video = document.getElementById("video");

// ----------------------------
// Door state
// ----------------------------
let doorState = localStorage.getItem("doora.state") || "locked"; // locked | unlocked | night
function setDoorState(state) {
  doorState = state;
  localStorage.setItem("doora.state", state);
}

// ----------------------------
// Webcam (silent)
// ----------------------------
async function startWebcam(retryCount = 0) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 600, height: 450 },
      audio: false,
    });
    video.srcObject = stream;
  } catch {
    if (retryCount < 3) setTimeout(() => startWebcam(retryCount + 1), 800);
  }
}

// ----------------------------
// Face data (place images at ./labels/<Name>/1.png, 2.png ...)
// ----------------------------
async function getLabeledFaceDescriptions() {
  const labels = ["Mohammed"]; // extend by adding folders/files
  return Promise.all(
    labels.map(async (label) => {
      const descriptions = [];
      for (let i = 1; i <= 3; i++) {
        try {
          const img = await faceapi.fetchImage(`./labels/${label}/${i}.png`);
          const det = await faceapi
            .detectSingleFace(img)
            .withFaceLandmarks()
            .withFaceDescriptor();
          if (det) descriptions.push(det.descriptor);
        } catch {}
      }
      return new faceapi.LabeledFaceDescriptors(label, descriptions);
    })
  );
}

// ----------------------------
// Speech Recognition (ASR)
// ----------------------------
window.SpeechRecognition =
  window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition;
let isListening = false;
let safeStartRecognition = () => {};
let safeStopRecognition = () => {};

if (window.SpeechRecognition) {
  recognition = new SpeechRecognition();
  recognition.lang = "en-US";
  recognition.interimResults = false;
  recognition.continuous = true;

  safeStartRecognition = function () {
    if (!isListening) {
      try {
        recognition.start();
      } catch {}
    }
  };
  safeStopRecognition = function () {
    if (isListening) {
      try {
        recognition.stop();
      } catch {}
    }
  };

  recognition.onstart = () => {
    isListening = true;
  };
  recognition.onend = () => {
    isListening = false;
  };
  recognition.onerror = () => {
    isListening = false;
    setTimeout(() => safeStartRecognition(), 1200);
  };

  recognition.onresult = (event) => {
    const transcript =
      event.results[event.results.length - 1][0].transcript.trim();
    handleConversation(transcript);
  };

  const btn = document.getElementById("startVoice");
  if (btn) {
    btn.addEventListener("click", () => {
      if (!isListening) safeStartRecognition();
      else safeStopRecognition();
    });
  }
}

// ----------------------------
// Speech Synthesis (TTS) — UK Female only
// ----------------------------
let selectedVoice = null;
function chooseVoice() {
  const voices = speechSynthesis.getVoices() || [];
  selectedVoice =
    voices.find((v) => v.name === "Google UK English Female") ||
    voices.find((v) => v.lang === "en-GB") ||
    voices.find(
      (v) => /english/i.test(v.lang) && /female/i.test(String(v.name))
    ) ||
    voices[0] ||
    null;
}
if (speechSynthesis.onvoiceschanged !== undefined) {
  speechSynthesis.onvoiceschanged = chooseVoice;
}
chooseVoice();

let speakLock = false; // prevent overlap
let lastUtterTs = 0;
function cooldown(ms = 1200) {
  const now = Date.now();
  if (now - lastUtterTs < ms) return true;
  lastUtterTs = now;
  return false;
}

function speak(text) {
  if (!text) return;
  if (cooldown(700)) return; // tighten chatter
  try {
    safeStopRecognition(); // pause ASR during TTS
    if (speechSynthesis.speaking) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-GB";
    u.rate = 1.0;
    u.pitch = 1.0;
    chooseVoice();
    if (selectedVoice) u.voice = selectedVoice;
    speakLock = true;
    setTimeout(() => speechSynthesis.speak(u), 60);
    u.onend = () => {
      speakLock = false;
      setTimeout(() => safeStartRecognition(), 500);
    };
    u.onerror = () => {
      speakLock = false;
      setTimeout(() => safeStartRecognition(), 800);
    };
  } catch {
    setTimeout(() => safeStartRecognition(), 800);
  }
}

// ----------------------------
// Ollama
// ----------------------------
async function queryOllama(prompt) {
  try {
    const response = await fetch("http://127.0.0.1:11434/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "llama3", prompt, stream: false }),
    });
    const data = await response.json();
    return data.response?.trim() || "";
  } catch {
    return "";
  }
}

async function decideWithOllama(userText) {
  const prompt = `You are Doora, a front-door assistant.
Choose one action: open, lock, deny, night, chat.
Return strict JSON: {"action":"open|lock|deny|night|chat","say":"short reply in one sentence"}.
User: "${userText}"`;
  const raw = await queryOllama(prompt);
  if (!raw) return { action: "chat", say: "" };
  try {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start >= 0 && end >= start) {
      const j = JSON.parse(raw.slice(start, end + 1));
      if (j && j.action)
        return { action: String(j.action).toLowerCase(), say: j.say || "" };
    }
  } catch {}
  return { action: "chat", say: raw };
}

// ----------------------------
// Door actions (voice-only)
// ----------------------------
function performDoorAction(action, sayText) {
  switch (action) {
    case "open":
      setDoorState("unlocked");
      speak(sayText || "Opening the door.");
      setTimeout(
        () => setDoorState(doorState === "night" ? "night" : "locked"),
        5000
      );
      break;
    case "lock":
      setDoorState("locked");
      speak(sayText || "Door locked.");
      break;
    case "deny":
      speak(sayText || "Access denied.");
      break;
    case "night":
      setDoorState("night");
      speak(sayText || "Night mode enabled.");
      break;
    default:
      if (sayText) speak(sayText);
  }
}

// ----------------------------
// Conversation logic
// ----------------------------
function handleConversation(input) {
  const lower = input.toLowerCase();

  // Local quick intents
  if (/\b(open|unlock)( the)? door\b|let me in|open up/.test(lower)) {
    performDoorAction("open", "Opening the door.");
    return;
  }
  if (/\b(lock|close)( the)? door\b/.test(lower)) {
    performDoorAction("lock", "Door locked.");
    return;
  }
  if (/\bdeny\b|do not let.*in|keep them out/.test(lower)) {
    performDoorAction("deny", "Access denied.");
    return;
  }
  if (/\bnight mode\b|go night|it's night\b/.test(lower)) {
    performDoorAction("night", "Night mode enabled.");
    return;
  }
  if (/\bstatus\b|door state\b|is the door (open|locked)\b/.test(lower)) {
    speak(`The door is ${doorState}.`);
    return;
  }

  // Minimal emotions without UI
  if (lower.includes("sad") || lower.includes("depressed")) {
    speak("I heard you. Do you want the door opened or locked?");
    return;
  }
  if (lower.includes("happy")) {
    speak("Understood. Do you need the door opened or locked?");
    return;
  }

  // Ollama decision layer
  (async () => {
    const decision = await decideWithOllama(input);
    if (["open", "lock", "deny", "night"].includes(decision.action)) {
      performDoorAction(decision.action, decision.say);
      return;
    }
    const reply =
      decision.say || (await queryOllama(input)) || "I did not understand.";
    speak(reply);
  })();
}

// ----------------------------
// Face recognition loop (no drawings)
// - Greets each known face once per visit
// - Greets unknown visitor with low frequency
// ----------------------------
const peopleSessions = new Map(); // name -> { lastSeen: ts, greeted: bool }
const VISIT_RESET_MS = 60_000; // greet again after 60s of absence
const UNKNOWN_COOLDOWN_MS = 25_000;

let lastUnknownTs = 0;
const greetVariants = (name) => [
  `Welcome home, ${name}.`,
  `Good to see you again, ${name}.`,
  `Hello ${name}.`,
  `${name}, welcome.`,
];

function greetPersonOnce(name) {
  const now = Date.now();

  if (name === "unknown") {
    if (now - lastUnknownTs < UNKNOWN_COOLDOWN_MS) return;
    lastUnknownTs = now;
    speak("Visitor detected.");
    return;
  }

  const rec = peopleSessions.get(name) || { lastSeen: 0, greeted: false };
  const absentLong = now - rec.lastSeen > VISIT_RESET_MS;

  if (!rec.greeted || absentLong) {
    const pool = greetVariants(name);
    const msg = pool[Math.floor(Math.random() * pool.length)];
    speak(msg);
    peopleSessions.set(name, { lastSeen: now, greeted: true });
  } else {
    peopleSessions.set(name, { lastSeen: now, greeted: true });
  }
}

video.addEventListener("play", async () => {
  const labeledFaceDescriptors = await getLabeledFaceDescriptions();
  const faceMatcher = new faceapi.FaceMatcher(labeledFaceDescriptors, 0.6);

  setInterval(async () => {
    const detections = await faceapi
      .detectAllFaces(video)
      .withFaceLandmarks()
      .withFaceDescriptors();

    const results = detections.map((d) =>
      faceMatcher.findBestMatch(d.descriptor)
    );
    const now = Date.now();

    // Clean old sessions
    for (const [n, rec] of peopleSessions.entries()) {
      if (now - rec.lastSeen > VISIT_RESET_MS * 4) peopleSessions.delete(n);
    }

    results.forEach((r) => {
      const name = r.label === "unknown" ? "unknown" : r.label;
      greetPersonOnce(name);
    });
  }, 1200);
});
   
// ----------------------------
// Load models and start webcam
// ----------------------------
Promise.all([
  faceapi.nets.faceRecognitionNet.loadFromUri("/models"),
  faceapi.nets.faceLandmark68Net.loadFromUri("/models"),
  faceapi.nets.ssdMobilenetv1.loadFromUri("/models"),
]).then(startWebcam);
