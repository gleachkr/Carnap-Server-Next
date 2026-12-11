import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { compileCarnapMarkdown } from "../src/worker/application/content/compiler";
import { renderCompiledContent } from "../src/worker/application/content/renderer";
import {
  type RandomDraw,
  studentArtifact,
  undrawnExercises,
} from "../src/worker/application/random-blocks";
import type { CompiledContentArtifact } from "../src/worker/domain/content";
import {
  countedExercises,
  countedIds,
  manifestEntry,
} from "../src/worker/domain/random-blocks";
import type { Env } from "../src/worker/env";
import { passthroughTranslator } from "../src/worker/i18n/translator";
import { appRequest, createTestApp } from "./helpers/app";
import {
  authHeaders,
  createCourse,
  enrollStudent,
  jsonRequest,
  type LoginResult,
  login,
  withStorage,
} from "./helpers/http";
import type { TestStorage } from "./helpers/storage";

setDefaultTimeout(30_000);

function choice(id: string, attributes = ""): string {
  return `::::multiple-choice{id="${id}" exam="true"${attributes}}
Prompt of ${id}.

- [x] yes | Yes
- [ ] no | No
::::`;
}

function block(
  ids: readonly string[],
  attributes = 'id="pool" title="Problem 1" points="2"',
): string {
  return `:::::random{${attributes}}\n${ids.map((id) => choice(id)).join("\n\n")}\n:::::`;
}

async function compiled(source: string): Promise<CompiledContentArtifact> {
  const result = await compileCarnapMarkdown(source);

  if (!result.ok) {
    throw new Error(JSON.stringify(result.diagnostics));
  }

  return result.artifact;
}

async function complaints(source: string): Promise<[string, number][]> {
  const { diagnostics } = await compileCarnapMarkdown(source);

  return diagnostics.map(({ code, line }) => [code, line]);
}

describe("compiling a random block", () => {
  test("each exercise carries the block and its points", async () => {
    const artifact = await compiled(
      `${choice("before")}\n\n${block(["a", "b"])}\n\nAfter.`,
    );

    expect(
      artifact.manifest.map(({ id, nominalPoints, randomBlock, title }) => ({
        id,
        nominalPoints,
        randomBlock,
        title,
      })),
    ).toEqual([
      {
        id: "before",
        nominalPoints: 1,
        randomBlock: undefined,
        title: undefined,
      },
      ...["a", "b"].map((id) => ({
        id,
        nominalPoints: 2,
        randomBlock: {
          id: "pool",
          per: "attempt" as const,
          title: "Problem 1",
        },
        title: "Problem 1",
      })),
    ]);
    expect(artifact.document.nodes.map((node) => node.kind)).toEqual([
      "exercise",
      "exercise",
      "exercise",
      "markdown",
    ]);
  });

  test("an exercise's own title wins over the block's", async () => {
    const artifact = await compiled(
      `:::::random{id="pool" title="Problem 1"}\n${choice("a", ' title="Easy"')}\n:::::`,
    );

    expect(artifact.manifest[0]?.title).toBe("Easy");
  });

  test("a proof's starter is still read as text", async () => {
    const artifact = await compiled(`:::::random{id="pool" per="student"}
::::aufbau-proof-fitch{system="forallx-calgary" id="p"}
Prove it.

theorem p: $ P ⊢ P $
----
P :AS
<b> :R 1
::::
:::::`);

    expect(artifact.manifest[0]?.randomBlock).toEqual({
      id: "pool",
      per: "student",
    });
  });

  test("says what is wrong with a block", async () => {
    // Prose inside, beside an exercise.
    expect(
      await complaints(
        `:::::random{id="pool"}\nSome prose.\n\n${choice("a")}\n:::::`,
      ),
    ).toEqual([["random_block_content", 2]]);
    expect(
      await complaints(
        `:::::random{id="pool"}\n${choice("a", ' points="3"')}\n:::::`,
      ),
    ).toEqual([["random_block_points", 2]]);
    expect(await complaints(':::::random{id="pool"}\n:::::')).toEqual([
      ["empty_random_block", 1],
    ]);
    expect(await complaints(block(["a"], 'id="pool" per="week"'))).toEqual([
      ["invalid_per", 1],
    ]);
    expect(await complaints(block(["a"], 'id="pool" pick="2"'))).toEqual([
      ["unknown_attribute", 1],
    ]);
    expect(await complaints(block(["a"], 'points="2"'))).toEqual([
      ["missing_id", 1],
    ]);
    // A block in a block, and a misspelled exercise.
    expect(
      await complaints(
        `::::::random{id="outer"}\n${block(["a"], 'id="inner"')}\n::::::`,
      ),
    ).toContainEqual(["unsupported_directive", 2]);
  });

  test("an ID is used once, by a block or an exercise", async () => {
    expect(await complaints(block(["a", "a"]))).toEqual([
      ["duplicate_exercise_id", 9],
    ]);
    expect(await complaints(block(["pool"]))).toEqual([
      ["duplicate_exercise_id", 2],
    ]);
    expect(await complaints(`${choice("pool")}\n\n${block(["a"])}`)).toEqual([
      ["duplicate_exercise_id", 8],
    ]);
  });

  test("a fence too short to hold its exercises is caught", async () => {
    for (const fence of [":::", "::::"]) {
      expect(
        await complaints(
          `${fence}random{id="pool"}\n${choice("a")}\n\n${choice("b")}\n${fence}`,
        ),
      ).toContainEqual(["random_block_fence", 1]);
    }
  });

  test("authors and staff see every exercise, marked as one block", async () => {
    const artifact = await compiled(
      `${block(["a", "b"])}\n\n${block(["c"], 'id="other" per="student"')}\n\n${choice("d")}`,
    );
    const html = renderCompiledContent(artifact, passthroughTranslator);

    expect(html.match(/<div class="random-block">/g)).toHaveLength(2);
    expect(html.match(/<\/div>/g)?.length).toBe(
      html.match(/<div\b/g)?.length,
    );
    expect(html).toContain(
      "Each student gets one of these exercises on each attempt.",
    );
    expect(html).toContain(
      "Each student gets one of these exercises, the same on every attempt.",
    );

    // Outside the last block: its own markup comes after the block's close.
    const student = renderCompiledContent(
      studentArtifact(artifact, new Set(["a"])),
      passthroughTranslator,
    );

    expect(student).not.toContain(`class="random-block`);
    expect(student).not.toContain("Prompt of a.");
    expect(student).toContain("Prompt of b.");
  });
});

