INSERT INTO users(athlete_id,email,role) VALUES
 ('mia','mia@example.org','admin'),('eli','eli@example.org','member'),
 ('zoe','zoe@example.org','member'),('dev','dev@example.org','member')
 ON CONFLICT(athlete_id) DO NOTHING;
INSERT INTO athlete_settings(athlete_id) SELECT athlete_id FROM users WHERE true ON CONFLICT DO NOTHING;
INSERT OR IGNORE INTO training_groups VALUES ('club','Training club'),('other','Track');
INSERT OR IGNORE INTO members(group_id,owner,shared) VALUES ('club','mia',1),('club','eli',1),('other','eli',1),('other','zoe',1);
UPDATE users SET display_name='Mia Chen' WHERE athlete_id='mia';
