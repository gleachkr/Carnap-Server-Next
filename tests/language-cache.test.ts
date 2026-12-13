import { describe, expect, test } from "bun:test";

import {
  goalBinderScope,
  proofText,
  proofTheoryText,
  theoryLanguage,
} from "../src/worker/exercise-kit/proof/formulas";
import { withSystemText } from "../src/worker/exercise-kit/systems/join";
import { RecentCache } from "../src/worker/logic/recent-cache";
import {
  LANGUAGE_CACHE_LIMIT,
  languageCacheSize,
  readLanguage,
} from "../src/worker/logic/specs/read";
import { FORALLX_THEORY_SOURCE } from "./helpers/forallx-theory";

/**
 * Reading a theory as a language is the expensive part of every proof
 * exercise — several milliseconds and several hundred KB for forallx — and
 * it is cached on the text read. These pin the two things that keep that
 * cache from growing with use: what is read is the theory alone, whatever
 * goal an exercise sets, and the cache has a ceiling.
 */
describe("the language cache", () => {
  test("exercises over one theory share one language, whatever their goals", () => {
    const goals = [
      "theorem a (P Q: wff): $ P ∧ Q ⊢ Q ∧ P $;",
      "theorem b (P Q: wff): $ P ⊢ P ∨ Q $;",
      "theorem c {x: var} {a: name}: $ ∀ x F(x) ⊢ F(a) $;",
    ];
    const texts = goals.map(
      (goalDecl) =>
        proofTheoryText(
          withSystemText(
            { goalDecl, system: "forallx" },
            { forallx: FORALLX_THEORY_SOURCE },
          ) as { readonly goalDecl: string; readonly source: string },
        ).source,
    );
    const languages = texts.map((text) => theoryLanguage(text));

    expect(languages[0]).not.toBeNull();
    expect(languages[1]).toBe(languages[0]);
    expect(languages[2]).toBe(languages[0]);
  });

  test("a goal is still read from the exercise's own declaration", () => {
    // Kept apart from the theory, the goal must still put its binders in
    // scope: that is what the joined text used to provide.
    const scope = goalBinderScope(
      proofText(
        FORALLX_THEORY_SOURCE,
        "theorem c {x: var} {a: name}: $ ∀ x F(x) ⊢ F(a) $;",
      ),
      "c",
    );

    expect([...scope.keys()].sort()).toEqual(["a", "x"]);
  });

  test("holds no more than its limit", () => {
    for (let index = 0; index < LANGUAGE_CACHE_LIMIT + 8; index += 1) {
      readLanguage(`sort s${index};`);
    }

    expect(languageCacheSize()).toBe(LANGUAGE_CACHE_LIMIT);
  });

  test("keeps what was used most recently", () => {
    const kept = readLanguage(FORALLX_THEORY_SOURCE);

    for (let index = 0; index < LANGUAGE_CACHE_LIMIT - 1; index += 1) {
      readLanguage(`sort t${index};`);
      readLanguage(FORALLX_THEORY_SOURCE);
    }

    expect(readLanguage(FORALLX_THEORY_SOURCE)).toBe(kept);
  });
});

describe("a recent cache", () => {
  test("drops the least recently used entry once full, and remakes it on return", () => {
    const cache = new RecentCache<string, number>(2);
    let made = 0;
    const get = (key: string) =>
      cache.getOrCreate(key, () => {
        made += 1;
        return key.length;
      });

    get("a");
    get("bb");
    get("a"); // a is now the more recent
    get("ccc"); // so bb goes

    expect(cache.size).toBe(2);
    expect(made).toBe(3);

    get("a");
    expect(made).toBe(3);

    expect(get("bb")).toBe(2);
    expect(made).toBe(4);
  });

  test("caches a null like any other value", () => {
    const cache = new RecentCache<string, null>(2);
    let made = 0;

    cache.getOrCreate("x", () => {
      made += 1;
      return null;
    });
    cache.getOrCreate("x", () => {
      made += 1;
      return null;
    });

    expect(made).toBe(1);
  });
});
