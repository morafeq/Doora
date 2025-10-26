// ======================================================
// DOORA — Humanized Smart Door with Memory and Voice Fix
// ======================================================

const video = document.getElementById("video");
let greeted = new Set();
let dooraMood = "neutral";
let memory = { lastUserMood: null, lastTopic: null };
let labeledDescriptors;
let isListening = false;

// ----------------------------
// Helpers
// ----------------------------
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const randomOf = (arr) => arr[Math.floor(Math.random() * arr.length)];

// ----------------------------
// Speech synthesis (female UK voice)
// ----------------------------
function speak(text) {
  const synth = window.speechSynthesis;
  const voices = synth.getVoices();
  const voice =
    voices.find((v) => v.lang === "en-GB" && v.name.includes("Female")) ||
    voices.find((v) => v.lang.startsWith("en"));
  const utter = new SpeechSynthesisUtterance(text);
  utter.voice = voice;
  utter.pitch = 1;
  utter.rate = 0.93;
  synth.speak(utter);
}

// ----------------------------
// Continuous listening system
// ----------------------------
function startListening(callback) {
  if (isListening) return;
  isListening = true;

  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Rec) {
    console.error("SpeechRecognition not supported.");
    return;
  }

  const rec = new Rec();
  rec.lang = "en-GB";
  rec.continuous = true;
  rec.interimResults = false;
  rec.maxAlternatives = 1;

  rec.onresult = (e) => {
    const transcript =
      e.results[e.results.length - 1][0].transcript.toLowerCase();
    callback(transcript);
  };

  rec.onend = () => {
    // Restart listening automatically
    isListening = false;
    setTimeout(() => startListening(callback), 500);
  };

  rec.start();
}

// ----------------------------
// Ollama AI response
// ----------------------------
async function ollamaRespond(prompt, mood, memoryContext = "") {
  try {
    const contextText =
      memoryContext && memoryContext.length > 0
        ? `Earlier you mentioned: ${memoryContext}. `
        : "";
    const res = await fetch("http://localhost:11434/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "llama3",
        prompt: `${contextText}You are Doora, a warm door AI. Mood: ${mood}. Respond empathetically and briefly to: "${prompt}".`,
      }),
    });
    const txt = await res.text();
    return txt.split("\n").pop();
  } catch {
    return randomOf([
      "I'm here with you.",
      "Everything seems fine.",
      "Take care, alright?",
    ]);
  }
}

// ----------------------------
// Mood logic
// ----------------------------
function updateMood() {
  const h = new Date().getHours();
  if (h >= 6 && h < 12) dooraMood = "cheerful";
  else if (h >= 12 && h < 18) dooraMood = "neutral";
  else if (h >= 18 && h < 23) dooraMood = "calm";
  else dooraMood = "tired";
}

// ----------------------------
// Load face models
// ----------------------------
async function loadModels() {
  await Promise.all([
    faceapi.nets.tinyFaceDetector.loadFromUri("/models"),
    faceapi.nets.faceLandmark68Net.loadFromUri("/models"),
    faceapi.nets.faceRecognitionNet.loadFromUri("/models"),
  ]);
}

async function loadLabeledImages() {
  const labels = ["Mohammed"];
  return Promise.all(
    labels.map(async (label) => {
      const descriptions = [];
      for (let i = 1; i <= 2; i++) {
        const img = await faceapi.fetchImage(`/labels/${label}/${i}.png`);
        const detection = await faceapi
          .detectSingleFace(img, new faceapi.TinyFaceDetectorOptions())
          .withFaceLandmarks()
          .withFaceDescriptor();
        if (detection) descriptions.push(detection.descriptor);
      }
      return new faceapi.LabeledFaceDescriptors(label, descriptions);
    })
  );
}

// ----------------------------
// Webcam setup
// ----------------------------
async function startWebcam() {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: true,
    audio: false,
  });
  video.srcObject = stream;
}

// ----------------------------
// Greeting & conversation
// ----------------------------
async function greetPerson(name) {
  updateMood();

  const greetings = {
    cheerful: [
      `Good morning ${name}! You look full of energy.`,
      `Hello ${name}, nice to see you again.`,
    ],
    neutral: [`Hi ${name}, welcome back.`, `Hello ${name}.`],
    calm: [
      `Evening ${name}, how are you?`,
      `Good to see you ${name}, it’s quiet tonight.`,
    ],
    tired: [`Hello ${name}, long day?`, `Hey ${name}, time to relax maybe.`],
  };

  speak(randomOf(greetings[dooraMood]));

  // start passive listening
  startListening(async (input) => {
    if (/bye|leaving|see you|goodnight/.test(input)) {
      speak(randomOf(["Goodbye, take care.", "Sleep well.", "See you soon."]));
      return;
    }

    // Detect mood cues
    if (/tired|sad|sleepy/.test(input)) memory.lastUserMood = "tired";
    if (/happy|good|great/.test(input)) memory.lastUserMood = "happy";
    memory.lastTopic = input;

    // Wake word
    if (/doora|hey doora|hi doora/.test(input)) {
      speak(
        randomOf([
          "Yes, I'm here.",
          "Hello, what’s on your mind?",
          "Hi, I’m listening.",
        ])
      );
      return;
    }

    // Response generation with memory context
    const moodContext =
      memory.lastUserMood === "tired"
        ? "You seem tired, keep it gentle."
        : memory.lastUserMood === "happy"
        ? "You sound happy, keep that energy."
        : "";

    const aiReply = await ollamaRespond(input, dooraMood, moodContext);
    speak(aiReply);
  });
}

// ----------------------------
// Face recognition loop
// ----------------------------
async function detectLoop(faceMatcher) {
  const detections = await faceapi
    .detectAllFaces(video, new faceapi.TinyFaceDetectorOptions())
    .withFaceLandmarks()
    .withFaceDescriptors();

  const results = detections.map((d) =>
    faceMatcher.findBestMatch(d.descriptor)
  );

  for (const res of results) {
    const name = res.label === "unknown" ? "visitor" : res.label;
    if (!greeted.has(name)) {
      greeted.add(name);
      greetPerson(name);
    }
  }

  requestAnimationFrame(() => detectLoop(faceMatcher));
}

// ----------------------------
// Initialize Doora
// ----------------------------
(async function init() {
  await loadModels();
  labeledDescriptors = await loadLabeledImages();
  const faceMatcher = new faceapi.FaceMatcher(labeledDescriptors, 0.6);
  await startWebcam();
  await delay(1500);
  detectLoop(faceMatcher);
})();
