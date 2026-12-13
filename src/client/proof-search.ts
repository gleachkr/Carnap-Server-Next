import type { WorkerLspServer } from "@aufbau/lsp";
import {
  applyEdits,
  type LspCodeAction,
  type LspDiagnostic,
  type LspPosition,
  type LspTextEdit,
  placeholderFill,
  proofEdits,
  searchExhausted,
} from "../worker/exercise-kit/proof/lsp-edits";
import type { SlotSearcher } from "../worker/exercise-kit/proof/search-slots";
import type { EquivalenceCheckSources } from "../worker/exercises/translation/logic/mm0";
import { proofCompilerLocale } from "./proof-compiler";

/**
 * The one Aufbau language server a page gets — the `auto?` proof search behind
 * the translation widget's equivalence check, and the searches that fill a
 * proof's side conditions (`exercise-kit/proof/search-slots.ts`): Montague's
 * `exact?`, Goldfarb's TF's `auto?`.
 *
 * Search lives in `@aufbau/lsp`'s wasm, not the compiler's: `compile()` treats
 * an `auto?` placeholder as an unfilled hole. The protocol loop here is
 * the one Aufbau's own web editor runs — sync a sibling `current.mm0` /
 * `current.auf` document pair (mm0 first; the server analyzes a proof against
 * its sibling by path), request `textDocument/codeAction` at the placeholder,
 * and apply the returned edits to get an ordinary proof the compiler can
 * certify.
 *
 * The server runs in a Web Worker (its ~11 MB wasm instantiates off-thread,
 * and a search on a big goal can take a couple hundred milliseconds), loaded
 * on the first check, or earlier by {@link preloadProofSearch}. One server per page, one document pair, and one
 * request in flight at a time: calls queue on {@link searchChain}, because two
 * checks interleaving their didChange/codeAction pairs would race on the
 * shared documents.
 */

/** Where `build:client` copies the package trio. The worker imports its
 * `./index.js` sibling and fetches `./lsp.wasm`, so the three must stay
 * together and same-origin (our CSP has no `worker-src` carve-outs). */
const LSP_WORKER_URL = "/assets/aufbau-lsp/worker.js";

const MM0_URI = "file:///proof/current.mm0";
const AUF_URI = "file:///proof/current.auf";

/** A dead worker should surface as an error, not an eternal spinner. The
 * search itself is budgeted far below this. */
const REQUEST_TIMEOUT_MS = 30_000;

interface SearchSession {
  readonly server: WorkerLspServer;
  readonly pending: Map<
    number,
    {
      resolve: (result: unknown) => void;
      reject: (error: Error) => void;
    }
  >;
  nextRequestId: number;
  nextVersion: number;
  /** Each document's text as the server last had it, by URI. A Montague
   *  check asks at every side-condition slot of one text, and the theory
   *  hardly ever changes, so a document is sent only when its text has:
   *  each send makes the server analyze it again. */
  readonly sent: Map<string, string>;
  /** The diagnostics last published for each document, by URI: where the
   *  server says how a search ended. */
  readonly diagnostics: Map<string, readonly LspDiagnostic[]>;
}

let sessionPromise: Promise<SearchSession> | null = null;

/** Strictly serializes searches; see the module note. */
let searchChain: Promise<unknown> = Promise.resolve();

function request(
  session: SearchSession,
  method: string,
  params: unknown,
): Promise<unknown> {
  session.nextRequestId += 1;
  const id = session.nextRequestId;

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      session.pending.delete(id);
      reject(new Error(`LSP request timed out: ${method}`));
    }, REQUEST_TIMEOUT_MS);
    session.pending.set(id, {
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
      resolve: (result) => {
        clearTimeout(timer);
        resolve(result);
      },
    });
    session.server.send({ id, jsonrpc: "2.0", method, params });
  });
}

async function loadSession(): Promise<SearchSession> {
  const { loadLspServerWorker } = await import("@aufbau/lsp");
  const locale = proofCompilerLocale();
  const server = await loadLspServerWorker({
    ...(locale === undefined ? {} : { locale }),
    workerUrl: LSP_WORKER_URL,
  });
  const session: SearchSession = {
    diagnostics: new Map(),
    nextRequestId: 0,
    nextVersion: 0,
    pending: new Map(),
    sent: new Map(),
    server,
  };

  server.subscribe((message) => {
    let parsed: unknown;
    try {
      parsed = typeof message === "string" ? JSON.parse(message) : message;
    } catch {
      return;
    }
    if (typeof parsed !== "object" || parsed === null) {
      return;
    }
    const response = parsed as {
      readonly id?: number;
      readonly error?: { readonly message?: string };
      readonly method?: string;
      readonly params?: {
        readonly diagnostics?: readonly LspDiagnostic[];
        readonly uri?: string;
      };
      readonly result?: unknown;
    };
    if (response.id === undefined) {
      // A notification. The server publishes a document's diagnostics before
      // it answers the request that analyzed it, so they are in hand by the
      // time the answer is.
      const { params } = response;
      if (
        response.method === "textDocument/publishDiagnostics" &&
        typeof params?.uri === "string" &&
        Array.isArray(params.diagnostics)
      ) {
        session.diagnostics.set(params.uri, params.diagnostics);
      }
      return;
    }
    const handler = session.pending.get(response.id);
    if (handler === undefined) {
      return;
    }
    session.pending.delete(response.id);
    if (response.error !== undefined) {
      handler.reject(
        new Error(response.error.message ?? "LSP request failed"),
      );
    } else {
      handler.resolve(response.result);
    }
  });

  await request(session, "initialize", { capabilities: {} });
  server.send({ jsonrpc: "2.0", method: "initialized", params: {} });
  return session;
}