describe("counting a random block", () => {
  test("as one exercise, worth its points once", async () => {
    const { manifest } = await compiled(
      `${choice("x")}\n\n${block(["a", "b"])}`,
    );
    const counted = countedExercises(manifest.map(manifestEntry));

    expect(counted).toEqual([
      { exerciseIds: ["x"], id: "x", points: 1, title: null },
      {
        exerciseIds: ["a", "b"],
        id: "pool",
        points: 2,
        title: "Problem 1",
      },
    ]);
    expect([...countedIds(counted)]).toEqual([
      ["x", "x"],
      ["a", "pool"],
      ["b", "pool"],
    ]);
  });
});

describe("drawing from a random block", () => {
  const IDS = ["a", "b", "c", "d"];
  const DRAW: RandomDraw = {
    answered: [],
    assignmentId: "assignment",
    ordinal: 1,
    userId: "student",
  };

  async function drawn(
    ids: readonly string[],
    draw: Partial<RandomDraw> = {},
    per = "attempt",
  ): Promise<string[]> {
    const { manifest } = await compiled(
      `${choice("x")}\n\n${block(ids, `id="pool" per="${per}"`)}`,
    );
    const undrawn = await undrawnExercises(manifest, { ...DRAW, ...draw });

    expect(undrawn.has("x")).toBe(false);

    return ids.filter((id) => !undrawn.has(id));
  }

  test("each attempt is given one, different until they run out", async () => {
    const attempts = await Promise.all(
      [1, 2, 3, 4, 5].map((ordinal) => drawn(IDS, { ordinal })),
    );

    expect(attempts.every((ids) => ids.length === 1)).toBe(true);
    expect(new Set(attempts.slice(0, 4).flat()).size).toBe(4);
    expect(attempts[4]).toEqual(attempts[0] ?? []);
  });

  test("per student, every attempt is given the same one", async () => {
    const first = await drawn(IDS, { ordinal: 1 }, "student");

    expect(await drawn(IDS, { ordinal: 2 }, "student")).toEqual(first);
  });

  test("students' draws are spread over the block", async () => {
    const tally = new Map<string, number>();

    for (let student = 0; student < 200; student += 1) {
      const [id = ""] = await drawn(["a", "b"], {
        userId: `student-${student}`,
      });

      tally.set(id, (tally.get(id) ?? 0) + 1);
    }

    expect(Math.min(...tally.values())).toBeGreaterThan(70);
  });

  test("an exercise already answered is kept", async () => {
    for (const id of IDS) {
      expect(await drawn(IDS, { answered: ["x", id] })).toEqual([id]);
    }
  });

  test("taking one out moves only the students who had it", async () => {
    for (let student = 0; student < 20; student += 1) {
      const userId = `student-${student}`;
      const [before = ""] = await drawn(IDS, { userId });
      const [after] = await drawn(["a", "b", "c"], { userId });

      if (before !== "d") {
        expect(after).toBe(before);
      }
    }
  });
});

interface Assigned {
  readonly assignmentId: string;
  readonly courseId: string;
  readonly instructor: LoginResult;
  readonly student: LoginResult;
}

