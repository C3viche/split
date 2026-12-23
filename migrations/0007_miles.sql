-- Miles by default. SQLite cannot change a column default, so a trigger sets it for new rows.
UPDATE users SET unit='mi';
CREATE TRIGGER default_miles AFTER INSERT ON users
BEGIN UPDATE users SET unit='mi' WHERE athlete_id=NEW.athlete_id; END;