/**
 * Start loading the search server now, for an editor that will need it: one
 * whose theory has premises the search fills. Waiting for the first line
 * that holds one would make the student's first such line stall on the
 * download. A failure here is not reported; the first search tries again,
 * and says so if it fails too.
 */
export function preloadProofSearch(): void {
  loadProofSearch().catch(() => undefined);
}

/**
 * Load the search server, instantiating it at most once per page. A failed
 * load is deliberately *not* remembered — same rationale as
 * `proof-compiler.ts`: the first attempt happens on the first check, and a
 * network blip there would otherwise disable checking for the session.
 */
function loadProofSearch(): Promise<SearchSession> {
  if (sessionPromise === null) {
    sessionPromise = loadSession().catch((error: unknown) => {
      sessionPromise = null;

      throw error;
    });
  }

  return sessionPromise;
}

function syncDocuments(
  session: SearchSession,
  mm0: string,
  auf: string,
): void {
  const documents = [
    { languageId: "mm0", text: mm0, uri: MM0_URI },
    { languageId: "aufbau", text: auf, uri: AUF_URI },
  ];
  // The proof is analyzed against the theory, so a new theory sends it
  // again too.
  let theoryChanged = false;
  for (const { languageId, text, uri } of documents) {
    const sent = session.sent.get(uri);
    if (sent === text && !theoryChanged) {
      continue;
    }
    theoryChanged = uri === MM0_URI;
    session.nextVersion += 1;
    session.server.send(
      sent !== undefined
        ? {
            jsonrpc: "2.0",
            method: "textDocument/didChange",
            params: {
              contentChanges: [{ text }],
              textDocument: { uri, version: session.nextVersion },
            },
          }
        : {
            jsonrpc: "2.0",
            method: "textDocument/didOpen",
            params: {
              textDocument: {
                languageId,
                text,
                uri,
                version: session.nextVersion,
              },
            },
          },
    );
    session.sent.set(uri, text);
  }
}

/** What one search came to: the edits of a proof it found (none if it found
 *  none), and whether it found none because there is none to find. */
interface SearchResult {
  readonly edits: LspTextEdit[];
  readonly exhausted: boolean;
}

/** One search, at `at` in `auf`, serialized on the page's one server. */
function search(
  mm0: string,
  auf: string,
  at: LspPosition,
  marker: string,
): Promise<SearchResult> {
  const run = searchChain.then(async () => {
    const session = await loadProofSearch();
    syncDocuments(session, mm0, auf);
    const actions = (await request(session, "textDocument/codeAction", {
      context: { diagnostics: [] },
      range: { end: at, start: at },
      textDocument: { uri: AUF_URI },
    })) as readonly LspCodeAction[] | null | undefined;
    return {
      edits: proofEdits(actions ?? [], marker),
      exhausted: searchExhausted(session.diagnostics.get(AUF_URI) ?? [], at),
    };
  });

  // The chain must survive a failed run, or one hiccup wedges every later
  // search behind a rejected promise.
  searchChain = run.catch(() => undefined);
  return run;
}

/**
 * What the search puts in the placeholder `marker` at `at`: what replaces
 * it, or `null` when it found nothing or offered an edit reaching past the
 * placeholder. Throws when the machinery itself fails.
 */
export const fillPlaceholder: SlotSearcher = async (mm0, auf, at, marker) => {
  const { edits, exhausted } = await search(mm0, auf, at, marker);
  return {
    exhausted,
    fill: edits.length === 0 ? null : placeholderFill(auf, edits, at, marker),
  };
};

/**
 * What an equivalence search came to: the proof it found, or no proof — and
 * then either `refuted`, the search having run out of alternatives, or
 * `undecided`, a limit having stopped it first. The calculus is classical
 * logic, every rule of it usable backward, so an exhausted search means the
 * two sides are not equivalent; a stopped one means nothing either way.
 */
export type EquivalenceSearch =
  | { readonly kind: "proof"; readonly text: string }
  | { readonly kind: "refuted" }
  | { readonly kind: "undecided" };

/**
 * Search for the `auto?` proof the sources ask for.
 *
 * A found proof comes back as the *expanded proof text* — the one-line
 * `by auto?` proof with the found rule application spliced in, ready for the
 * compiler. Throws when the machinery itself fails (worker won't load,
 * request times out); callers show that as a malfunction, not a verdict.
 */
export async function findEquivalenceProof(
  sources: EquivalenceCheckSources,
): Promise<EquivalenceSearch> {
  const { edits, exhausted } = await search(
    sources.mm0,
    sources.auf,
    sources.placeholder,
    "auto?",
  );
  if (edits.length > 0) {
    return { kind: "proof", text: applyEdits(sources.auf, edits) };
  }
  return { kind: exhausted ? "refuted" : "undecided" };
}
