/**
 * The browser's proof search (`src/client/proof-search.ts`), run in Bun: the
 * language server loaded from `node_modules` rather than in a Web Worker, as
 * a {@link SlotSearcher} for whatever fills side conditions — the Montague
 * diagnosis pass, the Lemmon helper, the showcase script.
 */

import { readFileSync } from "node:fs";
import type { LspServer } from "@aufbau/lsp";
import { loadLspServer } from "@aufbau/lsp";
import {
  type LspCodeAction,
  type LspDiagnostic,
  placeholderFill,
  proofEdits,
  searchExhausted,
} from "../../src/worker/exercise-kit/proof/lsp-edits";
import type { SlotSearcher } from "../../src/worker/exercise-kit/proof/search-slots";

let server: LspServer | null = null;
let id = 0;
let version = 0;
/** Each document's text as the server last had it; sent again only when it
 *  changes, as the browser's search does. */
const sent = new Map<string, string>();
/** The diagnostics last published for the proof: where a search says how it
 *  ended. */
let proofDiagnostics: readonly LspDiagnostic[] = [];

const MM0_URI = "file:///proof/current.mm0";
const AUF_URI = "file:///proof/current.auf";

async function lsp(): Promise<LspServer> {
  if (server === null) {
    server = await loadLspServer({
      wasmBytes: new Uint8Array(
        readFileSync(
          new URL("../../node_modules/@aufbau/lsp/lsp.wasm", import.meta.url),
        ),
      ),
    });
    send(server, {
      id: 0,
      method: "initialize",
      params: { capabilities: {} },
    });
    send(server, { method: "initialized", params: {} });
  }
  return server;
}

/** Send one message; keep what it publishes for the proof, and return the
 *  replies. */
function send(lspServer: LspServer, message: object): unknown[] {
  const replies = lspServer
    .process({ jsonrpc: "2.0", ...message })
    .map((reply) => (typeof reply === "string" ? JSON.parse(reply) : reply));
  for (const reply of replies) {
    const params = (
      reply as {
        params?: { uri?: string; diagnostics?: readonly LspDiagnostic[] };
      }
    ).params;
    if (params?.uri === AUF_URI && params.diagnostics !== undefined) {
      proofDiagnostics = params.diagnostics;
    }
  }
  return replies;
}

export const bunSearch: SlotSearcher = async (mm0, proof, at, marker) => {
  const lspServer = await lsp();
  let theoryChanged = false;
  for (const [uri, text, languageId] of [
    [MM0_URI, mm0, "mm0"],
    [AUF_URI, proof, "aufbau"],
  ] as const) {
    if (sent.get(uri) === text && !theoryChanged) {
      continue;
    }
    theoryChanged = uri === MM0_URI;
    version += 1;
    send(
      lspServer,
      !sent.has(uri)
        ? {
            method: "textDocument/didOpen",
            params: { textDocument: { languageId, text, uri, version } },
          }
        : {
            method: "textDocument/didChange",
            params: {
              contentChanges: [{ text }],
              textDocument: { uri, version },
            },
          },
    );
    sent.set(uri, text);
  }
  id += 1;
  const request = id;
  const replies = send(lspServer, {
    id: request,
    method: "textDocument/codeAction",
    params: {
      context: { diagnostics: [] },
      range: { end: at, start: at },
      textDocument: { uri: AUF_URI },
    },
  });
  const actions = ((
    replies.find((reply) => (reply as { id?: number }).id === request) as
      | { result?: readonly LspCodeAction[] | null }
      | undefined
  )?.result ?? []) as readonly LspCodeAction[];
  const edits = proofEdits(actions, marker);
  return {
    exhausted: searchExhausted(proofDiagnostics, at),
    fill:
      edits.length === 0 ? null : placeholderFill(proof, edits, at, marker),
  };
};
