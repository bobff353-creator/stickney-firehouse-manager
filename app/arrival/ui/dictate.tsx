"use client";
import { useEffect, useRef, useState } from "react";
import { Mic } from "lucide-react";
type Recognition = {
  lang: string;
  onresult: (e: {
    results: ArrayLike<ArrayLike<{ transcript: string }>>;
  }) => void;
  onerror: () => void;
  onend: () => void;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};
export default function Dictate({
  append,
}: {
  append: (text: string) => void;
}) {
  const [message, setMessage] = useState(""),
    [listening, setListening] = useState(false);
  const current = useRef<Recognition | null>(null);
  useEffect(
    () => () => {
      const v = current.current;
      current.current = null;
      v?.abort();
    },
    [],
  );
  function start() {
    if (current.current) {
      current.current.stop();
      return;
    }
    const w = window as SpeechWindow;
    const Voice = w.SpeechRecognition || w.webkitSpeechRecognition;
    const fail = () => {
      setMessage(
        "Dictation unavailable. Use your keyboard microphone or type the note.",
      );
    };
    if (!Voice) {
      fail();
      return;
    }
    try {
      const r = new Voice();
      current.current = r;
      r.lang = "en-US";
      r.onresult = (e) => {
        if (current.current === r) {
          append(
            Array.from(e.results)
              .map((line) => line[0].transcript)
              .join(" "),
          );
          setMessage("Check the wording before sending.");
        }
      };
      r.onerror = () => {
        if (current.current === r) fail();
      };
      r.onend = () => {
        if (current.current === r) {
          current.current = null;
          setListening(false);
          setMessage((m) =>
            m === "Listening…" ? "No speech captured. Try again or type." : m,
          );
        }
      };
      setMessage("Listening…");
      setListening(true);
      r.start();
    } catch {
      current.current = null;
      setListening(false);
      fail();
    }
  }
  return (
    <div className="crew-dictate">
      <button
        type="button"
        className="btn"
        onClick={start}
        aria-pressed={listening}
      >
        <Mic size={18} />
        {listening ? "Stop dictation" : "Dictate note"}
      </button>
      <small role="status">
        {message ||
          "Your browser may use an online speech service. Leave out private details."}
      </small>
    </div>
  );
}
