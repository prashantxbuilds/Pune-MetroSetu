const SPEECH_LOCALES = {
  en: "en-IN",
  hi: "hi-IN",
  mr: "mr-IN",
};

const FEMALE_HINT_RE =
  /female|woman|swara|aarohi|kalpana|heera|neerja|lekha|veena|google|zira|aria|jenny|raveena|aditi/i;
const MALE_HINT_RE =
  /\bmale\b|\bman\b|david|mark|madhur|manohar|prabhat|ravi|hemant|george/i;

// Keep a module-level reference so Chromium does not garbage-collect active utterances
let activeUtterance = null;
let speakTimer = null;

function sortVoicesByPreference(voices) {
  return [...voices].sort((a, b) => {
    const aFemale = FEMALE_HINT_RE.test(a.name) && !MALE_HINT_RE.test(a.name) ? 0 : 1;
    const bFemale = FEMALE_HINT_RE.test(b.name) && !MALE_HINT_RE.test(b.name) ? 0 : 1;
    if (aFemale !== bFemale) return aFemale - bFemale;
    const aMale = MALE_HINT_RE.test(a.name) ? 1 : 0;
    const bMale = MALE_HINT_RE.test(b.name) ? 1 : 0;
    return aMale - bMale;
  });
}

function getCandidateVoices(voices, language) {
  if (!Array.isArray(voices) || voices.length === 0) return [];

  const byPrefix = (prefix) =>
    sortVoicesByPreference(
      voices.filter((v) => (v.lang || "").toLowerCase().startsWith(prefix))
    );

  if (language === "mr") {
    return [...byPrefix("mr"), ...byPrefix("hi")];
  }
  if (language === "hi") {
    return byPrefix("hi");
  }
  return [...byPrefix("en-in"), ...byPrefix("en")];
}

export function pickBestVoice(voices, language) {
  const candidates = getCandidateVoices(voices, language);
  return candidates[0] || null;
}

export function isTtsSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function stopSpeech() {
  if (speakTimer) {
    clearTimeout(speakTimer);
    speakTimer = null;
  }
  activeUtterance = null;
  if (!isTtsSupported()) return;
  try {
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // Ignore cancel errors
  }
}

export function speakWithBestVoice(text, language, callbacks = {}) {
  if (!isTtsSupported() || !text) return;
  const { onStart, onEnd, onError } = callbacks;

  stopSpeech();

  const speakAttempt = (candidates, idx) => {
    try {
      const chosen = candidates[idx] || null;
      const utterance = new SpeechSynthesisUtterance(text);
      activeUtterance = utterance;

      if (chosen) {
        utterance.voice = chosen;
        utterance.lang = chosen.lang;
      } else {
        utterance.lang = SPEECH_LOCALES[language] || "en-IN";
      }

      utterance.rate = 0.98;
      utterance.pitch = 1.0;

      utterance.onstart = () => {
        onStart?.();
      };

      utterance.onend = () => {
        if (activeUtterance === utterance) {
          activeUtterance = null;
        }
        onEnd?.();
      };

      utterance.onerror = () => {
        if (idx + 1 < candidates.length) {
          speakAttempt(candidates, idx + 1);
          return;
        }
        if (activeUtterance === utterance) {
          activeUtterance = null;
        }
        onError?.();
      };

      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.speak(utterance);
    } catch {
      onError?.();
    }
  };

  const startWithVoices = () => {
    const voices = window.speechSynthesis.getVoices() || [];
    const candidates = getCandidateVoices(voices, language);
    // Delay slightly after cancel() to avoid Chromium dropping the utterance
    speakTimer = setTimeout(() => {
      speakTimer = null;
      speakAttempt(candidates, 0);
    }, 50);
  };

  const currentVoices = window.speechSynthesis.getVoices();
  if (currentVoices && currentVoices.length > 0) {
    startWithVoices();
    return;
  }

  let started = false;
  const handleVoices = () => {
    if (started) return;
    started = true;
    window.speechSynthesis.removeEventListener("voiceschanged", handleVoices);
    startWithVoices();
  };
  window.speechSynthesis.addEventListener("voiceschanged", handleVoices);
  setTimeout(() => {
    if (!started) {
      started = true;
      window.speechSynthesis.removeEventListener("voiceschanged", handleVoices);
      startWithVoices();
    }
  }, 150);
}
