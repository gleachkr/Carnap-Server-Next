import type { Root } from "mdast";
import type { ContainerDirective } from "mdast-util-directive";
import type {
  CompiledContentArtifact,
  CompiledSystemOrigins,
  ContentNode,
  ContentSourceProfile,
  ExerciseManifestItem,
  SystemOrigin,
} from "../../domain/content";
import type { RandomBlock } from "../../domain/random-blocks";
import type { DirectiveBlock } from "../../exercise-kit/authoring";
import {
  requireAttribute,
  validateAttributes,
  validateExerciseId,
} from "../../exercise-kit/authoring";
import { withSystemSources } from "../../exercise-kit/systems/join";
import type {
  AufbauTheory,
  SystemResolver,
} from "../../exercise-kit/systems/theory";
import {
  builtInSystem,
  compileAufbauMm0,
} from "../../exercise-kit/systems/theory";
import type { ExerciseType } from "../../exercise-kit/type";
import type { TheoryResolver } from "../../logic/theories";
import { BUILT_IN_SYSTEM_IDS, theoryByPath } from "../../logic/theories";
import { type CompilerDiagnostic, diagnostic } from "./diagnostics";
import { builtInTheoryHash, mm0TextHash } from "./hash";
import {
  createFootnoteNumbering,
  directiveBlockFromNode,
  footnoteReferencesIn,
  isItemLinkTarget,
  isValidItemLinkTarget,
  type MarkdownNode,
  markdownParser,
  renderMarkdownChildren,
} from "./markdown";
import { createMathCompiler, type MathFailure } from "./math";
import type { ExerciseRegistry } from "./registry";
import { createDefaultExerciseRegistry } from "./registry";

export { CONTENT_SANITIZE_SCHEMA } from "./markdown";

export type CompileMarkdownResult =
  | {
      readonly artifact: CompiledContentArtifact;
      readonly diagnostics: readonly CompilerDiagnostic[];
      /**
       * The source line each exercise's directive opens on, by exercise ID. Not
       * part of the artifact, which is what a reader is served and has no use
       * for the author's line numbers: it is for the editor preview, whose
       * engine checks run after the compile and are about an exercise, not a
       * line, until this places them.
       */
      readonly exerciseLines: ReadonlyMap<string, number>;
      readonly ok: true;
      /**
       * Where each theory the artifact froze was read from, for those read
       * from an address. Beside the artifact rather than in it for the same
       * reason as `exerciseLines`: nothing that renders or grades the lesson
       * reads it. A save stores it in its own column, which is what lets the
       * outdated-theory check run over a list of revisions without loading
       * their artifacts.
       */
      readonly systemOrigins: CompiledSystemOrigins;
    }
  | {
      readonly diagnostics: readonly CompilerDiagnostic[];
      readonly ok: false;
    };

const PROFILE: ContentSourceProfile = "carnap-markdown-v1";
const MANIFEST_VERSION = 1;
const COMPONENT_REGISTRY_VERSION = "component-registry-v1";

/**
 * One diagnostic per source line holding raw HTML, read from the parse rather
 * than the text: an `html` node is what the parser made of a tag, so `<b>` in
 * inline code or a fenced listing, which it reads as code, is not one.
 * Rendering drops raw HTML whatever this says; the diagnostic is so the author
 * learns it went, rather than finding it missing. Bodies that are source text
 * rather than markdown are not looked into.
 */
function rawHtmlDiagnostics(
  tree: Root,
  rawBodyDirectives: ReadonlySet<string>,
): CompilerDiagnostic[] {
  const lines = new Set<number>();
  const visit = (node: MarkdownNode): void => {
    if (node.type === "html") {
      if (node.position !== undefined) {
        lines.add(node.position.start.line);
      }
      return;
    }

    if (
      isRawBodyDirective(node, rawBodyDirectives) ||
      !("children" in node)
    ) {
      return;
    }

    for (const child of node.children as MarkdownNode[]) {
      visit(child);
    }
  };

  for (const child of tree.children) {
    visit(child);
  }

  return [...lines]
    .sort((left, right) => left - right)
    .map((line) =>
      diagnostic(
        line,
        "unsafe_raw_html",
        "Raw HTML is not allowed in carnap-markdown-v1.",
      ),
    );
}

