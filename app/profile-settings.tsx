"use client";

import {
  Accessibility, Bell, Camera, ChevronRight, CircleUserRound, Database, Globe2,
  Image as ImageIcon, Languages, Laptop, LockKeyhole, Menu, Palette, Save,
  ShieldCheck, SlidersHorizontal, Smartphone, Trash2, Upload, Volume2,
} from "lucide-react";
import { ChangeEvent, ReactNode, useEffect, useState } from "react";

type SettingsTab = "general" | "appearance" | "privacy" | "notifications" | "security" | "devices" | "accessibility" | "advanced";
type ThemeMode = "light" | "dark" | "system";

type SettingsValues = {
  language: string;
  compactMode: boolean;
  theme: ThemeMode;
  accent: string;
  wallpaper: string;
  lastSeen: string;
  profileVisibility: string;
  readReceipts: boolean;
  blockUnknown: boolean;
  messageNotifications: boolean;
  callNotifications: boolean;
  notificationSounds: boolean;
  messagePreview: boolean;
  appLock: boolean;
  twoStep: boolean;
  autoDownload: boolean;
  dataSaver: boolean;
  fontSize: number;
  reduceMotion: boolean;
  highContrast: boolean;
  hardwareAcceleration: boolean;
  diagnostics: boolean;
};

const defaults: SettingsValues = {
  language:"English", compactMode:false, theme:"dark", accent:"#8b5cf6", wallpaper:"",
  lastSeen:"Everyone", profileVisibility:"Everyone", readReceipts:true, blockUnknown:false,
  messageNotifications:true, callNotifications:true, notificationSounds:true, messagePreview:true,
  appLock:false, twoStep:false, autoDownload:true, dataSaver:false, fontSize:100,
  reduceMotion:false, highContrast:false, hardwareAcceleration:true, diagnostics:false,
};

const tabs: Array<{ id: SettingsTab; label: string; icon: typeof Palette }> = [
  { id:"general", label:"General & language", icon:Globe2 },
  { id:"appearance", label:"Appearance", icon:Palette },
  { id:"privacy", label:"Privacy", icon:LockKeyhole },
  { id:"notifications", label:"Notifications", icon:Bell },
  { id:"security", label:"Security", icon:ShieldCheck },
  { id:"devices", label:"Devices & media", icon:Laptop },
  { id:"accessibility", label:"Accessibility", icon:Accessibility },
  { id:"advanced", label:"Advanced", icon:SlidersHorizontal },
];

const accents = ["#8b5cf6","#6e2cf2","#7155e8","#347dd6","#20a78f","#e47d25","#df4f68"];

type ProfileSettingsProps = {
  name: string;
  avatar: string;
  onOpenMenu: () => void;
  onSave: (profile: { name: string; avatar: string }) => void | Promise<void>;
  onApplyVisual: (settings: Pick<SettingsValues, "theme" | "accent" | "wallpaper" | "fontSize" | "reduceMotion" | "highContrast">) => void;
};

function Toggle({ checked, onChange, title, copy }: { checked: boolean; onChange: (checked: boolean) => void; title: string; copy: string }) {
  return (
    <label className="settings-toggle-row">
      <span><strong>{title}</strong><small>{copy}</small></span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <i />
    </label>
  );
}

function SettingsGroup({ title, copy, icon, children }: { title: string; copy: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section className="settings-group">
      <div className="settings-group-title">{icon}<div><h2>{title}</h2><p>{copy}</p></div></div>
      {children}
    </section>
  );
}

