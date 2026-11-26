-- A grade job's score may now be null: the student has no submitted work, and
-- the delivery clears their score in the LMS instead of sending a zero (an
-- attempt reset used to leave a 0 in the LMS gradebook that read as a grade).
--
-- SQLite cannot drop a NOT NULL constraint in place, so the table is rebuilt.
-- Nothing references `lti_grade_jobs`, so dropping the old table cascades
-- nowhere; every row is copied as it stands. The columns keep the order a
-- migrated database already has, `last_failure_reason` last (0017).
CREATE TABLE `lti_grade_jobs_new` (
  `id` text PRIMARY KEY NOT NULL,
  `resource_link_id` text NOT NULL,
  `user_id` text NOT NULL,
  `score` real,
  `max_score` real NOT NULL,
  `score_timestamp` text NOT NULL,
  `status` text NOT NULL,
  `attempt_count` integer DEFAULT 0 NOT NULL,
  `next_attempt_at` text NOT NULL,
  `last_error` text,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL,
  `last_failure_reason` text,
  FOREIGN KEY (`resource_link_id`) REFERENCES `lti_resource_links`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `lti_grade_jobs_new` (
  `id`, `resource_link_id`, `user_id`, `score`, `max_score`,
  `score_timestamp`, `status`, `attempt_count`, `next_attempt_at`,
  `last_error`, `created_at`, `updated_at`, `last_failure_reason`
)
SELECT
  `id`, `resource_link_id`, `user_id`, `score`, `max_score`,
  `score_timestamp`, `status`, `attempt_count`, `next_attempt_at`,
  `last_error`, `created_at`, `updated_at`, `last_failure_reason`
FROM `lti_grade_jobs`;
--> statement-breakpoint
DROP TABLE `lti_grade_jobs`;
--> statement-breakpoint
ALTER TABLE `lti_grade_jobs_new` RENAME TO `lti_grade_jobs`;
--> statement-breakpoint
CREATE UNIQUE INDEX `lti_grade_jobs_link_user_unique` ON `lti_grade_jobs` (`resource_link_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX `lti_grade_jobs_status_next_attempt_idx` ON `lti_grade_jobs` (`status`,`next_attempt_at`);