const NO_EXCLUDED_LINES: ReadonlySet<number> = new Set();

function legacyDirectiveSyntaxDiagnostics(
  lines: readonly string[],
  startLine: number,
  excludedLines: ReadonlySet<number> = NO_EXCLUDED_LINES,
): CompilerDiagnostic[] {
  return lines.flatMap((line, index) =>
    !excludedLines.has(startLine + index) &&
    /^:{3,}[A-Za-z][A-Za-z0-9_-]*\s+/.test(line.trim())
      ? [
          diagnostic(
            startLine + index,
            "invalid_directive_attributes",
            "Directive attributes must use standard directive syntax.",
          ),
        ]
      : [],
  );
}

function isContainerDirective(
  node: MarkdownNode,
): node is ContainerDirective {
  return node.type === "containerDirective";
}

const STYLE_DIRECTIVE_NAME = "style";

function isStyleDirective(node: MarkdownNode): node is ContainerDirective {
  return isContainerDirective(node) && node.name === STYLE_DIRECTIVE_NAME;
}

const AUFBAU_MM0_DIRECTIVE_NAME = "aufbau-mm0";

function isAufbauMm0Directive(
  node: MarkdownNode,
): node is ContainerDirective {
  return (
    isContainerDirective(node) && node.name === AUFBAU_MM0_DIRECTIVE_NAME
  );
}

const RANDOM_DIRECTIVE_NAME = "random";
const RANDOM_ATTRIBUTES = ["id", "per", "points", "title"] as const;

function isRandomDirective(node: MarkdownNode): node is ContainerDirective {
  return isContainerDirective(node) && node.name === RANDOM_DIRECTIVE_NAME;
}

/** The colons a directive's opening fence is written with. */
function fenceColons(
  directive: ContainerDirective,
  lines: readonly string[],
): number {
  const start = directive.position?.start;
  const line = lines[(start?.line ?? 1) - 1] ?? "";

  return /^:*/.exec(line.slice((start?.column ?? 1) - 1))?.[0].length ?? 0;
}

/**
 * Read `per=`, which says when a random block draws again: on each attempt,
 * the default, or once for each student.
 */
function parsePer(
  block: DirectiveBlock,
  diagnostics: CompilerDiagnostic[],
): RandomBlock["per"] {
  const { per } = block.attrs;

  if (per === undefined || per === "attempt" || per === "student") {
    return per ?? "attempt";
  }

  diagnostics.push(
    diagnostic(
      block.line,
      "invalid_per",
      "The per attribute must be attempt or student.",
    ),
  );

  return "attempt";
}

/**
 * The directives whose bodies are source text, not markdown — the types that
 * declare `rawBody` (the Fitch and Prawitz starters), which like
 * `:::aufbau-mm0` are kept out of the raw-HTML/nested-directive scans and
 * handed to the type verbatim. Asked of the registry rather than listed here
 * so that a new raw-body type says so once, on its own object, instead of
 * silently collecting raw-HTML diagnostics for its `<`.
 */
function rawBodyDirectiveNames(
  registry: ExerciseRegistry,
): ReadonlySet<string> {
  return new Set(
    registry
      .types()
      .filter((type) => type.rawBody === true)
      .map((type) => type.directiveName),
  );
}

/**
 * Whether a node is a directive whose body is source text, not markdown:
 * `:::style` (CSS like `content: "<b>"`), `:::aufbau-mm0` (MM0 notation like
 * `$<->$`), or an exercise whose type declares `rawBody`.
 */
