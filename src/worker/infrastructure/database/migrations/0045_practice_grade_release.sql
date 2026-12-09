-- Practice assignments now have a grade release of their own, read from the
-- same `grades_visible_at` column as graded ones: null withholds the scores
-- and runs the exercises under exam conditions until someone releases them.
--
-- Until now practice forced the column to null and showed everything at once,
-- so every practice row that exists when this runs is stamped as released from
-- the moment it went live, which is what its students have always seen. New
-- practice assignments are written by the application, which defaults to
-- immediate release as well.
UPDATE `assignments`
SET `grades_visible_at` = COALESCE(`published_at`, `created_at`)
WHERE `assessment_mode` = 'practice' AND `grades_visible_at` IS NULL;
