import { describe, expect, test } from "bun:test";
import { parseStatements } from "@aufbau/syntax";
import { mm0WithoutComments } from "../src/worker/application/content/mm0-text";
import { styleSheet } from "../src/worker/exercise-kit/style-sheet";
import { THEORY_SOURCES } from "../src/worker/logic/theories";
import {
  EXERCISE_SCRIPT,
  REVIEW_SCRIPT,
} from "../src/worker/web/assignment-scripts";
import { CONTENT_DOCUMENT_SCRIPT } from "../src/worker/web/content-document-scripts";
import { SHELL_SCRIPT } from "../src/worker/web/layout-scripts";
import {
  CONTENT_SCRIPT_ASSET,
  EXERCISE_SCRIPT_ASSET,
  REVIEW_SCRIPT_ASSET,
  SHELL_SCRIPT_ASSET,
} from "../src/worker/web/script-assets";
import { CHROME_STYLES, CONTENT_STYLES } from "../src/worker/web/styles";

/**
 * What we serve leaves its comments behind (gh #69), and nothing else.
 */

describe("stylesheets", () => {
  test("lose their comments", () => {
    expect(CHROME_STYLES).not.toContain("/*");
    expect(CONTENT_STYLES).not.toContain("/*");
  });

  test("in every exercise's shadow root go through `styleSheet`", async () => {
    const offenders: string[] = [];

    for await (const file of new Bun.Glob(
      "src/worker/exercises/*/read-only-view.ts",
    ).scan(`${import.meta.dir}/..`)) {
      const source = await Bun.file(`${import.meta.dir}/../${file}`).text();

      for (const [, name] of source.matchAll(/<style>\$\{(\w+)\}/g)) {
        if (!source.includes(`const ${name} = styleSheet(`)) {
          offenders.push(`${file}: ${name}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  test("keep a string that looks like one", () => {
    expect(
      styleSheet(
        `/* it's a "quoted" note */\na::before { content: "/* kept */"; }`,
        "/* another */\n\nb { color: red; }\n",
      ),
    ).toBe(`a::before { content: "/* kept */"; }\nb { color: red; }`);
  });
});

describe("scripts", () => {
  const transpiler = new Bun.Transpiler({ loader: "js" });

  for (const [asset, source] of [
    [SHELL_SCRIPT_ASSET, SHELL_SCRIPT],
    [CONTENT_SCRIPT_ASSET, CONTENT_DOCUMENT_SCRIPT],
    [EXERCISE_SCRIPT_ASSET, EXERCISE_SCRIPT],
    [REVIEW_SCRIPT_ASSET, REVIEW_SCRIPT],
  ] as const) {
    test(`${asset.name} loses its comments and no code`, () => {
      expect(asset.js).not.toMatch(/^\s*(?:\/\/|\/\*)/m);
      // The transpiler drops comments itself, so the two read alike exactly
      // when only comments went.
      expect(transpiler.transformSync(asset.js)).toBe(
        transpiler.transformSync(source),
      );
    });
  }
});

describe("theories", () => {
  /** The statements with their positions in the file left out. */
  const statements = (source: string) =>
    JSON.parse(
      JSON.stringify(parseStatements(source), (key, value) =>
        key === "span" ? undefined : value,
      ),
    );

  for (const [name, source] of Object.entries(THEORY_SOURCES)) {
    test(`${name} reads the same without its comments`, () => {
      const served = mm0WithoutComments(source);

      expect(served).not.toMatch(/^\s*--(?!\|)/m);
      expect(statements(served)).toEqual(statements(source));
    });
  }

  test("keep a `--` inside a math string, and annotations on their lines", () => {
    expect(
      mm0WithoutComments(
        "-- A file.\n\n--| @syntax role sentence\nsort wff; -- the sort\n\ninfixl im: $--$ prec 25;\n",
      ),
    ).toBe("--| @syntax role sentence\nsort wff; \ninfixl im: $--$ prec 25;");
  });
});
