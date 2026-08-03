"use client";

import { Clock3, Search, Sparkles, X } from "lucide-react";
import { KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";

type EmojiEntry = { emoji: string; name: string };
type Category = { id: string; label: string; icon: string; emojis: EmojiEntry[] };

const makeEntries = (values: Array<[string, string]>): EmojiEntry[] =>
  values.map(([emoji, name]) => ({ emoji, name }));

const categories: Category[] = [
  { id: "smileys", label: "Smileys & Emotion", icon: "😀", emojis: makeEntries([
    ["😂","laugh"],["🤣","rolling laugh"],["😊","smile"],["😍","heart eyes"],["😘","kiss"],["😎","cool sunglasses"],["🤩","star eyes"],["😢","sad tear"],["😭","crying"],["😡","angry"],["🤔","thinking"],["😴","sleeping"],["🥳","party"],["😇","angel"],["😮","surprised"],
  ]) },
  { id: "people", label: "People & Body", icon: "🙋", emojis: makeEntries([
    ["👍","thumbs up like"],["👎","thumbs down dislike"],["👏","clap applause"],["🙌","raised hands celebrate"],["🤝","handshake"],["👋","wave hello"],["🙏","pray thanks"],["💪","strong muscle"],["🤞","fingers crossed"],["✌️","victory peace"],["🤟","love you gesture"],
  ]) },
  { id: "nature", label: "Animals & Nature", icon: "🐶", emojis: makeEntries([
    ["🐶","dog"],["🐱","cat"],["🐭","mouse"],["🦁","lion"],["🐯","tiger"],["🐼","panda"],["🐸","frog"],["🐵","monkey"],["🦋","butterfly"],["🌸","blossom flower"],["🌹","rose"],["🌲","tree"],["🌞","sun"],["🌙","moon"],
  ]) },
  { id: "food", label: "Food & Drink", icon: "🍔", emojis: makeEntries([
    ["🍕","pizza"],["🍔","burger"],["🌮","taco"],["🍟","fries"],["🍩","donut"],["🍪","cookie"],["🍰","cake"],["☕","coffee"],["🍺","beer"],["🍎","apple"],["🍓","strawberry"],["🍉","watermelon"],
  ]) },
  { id: "activities", label: "Activities", icon: "⚽", emojis: makeEntries([
    ["⚽","football soccer"],["🏀","basketball"],["🎮","game controller"],["🎲","dice"],["🏆","trophy"],["🎸","guitar"],["🎹","piano"],["🏓","table tennis"],["🏸","badminton"],["🏊","swimming"],
  ]) },
  { id: "travel", label: "Travel & Places", icon: "🚗", emojis: makeEntries([
    ["🚗","car"],["✈️","airplane travel"],["🚆","train"],["🚢","ship"],["⛽","fuel"],["🏠","home house"],["🏖️","beach"],["🗽","statue liberty"],["🌋","volcano"],
  ]) },
  { id: "objects", label: "Objects", icon: "💡", emojis: makeEntries([
    ["📱","phone mobile"],["💻","laptop computer"],["⌚","watch"],["📷","camera"],["🎧","headphones"],["🔋","battery"],["💡","light idea"],["🔑","key"],["📚","books"],["💰","money"],
  ]) },
  { id: "symbols", label: "Symbols", icon: "❤️", emojis: makeEntries([
    ["❤️","heart red love"],["💙","blue heart"],["💚","green heart"],["💜","purple heart"],["🖤","black heart"],["🤍","white heart"],["💛","yellow heart"],["💯","hundred"],["✔️","check correct"],["❌","cross wrong"],["⭐","star"],["🔥","fire"],["✨","sparkles"],["🎉","celebration"],
  ]) },
  { id: "flags", label: "Flags", icon: "🏳️", emojis: makeEntries([
    ["🇵🇰","pakistan flag"],["🇺🇸","united states america flag"],["🇬🇧","united kingdom flag"],["🇨🇦","canada flag"],["🇦🇪","uae flag"],["🇸🇦","saudi arabia flag"],["🇮🇳","india flag"],["🇯🇵","japan flag"],["🇩🇪","germany flag"],["🇫🇷","france flag"],
  ]) },
];

const RECENT_KEY = "chatx-recent-emojis";
const FREQUENT_KEY = "chatx-emoji-frequency";
const skinTones = ["", "🏻", "🏼", "🏽", "🏾", "🏿"];
const skinToneSupported = new Set(["👍","👎","👏","🙌","👋","🙏","💪","🤞","✌️","🤟"]);

function readRecent() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as string[]; } catch { return []; }
}

