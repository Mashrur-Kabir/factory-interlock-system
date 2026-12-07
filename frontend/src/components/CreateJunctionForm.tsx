"use client";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";

const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export function CreateJunctionForm({
  onCreated,
}: {
  onCreated: (junctionId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function validate(id: string): string | null {
    if (id.length === 0) return "Enter a junction id.";
    if (id.length > 64) return "Must be 64 characters or fewer.";
    if (!ID_PATTERN.test(id))
      return "Only letters, numbers, - and _ are allowed.";
    return null;
  }

  async function submit() {
    const trimmed = value.trim();
    const validationError = validate(trimmed);
    if (validationError) {
      setError(validationError);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      await api.createJunction(trimmed);
      onCreated(trimmed);
      setValue("");
      setOpen(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setError("A junction with that id already exists.");
      } else {
        setError("Could not create junction.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="text-sm px-3 py-1.5 rounded-md transition-all hover:bg-white/5 active:scale-95"
        style={{ color: "var(--muted)", border: "1px dashed var(--border)" }}
      >
        + New junction
      </button>
    );
  }

  return (
    <div className="flex items-start gap-2">
      <div className="flex flex-col gap-1">
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
            if (e.key === "Escape") setOpen(false);
          }}
          placeholder="junction-b"
          disabled={busy}
          className="text-sm px-2.5 py-1.5 rounded-md bg-transparent font-mono"
          style={{
            border: "1px solid var(--border)",
            color: "var(--foreground)",
          }}
        />
        {error && (
          <span className="text-[11px]" style={{ color: "var(--danger)" }}>
            {error}
          </span>
        )}
      </div>
      <button
        onClick={submit}
        disabled={busy}
        className="ctrl-btn ctrl-btn--primary text-sm px-3 py-1.5 rounded-md transition-all active:scale-95 disabled:opacity-40"
        style={{ border: "1px solid #58a6ff", color: "#58a6ff" }}
      >
        {busy ? "···" : "Create"}
      </button>
      <button
        onClick={() => {
          setOpen(false);
          setError(null);
          setValue("");
        }}
        disabled={busy}
        className="ctrl-btn text-sm px-2 py-1.5 rounded-md transition-all active:scale-95 disabled:opacity-40"
        style={{ color: "var(--muted)" }}
      >
        Cancel
      </button>
    </div>
  );
}
