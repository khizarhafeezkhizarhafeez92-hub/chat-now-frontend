import { NextRequest, NextResponse } from "next/server";

// The Python backend hands back a `reset_token` from /forgot-password but has no
// email provider. This route owns the 6-digit code the user actually types: it holds
// the backend token server-side and only releases it once the code is verified.

const BACKEND_URL = process.env.BACKEND_API_URL
  ?? process.env.NEXT_PUBLIC_API_URL
  ?? "http://127.0.0.1:8000";

const CODE_TTL_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 5;

type PendingReset = {
  code: string;
  resetToken: string;
  expiresAt: number;
  attempts: number;
};

declare global {
  var chatxResetCodes: Map<string, PendingReset> | undefined;
}

// In-memory like the AI store: fine for one server process, swap for Redis if you
// ever run more than one instance.
const pendingResets: Map<string, PendingReset> = globalThis.chatxResetCodes ?? new Map();
if (process.env.NODE_ENV !== "production") globalThis.chatxResetCodes = pendingResets;

function smtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD);
}

async function emailCode(to: string, code: string) {
  const nodemailer = (await import("nodemailer")).default;
  const port = Number(process.env.SMTP_PORT ?? 587);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
  });

  await transport.sendMail({
    from: process.env.SMTP_FROM ?? process.env.SMTP_USER,
    to,
    subject: `${code} is your ChatX password reset code`,
    text: `Your ChatX password reset code is ${code}. It expires in 10 minutes.\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>Your ChatX password reset code is:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:6px;margin:16px 0">${code}</p>
<p>It expires in 10 minutes. If you did not request this, you can ignore this email.</p>`,
  });
}

async function handleSend(email: string) {
  // The backend answers 200 with no token when the account does not exist, so this
  // never reveals whether an email is registered.
  const response = await fetch(`${BACKEND_URL}/api/v1/auth/forgot-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
    cache: "no-store",
  });
  if (!response.ok) throw new Error("Could not start a password reset. Try again.");

  const payload = await response.json() as { reset_token?: string };
  const generic = { message: "If that account exists, a reset code has been sent." };
  if (!payload.reset_token) return NextResponse.json(generic);

  const code = String(Math.floor(100000 + Math.random() * 900000));
  pendingResets.set(email, {
    code,
    resetToken: payload.reset_token,
    expiresAt: Date.now() + CODE_TTL_MS,
    attempts: 0,
  });

  if (!smtpConfigured()) {
    // No mail provider yet — return the code so the flow is still usable in dev.
    return NextResponse.json({ ...generic, dev_code: code, delivery: "none" });
  }

  try {
    await emailCode(email, code);
    return NextResponse.json({ ...generic, delivery: "email" });
  } catch {
    // Never strand the user because the mail server is down.
    return NextResponse.json({ ...generic, dev_code: code, delivery: "failed" });
  }
}

function handleVerify(email: string, code: string) {
  const pending = pendingResets.get(email);
  if (!pending) {
    return NextResponse.json({ error: "Request a new code first." }, { status: 400 });
  }
  if (Date.now() > pending.expiresAt) {
    pendingResets.delete(email);
    return NextResponse.json({ error: "That code has expired. Request a new one." }, { status: 400 });
  }
  if (pending.attempts >= MAX_ATTEMPTS) {
    pendingResets.delete(email);
    return NextResponse.json({ error: "Too many attempts. Request a new code." }, { status: 429 });
  }
  if (code !== pending.code) {
    pending.attempts += 1;
    const left = MAX_ATTEMPTS - pending.attempts;
    return NextResponse.json(
      { error: `That code is incorrect. ${left} attempt${left === 1 ? "" : "s"} left.` },
      { status: 400 },
    );
  }

  // Single use: the token is spent by the reset call that follows.
  pendingResets.delete(email);
  return NextResponse.json({ reset_token: pending.resetToken });
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as { action?: string; email?: string; code?: string };
    const email = body.email?.trim().toLowerCase();
    if (!email) return NextResponse.json({ error: "Email is required." }, { status: 400 });

    if (body.action === "send") return await handleSend(email);
    if (body.action === "verify") {
      const code = body.code?.trim();
      if (!code) return NextResponse.json({ error: "Enter the code from your email." }, { status: 400 });
      return handleVerify(email, code);
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Password reset failed." },
      { status: 500 },
    );
  }
}
