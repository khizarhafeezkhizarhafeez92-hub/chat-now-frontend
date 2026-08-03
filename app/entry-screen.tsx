"use client";

import { ArrowLeft, Check, CheckCircle2, Eye, KeyRound, Loader2, X } from "lucide-react";
import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  BackendUser,
  loginBackend,
  registerBackend,
  resetPasswordWithToken,
  searchBackendUsers,
  sendResetCode,
  verifyResetCode,
} from "./lib/api";

type EntryMode = "signup" | "login" | "forgot-email" | "forgot-code" | "forgot-reset" | "forgot-success";

function normalizeUsername(value: string) {
  return value.trim().replace(/^@+/, "").toLowerCase().replace(/[^a-z0-9_.-]+/g, "").slice(0, 40);
}

export default function EntryScreen({
  onEnter,
  onSignup,
}: {
  onEnter: (user: BackendUser) => void;
  onSignup?: (user: BackendUser) => void;
}) {
  const [mode, setMode] = useState<EntryMode>("signup");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  // Only set when no mail provider is configured, so the flow still works in dev.
  const [devCode, setDevCode] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [enteredCode, setEnteredCode] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState<"idle" | "checking" | "available" | "taken" | "invalid">("idle");

  const passwordChecks = useMemo(() => ({
    length: password.length >= 8,
    lower: /[a-z]/.test(password),
    number: /\d/.test(password),
  }), [password]);

  function changeMode(next: EntryMode) {
    setMode(next);
    setError("");
    setPassword("");
    setConfirmPassword("");
    setEnteredCode("");
    setShowPassword(false);
    setShowConfirm(false);
    if (next === "signup") setUsernameStatus("idle");
  }

  useEffect(() => {
    if (mode !== "signup") return;
    const clean = normalizeUsername(username);
    if (!username.trim()) {
      setUsernameStatus("idle");
      return;
    }
    if (clean.length < 3) {
      setUsernameStatus("invalid");
      return;
    }
    setUsernameStatus("checking");
    const timer = window.setTimeout(() => {
      void searchBackendUsers(clean, 8)
        .then((rows) => {
          const taken = rows.some((row) => row.username.toLowerCase() === clean);
          setUsernameStatus(taken ? "taken" : "available");
        })
        .catch(() => setUsernameStatus("available"));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [username, mode]);

  async function submitSignup(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const cleanUsername = normalizeUsername(username);
      if (name.trim().length < 2) throw new Error("Please enter your full name.");
      if (cleanUsername.length < 3) throw new Error("Username must be at least 3 characters.");
      if (usernameStatus === "taken") throw new Error("That username is taken.");
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Please enter a valid email.");
      if (!passwordChecks.length || !passwordChecks.lower || !passwordChecks.number) {
        throw new Error("Password must meet all requirements.");
      }
      if (password !== confirmPassword) throw new Error("Passwords do not match.");

      const user = await registerBackend({
        email: email.trim().toLowerCase(),
        username: cleanUsername,
        display_name: name.trim(),
        password,
      });

      setCreating(true);
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      (onSignup ?? onEnter)(user);
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : "Could not create account.");
      setCreating(false);
    } finally {
      setSubmitting(false);
    }
  }

  async function submitLogin(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error("Please enter a valid email.");
      if (!password) throw new Error("Please enter your password.");
      const user = await loginBackend(email.trim().toLowerCase(), password);
      onEnter(user);
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : "Could not sign in.");
    } finally {
      setSubmitting(false);
    }
  }

  async function sendRecoveryCode(event: FormEvent) {
    event.preventDefault();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address.");
    setError("");
    setSubmitting(true);
    try {
      const result = await sendResetCode(email.trim().toLowerCase());
      setDevCode(result.dev_code ?? "");
      changeMode("forgot-code");
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "Could not send the code.");
    } finally {
      setSubmitting(false);
    }
  }

  async function verifyCode(event: FormEvent) {
    event.preventDefault();
    if (!enteredCode.trim()) return setError("Enter the code we sent you.");
    setError("");
    setSubmitting(true);
    try {
      // The server compares the code and only then hands back the reset token.
      const { reset_token } = await verifyResetCode(email.trim().toLowerCase(), enteredCode.trim());
      setResetToken(reset_token);
      changeMode("forgot-reset");
    } catch (codeError) {
      setError(codeError instanceof Error ? codeError.message : "The verification code is incorrect.");
    } finally {
      setSubmitting(false);
    }
  }

  async function resetPassword(event: FormEvent) {
    event.preventDefault();
    if (password.length < 8) return setError("Password must contain at least 8 characters.");
    if (password !== confirmPassword) return setError("Passwords do not match.");
    if (!resetToken) return setError("Your reset session expired. Request a new code.");
    setError("");
    setSubmitting(true);
    try {
      await resetPasswordWithToken(resetToken, password);
      setResetToken("");
      setDevCode("");
      changeMode("forgot-success");
    } catch (resetError) {
      setError(resetError instanceof Error ? resetError.message : "Could not update your password.");
    } finally {
      setSubmitting(false);
    }
  }

  if (creating) {
    return (
      <main className="auth-page-light">
        <div className="entry-orb entry-orb-left" />
        <div className="entry-orb entry-orb-right" />
        <div className="auth-creating">
          <Loader2 className="auth-spin" />
          <strong>Creating your account…</strong>
          <p>Setting things up for you</p>
        </div>
      </main>
    );
  }

  return (
    <main className="auth-page-light">
      <div className="entry-orb entry-orb-left" />
      <div className="entry-orb entry-orb-right" />
      <section className="auth-signup-card">
        {mode === "signup" && (
          <>
            <p className="auth-signup-eyebrow">Join ChatX</p>
            <h1>Create your account</h1>
            <p className="auth-signup-switch">
              Already have an account?{" "}
              <button type="button" onClick={() => changeMode("login")}>Sign in</button>
            </p>

            <form className="auth-signup-form" onSubmit={submitSignup}>
              <div className="auth-signup-row">
                <label className="auth-labeled">
                  <span>Full name</span>
                  <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Your full name" autoComplete="name" />
                </label>
                <label className="auth-labeled">
                  <span>
                    Username
                    {usernameStatus === "available" && <em className="ok"><Check /> Available</em>}
                    {usernameStatus === "taken" && <em className="bad"><X /> Taken</em>}
                    {usernameStatus === "checking" && <em>Checking…</em>}
                    {usernameStatus === "invalid" && <em className="bad">Min 3 chars</em>}
                  </span>
                  <input
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder="@username"
                    autoComplete="username"
                  />
                </label>
              </div>

              <label className="auth-labeled">
                <span>Email</span>
                <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" />
              </label>

              <label className="auth-labeled">
                <span>Password</span>
                <div className="auth-password-wrap">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Create a strong password"
                    autoComplete="new-password"
                  />
                  <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label="Toggle password"><Eye /></button>
                </div>
              </label>

              <div className="password-requirements auth-signup-reqs">
                <strong>Password requirements</strong>
                <span className={passwordChecks.length ? "valid" : ""}>8+ characters</span>
                <span className={passwordChecks.lower ? "valid" : ""}>Lowercase</span>
                <span className={passwordChecks.number ? "valid" : ""}>Number</span>
              </div>

              <label className="auth-labeled">
                <span>Confirm password</span>
                <div className="auth-password-wrap">
                  <input
                    type={showConfirm ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="Repeat your password"
                    autoComplete="new-password"
                  />
                  <button type="button" onClick={() => setShowConfirm((value) => !value)} aria-label="Toggle confirm password"><Eye /></button>
                </div>
              </label>

              {error && <div className="entry-inline-error">{error}</div>}
              <button className="auth-signup-submit" disabled={submitting}>
                {submitting ? "Creating…" : "Create account"}
              </button>
              <p className="auth-signup-legal">By creating an account, you agree to ChatX&apos;s Terms and Privacy Policy.</p>
            </form>
          </>
        )}

        {mode === "login" && (
          <>
            <p className="auth-signup-eyebrow">Welcome back</p>
            <h1>Sign in</h1>
            <p className="auth-signup-switch">
              Don&apos;t have an account?{" "}
              <button type="button" onClick={() => changeMode("signup")}>Create account</button>
            </p>
            <form className="auth-signup-form" onSubmit={submitLogin}>
              <label className="auth-labeled">
                <span>Email</span>
                <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
              </label>
              <label className="auth-labeled">
                <span>Password</span>
                <div className="auth-password-wrap">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Your password"
                  />
                  <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label="Toggle password"><Eye /></button>
                </div>
              </label>
              <button type="button" className="auth-forgot-link" onClick={() => changeMode("forgot-email")}>Forgot password?</button>
              {error && <div className="entry-inline-error">{error}</div>}
              <button className="auth-signup-submit" disabled={submitting}>
                {submitting ? "Signing in…" : "Sign in"}
              </button>
            </form>
          </>
        )}

        {mode.startsWith("forgot") && (
          <>
            <button className="auth-back-link" type="button" onClick={() => changeMode(mode === "forgot-email" ? "login" : mode === "forgot-code" ? "forgot-email" : mode === "forgot-reset" ? "forgot-code" : "login")}>
              <ArrowLeft /> Back
            </button>
            <h1>
              {mode === "forgot-code" ? "Check your email" : mode === "forgot-reset" ? "Create new password" : mode === "forgot-success" ? "Password updated" : "Reset your password"}
            </h1>
            {mode === "forgot-email" && (
              <form className="auth-signup-form" onSubmit={sendRecoveryCode}>
                <p className="auth-signup-switch">Enter the email linked to your ChatX account.</p>
                <label className="auth-labeled"><span>Email</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label>
                {error && <div className="entry-inline-error">{error}</div>}
                <button className="auth-signup-submit" disabled={submitting}>
                  {submitting ? "Sending…" : "Send code"}
                </button>
              </form>
            )}
            {mode === "forgot-code" && (
              <form className="auth-signup-form" onSubmit={verifyCode}>
                <p className="auth-signup-switch">
                  {devCode
                    ? <>Email is not configured yet, so here is your code for <b>{email}</b></>
                    : <>We sent a 6-digit code to <b>{email}</b></>}
                </p>
                {devCode && <div className="demo-code"><KeyRound /> <strong>{devCode}</strong></div>}
                <label className="auth-labeled">
                  <span>Code</span>
                  <input
                    value={enteredCode}
                    onChange={(event) => setEnteredCode(event.target.value)}
                    placeholder="Enter code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                  />
                </label>
                {error && <div className="entry-inline-error">{error}</div>}
                <button className="auth-signup-submit" disabled={submitting}>
                  {submitting ? "Verifying…" : "Verify code"}
                </button>
              </form>
            )}
            {mode === "forgot-reset" && (
              <form className="auth-signup-form" onSubmit={resetPassword}>
                <label className="auth-labeled">
                  <span>New password</span>
                  <div className="auth-password-wrap">
                    <input type={showPassword ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="New password" />
                    <button type="button" onClick={() => setShowPassword((value) => !value)}><Eye /></button>
                  </div>
                </label>
                <label className="auth-labeled">
                  <span>Confirm password</span>
                  <div className="auth-password-wrap">
                    <input type={showConfirm ? "text" : "password"} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Repeat password" />
                    <button type="button" onClick={() => setShowConfirm((value) => !value)}><Eye /></button>
                  </div>
                </label>
                {error && <div className="entry-inline-error">{error}</div>}
                <button className="auth-signup-submit" disabled={submitting}>
                  {submitting ? "Updating…" : "Update password"}
                </button>
              </form>
            )}
            {mode === "forgot-success" && (
              <div className="auth-signup-form" style={{ textAlign: "center" }}>
                <CheckCircle2 style={{ width: 40, height: 40, color: "#059669", margin: "0 auto" }} />
                <p className="auth-signup-switch">Your password was updated. You can sign in now.</p>
                <button className="auth-signup-submit" type="button" onClick={() => changeMode("login")}>Back to sign in</button>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
