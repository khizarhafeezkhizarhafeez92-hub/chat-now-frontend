"use client";

import {
  CalendarDays, Camera, ContactRound, FileText, Headphones, Images,
  ListPlus, Sticker,
} from "lucide-react";
import { useEffect, useRef } from "react";

export type AttachmentAction = "document" | "media" | "camera" | "audio" | "contact" | "poll" | "event" | "sticker";

const actions = [
  { id: "document", label: "Document", icon: FileText, color: "#7c5cff" },
  { id: "media", label: "Photos & videos", icon: Images, color: "#168cff" },
  { id: "camera", label: "Camera", icon: Camera, color: "#ff2d79" },
  { id: "audio", label: "Audio", icon: Headphones, color: "#ff7139" },
  { id: "contact", label: "Contact", icon: ContactRound, color: "#17aee2" },
  { id: "poll", label: "Poll", icon: ListPlus, color: "#ffc32b" },
  { id: "event", label: "Event", icon: CalendarDays, color: "#ff3d9f" },
  { id: "sticker", label: "New sticker", icon: Sticker, color: "#12d5b1" },
] as const;

export default function AttachmentMenu({
  onChoose,
  onClose,
}: {
  onChoose: (action: AttachmentAction) => void;
  onClose: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onCloseRef.current();
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  return (
    <div className="attachment-menu" ref={rootRef}>
      {actions.map(({ id, label, icon: Icon, color }) => (
        <button key={id} onClick={() => onChoose(id)}>
          <Icon style={{ color }} /><span>{label}</span>
        </button>
      ))}
    </div>
  );
}
