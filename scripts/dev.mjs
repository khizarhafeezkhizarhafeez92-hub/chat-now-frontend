// Starts the ChatterNow backend alongside the Next.js dev server.
//
// Sign-in and account creation post to the FastAPI backend on 127.0.0.1:8000.
// Running only `next dev` leaves that port dead, so every auth request failed
// with "Cannot reach the server" — the frontend was fine, nothing was listening.
// This launcher removes the manual step: one `npm run dev` brings up both.
//
// Use `npm run dev:web` to start the frontend on its own.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BACKEND_PORT = 8000;

/**
 * The backend lives in its own checkout. It sits next to this one in a plain
 * clone, but one level further up when this repo is nested inside a workspace
 * folder. Set CHATTERNOW_BACKEND_DIR to override both.
 */
function findBackendDir() {
  if (process.env.CHATTERNOW_BACKEND_DIR) return process.env.CHATTERNOW_BACKEND_DIR;
  const candidates = [
    path.resolve(ROOT, "..", "ChatterNow backend"),
    path.resolve(ROOT, "..", "..", "ChatterNow backend"),
  ];
  return candidates.find(existsSync) ?? candidates[0];
}

const BACKEND_DIR = findBackendDir();
const children = [];

/** True when something already answers on the port, so we must not start a second copy. */
function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(1000);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
  });
}

/** The backend's virtualenv interpreter, or null when it has not been created yet. */
function backendPython() {
  const candidates = [
    path.join(BACKEND_DIR, ".venv", "Scripts", "python.exe"), // Windows
    path.join(BACKEND_DIR, ".venv", "bin", "python"),         // macOS / Linux
  ];
  return candidates.find(existsSync) ?? null;
}

function run(command, args, options) {
  const child = spawn(command, args, { stdio: "inherit", shell: false, ...options });
  children.push(child);
  return child;
}

function shutdown(code) {
  for (const child of children) {
    if (!child.killed) child.kill();
  }
  process.exit(code);
}

async function startBackend() {
  if (await portInUse(BACKEND_PORT)) {
    console.log(`[backend] already running on http://127.0.0.1:${BACKEND_PORT} — reusing it`);
    return;
  }

  if (!existsSync(BACKEND_DIR)) {
    console.warn(`[backend] not found at ${BACKEND_DIR}`);
    console.warn("[backend] sign-in and account creation will fail until it is running.");
    console.warn("[backend] set CHATTERNOW_BACKEND_DIR to its path, then restart.");
    return;
  }

  const python = backendPython();
  if (!python) {
    console.warn(`[backend] no virtualenv in ${BACKEND_DIR}`);
    console.warn("[backend] create one there (`uv sync`), then restart. Auth will fail meanwhile.");
    return;
  }

  console.log(`[backend] starting on http://127.0.0.1:${BACKEND_PORT}`);
  const backend = run(
    python,
    ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(BACKEND_PORT)],
    { cwd: BACKEND_DIR },
  );

  // A crashed backend is exactly the failure this script exists to surface, so
  // say so instead of leaving the app up with silently broken auth.
  backend.on("exit", (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[backend] exited with code ${code} — sign-in and sign-up will now fail.`);
    }
  });
}

await startBackend();

// Next is launched through its own JS entrypoint rather than `npm run dev:web`.
// Windows resolves npm to npm.cmd, and Node refuses to spawn a .cmd without a
// shell (EINVAL); going through a shell would in turn leave the real dev server
// orphaned on Ctrl+C. Calling the binary directly sidesteps both.
const nextBin = path.join(ROOT, "node_modules", "next", "dist", "bin", "next");

if (!existsSync(nextBin)) {
  console.error("[web] next is not installed — run `npm install` first.");
  shutdown(1);
}

const web = run(process.execPath, [nextBin, "dev"], { cwd: ROOT });
web.on("exit", (code) => shutdown(code ?? 0));

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => shutdown(0));
}