function isRawBodyDirective(
  node: MarkdownNode,
  rawBodyDirectives: ReadonlySet<string>,
): node is ContainerDirective {
  return (
    isContainerDirective(node) &&
    (node.name === STYLE_DIRECTIVE_NAME ||
      node.name === AUFBAU_MM0_DIRECTIVE_NAME ||
      rawBodyDirectives.has(node.name))
  );
}

/**
 * A stylesheet link target: an absolute https URL or a site-relative path
 * (for stylesheets this site serves). A single leading slash only —
 * protocol-relative `//host` targets are rejected, as is any other scheme.
 */
function isValidStylesheetHref(value: string): boolean {
  if (value.startsWith("/")) {
    return !value.startsWith("//");
  }

  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Line numbers occupied by the bodies of raw-body directives (see
 * {@link isRawBodyDirective}), at the top level or in a random block, which
 * the legacy-syntax line scan must not read.
 */
function rawDirectiveBodyLines(
  tree: Root,
  rawBodyDirectives: ReadonlySet<string>,
): ReadonlySet<number> {
  const excluded = new Set<number>();
  const directives = (tree.children as MarkdownNode[]).flatMap((node) =>
    isRandomDirective(node) ? (node.children as MarkdownNode[]) : [node],
  );

  for (const child of directives) {
    if (
      !isRawBodyDirective(child, rawBodyDirectives) ||
      child.position === undefined
    ) {
      continue;
    }

    for (
      let line = child.position.start.line + 1;
      line < child.position.end.line;
      line += 1
    ) {
      excluded.add(line);
    }
  }

  return excluded;
}

function isDirectiveNode(node: { readonly type?: string }): boolean {
  return (
    node.type === "containerDirective" ||
    node.type === "leafDirective" ||
    node.type === "textDirective"
  );
}

/**
 * The body lines a directive reads as data rather than markdown, and so the
 * lines on which a stray `:token` is not a nested directive the author meant:
 * every line of a `rawBody` type's, and whichever a type's `dataBodyLines`
 * names.
 *
 * Deliberately not the same set as the raw-HTML and legacy-syntax scans skip
 * ({@link isRawBodyDirective}): a model is here and not there, because its
 * prompt is prose and raw HTML written in it is still a mistake.
 * Which is also why this is per line rather than per directive — a model's body
 * is only partly data, and a nested directive in its prompt is worth reporting.
 */
function dataBodyLines(
  block: DirectiveBlock,
  type: ExerciseType,
): ReadonlySet<number> {
  if (type.rawBody === true) {
    return new Set(
      block.bodyLines.map((_line, index) => block.bodyStartLine + index),
    );
  }

  return type.dataBodyLines?.(block) ?? NO_EXCLUDED_LINES;
}

function collectNestedDirectiveDiagnostics(
  node: unknown,
  diagnostics: CompilerDiagnostic[],
  dataLines: ReadonlySet<number> = NO_EXCLUDED_LINES,
): void {
  if (typeof node !== "object" || node === null) {
    return;
  }

  const candidate = node as {
    readonly children?: readonly unknown[];
    readonly name?: string;
    readonly position?: {
      readonly start?: { readonly line?: number };
    };
    readonly type?: string;
  };

  const line = candidate.position?.start?.line ?? 1;

  if (isDirectiveNode(candidate) && !dataLines.has(line)) {
    diagnostics.push(
      diagnostic(
        line,
        "unsupported_directive",
        "Directive {name} is not supported here.",
        { params: { name: candidate.name ?? "unknown" } },
      ),
    );
  }

  // Descended into whatever the node is: a raw line is often a lazy
  // continuation of a paragraph that began on a prose line, so a node's own
  // position is the only one that says which line it was written on.
  for (const child of candidate.children ?? []) {
    collectNestedDirectiveDiagnostics(child, diagnostics, dataLines);
  }
}

/**
 * Diagnostics for `item:` links whose remainder is not a plausible content
 * item ID. Walks the parsed tree (including exercise directive bodies) so
 * positions point at the source; style directive children are skipped by the
 * caller because their bodies are raw CSS.
 */
function collectInvalidItemLinkDiagnostics(
  node: unknown,
  diagnostics: CompilerDiagnostic[],
): void {
  if (typeof node !== "object" || node === null) {
    return;
  }

  const candidate = node as {
    readonly children?: readonly unknown[];
    readonly position?: {
      readonly start?: { readonly line?: number };
    };
    readonly type?: string;
    readonly url?: string;
  };

  if (
    candidate.type === "link" &&
    candidate.url !== undefined &&
    isItemLinkTarget(candidate.url) &&
    !isValidItemLinkTarget(candidate.url)
  ) {
    diagnostics.push(
      diagnostic(
        candidate.position?.start?.line ?? 1,
        "invalid_item_link",
        "Item links must look like item:<content-item-id>.",
      ),
    );
  }

  for (const child of candidate.children ?? []) {
    collectInvalidItemLinkDiagnostics(child, diagnostics);
  }
}

/**
 * The same resolver, asked at most once per path. Undefined in, undefined out:
 * a caller with nothing to resolve with should not acquire a cache.
 */
function memoizeTheoryResolver(
  resolve: TheoryResolver | undefined,
): TheoryResolver | undefined {
  if (resolve === undefined) {
    return undefined;
  }

  // The promise, not the result: two blocks naming one path in the same
  // document should share a single read rather than start a second one while
  // the first is still in flight.
  const answers = new Map<string, Promise<string | null>>();

  return (path) => {
    const asked = answers.get(path);

    if (asked !== undefined) {
      return asked;
    }

    const answer = resolve(path);
    answers.set(path, answer);

    return answer;
  };
}

/**
 * A formula that would not typeset, as a complaint the author can act on.
 *
 * Failing the save is the point. MathJax's own habit is to render an unparseable
 * formula as an `<merror>` box and carry on, which would store the words
 * "Undefined control sequence" in the artifact and leave a student to discover
 * them; an author watching the preview finds out instead, next to the line.
 */
function mathDiagnostic(failure: MathFailure): CompilerDiagnostic {
  return diagnostic(
    failure.line,
    "invalid_math",
    "This formula could not be typeset: {detail}",
    {
      column: failure.column,
      params: { detail: failure.detail },
    },
  );
}

/**
 * The resolver every exercise's `system=` goes through: a block this document
 * declares, then an id the server ships.
 *
 * A block wins, which is what lets a course extend forallx and go on calling
 * the result `forallx`. Whichever namespace answers, the answer is entered
 * into `named`, which is what the systems table below is read off — one
 * frozen copy per document either way, and the second exercise naming a
 * system reads the same object as the first. The two maps stay apart because
 * they answer different questions: `declared` is what the *document* says,
 * which is what the duplicate check and the miss below are about, and a
 * shipped id an exercise happened to name is not something the author
 * declared.
 *
 * The miss names both namespaces. It has to: a mistyped block name falls
 * through to the id lookup, and a message that listed only the shipped ids
 * would answer a question the author did not ask.
 */
function systemResolver(
  declared: ReadonlyMap<string, AufbauTheory>,
  named: Map<string, AufbauTheory>,
): SystemResolver {
  return (name, line, diagnostics) => {
    const known = declared.get(name) ?? builtInSystem(name);

    if (known !== null && known !== undefined) {
      named.set(name, known);

      return known;
    }

    const blocks = [...declared.keys()].sort();

    diagnostics.push(
      diagnostic(
        line,
        "unknown_system",
        blocks.length === 0
          ? "No system named “{name}” is in scope. This document declares no aufbau-mm0 block, and this site ships: {available}."
          : "No system named “{name}” is in scope. This document declares: {declared}. This site ships: {available}.",
        {
          params: {
            available: BUILT_IN_SYSTEM_IDS.join(", "),
            declared: blocks.join(", "),
            name,
          },
        },
      ),
    );

    return null;
  };
}

/**
 * The document's systems table: one frozen copy of each theory its exercises
 * actually name.
 *
 * Read off the manifest rather than tracked as the blocks compile, because the
 * manifest is where the keys are — an exercise wrote one, so an exercise is
 * what asks for the text. A theory declared and never used is left out; the
 * copy that a `show` panel needs is already in its own node.
 */
function referencedSystems(
  theories: ReadonlyMap<string, AufbauTheory>,
  manifest: readonly ExerciseManifestItem[],
): Record<string, string> {
  const systems: Record<string, string> = {};

  for (const item of manifest) {
    const data = item.publicData;

    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      continue;
    }

    const name = (data as { readonly system?: unknown }).system;

    if (typeof name !== "string") {
      continue;
    }

    const theory = theories.get(name);

    if (theory !== undefined) {
      // As written. The engine text is one strip away and every reader that
      // wants it does that strip; freezing it here instead would be the only
      // point in the pipeline where an author's `@syntax` could be lost.
      systems[name] = theory.source;
    }
  }

  return systems;
}

