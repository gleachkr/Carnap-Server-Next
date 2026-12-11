import type { ExerciseManifestItem } from "./exercises";

/**
 * When a random block draws again: a new exercise on every attempt, or the
 * same one for a student however many attempts they make.
 */
export type RandomBlockDraw = "attempt" | "student";

/**
 * The `:::::random` block an exercise was written in. Each student is given
 * one of the block's exercises, and the block counts as one exercise: one set
 * of points, one gradebook column.
 *
 * Every exercise of the block carries its own copy, so the manifest stays the
 * flat list everything reads, and a score needs nothing but the manifest to
 * know which exercises count as one.
 */
export interface RandomBlock {
  readonly id: string;
  readonly per: RandomBlockDraw;
  /** The author's title for the block; absent when there is none. */
  readonly title?: string;
}

/** What {@link countedExercises} needs of a manifest item. */
export interface ManifestEntry {
  readonly block: Pick<RandomBlock, "id" | "title"> | null;
  readonly id: string;
  readonly nominalPoints: number;
  readonly title: string | null;
}

/**
 * One exercise as a score counts it: an exercise on its own, or a random
 * block, whose score is the best a student made on any of its exercises.
 */
export interface CountedExercise {
  /** The exercises whose work counts as this one's; just itself, usually. */
  readonly exerciseIds: readonly string[];
  readonly id: string;
  readonly points: number;
  readonly title: string | null;
}

export function manifestEntry(item: ExerciseManifestItem): ManifestEntry {
  const block = item.randomBlock;

  return {
    block:
      block === undefined
        ? null
        : {
            id: block.id,
            ...(block.title === undefined ? {} : { title: block.title }),
          },
    id: item.id,
    nominalPoints: item.nominalPoints,
    title: item.title ?? null,
  };
}

/** A manifest's exercises as a score counts them, in document order. */
export function countedExercises(
  entries: readonly ManifestEntry[],
): CountedExercise[] {
  const counted = new Map<string, CountedExercise>();

  for (const { block, id, nominalPoints, title } of entries) {
    const key = block?.id ?? id;
    const found = counted.get(key);

    counted.set(
      key,
      found === undefined
        ? {
            exerciseIds: [id],
            id: key,
            // A block's exercises all carry the block's points.
            points: nominalPoints,
            title: block === null ? title : (block.title ?? null),
          }
        : { ...found, exerciseIds: [...found.exerciseIds, id] },
    );
  }

  return [...counted.values()];
}

/** By exercise id: the {@link CountedExercise} its work counts as. */
export function countedIds(
  exercises: readonly CountedExercise[],
): ReadonlyMap<string, string> {
  return new Map(
    exercises.flatMap(({ exerciseIds, id }) =>
      exerciseIds.map((exerciseId) => [exerciseId, id] as const),
    ),
  );
}
