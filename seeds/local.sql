INSERT INTO users(athlete_id,email,role) VALUES
 ('mia','mia@example.org','admin'),('eli','eli@example.org','member'),
 ('zoe','zoe@example.org','member'),('dev','dev@example.org','member')
 ON CONFLICT(athlete_id) DO NOTHING;
INSERT INTO athlete_settings(athlete_id) SELECT athlete_id FROM users WHERE true ON CONFLICT DO NOTHING;
