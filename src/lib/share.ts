import type { CaseProfile } from "../types";
import { allCases, isCustomCase, setCustomCases } from "../data/cases";
import { sanitizeSetup, type Setup } from "./configs";
import { sanitizeCustomCase } from "./customCase";

/** The browser version. A shared link opens the build there. */
export const WEB_URL = "https://claude.ai/artifact/QcLgesmK7nVD5WkMc4ktSP";

// A build as text: JSON → compressed → base64, written only with letters,
// digits and "-" so it survives as a link's #name.
const PREFIX = "s-";

async function pipe(data: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  const out = new Blob([data]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export async function encodeSetup(setup: Setup, c: CaseProfile): Promise<string> {
  const { caseId, fans, gpu, cooler, fanSpeed, looks, build } = setup;
  const payload = { v: 1, setup: { caseId, fans, gpu, cooler, fanSpeed, looks, build }, ...(isCustomCase(c) ? { customCase: c } : {}) };
  const bytes = await pipe(new TextEncoder().encode(JSON.stringify(payload)), new CompressionStream("deflate-raw"));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return PREFIX + btoa(binary).replace(/\+/g, "-p").replace(/\//g, "-s").replace(/=/g, "");
}

export interface SharedSetup {
  setup: Setup;
  /** A custom case that came with the build, if this copy doesn't have it yet. */
  newCase: CaseProfile | null;
}

/** Reads a code or a whole link. Null when it isn't a valid build. */
export async function decodeSetup(text: string): Promise<SharedSetup | null> {
  const code = text.trim().split("#").pop() ?? "";
  if (!code.startsWith(PREFIX) || code.length > 20000) return null;
  try {
    const binary = atob(code.slice(PREFIX.length).replace(/-p/g, "+").replace(/-s/g, "/"));
    const bytes = await pipe(Uint8Array.from(binary, (ch) => ch.charCodeAt(0)), new DecompressionStream("deflate-raw"));
    const raw = JSON.parse(new TextDecoder().decode(bytes));

    const customCase = sanitizeCustomCase(raw?.customCase);
    const newCase = customCase && !allCases().some((c) => c.id === customCase.id) ? customCase : null;
    // The setup is checked against its case, so the case has to be known first.
    if (newCase) setCustomCases([...allCases().filter(isCustomCase), newCase]);
    const setup = sanitizeSetup(raw?.setup ?? {});
    return setup && { setup, newCase };
  } catch {
    return null;
  }
}
