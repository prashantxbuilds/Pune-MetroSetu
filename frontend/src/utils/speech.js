const SPEECH_LOCALES = {
  en: "en-IN",
  hi: "hi-IN",
  mr: "mr-IN",
};

const FEMALE_HINT_RE =
  /female|woman|swara|aarohi|kalpana|heera|neerja|lekha|veena|google|zira|aria|jenny|raveena|aditi/i;
const MALE_HINT_RE =
  /\bmale\b|\bman\b|david|mark|madhur|manohar|prabhat|ravi|hemant|george/i;

function pickPreferredByLang(voices, langPrefix) {
  const matching = voices.filter((v) =>
    (v.lang || "").toLowerCase().startsWith(langPrefix)
  );
  if (matching.length === 0) return null;

  const female = matching.find(
    (v) => FEMALE_HINT_RE.test(v.name) && !MALE_HINT_RE.test(v.name)
  );
  if (female) return female;

  const nonMale = matching.find((v) => !MALE_HINT_RE.test(v.name));
  return nonMale || matching[0];
}

export function pickBestVoice(voices, language) {
  if (!Array.isArray(voices) || voices.length === 0) return null;

  if (language === "mr") {
    // 1. Native Marathi female/default voice if installed
    // 2. Fallback to Hindi female Devanagari voice so Marathi script is read properly
    return (
      pickPreferredByLang(voices, "mr") ||
      pickPreferredByLang(voices, "hi")
    );
  }

  if (language === "hi") {
    return pickPreferredByLang(voices, "hi");
  }

  return (
    pickPreferredByLang(voices, "en-in") ||
    pickPreferredByLang(voices, "en")
  );
}

export function isTtsSupported() {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function stopSpeech() {
  if (!isTtsSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // Ignore cancel errors
  }
}

export function speakWithBestVoice(text, language, callbacks = {}) {
  if (!isTtsSupported() || !text) return;
  const { onStart, onEnd, onError } = callbacks;

  const runSpeak = () => {
    try {
      window.speechSynthesis.cancel();
      const voices = window.speechSynthesis.getVoices() || [];
      const chosen = pickBestVoice(voices, language);
      const utterance = new SpeechSynthesisUtterance(text);

      if (chosen) {
        utterance.voice = chosen;
        utterance.lang = chosen.lang;
      } else {
        utterance.lang = SPEECH_LOCALES[language] || "en-IN";
      }

      utterance.rate = 0.98;
      utterance.pitch = 1.0;
      utterance.onstart = () => onStart?.();
      utterance.onend = () => onEnd?.();
      utterance.onerror = () => onError?.();
      window.speechSynthesis.speak(utterance);
    } catch {
      onError?.();
    }
  };

  const currentVoices = window.speechSynthesis.getVoices();
  if (currentVoices && currentVoices.length > 0) {
    runSpeak();
    return;
  }

  // Some browsers populate voices asynchronously on first call
  let spoken = false;
  const handleVoices = () => {
    if (spoken) return;
    spoken = true;
    window.speechSynthesis.removeEventListener("voiceschanged", handleVoices);
    runSpeak();
  };
  window.speechSynthesis.addEventListener("voiceschanged", handleVoices);
  setTimeout(() => {
    if (!spoken) {
      spoken = true;
      window.speechSynthesis.removeEventListener("voiceschanged", handleVoices);
      runSpeak();
    }
  }, 150);
}
