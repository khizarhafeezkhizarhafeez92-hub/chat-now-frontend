"use client";

import {
  AtSign, Bell, Check, ChevronLeft, ChevronRight, Droplet, Eye, ImagePlus,
  Lock, MessageSquare, Moon, Phone, Sparkles, Sun, Upload, UserRound, Volume2,
} from "lucide-react";
import { ChangeEvent, MouseEvent, ReactNode, useRef, useState } from "react";
import BrandMark from "./brand-mark";
import { API_URL, BackendUser, updateAvatar, updateBackendTheme, uploadBackendFile } from "./lib/api";

type StepId = "photo" | "theme" | "accent" | "notifications" | "privacy" | "finish";

type Prefs = {
  photo: string;
  theme: "dark" | "light";
  accent: string;
  desktopNotifications: boolean;
  messageSounds: boolean;
  friendRequests: boolean;
  callNotifications: boolean;
  mentionNotifications: boolean;
  lastSeen: string;
  profileVisibility: string;
  readReceipts: boolean;
};

const STEPS: Array<{ id: StepId; label: string; icon: typeof UserRound }> = [
  { id: "photo", label: "Your photo", icon: UserRound },
  { id: "theme", label: "Theme", icon: Droplet },
  { id: "accent", label: "Accent", icon: Sparkles },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "privacy", label: "Privacy", icon: Lock },
  { id: "finish", label: "Finish", icon: Sparkles },
];

const ACCENTS = ["#14d4a8", "#8b5cf6", "#6e2cf2", "#347dd6", "#20a78f", "#e47d25", "#df4f68"];

type OnboardingFlowProps = {
  user: BackendUser;
  onComplete: (user: BackendUser, prefs: Prefs) => void;
};

function ToggleRow({
  icon, title, copy, checked, onChange,
}: {
  icon: ReactNode;
  title: string;
  copy: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="setup-toggle">
      <span className="setup-toggle-icon">{icon}</span>
      <span className="setup-toggle-copy">
        <strong>{title}</strong>
        <small>{copy}</small>
      </span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <i />
    </label>
  );
}

function DesktopNotificationToggle({
  checked,
  onGranted,
  onDenied,
}: {
  checked: boolean;
  onGranted: () => void;
  onDenied: (message: string) => void;
}) {
  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    if (checked) {
      onDenied("");
      return;
    }
    if (typeof window === "undefined" || typeof Notification === "undefined") {
      onDenied("Desktop notifications are not supported in this browser.");
      return;
    }
    if (!window.isSecureContext) {
      onDenied("Use http://localhost:3000 so the browser can show the Allow permission popup.");
      return;
    }
    if (Notification.permission === "granted") {
      onGranted();
      try {
        new Notification("ChatX notifications enabled", {
          body: "You’ll get alerts for new messages and calls.",
        });
      } catch {
        // ignore
      }
      return;
    }
    // Must run directly from this click so the Allow popup appears.
    void Notification.requestPermission().then((permission) => {
      if (permission === "granted") {
        onGranted();
        try {
          new Notification("ChatX notifications enabled", {
            body: "You’ll get alerts for new messages and calls.",
          });
        } catch {
          // ignore
        }
        return;
      }
      onDenied(
        permission === "denied"
          ? "Notifications are blocked. Allow ChatX in your browser site settings, then try again."
          : "Click Allow on the browser popup to enable desktop notifications.",
      );
    });
  }

  return (
    <button type="button" className="setup-toggle" onClick={handleClick}>
      <span className="setup-toggle-icon"><Bell /></span>
      <span className="setup-toggle-copy">
        <strong>Desktop notifications</strong>
        <small>Turn on to automatically ask for Allow permission.</small>
      </span>
      <input type="checkbox" checked={checked} readOnly tabIndex={-1} />
      <i />
    </button>
  );
}

