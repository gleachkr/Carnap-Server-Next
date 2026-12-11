import {
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { type LoadedCompiler, loadCompiler } from "@aufbau/compiler";
import { compileCarnapMarkdown } from "../src/worker/application/content/compiler";
import type { CompilerDiagnostic } from "../src/worker/application/content/diagnostics";
import { compileTheorySource } from "../src/worker/application/content/mm0";
import type { Env } from "../src/worker/env";
import { verifyMmb } from "../src/worker/exercise-kit/proof/verifier";
import { hostedTheoryPath } from "../src/worker/logic/theories";
import { joinTheory, locate } from "../src/worker/logic/theories/join";
import { grantTestContentAuthor } from "./helpers/admin";
import { appRequest, createTestApp } from "./helpers/app";
import {
  jsonRequest,
  type LoginResult,
  login as signIn,
  withStorage,
} from "./helpers/http";

/**
 * A theory in several files (gh #54): how the files are joined, what an author
 * is told when that goes wrong, and what saving a theory or a fragment with
 * imports does.
 */

setDefaultTimeout(30_000);

const part = (name: string): string =>
  `import "/theories/forallx-calgary/${name}.mm0";`;

/** A sequent calculus for whatever language stands above it. */
const SEQUENTS = `--| @syntax role turnstile
term sequent (ga de: ctx): judgement;
infixl sequent: $⇒$ prec 0;
--| @congr
axiom sequent_congr (ga de si ta: ctx):
  $ ctx_eq ga de $ > $ ctx_eq si ta $ > $ (ga ⇒ si) ⟚ (de ⇒ ta) $;
axiom Ax (ga de: ctx) (ph: wff): $ ga ; ph ⇒ de ; ph $;
--| @view {x: var} (ga de: ctx x) (te: tm) (ph: wff x) (ps: wff): $ ga ; ∀ x ph ; ps ⇒ de $ > $ ga ; ∀ x ph ⇒ de $
--| @recover te ps ph x
axiom allL {x: var} (ga de: ctx x) (te: tm) (ph: wff x):
  $ ga ; ∀ x ph ; {x / te} ph ⇒ de $ > $ ga ; ∀ x ph ⇒ de $;
`;

describe("joining a theory's files", () => {
  const files: Record<string, string> = {
    "/a": 'import "/c";\nsort a;',
    "/b": 'import "/c";\nsort b; -- no newline after this',
    "/c": "sort c;\n",
    "/loop": 'import "/loop";\nsort l;\n',
    "/needs": 'import "/gone";\n',
  };
  const join = (root: string, src?: string) =>
    joinTheory(root, (path) => files[path] ?? null, src);

  test("puts each file where it is first reached, once, its imports first", () => {
    const joined = join('import "/a";\nimport "/b";\nsort d;\n');

    expect(joined.text.match(/sort \w/g)).toEqual([
      "sort c",
      "sort a",
      "sort b",
      "sort d",
    ]);
    expect(joined.files.map(({ src, via }) => [src, via])).toEqual([
      ["/c", "/a"],
      ["/a", null],
      ["/b", null],
    ]);
  });

  test("keeps a file's last comment and its neighbours' annotations apart", () => {
    const { text } = join('sort x; import "/b"; --| @syntax role y\nsort y;');

    expect(text.split("\n")).toContain("sort b; -- no newline after this");
    expect(text).toMatch(/^sort x; $/m);
  });

  test("ends when a file imports itself", () => {
    expect(join('import "/loop";').text.match(/sort l/g)).toHaveLength(1);
  });

  test("reads a src ahead of the body", () => {
    expect(join('import "/c";\nsort d;', "/c").text).toMatch(
      /^sort c;\s+sort d;$/,
    );
  });

  test("says where in the root to report each part of the text", () => {
    const root = 'sort x;\nimport "/needs";\nimport "/a";\nsort y;';
    const joined = join(root);
    const at = (text: string) => locate(joined, joined.text.indexOf(text));

    expect(at("sort x")).toEqual({ file: null, rootOffset: 0 });
    expect(at("sort a")).toEqual({
      file: "/a",
      rootOffset: root.indexOf('import "/a"'),
    });
    expect(at("sort y")).toEqual({
      file: null,
      rootOffset: root.indexOf("sort y"),
    });
    expect(joined.missing).toEqual([
      {
        rootOffset: root.indexOf('import "/needs"'),
        src: "/gone",
        via: "/needs",
      },
    ]);
  });
});

describe("a block that mixes parts", () => {
  let compiler: LoadedCompiler;

  beforeAll(async () => {
    compiler = await loadCompiler({
      wasmBytes: await Bun.file(
        "node_modules/@aufbau/compiler/compiler.wasm",
      ).arrayBuffer(),
    });
  });

  /** Set a linear proof in a block, and check it as a submission would be. */
  async function proves(
    block: string,
    goal: string,
    proof: string,
  ): Promise<void> {
    const compiled = await compileCarnapMarkdown(
      `:::aufbau-mm0{name="mine"}\n${block}\n:::\n
::::aufbau-proof{system="mine" id="k"}
Prove it.

theorem goal ${goal}
----
${proof}
::::`,
    );

    expect(compiled.diagnostics.map((one) => one.code)).toEqual([]);

    const data = compiled.ok ? compiled.artifact.manifest[0]?.publicData : {};
    const { mm0 } = data as { mm0: string };
    const result = compiler.compile(mm0, `goal\n----\n${proof}\n`);

    expect(result.mmbBytes?.length, JSON.stringify(result)).toBeGreaterThan(
      0,
    );
    expect((await verifyMmb(mm0, result.mmbBytes as Uint8Array)).ok).toBe(
      true,
    );
  }

  test("Calgary's rules, with a function letter that was a variable", async () => {
    await proves(
      `--| @vars t u v w x y z
sort var;
--| @vars a b c d e
sort name;
${part("language")}
${part("letters")}
--| @syntax delimiter $ s $
term s (sq: seq): tm;
--| @congr
axiom s_congr (sq tq: seq): $ sq ≗ tq $ > $ s sq ≐ s tq $;
--| @rewrite
axiom sb_t_s {x: var} (te: tm x) (sq: seq x):
  $ (tsub x / te (s sq)) ≐ s (subst x / te sq) $;
${part("rules")}`,
      "{x: var} {c: name}: $ ∀ x F (s x) ⊢ F (s c) $",
      `l1: $ ∀ x F (s x) ⊢ ∀ x F (s x) $ by AS []
l2: $ ∀ x F (s x) ⊢ F (s c) $ by all_elim [l1]`,
    );
  });

  test("Calgary's language, with other rules", async () => {
    await proves(
      `${part("names")}\n${part("language")}\n${part("letters")}\n${SEQUENTS}`,
      "{x: var} {c: name}: $ ∀ x F x ⇒ F c $",
      `l1: $ ∀ x F x ; F c ⇒ F c $ by Ax []
l2: $ ∀ x F x ⇒ F c $ by allL [l1]`,
    );
  });

  test("the same rules, with another vocabulary", async () => {
    await proves(
      `${part("names")}\n${part("language")}
--| @syntax delimiter $ 0 + $
term zero: tm;
notation zero: tm = ($0$:max);
term plus (te ue: tm): tm;
infixl plus: $+$ prec 60;
--| @congr
axiom plus_congr (te ue ve we: tm):
  $ te ≐ ue $ > $ ve ≐ we $ > $ (te + ve) ≐ (ue + we) $;
--| @rewrite
axiom sb_t_plus {x: var} (te ue ve: tm x):
  $ (tsub x / te (ue + ve)) ≐ ((tsub x / te ue) + (tsub x / te ve)) $;
${SEQUENTS}`,
      "{x: var} {a: name}: $ ∀ x (x + 0 = x) ⇒ a + 0 = a $",
      `l1: $ ∀ x (x + 0 = x) ; a + 0 = a ⇒ a + 0 = a $ by Ax []
l2: $ ∀ x (x + 0 = x) ⇒ a + 0 = a $ by allL [l1]`,
    );
  });
});

describe("what an author is told", () => {
  async function complaints(
    block: string,
  ): Promise<readonly CompilerDiagnostic[]> {
    return (
      await compileCarnapMarkdown(block, {
        resolveTheory: async (path) =>
          path === "/hosted" ? 'sort a;\nimport "/private";\n' : null,
      })
    ).diagnostics;
  }

  test("an import of nothing, at its line", async () => {
    const [first] = await complaints(`Text.

:::aufbau-mm0{name="x"}
provable sort wff;
import "/theories/nope.mm0";
:::`);

    expect([first?.code, first?.line]).toEqual(["unknown_theory_src", 5]);
  });

  test("an import kept elsewhere", async () => {
    const [first] = await complaints(`:::aufbau-mm0{name="x"}
import "https://example.test/a.mm0";
:::`);

    expect([first?.code, first?.line]).toEqual(["remote_theory_src", 2]);
  });

  test("an import's own import, naming the file that has it", async () => {
    const [first] = await complaints(`:::aufbau-mm0{name="x"}
provable sort wff;
import "/hosted";
:::`);

    expect([first?.code, first?.line, first?.params]).toEqual([
      "unreadable_import",
      3,
      { file: "/hosted", path: "/private" },
    ]);
  });

  test("a part imported without what it needs", async () => {
    const found = await complaints(`:::aufbau-mm0{name="x"}

${part("rules")}
:::`);

    expect(new Set(found.map((one) => one.line))).toEqual(new Set([3]));
    expect(found[0]?.params).toMatchObject({
      file: "/theories/forallx-calgary/rules.mm0",
    });
  });

  test("a rule in the block that will not read, at its line", async () => {
    const found =
      await complaints(`:::aufbau-mm0{name="x" src="/theories/forallx-calgary.mm0"}
axiom mine (ga: ctx) (ph: wff): $ ga ⊢ ph ⊕ ph $;
:::`);

    expect(found.map((one) => [one.code, one.line])).toEqual([
      ["mm0_unrecognized_chunk", 2],
    ]);
  });
});

describe("checking a saved theory", () => {
  const RULE = "axiom k (p q: wff): $ p -> q -> p $;\n";

  test("a theory may import what it needs", async () => {
    const compiled = await compileTheorySource(
      'import "/theories/forallx-calgary.mm0";\naxiom mine (ph: wff): $ _ ⊢ ph → ph $;\n',
    );

    // Calgary's own warnings are not this author's to see.
    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.ok && compiled.artifact.axioms.at(-1)).toBe("mine");
    expect(compiled.ok && compiled.artifact.sentenceSort).toBe("wff");
  });

  test("a theory must declare what it mentions, in a rule too", async () => {
    const compiled = await compileTheorySource(`sort s;\n${RULE}`);

    expect(compiled.diagnostics.map((one) => [one.code, one.line])).toEqual([
      ["mm0_unknown_sort", 2],
    ]);
    expect(compiled.ok).toBe(false);
  });

  test("a fragment need not, and says what it leaves out", async () => {
    const compiled = await compileTheorySource(
      `--| @syntax delimiter $ -> $
${RULE}infixr imp: $->$ prec 20;\nterm f (t: tm): tm;\n`,
      { fragment: true },
    );

    expect(compiled.diagnostics).toEqual([]);
    expect(
      compiled.ok && [...(compiled.artifact.undeclared ?? [])].sort(),
    ).toEqual(["imp", "tm", "wff"]);
  });

  test("a theory's rules must read, connective by connective", async () => {
    const compiled = await compileTheorySource(
      'import "/theories/forallx-calgary.mm0";\n\naxiom mine (ga: ctx) (ph ps: wff):\n  $ ga ⊢ ph ⊕ ps $;\n',
    );

    expect(compiled.ok).toBe(false);
    expect(compiled.diagnostics.map((one) => [one.code, one.line])).toEqual([
      ["mm0_unrecognized_chunk", 4],
    ]);
    expect(compiled.diagnostics[0]?.params?.reason).toBe(
      "in mine, “⊕” is not part of this language.",
    );
  });

  test("a fragment lists the symbols and names its rules use and leave out", async () => {
    const compiled = await compileTheorySource(
      `--| @syntax delimiter $ ==> $
term seq (ga de: ctx): judgement;
infixl seq: $==>$ prec 0;
axiom andL (ga de: ctx) (ph ps: wff):
  $ ga ; ph ; ps ==> de $ > $ ga ; (ph∧ps) ==> de $;
axiom eqv (ga de: ctx): $ ctx_eq ga de $ > $ ga <-> de ==> ga $;
`,
      { fragment: true },
    );

    expect(compiled.diagnostics).toEqual([]);
    expect(compiled.ok && compiled.artifact.undeclared).toEqual([
      "ctx",
      "judgement",
      "wff",
      ";",
      "∧",
      "ctx_eq",
      "<->",
    ]);
  });

  test("a fragment that leaves nothing out is checked as a theory is", async () => {
    const compiled = await compileTheorySource(
      `--| @syntax delimiter $ -> ( ) $\ndelimiter $ ( ) $;\nprovable sort wff;\nterm imp (p q: wff): wff;\ninfixr imp: $->$ prec 20;\naxiom k (p q: wff): $ p -> (q -> $;\n`,
      { fragment: true },
    );

    expect(compiled.ok).toBe(false);
    expect(compiled.diagnostics[0]?.code).toBe("mm0_expected_formula");
  });

  test("a fragment must still be MM0, with imports that are there", async () => {
    for (const [source, code] of [
      ["axiom k (p: wff) $ p $;\n", "mm0_expected_token"],
      ["sort s;\nsort s;\n", "mm0_duplicate_declaration"],
      ['import "/theories/nope.mm0";\n', "unknown_theory_src"],
      ["-- nothing\n", "empty_mm0"],
    ] as const) {
      const compiled = await compileTheorySource(source, { fragment: true });

      expect(compiled.ok, source).toBe(false);
      expect(compiled.diagnostics[0]?.code, source).toBe(code);
    }
  });
});

