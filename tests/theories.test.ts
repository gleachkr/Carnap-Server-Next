import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createApp } from "../src/worker/app";
import { compileTheorySource } from "../src/worker/application/content/mm0";
import {
  BUILT_IN_SYSTEM_IDS,
  BUILT_IN_THEORY_PATHS,
  THEORY_FILES,
  THEORY_ROUTE_PREFIX,
  THEORY_SOURCES,
  theoryByPath,
} from "../src/worker/logic/theories";

/**
 * The built-in theories are addressed by URL, and the compiler answers those
 * URLs from the module graph rather than by fetching them. That short-circuit is
 * only honest if the route serves the same bytes, so the case that matters most
 * here is the one comparing the two.
 *
 * The rest guards the registry the way `language-specs.test.ts` guards the
 * specs: a file in the directory that nothing registers is invisible, and a
 * registration naming no file is a 404 an author would meet instead of a
 * theory. A theory may be a file of imports over parts; the parts are
 * registered, served and imported like any file, and are no system.
 */

const THEORIES_DIR = resolve(import.meta.dir, "../src/worker/logic/theories");

describe("built-in theories", () => {
  test("every `.mm0` in the directory is registered under its own path", async () => {
    const files = (await readdir(THEORIES_DIR, { recursive: true }))
      .filter((name) => name.endsWith(".mm0"))
      .sort();

    // Cheap proof this test is not vacuous.
    expect(files.length).toBeGreaterThan(0);
    expect(files).toEqual(Object.keys(THEORY_FILES).sort());

    for (const name of files) {
      expect(THEORY_FILES[name], name).toBe(
        await readFile(resolve(THEORIES_DIR, name), "utf8"),
      );
    }
  });

  test("every import names a shipped file, and every part is imported", () => {
    const imported = new Set<string>();

    for (const [name, text] of Object.entries(THEORY_FILES)) {
      for (const [, path] of text.matchAll(/^import "([^"]+)";/gm)) {
        expect(theoryByPath(path ?? ""), `${name} imports ${path}`).not.toBe(
          null,
        );
        imported.add(path ?? "");
      }
    }

    // A part nothing imports is invisible: no system reaches it.
    for (const name of Object.keys(THEORY_FILES)) {
      if (name.includes("/")) {
        expect(imported, name).toContain(`${THEORY_ROUTE_PREFIX}${name}`);
      }
    }
  });

  test("every theory saves as one, through its imports", async () => {
    for (const name of Object.keys(THEORY_SOURCES)) {
      const compiled = await compileTheorySource(
        `import "${THEORY_ROUTE_PREFIX}${name}";\n`,
      );

      expect(compiled.ok ? [] : compiled.diagnostics, name).toEqual([]);
    }
  });

  // A language part is the promise a split makes: take the language, bring
  // your own rules. So each one is a whole theory by itself, its names first
  // where those are a part of their own.
  test("every language part saves as a theory of its own", async () => {
    const languages = Object.keys(THEORY_FILES).filter((name) =>
      name.endsWith("/language.mm0"),
    );

    expect(languages.length).toBeGreaterThan(10);

    for (const name of languages) {
      const names = name.replace(/language\.mm0$/, "names.mm0");
      const source = [THEORY_FILES[names] === undefined ? null : names, name]
        .filter((part) => part !== null)
        .map((part) => `import "${THEORY_ROUTE_PREFIX}${part}";\n`)
        .join("");
      const compiled = await compileTheorySource(source);

      expect(compiled.ok ? [] : compiled.diagnostics, name).toEqual([]);
    }
  });

  test("the listed paths are the registered files, under the prefix", () => {
    expect(BUILT_IN_THEORY_PATHS).toEqual(
      Object.keys(THEORY_FILES)
        .map((name) => `${THEORY_ROUTE_PREFIX}${name}`)
        .sort(),
    );
  });

  test("a path names its theory; anything else is a miss", () => {
    // As written: a file's imports are left for whoever reads it to join.
    const forallx = theoryByPath("/theories/forallx-calgary.mm0");

    expect(forallx).toBe(THEORY_FILES["forallx-calgary.mm0"] ?? "");
    expect(forallx).toContain('import "/theories/forallx-calgary/');
    expect(THEORY_SOURCES["forallx-calgary.mm0"]).not.toContain("\nimport ");
    // A part is a file an import can name, and no system.
    expect(theoryByPath("/theories/forallx-calgary/rules.mm0")).toBe(
      THEORY_FILES["forallx-calgary/rules.mm0"] ?? "",
    );
    expect(BUILT_IN_SYSTEM_IDS.filter((id) => id.includes("/"))).toEqual([]);
    // The stem alone, a bare name, and a path elsewhere are all the same miss.
    expect(theoryByPath("/theories/forallx-calgary")).toBeNull();
    expect(theoryByPath("forallx-calgary.mm0")).toBeNull();
    expect(theoryByPath("/content/revisions/abc/source")).toBeNull();
  });

  test("what the route serves is what the compiler resolves", async () => {
    const app = createApp();

    // Every one of them, so a theory added later cannot skip this.
    for (const path of BUILT_IN_THEORY_PATHS) {
      const response = await app.request(path);

      expect({ path, status: response.status }).toEqual({
        path,
        status: 200,
      });
      expect(response.headers.get("Content-Type")).toBe(
        "text/plain; charset=utf-8",
      );
      expect(await response.text()).toBe(theoryByPath(path) ?? "");
    }
  });

  test("an unknown theory file is a 404, not an empty theory", async () => {
    const response = await createApp().request(
      "/theories/no-such-theory.mm0",
    );

    expect(response.status).toBe(404);
  });

  test("a served theory carries an ETag so revalidation is cheap", async () => {
    const response = await createApp().request(
      BUILT_IN_THEORY_PATHS[0] ?? "",
    );

    expect(response.headers.get("ETag")).toMatch(/^"[a-z0-9]+"$/);
  });
});