describe("an assignment with a random block", () => {
  async function request<T>(
    env: Env,
    path: string,
    init: RequestInit,
    status = 200,
  ): Promise<T> {
    const response = await appRequest(createTestApp(), path, init, env);
    const text = await response.text();

    expect(`${response.status} ${text.slice(0, 200)}`).toStartWith(
      String(status),
    );

    return (text.startsWith("{") ? JSON.parse(text) : text) as T;
  }

  const get = (who: LoginResult, accept = "application/json") => ({
    headers: { ...authHeaders(who), Accept: accept },
  });

  async function assign(
    env: Env,
    source: string,
    fields: Record<string, unknown> = {},
  ): Promise<Assigned> {
    const instructor = await login(env, "random-teacher@example.test");
    const student = await login(env, "random-student@example.test");
    const courseId = await createCourse(env, instructor);

    await enrollStudent(env, instructor, student, courseId);

    const { item } = await request<{ item: { id: string } }>(
      env,
      "/content",
      jsonRequest({ title: "Lesson" }, instructor),
      201,
    );
    const { revision } = await request<{ revision: { id: string } }>(
      env,
      `/content/${item.id}/revisions`,
      jsonRequest({ sourceText: source }, instructor),
      201,
    );
    const { assignment } = await request<{ assignment: { id: string } }>(
      env,
      `/courses/${courseId}/assignments`,
      jsonRequest(
        {
          contentRevisionId: revision.id,
          gradesVisibleAt: "2026-01-01T00:00:00.000Z",
          maxAttempts: 10,
          title: "Homework",
          ...fields,
        },
        instructor,
      ),
      201,
    );

    await request(
      env,
      `/courses/${courseId}/assignments/${assignment.id}/publish`,
      { headers: authHeaders(instructor), method: "POST" },
    );

    return { assignmentId: assignment.id, courseId, instructor, student };
  }

  async function begin(env: Env, on: Assigned): Promise<string> {
    const { attempt } = await request<{ attempt: { id: string } }>(
      env,
      `/courses/${on.courseId}/assignments/${on.assignmentId}/attempts`,
      { headers: authHeaders(on.student), method: "POST" },
      201,
    );

    return attempt.id;
  }

  /** Close the student's open attempt, as its running out of time would. */
  async function close(storage: TestStorage): Promise<void> {
    await storage.db
      .prepare(
        "UPDATE attempts SET status = 'expired' WHERE status = 'active'",
      )
      .run();
  }

  async function shown(env: Env, on: Assigned): Promise<string[]> {
    const { exercises } = await request<{ exercises: { id: string }[] }>(
      env,
      `/courses/${on.courseId}/assignments/${on.assignmentId}`,
      get(on.student),
    );

    return exercises.map((exercise) => exercise.id);
  }

  async function submit(
    env: Env,
    on: Assigned,
    attemptId: string,
    exerciseId: string,
    option: "no" | "yes",
    status = 201,
  ): Promise<void> {
    await request(
      env,
      `/courses/${on.courseId}/assignments/${on.assignmentId}/attempts/${attemptId}/submissions`,
      jsonRequest(
        {
          answer: {
            data: { selectedOptionIds: [option] },
            kind: "multiple-choice-answer@1",
            schemaVersion: 1,
          },
          exerciseId,
        },
        on.student,
      ),
      status,
    );
  }

  async function gradebook(env: Env, on: Assigned) {
    const { exercises, rows } = await request<{
      exercises: { id: string; points: number; title: string | null }[];
      rows: {
        exerciseScores: (number | null)[];
        score: { maxScore: number; score: number };
      }[];
    }>(
      env,
      `/courses/${on.courseId}/instructor/assignments/${on.assignmentId}/gradebook`,
      get(on.instructor),
    );

    return {
      exercises: exercises.map(({ id, points, title }) => [
        id,
        points,
        title,
      ]),
      rows: rows.map(({ exerciseScores, score }) => [
        ...exerciseScores,
        score.score,
        score.maxScore,
      ]),
    };
  }

  test("gives a student one exercise an attempt, and takes the best", async () => {
    await withStorage(async (storage, env) => {
      const on = await assign(env, `${choice("x")}\n\n${block(["a", "b"])}`);
      const first = await begin(env, on);
      const [x, drawn = ""] = await shown(env, on);
      const other = drawn === "a" ? "b" : "a";

      expect(x).toBe("x");
      expect(await shown(env, on)).toEqual(["x", drawn]);

      // Neither the page nor its document has anything of the other.
      for (const path of ["", "/content"]) {
        const html = await request<string>(
          env,
          `/courses/${on.courseId}/assignments/${on.assignmentId}${path}`,
          get(on.student, "text/html"),
        );

        expect(html).not.toContain(`Prompt of ${other}.`);
        expect(html).not.toContain(`class="random-block`);
      }

      // Nor is an answer to it taken, whoever told the student its name.
      await submit(env, on, first, other, "yes", 400);
      await submit(env, on, first, drawn, "no");

      expect(await gradebook(env, on)).toEqual({
        exercises: [
          ["x", 1, null],
          ["pool", 2, "Problem 1"],
        ],
        rows: [[null, 0, 0, 3]],
      });

      await close(storage);

      const second = await begin(env, on);

      expect(await shown(env, on)).toEqual(["x", other]);
      await submit(env, on, second, other, "yes");
      expect((await gradebook(env, on)).rows).toEqual([[null, 2, 2, 3]]);

      // A worse answer to another of the block's exercises takes nothing away.
      await close(storage);
      const third = await begin(env, on);

      expect(await shown(env, on)).toEqual(["x", drawn]);
      await submit(env, on, third, drawn, "no");
      expect((await gradebook(env, on)).rows).toEqual([[null, 2, 2, 3]]);

      const csv = await request<string>(
        env,
        `/courses/${on.courseId}/instructor/assignments/${on.assignmentId}/grades.csv`,
        get(on.instructor, "text/csv"),
      );

      expect(csv.split("\n")[0]).toContain("Problem 1");
      expect(csv.split("\n")[0]).not.toMatch(/\b[ab]\b/);
    });
  });

  test("counts the block once for the student, and excuses it whole", async () => {
    await withStorage(async (_storage, env) => {
      const on = await assign(env, `${choice("x")}\n\n${block(["a", "b"])}`);
      const attempt = await begin(env, on);
      const [, drawn = ""] = await shown(env, on);

      await submit(env, on, attempt, drawn, "yes");

      const page = await request<string>(
        env,
        `/courses/${on.courseId}/assignments/${on.assignmentId}`,
        get(on.student, "text/html"),
      );

      expect(page).toContain("1 of 2 answered");

      const instructorPage = await request<string>(
        env,
        `/courses/${on.courseId}/instructor/assignments/${on.assignmentId}`,
        get(on.instructor, "text/html"),
      );

      expect(instructorPage).toContain(
        '<option value="pool">Problem 1</option>',
      );
      expect(instructorPage).not.toContain('<option value="a">');

      await request(
        env,
        `/courses/${on.courseId}/instructor/assignments/${on.assignmentId}/excuses`,
        jsonRequest({ exerciseId: "pool" }, on.instructor, {
          Accept: "application/json",
        }),
        201,
      );
      expect(await gradebook(env, on)).toEqual({
        exercises: [["x", 1, null]],
        rows: [[null, 0, 1]],
      });
    });
  });

  test("a practice attempt draws, and a reading shows everything", async () => {
    await withStorage(async (_storage, env) => {
      const practice = await assign(env, block(["a", "b"]), {
        assessmentMode: "practice",
      });
      // The page that opens the attempt shows what the attempt will take.
      const html = await request<string>(
        env,
        `/courses/${practice.courseId}/assignments/${practice.assignmentId}/content`,
        get(practice.student, "text/html"),
      );
      const [drawn = ""] = await shown(env, practice);

      expect(await shown(env, practice)).toHaveLength(1);
      expect(html).toContain(`Prompt of ${drawn}.`);

      const reading = await assign(env, block(["a", "b"]), {
        assessmentMode: "none",
      });

      expect(await shown(env, reading)).toEqual(["a", "b"]);
    });
  });

  test("staff see every exercise, and review them apart under one name", async () => {
    await withStorage(async (storage, env) => {
      const on = await assign(env, block(["a", "b"]));
      const content = await request<string>(
        env,
        `/courses/${on.courseId}/instructor/assignments/${on.assignmentId}/content`,
        get(on.instructor, "text/html"),
      );

      expect(content).toContain("Prompt of a.");
      expect(content).toContain("Prompt of b.");
      expect(content).toContain("Each student gets one of these exercises");

      for (let ordinal = 0; ordinal < 2; ordinal += 1) {
        const attempt = await begin(env, on);
        const [drawn = ""] = await shown(env, on);

        await submit(env, on, attempt, drawn, "no");
        await close(storage);
      }

      const queue = await request<string>(
        env,
        `/courses/${on.courseId}/instructor/assignments/${on.assignmentId}/submissions?review=all&exercise=pool`,
        get(on.instructor, "text/html"),
      );

      expect(queue).toContain("Problem 1: a");
      expect(queue).toContain("Problem 1: b");
      // One choice to narrow by, and one group of tries between the two.
      expect(queue).toContain(
        '<option selected="" value="pool">Problem 1</option>',
      );
      expect(new Set(queue.match(/data-try-group="[^"]*"/g))).toHaveProperty(
        "size",
        1,
      );
    });
  });
});