describe("saving theories and fragments", () => {
  const RULES = "axiom k (p q: wff): $ p -> q -> p $;\n";
  const LANGUAGE = `delimiter $ ( ) $;
provable sort wff;
term im (a b: wff): wff;
infixr im: $->$ prec 25;
`;

  async function login(env: Env, email: string): Promise<LoginResult> {
    const result = await signIn(env, email);

    await grantTestContentAuthor(env, result.actorId);

    return result;
  }

  async function post(
    env: Env,
    as: LoginResult,
    path: string,
    body: Record<string, unknown>,
  ): Promise<{ status: number; json: Record<string, { id: string }> }> {
    const response = await appRequest(
      createTestApp(),
      path,
      jsonRequest(body, as),
      env,
    );

    return {
      json: (await response.json()) as Record<string, { id: string }>,
      status: response.status,
    };
  }

  async function save(
    env: Env,
    as: LoginResult,
    sourceFormat: string,
    sourceText: string,
  ): Promise<{ status: number; itemId: string; id: string }> {
    const { json } = await post(env, as, "/content", {
      sourceFormat,
      title: "Mine",
    });
    const itemId = json.item?.id ?? "";
    const saved = await post(env, as, `/content/${itemId}/revisions`, {
      sourceText,
    });

    return {
      id: saved.json.revision?.id ?? "",
      itemId,
      status: saved.status,
    };
  }

  async function page(
    env: Env,
    as: LoginResult,
    path: string,
  ): Promise<string> {
    const response = await appRequest(
      createTestApp(),
      path,
      { headers: { Accept: "text/html", Cookie: as.cookieHeader } },
      env,
    );

    return response.text();
  }

  const imports = (id: string): string =>
    `import "${hostedTheoryPath(id)}";\n`;

  test("a fragment saves where a theory would not, and its page says what it needs", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "author@example.test");

      expect((await save(env, author, "mm0", RULES)).status).toBe(400);

      const fragment = await save(env, author, "mm0-fragment", RULES);

      expect(fragment.status).toBe(201);

      const html = await page(
        env,
        author,
        `/content/revisions/${fragment.id}`,
      );

      expect(html).toContain("Theory fragment");
      expect(html).toContain(
        "<li><code>wff</code></li><li><code>-&gt;</code></li>",
      );
      expect(await page(env, author, hostedTheoryPath(fragment.id))).toBe(
        RULES,
      );
    });
  });

  test("a theory saves with its imports as written, and a lesson freezes it whole", async () => {
    await withStorage(async (storage, env) => {
      const author = await login(env, "author@example.test");
      const language = await save(env, author, "mm0", LANGUAGE);
      const rules = await save(env, author, "mm0-fragment", RULES);
      const source = `${imports(language.id)}${imports(rules.id)}`;
      const theory = await save(env, author, "mm0", source);

      expect(theory.status).toBe(201);
      expect(await page(env, author, hostedTheoryPath(theory.id))).toBe(
        source,
      );

      // Its page lists the rules by the file that brought them, and gives
      // out the address `import` and `src=` take: a path, not a full URL.
      const html = await page(env, author, `/content/revisions/${theory.id}`);

      expect(html).toContain("In this file");
      expect(html).toContain("It declares nothing itself");
      expect(html).toContain(
        `<code>${hostedTheoryPath(language.id)}</code> <span class="small">1 sort · 1 term</span>`,
      );
      // A term with the notation a formula writes it in, which opens to its
      // declaration as the file writes it; a rule, to its own.
      expect(html).toContain(
        '<summary><code>im</code><span class="name-list-others"><code>-&gt;</code></span></summary><pre class="name-signature"><code>term im (a b: wff): wff;\ninfixr im: $-&gt;$ prec 25;</code></pre>',
      );
      expect(html).toContain(
        "<code>axiom k (p q: wff): $ p -&gt; q -&gt; p $;</code>",
      );
      expect(html).toContain(
        `<code>${hostedTheoryPath(rules.id)}</code> <span class="small">1 rule</span>`,
      );
      expect(html).toContain(`href="/content/revisions/${rules.id}"`);
      expect(html).toContain(`value="${hostedTheoryPath(theory.id)}"`);

      const item = await page(env, author, `/content/${theory.itemId}`);

      expect(item).toContain(`value="${hostedTheoryPath(theory.id)}"`);
      expect(item).not.toContain(
        `value="http://localhost${hostedTheoryPath(theory.id)}"`,
      );

      // The language a second time, beside the theory that imports it.
      const lesson = await save(
        env,
        author,
        "markdown",
        `:::aufbau-mm0{name="t" src="${hostedTheoryPath(theory.id)}"}
${imports(language.id)}:::

::::aufbau-proof{system="t" id="k"}
Prove it.

theorem goal (a b: wff): $ a -> b -> a $
----
l1: $ a -> b -> a $ by k []
::::`,
      );

      expect(lesson.status).toBe(201);

      const saved = await storage.stores.content.getRevision(lesson.id);
      const systems = (
        saved?.compiled as unknown as { systems: Record<string, string> }
      ).systems;

      expect(systems.t?.match(/provable sort wff/g)).toHaveLength(1);
      expect(systems.t).toContain("axiom k");
      expect(systems.t).not.toContain("import");

      // What the lesson names is its author's to update; the rest is not.
      const origins = saved?.systemOrigins ?? {};

      expect(origins[hostedTheoryPath(theory.id)]?.via).toBeUndefined();
      expect(origins[hostedTheoryPath(language.id)]?.via).toBeUndefined();
      expect(origins[hostedTheoryPath(rules.id)]?.via).toBe(
        hostedTheoryPath(theory.id),
      );
    });
  });

  test("a later revision of an import warns only where it is named", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "author@example.test");
      const language = await save(env, author, "mm0", LANGUAGE);
      const theory = await save(
        env,
        author,
        "mm0",
        `${imports(language.id)}${RULES}`,
      );
      const lessonOn = (body: string) =>
        save(
          env,
          author,
          "markdown",
          `:::aufbau-mm0{name="t"}
${body}:::

::::aufbau-proof{system="t" id="k"}
Prove it.

theorem goal (a b: wff): $ a -> b -> a $
----
l1: $ a -> b -> a $ by k []
::::`,
        );
      const direct = await lessonOn(`${imports(language.id)}${RULES}`);
      const nested = await lessonOn(imports(theory.id));

      await post(env, author, `/content/${language.itemId}/revisions`, {
        sourceText: `${LANGUAGE}term bot: wff;\n`,
      });

      const warned = async (itemId: string) =>
        (await page(env, author, `/content/${itemId}`)).includes(
          hostedTheoryPath(language.id),
        );

      expect(await warned(direct.itemId)).toBe(true);
      expect(await warned(nested.itemId)).toBe(false);
    });
  });

  test("an import is read as whoever is saving", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "author@example.test");
      const colleague = await login(env, "colleague@example.test");
      const language = await save(env, author, "mm0", LANGUAGE);
      const theory = await save(
        env,
        author,
        "mm0",
        `${imports(language.id)}${RULES}`,
      );
      const share = (id: string) =>
        post(env, author, `/content/revisions/${id}/sharing`, {
          shareSource: false,
          sharing: "authors",
        });

      await share(theory.id);
      expect(
        (await save(env, colleague, "mm0", imports(theory.id))).status,
      ).toBe(400);

      await share(language.id);
      expect(
        (await save(env, colleague, "mm0", imports(theory.id))).status,
      ).toBe(201);
    });
  });

  test("a revision a theory imports is not deleted", async () => {
    await withStorage(async (_storage, env) => {
      const author = await login(env, "author@example.test");
      const language = await save(env, author, "mm0", LANGUAGE);

      await post(env, author, `/content/${language.itemId}/revisions`, {
        sourceText: `${LANGUAGE}term bot: wff;\n`,
      });
      await save(env, author, "mm0", `${imports(language.id)}${RULES}`);

      const refused = await appRequest(
        createTestApp(),
        `/content/revisions/${language.id}/delete`,
        {
          body: new URLSearchParams({ csrfToken: author.csrfToken }),
          headers: { Accept: "text/html", Cookie: author.cookieHeader },
          method: "POST",
        },
        env,
      );

      expect(refused.status).toBe(400);
      expect(await refused.text()).toContain("a lesson or a theory");
    });
  });
});
