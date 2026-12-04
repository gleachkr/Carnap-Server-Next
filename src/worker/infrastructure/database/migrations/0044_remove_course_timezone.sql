-- A course no longer keeps a clock of its own. Every time on the site is
-- entered and shown in the reader's browser zone; the course's zone only
-- stamped gradebook export filenames, which now take the downloader's zone.
ALTER TABLE `courses` DROP COLUMN `timezone`;