/**
 * Where each frozen system was read from, for those read from an address.
 *
 * Hashed here rather than when the system was resolved because resolving a
 * built-in by id is synchronous. Keyed by the names `systems` uses, so the
 * two tables say the same things about the same entries.
 */
async function referencedOrigins(
  theories: ReadonlyMap<string, AufbauTheory>,
  systems: Readonly<Record<string, string>>,
): Promise<Record<string, SystemOrigin>> {
  const origins: Record<string, SystemOrigin> = {};

  for (const name of Object.keys(systems)) {
    const origin = theories.get(name)?.origin;

    if (origin !== undefined) {
      origins[name] = {
        hash:
          theoryByPath(origin.src) === null
            ? await mm0TextHash(origin.text)
            : await builtInTheoryHash(origin.src, origin.text),
        src: origin.src,
      };
    }
  }

  return origins;
}

/**
 * What a caller can lend the compiler beyond the source text.
 *
 * Both are optional, and the defaults are what makes this compiler runnable
 * anywhere: with neither, a document compiles from the module graph alone —
 * no database, no network — which is what `bun test`, the demo scripts and the
 * verify scripts rely on, and what the browser preview relied on entirely
 * until theories could be hosted.
 */
export interface CompileMarkdownOptions {
  readonly registry?: ExerciseRegistry;
  /**
   * How a `src=` this site serves from the *database* is answered — the
   * instructor-hosted half of the theory URL namespace. Built-ins never reach
   * it. Omitted by every caller that has no way to read one, which is not a
   * degraded mode: it is a compiler that knows about the shipped theories and
   * nothing else, and it says so in the diagnostic.
   */
  readonly resolveTheory?: TheoryResolver;
}

