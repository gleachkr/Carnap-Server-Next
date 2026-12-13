import { describe, expect, test } from "bun:test";
import {
  fillTextSlots,
  isSlot,
  type SlotSearcher,
  sideConditionOf,
  sideConditionsOf,
} from "../src/worker/exercise-kit/proof/search-slots";

describe("side-condition roles", () => {
  test("name a premise, counting from 1, and the search that fills it", () => {
    expect(sideConditionOf("side-condition.3.exact")).toEqual({
      premise: 2,
      tactic: "exact",
    });
    expect(sideConditionOf("side-condition.1.auto")).toEqual({
      premise: 0,
      tactic: "auto",
    });
  });

  test("declare nothing without a tactic there is a search for", () => {
    expect(sideConditionOf("side-condition.3")).toBeNull();
    expect(sideConditionOf("side-condition.3.guess")).toBeNull();
    expect(sideConditionOf("side-condition.0.exact")).toBeNull();
    expect(sideConditionOf("montague.closes-box")).toBeNull();
  });

  test("are read off a rule's roles in premise order", () => {
    expect(
      sideConditionsOf([
        "montague.closes-box",
        "side-condition.5.exact",
        "side-condition.2.auto",
      ]),
    ).toEqual([
      { premise: 1, tactic: "auto" },
      { premise: 4, tactic: "exact" },
    ]);
  });

  test("a placeholder is a slot, and a citation is not", () => {
    expect(isSlot("auto?")).toBe(true);
    expect(isSlot("exact?")).toBe(true);
    expect(isSlot("l3")).toBe(false);
  });
});

describe("filling a proof text's slots", () => {
  test("fills every slot it can, asking again while a round fills something", async () => {
    const asked: string[] = [];
    // l2's slot is filled only once l3's has been.
    const search: SlotSearcher = async (_mm0, proof, at, marker) => {
      const line = proof.split("\n")[at.line] ?? "";
      asked.push(`${line.slice(0, 2)} ${marker}`);
      if (line.startsWith("l3")) {
        return { exhausted: false, fill: "tf_close []" };
      }
      return proof.includes("auto?") && line.startsWith("l2")
        ? { exhausted: false, fill: null }
        : { exhausted: false, fill: "l1" };
    };
    const { empty, text } = await fillTextSlots(
      search,
      "",
      "t\n----\nl1: $ P $ by p []\nl2: $ Q $ by r [l1, exact?]\nl3: $ R $ by s [auto?]",
    );
    expect(empty).toEqual([]);
    expect(text.split("\n").slice(3)).toEqual([
      "l2: $ Q $ by r [l1, l1]",
      "l3: $ R $ by s [tf_close []]",
    ]);
    expect(asked).toEqual(["l2 exact?", "l3 auto?", "l2 exact?"]);
  });

  test("reports what it left empty, and whether the search ran out", async () => {
    const search: SlotSearcher = async (_mm0, _proof, at) => ({
      exhausted: at.line === 2,
      fill: null,
    });
    const lines = ["l1: $ P $ by s [auto?]", "l2: $ Q $ by s [l1, auto?]"];
    const { empty, text } = await fillTextSlots(
      search,
      "",
      ["t", "----", ...lines].join("\n"),
    );
    expect(text).toContain("[l1, auto?]");
    expect(empty).toEqual([
      {
        character: lines[0]?.indexOf("auto?") ?? -1,
        exhausted: true,
        line: 2,
      },
      {
        character: lines[1]?.indexOf("auto?") ?? -1,
        exhausted: false,
        line: 3,
      },
    ]);
  });

  test("takes no fill that is itself a placeholder or runs over its line", async () => {
    const fills = ["auto? (depth: 3)", "a\nb"];
    const search: SlotSearcher = async () => ({
      exhausted: false,
      fill: fills.shift() ?? null,
    });
    const { empty } = await fillTextSlots(
      search,
      "",
      "l1: $ P $ by s [auto?]",
    );
    expect(empty).toHaveLength(1);
  });
});
