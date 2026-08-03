"use client";

import {
  ArrowLeft, CalendarDays, Camera, Check, ChevronDown, Eye, EyeOff,
  LockKeyhole, Mail, MessageCircle, Phone, Upload, UserRound,
} from "lucide-react";
import { FormEvent, useMemo, useState } from "react";
import BrandMark from "./brand-mark";
import {
  forgotPassword, loginBackend, registerBackend, updateAvatar, updateCurrentUser,
  uploadBackendFile,
} from "./lib/api";

type Step = "login" | "account" | "details-one" | "details-two" | "profile";

export default function AuthFlow({ onComplete }: { onComplete: (name: string) => void }) {
  const [step, setStep] = useState<Step>("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [remember, setRemember] = useState(true);
  const [birthDate, setBirthDate] = useState("");
  const [gender, setGender] = useState("Male");
  const [country, setCountry] = useState("Pakistan");
  const [phone, setPhone] = useState("");
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [photo, setPhoto] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const currentOnboardingStep = step === "details-one" ? 1 : step === "details-two" ? 2 : 3;
  const usernameValid = username.length >= 3 && /^[a-zA-Z0-9_]+$/.test(username);
  const accountValid = useMemo(
    () => name.trim().length >= 2 && /^\S+@\S+\.\S+$/.test(email) &&
      password.length >= 8 && password === confirmPassword && acceptedTerms,
    [acceptedTerms, confirmPassword, email, name, password],
  );

  function go(next: Step) {
    setError("");
    setNotice("");
    setStep(next);
  }

  async function login(event: FormEvent) {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return setError("Enter a valid email address.");
    }
    if (!password) {
      return setError("Enter your password.");
    }
    setSubmitting(true);
    setError("");
    try {
      const user = await loginBackend(email,password);
      if (remember) localStorage.setItem("chatx-remember-email", email);
      onComplete(user.display_name);
    } catch (loginError) {
      setError(loginError instanceof Error ? loginError.message : "Login failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function createAccount(event: FormEvent) {
    event.preventDefault();
    if (!accountValid) {
      return setError("Complete every field, accept the terms, and use matching 8+ character passwords.");
    }
    setSubmitting(true);
    setError("");
    const generatedUsername = (email.split("@")[0] || name).replace(/[^A-Za-z0-9_.-]/g,"").slice(0,50);
    try {
      await registerBackend({
        email,
        username:generatedUsername.length >= 3 ? generatedUsername : `user${Date.now().toString().slice(-6)}`,
        display_name:name.trim(),
        password,
      });
      go("details-one");
    } catch (registerError) {
      setError(registerError instanceof Error ? registerError.message : "Account creation failed.");
    } finally {
      setSubmitting(false);
    }
  }

  function savePersonalDetails(event: FormEvent) {
    event.preventDefault();
    if (!birthDate) return setError("Please select your date of birth.");
    const age = new Date(Date.now() - new Date(birthDate).getTime()).getUTCFullYear() - 1970;
    if (age < 13) return setError("You must be at least 13 years old.");
    go("details-two");
  }

  function saveExtraDetails(event: FormEvent) {
    event.preventDefault();
    if (phone.replace(/\D/g, "").length < 10) return setError("Enter a valid phone number.");
    if (!usernameValid) return setError("Use at least 3 letters, numbers, or underscores for your username.");
    go("profile");
  }

  function choosePhoto(file?: File) {
    if (!file) return;
    setPhotoFile(file);
    if (file.size > 5 * 1024 * 1024) return setError("Profile image must be smaller than 5MB.");
    const reader = new FileReader();
    reader.onload = () => setPhoto(String(reader.result));
    reader.readAsDataURL(file);
  }

  async function completeSignup() {
    setSubmitting(true);
    setError("");
    try {
      let user = await updateCurrentUser({ username,display_name:name.trim(),bio:bio.trim() });
      if (photoFile) {
        const upload = await uploadBackendFile(photoFile,"image");
        user = await updateAvatar(upload.url);
      }
      onComplete(user.display_name);
    } catch (profileError) {
      setError(profileError instanceof Error ? profileError.message : "Profile update failed.");
    } finally {
      setSubmitting(false);
    }
  }

  async function requestPasswordReset() {
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter your email address first.");
    try {
      await forgotPassword(email);
      setNotice("Password reset link sent");
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "Password reset failed.");
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-glow auth-glow-one" />
      <div className="auth-glow auth-glow-two" />
      <section className="auth-card">
        {step !== "login" && (
          <button className="auth-back" onClick={() => go(
            step === "account" ? "login" :
            step === "details-one" ? "account" :
            step === "details-two" ? "details-one" : "details-two"
          )} aria-label="Go back"><ArrowLeft /></button>
        )}

        {step === "login" && (
          <form className="auth-step auth-login" onSubmit={login}>
            <div className="auth-logo-mark"><MessageCircle /></div>
            <div className="auth-brand"><BrandMark size={30} />Chat<span>X</span></div>
            <h1>Welcome back!</h1>
            <p>Sign in to continue to ChatX</p>
            <label>Email address<div className="field-with-icon"><Mail /><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="john.doe@email.com" autoFocus /></div></label>
            <label>Password<div className="field-with-icon"><LockKeyhole /><input type={showPassword ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Password" /><button type="button" onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff /> : <Eye />}</button></div></label>
            <div className="remember-row"><label><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} /> Remember me</label><button type="button" onClick={requestPasswordReset}>Forgot?</button></div>
            {error && <div className="auth-error">{error}</div>}
            {notice && <div className="auth-notice">{notice}</div>}
            <button className="auth-primary" disabled={submitting}>{submitting ? "Connecting..." : "Sign In"} <span>→</span></button>
            <div className="auth-divider"><span>or continue with</span></div>
            <div className="social-row"><button type="button" onClick={() => setNotice("Google login is not enabled on the backend.")}><b className="google">G</b><span>Google</span></button><button type="button" onClick={() => setNotice("Apple login is not enabled on the backend.")}><b>●</b><span>Apple</span></button></div>
            <div className="auth-bottom-copy">Don&apos;t have an account? <button type="button" onClick={() => go("account")}>Create Account</button></div>
          </form>
        )}

        {step === "account" && (
          <form className="auth-step" onSubmit={createAccount}>
            <h1>Create your account</h1>
            <p>Let&apos;s get you started</p>
            <label>Full Name<input value={name} onChange={(event) => setName(event.target.value)} placeholder="John Doe" autoFocus /></label>
            <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="john.doe@email.com" /></label>
            <label>Password<div className="auth-password"><input type={showPassword ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" /><button type="button" onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff /> : <Eye />}</button></div></label>
            <label>Confirm Password<div className="auth-password"><input type={showPassword ? "text" : "password"} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Repeat password" /><button type="button" onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff /> : <Eye />}</button></div></label>
            <label className="terms-row"><input type="checkbox" checked={acceptedTerms} onChange={(event) => setAcceptedTerms(event.target.checked)} /> I agree to the <button type="button" onClick={() => setNotice("Terms of Service opened")}>Terms of Service</button></label>
            {error && <div className="auth-error">{error}</div>}
            {notice && <div className="auth-notice">{notice}</div>}
            <button className="auth-primary" disabled={submitting}>{submitting ? "Creating..." : "Continue"} <span>→</span></button>
            <div className="auth-bottom-copy">Already have an account? <button type="button" onClick={() => go("login")}>Sign In</button></div>
          </form>
        )}

        {(step === "details-one" || step === "details-two" || step === "profile") && (
          <div className="onboarding-progress">
            {[1, 2, 3].map((item) => <div className={item <= currentOnboardingStep ? "active" : ""} key={item}><span>{item < currentOnboardingStep ? <Check /> : item}</span></div>)}
          </div>
        )}

        {step === "details-one" && (
          <form className="auth-step onboarding-step" onSubmit={savePersonalDetails}>
            <h1>Step 1 of 3</h1><p>Tell us about yourself</p>
            <label>Date of Birth<div className="field-with-icon field-icon-right"><input type="date" value={birthDate} onChange={(event) => setBirthDate(event.target.value)} /><CalendarDays /></div></label>
            <div className="field-caption">Gender</div>
            <div className="gender-options">{["Male", "Female", "Other"].map((item) => <button className={gender === item ? "active" : ""} type="button" key={item} onClick={() => setGender(item)}><i />{item}</button>)}</div>
            <label>Country<div className="field-with-icon field-icon-right"><select value={country} onChange={(event) => setCountry(event.target.value)}><option>Pakistan</option><option>United States</option><option>United Kingdom</option><option>Canada</option><option>United Arab Emirates</option></select><ChevronDown /></div></label>
            {error && <div className="auth-error">{error}</div>}
            <button className="auth-primary onboarding-submit">Continue <span>→</span></button>
          </form>
        )}

        {step === "details-two" && (
          <form className="auth-step onboarding-step" onSubmit={saveExtraDetails}>
            <h1>Step 2 of 3</h1><p>Add more details</p>
            <label>Phone Number<div className="field-with-icon"><Phone /><input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+92 300 1234567" />{phone.replace(/\D/g, "").length >= 10 && <Check className="field-valid" />}</div></label>
            <label>Username<div className="field-with-icon"><UserRound /><input value={username} onChange={(event) => setUsername(event.target.value)} placeholder="johndoe_23" />{usernameValid && <Check className="field-valid" />}</div></label>
            <label>Bio (optional)<div className="bio-field"><textarea maxLength={100} value={bio} onChange={(event) => setBio(event.target.value)} placeholder="Hey there! I am using ChatX." /><span>{bio.length}/100</span></div></label>
            {error && <div className="auth-error">{error}</div>}
            <button className="auth-primary onboarding-submit">Continue <span>→</span></button>
          </form>
        )}

        {step === "profile" && (
          <div className="auth-step onboarding-step profile-step">
            <h1>Step 3 of 3</h1><p>Add a profile picture</p>
            <div className="profile-upload large" style={photo ? { backgroundImage: `url(${photo})` } : undefined}>
              {!photo && <Camera />}
              <label><Upload /><input type="file" accept="image/png,image/jpeg,image/gif" onChange={(event) => choosePhoto(event.target.files?.[0])} /></label>
            </div>
            <p className="upload-copy">Upload a profile picture<br /><small>JPG, PNG or GIF. Max size 5MB</small></p>
            {error && <div className="auth-error">{error}</div>}
            <button className="auth-primary onboarding-submit" onClick={completeSignup} disabled={submitting}>{submitting ? "Saving..." : "Complete Sign Up"} <span>→</span></button>
          </div>
        )}
      </section>
    </main>
  );
}
