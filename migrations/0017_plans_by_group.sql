-- Plans are shared group by group. Whoever shared them keeps sharing with the groups that could see them, and a new
-- group sees none until its member says so. The switch in athlete_settings is no longer read. It stays for the
-- previously deployed Worker, which keeps running after this migration.
ALTER TABLE members ADD COLUMN share_plan INTEGER NOT NULL DEFAULT 0 CHECK(share_plan IN (0,1));
UPDATE members SET share_plan=1 WHERE shared=1 AND owner IN (SELECT athlete_id FROM athlete_settings WHERE share_plan=1);
