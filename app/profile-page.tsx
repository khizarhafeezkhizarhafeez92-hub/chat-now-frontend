"use client";

import { ImagePlus, Menu, Save, Trash2, Upload, UserRound } from "lucide-react";
import { FormEvent, useEffect, useState } from "react";

type ProfilePageProps = {
  name: string;
  avatar: string;
  onOpenMenu: () => void;
  onSave: (profile: { name: string; avatar: string }) => void | Promise<void>;
};

export default function ProfilePage({ name, avatar, onOpenMenu, onSave }: ProfilePageProps) {
  const [displayName, setDisplayName] = useState(name);
  const [photo, setPhoto] = useState(avatar);
  const [cover, setCover] = useState(() => localStorage.getItem("chatx-profile-cover") ?? "");
  const [username, setUsername] = useState(() => localStorage.getItem("chatx-profile-username") ?? "");
  const [status, setStatus] = useState(() => localStorage.getItem("chatx-profile-status") ?? "Available");
  const [phone, setPhone] = useState(() => localStorage.getItem("chatx-profile-phone") ?? "");
  const [bio, setBio] = useState(() => localStorage.getItem("chatx-profile-bio") ?? "");
  const [saved, setSaved] = useState(false);

  useEffect(() => setDisplayName(name), [name]);
  useEffect(() => setPhoto(avatar), [avatar]);

  function readImage(file: File | undefined, apply: (value: string) => void) {
    if (!file || file.size > 8 * 1024 * 1024) return;
    const reader = new FileReader();
    reader.onload = () => apply(String(reader.result));
    reader.readAsDataURL(file);
  }

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    const cleanName = displayName.trim() || "ChatX User";
    localStorage.setItem("chatx-profile-name", cleanName);
    localStorage.setItem("chatx-profile-avatar", photo);
    localStorage.setItem("chatx-profile-cover", cover);
    localStorage.setItem("chatx-profile-username", username.trim());
    localStorage.setItem("chatx-profile-status", status.trim());
    localStorage.setItem("chatx-profile-phone", phone.trim());
    localStorage.setItem("chatx-profile-bio", bio.trim());
    await onSave({ name: cleanName, avatar: photo });
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  }

  return (
    <section className="profile-page">
      <header className="profile-page-header">
        <button className="mobile-control" onClick={onOpenMenu} aria-label="Open menu"><Menu /></button>
        <div><h1>Your profile</h1><p>Edit how you appear across ChatX.</p></div>
        <button form="profile-form" className="profile-save"><Save /> Save</button>
      </header>

      <div className="profile-page-scroll premium-scroll">
        <form id="profile-form" className="profile-page-content" onSubmit={saveProfile}>
          <div className="profile-main-column">
            <section className="profile-cover-card">
              <div className="profile-cover" style={cover ? { backgroundImage:`url(${cover})` } : undefined}>
                <label><ImagePlus /> Edit cover<input type="file" accept="image/*" onChange={(event) => readImage(event.target.files?.[0],setCover)} /></label>
              </div>
              <div className="profile-avatar-actions">
                <div className="profile-large-avatar" style={{ backgroundImage:`url(${photo})` }}><i /></div>
                <label><Upload /> Upload avatar<input type="file" accept="image/*" onChange={(event) => readImage(event.target.files?.[0],setPhoto)} /></label>
                <button type="button" onClick={() => setPhoto("https://api.dicebear.com/9.x/initials/svg?seed=ChatX")}><Trash2 /> Remove</button>
              </div>
            </section>

            <section className="profile-details-card">
              <div className="profile-section-title"><UserRound /><div><h2>Profile details</h2><p>Your public identity and status.</p></div></div>
              <div className="profile-form-grid">
                <label>Display name<input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="Your name" /></label>
                <label>Username<div><span>@</span><input value={username} onChange={(event) => setUsername(event.target.value.replace(/\s/g,""))} placeholder="username" /></div></label>
                <label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option>Available</option><option>Busy</option><option>At work</option><option>Offline</option></select></label>
                <label>Phone<input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+92 300 1234567" /></label>
                <label className="profile-bio">Bio / About<textarea maxLength={220} value={bio} onChange={(event) => setBio(event.target.value)} placeholder="Tell people about yourself" /><small>{bio.length}/220</small></label>
              </div>
            </section>
          </div>

          <aside className="profile-preview-card">
            <div className="profile-preview-cover" style={cover ? { backgroundImage:`url(${cover})` } : undefined} />
            <div className="profile-preview-avatar" style={{ backgroundImage:`url(${photo})` }}><i /></div>
            <h2>{displayName || "ChatX User"}</h2>
            <strong>@{username || "username"}</strong>
            <p>{bio || "No bio yet."}</p>
            <div className="profile-stats"><span><b>8</b>Friends</span><span><b>3</b>Groups</span><span><b>24</b>Media</span></div>
            <small>Joined July 2026</small>
          </aside>
        </form>
      </div>
      {saved && <div className="profile-saved">Profile saved successfully</div>}
    </section>
  );
}