export default function ProfileSettings({ name, avatar, onOpenMenu, onSave, onApplyVisual }: ProfileSettingsProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("appearance");
  const [fullName, setFullName] = useState(name);
  const [username, setUsername] = useState(() => localStorage.getItem("chatx-profile-username") ?? "");
  const [email, setEmail] = useState(() => localStorage.getItem("chatx-profile-email") ?? "");
  const [photo, setPhoto] = useState(avatar);
  const [settings, setSettings] = useState<SettingsValues>(() => {
    try {
      return { ...defaults, ...JSON.parse(localStorage.getItem("chatx-settings") ?? "{}") as Partial<SettingsValues> };
    } catch {
      return defaults;
    }
  });
  const [linkedDevices, setLinkedDevices] = useState(["Windows · This device", "Chrome · Lahore"]);
  const [notice, setNotice] = useState("");

  useEffect(() => setFullName(name), [name]);
  useEffect(() => setPhoto(avatar), [avatar]);

  function update<K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) {
    setSettings((current) => ({ ...current, [key]: value }));
  }

  function previewTheme(theme: ThemeMode) {
    const next = { ...settings, theme };
    setSettings(next);
    onApplyVisual(next);
  }

  function choosePhoto(file?: File) {
    if (!file || file.size > 5 * 1024 * 1024) return setNotice("Image must be smaller than 5 MB");
    const reader = new FileReader();
    reader.onload = () => setPhoto(String(reader.result));
    reader.readAsDataURL(file);
  }

  function chooseWallpaper(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file || file.size > 8 * 1024 * 1024) return setNotice("Wallpaper must be smaller than 8 MB");
    const reader = new FileReader();
    reader.onload = () => update("wallpaper", String(reader.result));
    reader.readAsDataURL(file);
  }

  async function applySettings() {
    const cleanName = fullName.trim() || "ChatX User";
    localStorage.setItem("chatx-profile-name", cleanName);
    localStorage.setItem("chatx-profile-avatar", photo);
    localStorage.setItem("chatx-profile-username", username.trim());
    localStorage.setItem("chatx-profile-email", email.trim());
    localStorage.setItem("chatx-settings", JSON.stringify(settings));
    await onSave({ name: cleanName, avatar: photo });
    onApplyVisual(settings);
    setNotice("Profile updated in chats and everywhere");
    window.setTimeout(() => setNotice(""), 1800);
  }

  function resetSettings() {
    if (!window.confirm("Reset all settings to their defaults?")) return;
    localStorage.removeItem("chatx-settings");
    setSettings(defaults);
    onApplyVisual(defaults);
    setNotice("Settings reset");
  }

  function securityAction(message: string) {
    const value = window.prompt(message);
    if (value) setNotice("Security information updated");
  }

  return (
    <section className={`profile-settings-page ${settings.highContrast ? "settings-high-contrast" : ""}`}>
      <header className="settings-header">
        <button className="mobile-control" onClick={onOpenMenu} aria-label="Open menu"><Menu /></button>
        <div><h1>Settings</h1><p>Manage your ChatX desktop experience.</p></div>
        <button className="settings-apply" onClick={applySettings}><Save /> Apply</button>
      </header>

      <div className="settings-layout">
        <aside className="settings-nav premium-scroll">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} className={activeTab === id ? "active" : ""} onClick={() => setActiveTab(id)}>
              <Icon /><span>{label}</span><ChevronRight />
            </button>
          ))}
        </aside>

        <div className="settings-main premium-scroll" style={{ fontSize:`${settings.fontSize}%` }}>
          {activeTab === "general" && <>
            <SettingsGroup title="Profile" copy="Manage the details other people see." icon={<CircleUserRound />}>
              <div className="settings-profile-row">
                <div className="settings-avatar" style={{ backgroundImage:`url(${photo})` }}><label><Camera /><input type="file" accept="image/*" onChange={(event) => choosePhoto(event.target.files?.[0])} /></label></div>
                <div className="settings-form-grid">
                  <label>Full name<input value={fullName} onChange={(event) => setFullName(event.target.value)} /></label>
                  <label>Username<input value={username} onChange={(event) => setUsername(event.target.value.replace(/\s/g,""))} placeholder="@username" /></label>
                  <label className="wide">Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" /></label>
                </div>
              </div>
            </SettingsGroup>
            <SettingsGroup title="Language & layout" copy="Choose how ChatX looks and reads." icon={<Languages />}>
              <label className="settings-select-row"><span><strong>Display language</strong><small>Language used throughout the app</small></span><select value={settings.language} onChange={(event) => update("language",event.target.value)}><option>English</option><option>Urdu</option><option>Arabic</option><option>Spanish</option></select></label>
              <Toggle checked={settings.compactMode} onChange={(value) => update("compactMode",value)} title="Compact mode" copy="Show more content with tighter spacing" />
            </SettingsGroup>
          </>}

          {activeTab === "appearance" && <SettingsGroup title="Appearance" copy="Preview themes and accents before applying." icon={<Palette />}>
            <h3>Theme</h3>
            <div className="theme-choice">
              {(["light","dark","system"] as ThemeMode[]).map((mode) => <button key={mode} className={settings.theme === mode ? "active" : ""} onClick={() => previewTheme(mode)}><span className={`theme-preview ${mode}`} />{mode[0].toUpperCase()+mode.slice(1)}</button>)}
            </div>
            <h3>Accent color</h3>
            <div className="accent-choice">{accents.map((color) => <button key={color} className={settings.accent === color ? "active" : ""} style={{ background:color }} onClick={() => update("accent",color)} aria-label={`Use ${color} accent`} />)}</div>
            <div className="wallpaper-row">
              <span><strong>Custom wallpaper</strong><small>Use an image as your conversation background</small></span>
              {settings.wallpaper && <button onClick={() => update("wallpaper","")}><Trash2 /> Remove</button>}
              <label><Upload /> Upload<input type="file" accept="image/*" onChange={chooseWallpaper} /></label>
            </div>
            {settings.wallpaper && <div className="wallpaper-preview" style={{ backgroundImage:`url(${settings.wallpaper})` }}><ImageIcon /></div>}
          </SettingsGroup>}

          {activeTab === "privacy" && <SettingsGroup title="Privacy" copy="Control who can see your information." icon={<LockKeyhole />}>
            <label className="settings-select-row"><span><strong>Last seen & online</strong><small>Who can see when you are online</small></span><select value={settings.lastSeen} onChange={(event) => update("lastSeen",event.target.value)}><option>Everyone</option><option>Contacts</option><option>Nobody</option></select></label>
            <label className="settings-select-row"><span><strong>Profile photo</strong><small>Who can see your profile image</small></span><select value={settings.profileVisibility} onChange={(event) => update("profileVisibility",event.target.value)}><option>Everyone</option><option>Contacts</option><option>Nobody</option></select></label>
            <Toggle checked={settings.readReceipts} onChange={(value) => update("readReceipts",value)} title="Read receipts" copy="Let others know when messages are read" />
            <Toggle checked={settings.blockUnknown} onChange={(value) => update("blockUnknown",value)} title="Block unknown callers" copy="Silence calls from people outside your contacts" />
          </SettingsGroup>}

          {activeTab === "notifications" && <SettingsGroup title="Notifications" copy="Control alerts and notification sounds." icon={<Bell />}>
            <Toggle checked={settings.messageNotifications} onChange={(value) => update("messageNotifications",value)} title="Message notifications" copy="Show alerts for new messages" />
            <Toggle checked={settings.callNotifications} onChange={(value) => update("callNotifications",value)} title="Call notifications" copy="Show alerts for incoming calls" />
            <Toggle checked={settings.notificationSounds} onChange={(value) => update("notificationSounds",value)} title="Sounds" copy="Play notification sounds" />
            <Toggle checked={settings.messagePreview} onChange={(value) => update("messagePreview",value)} title="Message previews" copy="Show message text inside notifications" />
            <button className="settings-action" onClick={() => { new Audio("data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=").play().catch(() => undefined); setNotice("Test notification played"); }}><Volume2 /> Test notification</button>
          </SettingsGroup>}

          {activeTab === "security" && <SettingsGroup title="Security" copy="Protect your account and conversations." icon={<ShieldCheck />}>
            <Toggle checked={settings.appLock} onChange={(value) => update("appLock",value)} title="App lock" copy="Require your device password to open ChatX" />
            <Toggle checked={settings.twoStep} onChange={(value) => update("twoStep",value)} title="Two-step verification" copy="Add a PIN when registering your account again" />
            <button className="settings-action" onClick={() => securityAction("Enter a new local password")}><LockKeyhole /> Change password <ChevronRight /></button>
            <button className="settings-action" onClick={() => { navigator.clipboard?.writeText("CHATX-RECOVERY-4821"); setNotice("Recovery code copied"); }}><Database /> Copy recovery code</button>
          </SettingsGroup>}

          {activeTab === "devices" && <>
            <SettingsGroup title="Media" copy="Choose how files use storage and data." icon={<ImageIcon />}>
              <Toggle checked={settings.autoDownload} onChange={(value) => update("autoDownload",value)} title="Automatic downloads" copy="Download photos and documents automatically" />
              <Toggle checked={settings.dataSaver} onChange={(value) => update("dataSaver",value)} title="Data saver" copy="Reduce media quality when using mobile data" />
            </SettingsGroup>
            <SettingsGroup title="Linked devices" copy="Devices currently connected to this account." icon={<Laptop />}>
              {linkedDevices.map((device,index) => <div className="device-row" key={device}><span>{index ? <Smartphone /> : <Laptop />}<strong>{device}</strong></span><button disabled={index === 0} onClick={() => setLinkedDevices((items) => items.filter((item) => item !== device))}>{index === 0 ? "Current" : "Unlink"}</button></div>)}
            </SettingsGroup>
          </>}

          {activeTab === "accessibility" && <SettingsGroup title="Accessibility" copy="Make ChatX more comfortable to use." icon={<Accessibility />}>
            <label className="font-size-row"><span><strong>Text size</strong><small>{settings.fontSize}%</small></span><input type="range" min="80" max="130" step="5" value={settings.fontSize} onChange={(event) => update("fontSize",Number(event.target.value))} /></label>
            <Toggle checked={settings.reduceMotion} onChange={(value) => update("reduceMotion",value)} title="Reduce motion" copy="Limit animations and movement" />
            <Toggle checked={settings.highContrast} onChange={(value) => update("highContrast",value)} title="High contrast" copy="Increase contrast between interface elements" />
          </SettingsGroup>}

          {activeTab === "advanced" && <SettingsGroup title="Advanced" copy="Performance and diagnostic controls." icon={<SlidersHorizontal />}>
            <Toggle checked={settings.hardwareAcceleration} onChange={(value) => update("hardwareAcceleration",value)} title="Hardware acceleration" copy="Use your graphics processor when available" />
            <Toggle checked={settings.diagnostics} onChange={(value) => update("diagnostics",value)} title="Share diagnostics" copy="Send anonymous crash and performance reports" />
            <button className="settings-action" onClick={() => { localStorage.removeItem("chatx-call-history"); setNotice("Cached data cleared"); }}><Trash2 /> Clear cached data</button>
            <button className="settings-danger" onClick={resetSettings}><Trash2 /> Reset all settings</button>
          </SettingsGroup>}
        </div>
      </div>
      {notice && <div className="settings-notice">{notice}</div>}
    </section>
  );
}
