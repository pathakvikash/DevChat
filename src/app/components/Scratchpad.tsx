"use client";

import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import SidePanel from "./ui/SidePanel";

interface ScratchpadProps {
  isOpen: boolean;
  onClose: () => void;
  conversationId: string;
}

const DEBOUNCE_MS = 500;

export default function Scratchpad({
  isOpen,
  onClose,
  conversationId,
}: ScratchpadProps) {
  const [notes, setNotes] = useState("");
  const [loadedFor, setLoadedFor] = useState<string | null>(null); // the note is editable only once it has loaded
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loaded = loadedFor === conversationId;
  const failed = failedFor === conversationId;
  const notesRef = useRef(notes);
  const savedRef = useRef(""); // what the server last got
  const live = useRef({ id: conversationId, loaded });
  useEffect(() => {
    notesRef.current = notes;
    live.current = { id: conversationId, loaded };
  });

  const patch = (id: string, note: string, keepalive = false) => {
    savedRef.current = note;
    return fetch(`/api/conversations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note }),
      keepalive,
    }).catch(console.error);
  };

  useEffect(() => {
    let cancelled = false; // dev Strict Mode fires this twice; only the last load may apply
    fetch(`/api/conversations/${conversationId}`)
      .then((r) => {
        if (!r.ok) throw new Error(`Loading the note failed (${r.status})`);
        return r.json();
      })
      .then((conv) => {
        if (cancelled) return;
        const note = conv.note ?? "";
        savedRef.current = note;
        setNotes(note);
        setLoadedFor(conversationId);
      })
      .catch((e) => {
        console.error(e);
        if (!cancelled) setFailedFor(conversationId);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, attempt]);

  useEffect(() => {
    if (!loaded || notes === savedRef.current) return;
    const timer = setTimeout(() => patch(conversationId, notes), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [notes, conversationId, loaded]);

  // Closing unmounts the panel: send what was typed in the last 500 ms before the timer is lost.
  useEffect(
    () => () => {
      if (live.current.loaded && notesRef.current !== savedRef.current) patch(live.current.id, notesRef.current, true);
    },
    [],
  );

  function handleClear() {
    setNotes("");
    patch(conversationId, "");
  }

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title="Scratchpad Notes"
      subtitle="Free-form notes for this conversation"
    >
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Type your notes here..."
        className="w-full min-h-[50vh] glass-input rounded-[var(--glass-radius-md)] px-4 py-3 text-sm resize-y"
        spellCheck={false}
        readOnly={!loaded}
      />
      {failed && (
        <p className="text-sm text-red-400">
          Couldn&apos;t load the note.{" "}
          <button className="underline" onClick={() => { setFailedFor(null); setAttempt((n) => n + 1); }}>Retry</button>
        </p>
      )}
      <button
        onClick={handleClear}
        className="flex items-center gap-2 px-3 py-2 text-sm text-zinc-400 hover:text-red-400 glass-button rounded-[var(--glass-radius-md)] transition"
      >
        <Trash2 size={14} />
        Clear
      </button>
    </SidePanel>
  );
}
