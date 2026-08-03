import { NextResponse } from "next/server";

type IceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

// STUN alone is enough for most home networks, but symmetric NAT and many mobile
// carriers need a TURN relay. These stay in the list as a cheap first attempt.
const STUN_SERVERS: IceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

// Any TURN provider (coturn, Metered, Cloudflare) configured with static credentials.
function staticIceServers(): IceServer[] | null {
  const urls = process.env.TURN_URLS?.split(",").map((url) => url.trim()).filter(Boolean);
  if (!urls?.length) return null;
  return [{
    urls,
    username: process.env.TURN_USERNAME,
    credential: process.env.TURN_CREDENTIAL,
  }];
}

// Twilio's Network Traversal Service mints short-lived TURN credentials. Called over
// plain REST so this does not break when the twilio SDK changes its major version.
async function twilioIceServers(): Promise<IceServer[] | null> {
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!sid || !authToken) return null;

  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Tokens.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${authToken}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Twilio token request failed with ${response.status}`);

  const payload = await response.json() as {
    ice_servers?: Array<{ url?: string; urls?: string; username?: string; credential?: string }>;
  };
  const servers = (payload.ice_servers ?? [])
    .map((server) => ({
      urls: server.urls ?? server.url ?? "",
      username: server.username,
      credential: server.credential,
    }))
    .filter((server) => server.urls);

  return servers.length ? servers : null;
}

export async function GET() {
  let relayServers: IceServer[] | null = null;
  let source = "stun-only";

  try {
    relayServers = staticIceServers();
    if (relayServers) {
      source = "static-turn";
    } else {
      relayServers = await twilioIceServers();
      if (relayServers) source = "twilio";
    }
  } catch {
    // A TURN lookup failure must not block the call — degrade to STUN.
    relayServers = null;
  }

  return NextResponse.json(
    { iceServers: [...STUN_SERVERS, ...(relayServers ?? [])], source },
    // Credentials are short-lived, so they must never be cached by a proxy.
    { headers: { "Cache-Control": "no-store" } },
  );
}