function readFrequency() {
  try { return JSON.parse(localStorage.getItem(FREQUENT_KEY) ?? "{}") as Record<string, number>; } catch { return {}; }
}

function withSkinTone(emoji: string, tone: string) {
  if (!tone || !skinToneSupported.has(emoji)) return emoji;
  return emoji.replace("\uFE0F", "") + tone;
}

export default function EmojiPicker({
  onSelect,
  onClose,
  compact = false,
}: {
  onSelect: (emoji: string) => void;
  onClose: () => void;
  compact?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState("smileys");
  const [skinTone, setSkinTone] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [frequency, setFrequency] = useState<Record<string, number>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setRecent(readRecent());
      setFrequency(readFrequency());
      searchRef.current?.focus();
    });
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onCloseRef.current();
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", closeOutside);
    };
  }, []);

  const allEmojis = useMemo(() => categories.flatMap((category) => category.emojis), []);
  const visible = useMemo(() => {
    if (query.trim()) {
      const clean = query.toLowerCase().trim();
      return allEmojis.filter((item) => item.name.includes(clean) || item.emoji.includes(clean));
    }
    return categories.find((category) => category.id === activeCategory)?.emojis ?? [];
  }, [activeCategory, allEmojis, query]);

  const frequent = useMemo(() =>
    Object.entries(frequency).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([emoji]) => emoji),
  [frequency]);

  function choose(emoji: string) {
    const finalEmoji = withSkinTone(emoji, skinTone);
    const nextRecent = [finalEmoji, ...recent.filter((item) => item !== finalEmoji)].slice(0, 24);
    const nextFrequency = { ...frequency, [finalEmoji]: (frequency[finalEmoji] ?? 0) + 1 };
    setRecent(nextRecent);
    setFrequency(nextFrequency);
    localStorage.setItem(RECENT_KEY, JSON.stringify(nextRecent));
    localStorage.setItem(FREQUENT_KEY, JSON.stringify(nextFrequency));
    onSelect(finalEmoji);
  }

  function navigateGrid(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowRight","ArrowLeft","ArrowDown","ArrowUp"].includes(event.key)) return;
    const buttons = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>(".emoji-grid button") ?? []);
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    const columns = compact ? 7 : 8;
    const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : event.key === "ArrowDown" ? columns : -columns;
    buttons[Math.max(0, Math.min(buttons.length - 1, index + delta))]?.focus();
  }

  return (
    <div className={`emoji-picker ${compact ? "compact" : ""}`} ref={rootRef} onKeyDown={navigateGrid}>
      <header><strong><Sparkles /> Emojis</strong><button onClick={onClose} aria-label="Close emoji picker"><X /></button></header>
      <label className="emoji-search"><Search /><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search emojis…" /></label>
      <div className="emoji-toolbar">
        <div className="emoji-categories">
          {categories.map((category) => <button className={activeCategory === category.id ? "active" : ""} key={category.id} title={category.label} onClick={() => { setActiveCategory(category.id); setQuery(""); }}>{category.icon}</button>)}
        </div>
        <div className="skin-tones" title="Skin tone">
          {skinTones.map((tone, index) => <button className={skinTone === tone ? "active" : ""} key={index} onClick={() => setSkinTone(tone)}>{tone || "●"}</button>)}
        </div>
      </div>
      <div className="emoji-scroll premium-scroll">
        {!query && recent.length > 0 && <section><h4><Clock3 /> Recently Used</h4><div className="emoji-grid small">{recent.slice(0, 16).map((emoji, index) => <button key={`${emoji}-${index}`} onClick={() => choose(emoji)}>{emoji}</button>)}</div></section>}
        {!query && frequent.length > 0 && <section><h4>⚡ Frequently Used</h4><div className="emoji-grid small">{frequent.map((emoji) => <button key={emoji} onClick={() => choose(emoji)}>{emoji}</button>)}</div></section>}
        <section><h4>{query ? `Results for “${query}”` : categories.find((item) => item.id === activeCategory)?.label}</h4><div className="emoji-grid">{visible.map((item) => <button key={`${activeCategory}-${item.emoji}`} title={item.name} onClick={() => choose(item.emoji)}>{withSkinTone(item.emoji, skinTone)}</button>)}</div>{visible.length === 0 && <div className="emoji-empty">No emoji found</div>}</section>
      </div>
    </div>
  );
}

export const quickReactions = ["❤️","😂","👍","👎","😮","😢","😡","🔥","🎉"];
