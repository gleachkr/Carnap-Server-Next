import type {
  CompiledContentArtifact,
  ExerciseManifestItem,
} from "../domain/content";
import type { AppId } from "../domain/ids";
import { sha256Hex } from "./content/hash";
import { groupBy } from "./gradebook";

/** Whose draw this is: one attempt of one student's at one assignment. */
export interface RandomDraw {
  /**
   * The exercises the attempt holds a submission to, oldest first. One of
   * them is the block's draw, so that a correction to the lesson leaves a
   * student with the exercise they have already answered.
   */
  readonly answered: readonly string[];
  readonly assignmentId: AppId;
  /** The attempt's number, counting from 1. */
  readonly ordinal: number;
  readonly userId: AppId;
}

/**
 * The exercises of a lesson's random blocks that this attempt is not given.
 *
 * Worked out afresh each time rather than stored. A block's exercises are put
 * in an order of the student's own, by hashing each with the student, and an
 * attempt takes the one at its number: so every attempt at a block that draws
 * per attempt is given a different exercise until they run out. Hashing each
 * exercise by itself is what keeps a correction's effects small: taking one
 * out of a block moves only the students who had it.
 *
 * Only what a student is shown and may submit turns on the draw. A score does
 * not: it is the best on any of the block's exercises (`countedExercises`).
 */
export async function undrawnExercises(
  manifest: readonly ExerciseManifestItem[],
  draw: RandomDraw,
): Promise<ReadonlySet<string>> {
  const undrawn = new Set<string>();
  const blocks = groupBy(
    manifest.flatMap(({ id, randomBlock }) =>
      randomBlock === undefined ? [] : [{ id, randomBlock }],
    ),
    (exercise) => exercise.randomBlock.id,
  );

  for (const exercises of blocks.values()) {
    const ids = exercises.map((exercise) => exercise.id);
    const drawn =
      draw.answered.filter((id) => ids.includes(id)).at(-1) ??
      (await drawnByOrder(exercises, draw));

    for (const id of ids) {
      if (id !== drawn) {
        undrawn.add(id);
      }
    }
  }

  return undrawn;
}

async function drawnByOrder(
  exercises: readonly Required<
    Pick<ExerciseManifestItem, "id" | "randomBlock">
  >[],
  { assignmentId, ordinal, userId }: RandomDraw,
): Promise<string | undefined> {
  const ordered = await Promise.all(
    exercises.map(async ({ id, randomBlock }) => ({
      id,
      key: await sha256Hex(
        JSON.stringify([userId, assignmentId, randomBlock.id, id]),
      ),
      per: randomBlock.per,
    })),
  );

  ordered.sort((left, right) => (left.key < right.key ? -1 : 1));

  return ordered[
    ordered[0]?.per === "student" ? 0 : (ordinal - 1) % ordered.length
  ]?.id;
}

/**
 * A lesson as a student is given it: without the exercises of `undrawn`, and
 * with nothing to say that those left were drawn from others.
 */
export function studentArtifact(
  artifact: CompiledContentArtifact,
  undrawn: ReadonlySet<string>,
): CompiledContentArtifact {
  return {
    ...artifact,
    document: {
      ...artifact.document,
      nodes: artifact.document.nodes.filter(
        (node) => node.kind !== "exercise" || !undrawn.has(node.exerciseId),
      ),
    },
    manifest: artifact.manifest
      .filter((item) => !undrawn.has(item.id))
      .map(({ randomBlock: _block, ...item }) => item),
  };
}
