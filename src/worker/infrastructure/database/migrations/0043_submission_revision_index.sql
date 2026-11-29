-- An index on the revision a submission was made against. SQLite looks a
-- parent's children up by their key when the parent row is deleted, and
-- without an index that look-up reads every submission; deleting an unused
-- revision (gh #22) asks this question once per delete and once more for the
-- foreign key, and the item page asks it for each of an item's revisions.
CREATE INDEX `submissions_content_revision_id_idx` ON `submissions` (`content_revision_id`);