export default function OnboardingFlow({ user, onComplete }: OnboardingFlowProps) {
  const [step, setStep] = useState(0);
  const [maxReached, setMaxReached] = useState(0);
  const [entering, setEntering] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [prefs, setPrefs] = useState<Prefs>({
    photo: user.avatar_url
      ? (user.avatar_url.startsWith("http") ? user.avatar_url : `${API_URL}${user.avatar_url}`)
      : "",
    theme: "dark",
    accent: "#14d4a8",
    desktopNotifications: false,
    messageSounds: true,
    friendRequests: true,
    callNotifications: true,
    mentionNotifications: true,
    lastSeen: "Everyone",
    profileVisibility: "Everyone",
    readReceipts: true,
  });

  const current = STEPS[step];

  function goTo(index: number) {
    if (index < 0 || index >= STEPS.length) return;
    if (index > maxReached + 1) return;
    setError("");
    setStep(index);
    setMaxReached((value) => Math.max(value, index));
  }

  function patch(partial: Partial<Prefs>) {
    setPrefs((currentPrefs) => ({ ...currentPrefs, ...partial }));
  }

  async function onPhotoPicked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
      setError("Use JPEG, PNG, or WebP.");
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError("Photo must be 25 MB or smaller.");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const preview = URL.createObjectURL(file);
      patch({ photo: preview });
      const upload = await uploadBackendFile(file, "image");
      const updated = await updateAvatar(upload.url);
      const url = updated.avatar_url?.startsWith("http")
        ? updated.avatar_url
        : `${API_URL}${updated.avatar_url || upload.url}`;
      patch({ photo: url });
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : "Could not upload photo.");
    } finally {
      setUploading(false);
    }
  }

  async function enterChatX() {
    if (entering) return;
    setEntering(true);
    setError("");
    try {
      await updateBackendTheme(prefs.theme).catch(() => undefined);
      const nextSettings = {
        theme: prefs.theme,
        accent: prefs.accent,
        wallpaper: "",
        lastSeen: prefs.lastSeen,
        profileVisibility: prefs.profileVisibility,
        readReceipts: prefs.readReceipts,
        messageNotifications: prefs.desktopNotifications,
        callNotifications: prefs.callNotifications,
        notificationSounds: prefs.messageSounds,
        messagePreview: true,
        friendRequestNotifications: prefs.friendRequests,
        mentionNotifications: prefs.mentionNotifications,
      };
      try {
        const existing = JSON.parse(localStorage.getItem("chatx-settings") ?? "{}") as Record<string, unknown>;
        localStorage.setItem("chatx-settings", JSON.stringify({ ...existing, ...nextSettings }));
      } catch {
        localStorage.setItem("chatx-settings", JSON.stringify(nextSettings));
      }
      localStorage.setItem("chatx-theme", prefs.theme);
      localStorage.setItem("chatx-onboarding-done", "1");
      if (prefs.photo) localStorage.setItem("chatx-profile-avatar", prefs.photo);
      await new Promise((resolve) => window.setTimeout(resolve, 1600));
      onComplete(user, prefs);
    } catch (enterError) {
      setEntering(false);
      setError(enterError instanceof Error ? enterError.message : "Could not enter ChatX.");
    }
  }

  if (entering) {
    return (
      <main className="setup-page">
        <div className="entry-orb entry-orb-left" />
        <div className="entry-orb entry-orb-right" />
        <div className="setup-loading">
          <div className="setup-loading-ring" />
          <div className="setup-loading-brand"><BrandMark size={30} />Chat<span>X</span></div>
          <p>Preparing your workspace…</p>
        </div>
      </main>
    );
  }

  return (
    <main className="setup-page">
      <div className="entry-orb entry-orb-left" />
      <div className="entry-orb entry-orb-right" />
      <section
        className={`setup-shell ${prefs.theme === "light" ? "theme-light" : ""}`}
        style={{ ["--setup-accent" as string]: prefs.accent }}
      >
        <header className="setup-top">
          <div className="setup-logo">Chat<span>X</span></div>
          <div className="setup-progress">
            <span>Step {step + 1} of {STEPS.length}</span>
            <div className="setup-progress-track" aria-hidden>
              {STEPS.map((item, index) => (
                <i key={item.id} className={index <= step ? "filled" : ""} />
              ))}
            </div>
          </div>
        </header>

        <div className="setup-body">
          <aside className="setup-rail">
            <nav>
              {STEPS.map((item, index) => {
                const Icon = item.icon;
                const done = index < step;
                const active = index === step;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`setup-rail-item ${active ? "active" : ""} ${done ? "done" : ""}`}
                    onClick={() => goTo(index)}
                    disabled={index > maxReached}
                  >
                    <span className="setup-rail-icon">
                      {done ? <Check /> : <Icon />}
                    </span>
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <div className="setup-tip">
              <Sparkles />
              <div>
                <strong>Personalize your experience</strong>
                <p>Every choice can be changed later from your settings.</p>
              </div>
            </div>
          </aside>

          <div className="setup-main">
            {current.id === "photo" && (
              <>
                <h1>Add a profile picture</h1>
                <p className="setup-lead">Help friends recognize you. You can always change this later.</p>
                <div className="setup-card setup-photo-card">
                  <button
                    type="button"
                    className="setup-photo-preview"
                    onClick={() => fileRef.current?.click()}
                    aria-label="Choose profile photo"
                  >
                    {prefs.photo ? <img src={prefs.photo} alt="" /> : <ImagePlus />}
                  </button>
                  <button
                    type="button"
                    className="setup-outline-btn"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading}
                  >
                    <Upload /> {uploading ? "Uploading…" : "Upload a photo"}
                  </button>
                  <small>JPEG, PNG, or WebP · Up to 25 MB</small>
                  <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={onPhotoPicked} />
                </div>
              </>
            )}

            {current.id === "theme" && (
              <>
                <h1>Choose your theme</h1>
                <p className="setup-lead">Pick the look that feels right. You can switch anytime.</p>
                <div className="setup-theme-grid">
                  {([
                    { id: "dark" as const, label: "Dark", icon: <Moon />, copy: "Easy on the eyes at night" },
                    { id: "light" as const, label: "Light", icon: <Sun />, copy: "Bright and clear by day" },
                  ]).map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      className={`setup-theme-card ${prefs.theme === option.id ? "active" : ""}`}
                      onClick={() => patch({ theme: option.id })}
                    >
                      <span className={`setup-theme-swatch ${option.id}`}>{option.icon}</span>
                      <strong>{option.label}</strong>
                      <small>{option.copy}</small>
                    </button>
                  ))}
                </div>
              </>
            )}

            {current.id === "accent" && (
              <>
                <h1>Pick an accent</h1>
                <p className="setup-lead">This color highlights buttons, links, and active states.</p>
                <div className="setup-card setup-accent-card">
                  <div className="setup-accent-swatches">
                    {ACCENTS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        className={prefs.accent === color ? "active" : ""}
                        style={{ background: color }}
                        onClick={() => patch({ accent: color })}
                        aria-label={`Accent ${color}`}
                      >
                        {prefs.accent === color ? <Check /> : null}
                      </button>
                    ))}
                  </div>
                  <div className="setup-accent-preview" style={{ background: prefs.accent }}>
                    Preview · Continue
                  </div>
                </div>
              </>
            )}

            {current.id === "notifications" && (
              <>
                <div className="setup-finish-heading">
                  <span className="setup-finish-badge"><Bell /></span>
                  <div>
                    <h1>Stay in the loop</h1>
                    <p className="setup-lead">Choose which moments deserve your attention.</p>
                  </div>
                </div>
                <div className="setup-card setup-toggle-list">
                  <DesktopNotificationToggle
                    checked={prefs.desktopNotifications}
                    onGranted={() => {
                      patch({ desktopNotifications: true });
                      setError("");
                    }}
                    onDenied={(message) => {
                      patch({ desktopNotifications: false });
                      setError(message);
                    }}
                  />
                  <ToggleRow icon={<Volume2 />} title="Message sounds" copy="Play a subtle sound for new messages." checked={prefs.messageSounds} onChange={(value) => patch({ messageSounds: value })} />
                  <ToggleRow icon={<UserRound />} title="Friend requests" copy="Notify you when someone wants to connect." checked={prefs.friendRequests} onChange={(value) => patch({ friendRequests: value })} />
                  <ToggleRow icon={<Phone />} title="Call notifications" copy="Alert you about incoming calls." checked={prefs.callNotifications} onChange={(value) => patch({ callNotifications: value })} />
                  <ToggleRow icon={<AtSign />} title="Mention notifications" copy="Notify you when someone mentions you." checked={prefs.mentionNotifications} onChange={(value) => patch({ mentionNotifications: value })} />
                </div>
              </>
            )}

            {current.id === "privacy" && (
              <>
                <h1>Control your privacy</h1>
                <p className="setup-lead">Decide who can see your activity and profile details.</p>
                <div className="setup-card setup-privacy-card">
                  <label>
                    <span><Lock /><strong>Last seen</strong><small>Who can see when you were last online</small></span>
                    <select value={prefs.lastSeen} onChange={(event) => patch({ lastSeen: event.target.value })}>
                      <option>Everyone</option>
                      <option>Contacts</option>
                      <option>Nobody</option>
                    </select>
                  </label>
                  <label>
                    <span><Eye /><strong>Profile visibility</strong><small>Who can view your full profile</small></span>
                    <select value={prefs.profileVisibility} onChange={(event) => patch({ profileVisibility: event.target.value })}>
                      <option>Everyone</option>
                      <option>Contacts</option>
                      <option>Nobody</option>
                    </select>
                  </label>
                  <ToggleRow
                    icon={<MessageSquare />}
                    title="Read receipts"
                    copy="Let others know when you’ve read their messages."
                    checked={prefs.readReceipts}
                    onChange={(value) => patch({ readReceipts: value })}
                  />
                </div>
              </>
            )}

            {current.id === "finish" && (
              <>
                <div className="setup-finish-heading">
                  <span className="setup-finish-badge"><Sparkles /></span>
                  <div>
                    <h1>Ready when you are</h1>
                    <p className="setup-lead">Everything is configured. Your conversations are waiting.</p>
                  </div>
                </div>
                <div className="setup-card setup-finish-card">
                  <div className="setup-finish-check"><Check /></div>
                  <strong>You&apos;re all set.</strong>
                  <p>Your profile, appearance, notifications, and privacy preferences are ready.</p>
                </div>
              </>
            )}

            {error && <div className="setup-error">{error}</div>}

            <footer className="setup-footer">
              <button type="button" className="setup-back" onClick={() => goTo(step - 1)} disabled={step === 0}>
                <ChevronLeft /> Back
              </button>
              <div className="setup-footer-right">
                {current.id !== "finish" && (
                  <button type="button" className="setup-skip" onClick={() => goTo(step + 1)}>Skip</button>
                )}
                {current.id === "finish" ? (
                  <button type="button" className="setup-continue" onClick={() => void enterChatX()}>
                    Enter ChatX <Sparkles />
                  </button>
                ) : (
                  <button type="button" className="setup-continue" onClick={() => goTo(step + 1)}>
                    Continue <ChevronRight />
                  </button>
                )}
              </div>
            </footer>
          </div>
        </div>
      </section>
    </main>
  );
}

export type { Prefs as OnboardingPrefs };