export async function compileCarnapMarkdown(
  sourceText: string,
  options: CompileMarkdownOptions = {},
): Promise<CompileMarkdownResult> {
  const registry = options.registry ?? createDefaultExerciseRegistry();
  // One read per path per document. A lesson naming its course's theory in
  // five blocks is the ordinary shape, and each of those blocks would
  // otherwise be its own database round trip for bytes that cannot have
  // changed since the first.
  const resolveTheory = memoizeTheoryResolver(options.resolveTheory);
  const normalizedSource = sourceText.replaceAll("\r\n", "\n");
  const lines = normalizedSource.split("\n");
  const tree = markdownParser.parse(normalizedSource) as Root;
  const rawBodyDirectives = rawBodyDirectiveNames(registry);
  const excludedLines = rawDirectiveBodyLines(tree, rawBodyDirectives);
  const diagnostics: CompilerDiagnostic[] = [
    ...rawHtmlDiagnostics(tree, rawBodyDirectives),
    ...legacyDirectiveSyntaxDiagnostics(lines, 1, excludedLines),
  ];
  const nodes: ContentNode[] = [];
  const manifest: ExerciseManifestItem[] = [];
  const exerciseLines = new Map<string, number>();
  // Every ID taken: the exercises' and the random blocks', which share one
  // namespace because a score is kept under either.
  const usedIds = new Set<string>();
  // The `:::aufbau-mm0` blocks this document declares, by name, and every
  // system an exercise resolved — those blocks plus whichever shipped ids were
  // asked for, entered as they are asked for. `referencedSystems` freezes the
  // second map.
  const declaredTheories = new Map<string, AufbauTheory>();
  const namedSystems = new Map<string, AufbauTheory>();
  const resolveSystem = systemResolver(declaredTheories, namedSystems);
  const cssParts: string[] = [];
  const cssHrefs: string[] = [];
  let cssReset = false;
  let markdownChildren: MarkdownNode[] = [];
  // Footnote definitions, held aside until a run of prose asks for one.
  //
  // A definition is a top-level block wherever the author wrote it, and the
  // idiom is to write them all together at the foot of the source — past every
  // exercise directive, and so past the point where the prose that cites them
  // was flushed into its own node. Each run is rendered on its own, so a
  // reference can only resolve against a definition in the same run: without
  // this, the ordinary way of writing footnotes would leave every marker
  // pointing at a note that was never emitted. Taking a definition out of the
  // map as it is used keeps a note referenced from two runs from being rendered
  // twice under the same id; the second marker stays literal text.
  const footnoteDefinitions = new Map<string, MarkdownNode>();
  // Shared by every block that renders markdown — the runs of prose below and
  // each exercise's prompt — so that the notes of a lesson read 1, 2, 3 down the
  // page instead of restarting at each exercise, and so that a `\newcommand` at
  // the top of a document is in scope for a formula inside an exercise further
  // down it. The math engine also collects the formulas that would not parse,
  // which become diagnostics once the whole document has been walked.
  const renderOptions = {
    footnoteNumbering: createFootnoteNumbering(),
    math: createMathCompiler(),
  };

  // A theory block is in scope for the whole document, like a footnote
  // definition or a `:::style` block, so the blocks are compiled before any
  // exercise resolves a name. Walking them in place would make position
  // load-bearing in a way nothing tells the author about: a truth table set
  // in no system defaults to `carnap-prop`, and a block of that name written
  // below it would find the shipped id already frozen under its own name.
  // What each block compiled to is kept by node, because the walk below
  // still has to put a `show` panel where the author wrote the block.
  const theoryBlocks = new Map<MarkdownNode, AufbauTheory | null>();

  for (const child of tree.children as MarkdownNode[]) {
    if (child.type === "footnoteDefinition") {
      footnoteDefinitions.set(child.identifier, child);
    }

    if (isAufbauMm0Directive(child)) {
      const block = directiveBlockFromNode(child, lines);
      const theory = await compileAufbauMm0(
        block,
        diagnostics,
        resolveTheory,
      );

      if (theory !== null) {
        if (declaredTheories.has(theory.name)) {
          diagnostics.push(
            diagnostic(
              block.line,
              "duplicate_theory",
              "A theory named “{name}” is already declared.",
              { params: { name: theory.name } },
            ),
          );
        } else {
          declaredTheories.set(theory.name, theory);
        }
      }

      theoryBlocks.set(child, theory);
    }
  }

  async function flushMarkdown(): Promise<void> {
    if (markdownChildren.length === 0) {
      return;
    }

    const cited: MarkdownNode[] = [];

    for (const identifier of footnoteReferencesIn(markdownChildren)) {
      const definition = footnoteDefinitions.get(identifier);

      if (definition !== undefined) {
        footnoteDefinitions.delete(identifier);
        cited.push(definition);
      }
    }

    const html = await renderMarkdownChildren(
      [...markdownChildren, ...cited],
      renderOptions,
    );

    if (html.length > 0) {
      nodes.push({ html, kind: "markdown" });
    }

    markdownChildren = [];
  }

  /** Whether an ID was still free, complaining when it was not. */
  function claimId(id: string, line: number): boolean {
    if (usedIds.has(id)) {
      diagnostics.push(
        diagnostic(
          line,
          "duplicate_exercise_id",
          "Exercise ID {id} is used more than once.",
          { params: { id } },
        ),
      );

      return false;
    }

    usedIds.add(id);

    return true;
  }

  async function compileExercise(
    block: DirectiveBlock,
    randomBlock?: RandomBlock,
  ): Promise<void> {
    let type: ExerciseType;

    try {
      type = registry.typeForDirective(block.name);
    } catch {
      diagnostics.push(
        diagnostic(
          block.line,
          "unsupported_directive",
          "Directive {name} is not supported.",
          { params: { name: block.name } },
        ),
      );
      return;
    }

    const dataLines = dataBodyLines(block, type);

    for (const nested of block.children) {
      collectNestedDirectiveDiagnostics(nested, diagnostics, dataLines);
    }

    const compiled = await type.compile(block, {
      diagnostics,
      renderOptions,
      resolveSystem,
    });

    if (compiled === null || !claimId(compiled.manifestItem.id, block.line)) {
      return;
    }

    exerciseLines.set(compiled.manifestItem.id, block.line);
    nodes.push(compiled.node);
    manifest.push(
      randomBlock === undefined
        ? compiled.manifestItem
        : { ...compiled.manifestItem, randomBlock },
    );
  }

  /**
   * A `:::::random` block: exercises and nothing else, each compiled as it
   * would be on its own, with the block's points.
   */
  async function compileRandomBlock(
    directive: ContainerDirective,
  ): Promise<void> {
    const block = directiveBlockFromNode(directive, lines);

    validateAttributes(block, RANDOM_ATTRIBUTES, diagnostics);

    const id = requireAttribute(block, "id", diagnostics);

    if (id !== null) {
      validateExerciseId(block, id, diagnostics);
      claimId(id, block.line);
    }

    const title = block.attrs.title?.trim() ?? "";
    const randomBlock: RandomBlock = {
      id: id ?? "",
      per: parsePer(block, diagnostics),
      ...(title.length === 0 ? {} : { title }),
    };
    const colons = fenceColons(directive, lines);
    let exercises = 0;

    for (const child of directive.children as MarkdownNode[]) {
      if (!isContainerDirective(child)) {
        diagnostics.push(
          diagnostic(
            child.position?.start.line ?? block.line,
            "random_block_content",
            "A random block holds only exercises. Put other text above or below it.",
          ),
        );
        continue;
      }

      exercises += 1;

      const exercise = directiveBlockFromNode(child, lines);

      // With no more colons than its exercises, the block ends where the first
      // of them does, and the rest become ordinary exercises that everybody is
      // given.
      if (fenceColons(child, lines) >= colons) {
        diagnostics.push(
          diagnostic(
            block.line,
            "random_block_fence",
            "A random block needs more colons than the exercises inside it.",
          ),
        );
        return;
      }

      if (exercise.attrs.points !== undefined) {
        diagnostics.push(
          diagnostic(
            exercise.line,
            "random_block_points",
            "An exercise in a random block cannot set its own points. Set them on the block.",
          ),
        );
      }

      await compileExercise(
        {
          ...exercise,
          attrs: {
            ...(title.length === 0 ? {} : { title }),
            ...exercise.attrs,
            ...(block.attrs.points === undefined
              ? {}
              : { points: block.attrs.points }),
          },
        },
        randomBlock,
      );
    }

    if (exercises === 0) {
      diagnostics.push(
        diagnostic(
          block.line,
          "empty_random_block",
          "A random block needs at least one exercise.",
        ),
      );
    }
  }

  for (const child of tree.children as MarkdownNode[]) {
    // Style directives carry raw CSS, not content: extract the body verbatim
    // (the markdown-parsed children would mangle it) without flushing, so a
    // style block mid-prose leaves the surrounding markdown as one node.
    if (isStyleDirective(child)) {
      const block = directiveBlockFromNode(child, lines);

      for (const attribute of Object.keys(block.attrs)) {
        if (attribute !== "reset" && attribute !== "src") {
          diagnostics.push(
            diagnostic(
              block.line,
              "invalid_style_attributes",
              "The style directive does not support the {attribute} attribute.",
              { params: { attribute } },
            ),
          );
        }
      }

      cssReset = cssReset || "reset" in block.attrs;

      const src = block.attrs.src;

      if (src !== undefined) {
        if (isValidStylesheetHref(src)) {
          cssHrefs.push(src);
        } else {
          diagnostics.push(
            diagnostic(
              block.line,
              "invalid_style_src",
              "The style src must be an https URL or a site-relative path.",
            ),
          );
        }
      }

      const css = block.bodyLines.join("\n").trim();

      if (css.length > 0) {
        cssParts.push(css);
      }

      continue;
    }

    // `:::aufbau-mm0` declares a named theory (not an exercise), compiled and
    // collected above. It reaches the page only when the author asked for the
    // read-only panel with `show`, and then where the block stands.
    if (isAufbauMm0Directive(child)) {
      await flushMarkdown();

      const theory = theoryBlocks.get(child);

      if (theory?.show === true) {
        nodes.push({
          kind: "theory",
          mm0: theory.source,
          name: theory.name,
        });
      }

      continue;
    }

    collectInvalidItemLinkDiagnostics(child, diagnostics);

    if (!isContainerDirective(child)) {
      collectNestedDirectiveDiagnostics(child, diagnostics);

      // A footnote definition is not prose: it belongs wherever its marker is,
      // which `flushMarkdown` decides. Left in the run it was written in, it
      // would be rendered a second time under an id the page already has.
      if (child.type !== "footnoteDefinition") {
        markdownChildren.push(child);
      }

      continue;
    }

    await flushMarkdown();

    if (isRandomDirective(child)) {
      await compileRandomBlock(child);
    } else {
      await compileExercise(directiveBlockFromNode(child, lines));
    }
  }

  await flushMarkdown();

  // Drained once, at the end, rather than after each block: a formula reaches
  // the engine from a run of prose, an exercise prompt, a rubric and an option
  // label, and gathering them here means every one of those paths reports the
  // same way without having to remember to. Sorted, because the order they were
  // found in is the order the blocks rendered in rather than the order the
  // author reads — a multiple-choice directive renders its option labels before
  // its prompt, so a broken formula in each would be listed bottom-first.
  const mathFailures = [...renderOptions.math.failures].sort(
    (left, right) => left.line - right.line || left.column - right.column,
  );

  for (const failure of mathFailures) {
    diagnostics.push(mathDiagnostic(failure));
  }

  // Errors alone decide. Warnings ride along on a *successful* compile — that
  // is the whole point of them — so the editor can list what the author may
  // want to know without the save refusing on their behalf.
  if (diagnostics.some((entry) => entry.severity === "error")) {
    return { diagnostics, ok: false };
  }

  const css = cssParts.join("\n\n");
  const systems = referencedSystems(namedSystems, manifest);
  const systemOrigins = await referencedOrigins(namedSystems, systems);

  return {
    // Joined, not keyed. A compiled artifact is nearly always about to be
    // rendered or inspected, and every one of those callers wants each
    // exercise's theory text in hand; the one caller that does not — the save,
    // on its way into the `compiled` column — calls `keyedArtifact`. Storage
    // and the wire carry the key; memory carries the text.
    artifact: withSystemSources({
      componentRegistryVersion: COMPONENT_REGISTRY_VERSION,
      ...(css.length === 0 ? {} : { css }),
      ...(cssHrefs.length === 0 ? {} : { cssHrefs }),
      ...(cssReset ? { cssReset: true } : {}),
      document: { nodes, profile: PROFILE },
      manifest,
      manifestVersion: MANIFEST_VERSION,
      sourceProfile: PROFILE,
      ...(Object.keys(systems).length === 0 ? {} : { systems }),
    }),
    diagnostics,
    exerciseLines,
    ok: true,
    systemOrigins,
  };
}
