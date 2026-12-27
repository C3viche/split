-- What a plan is for. Null is a plan from before this or a block added in Settings, which goes by the sport with the
-- most goals. Additive: the version before this one names the columns it writes, so it keeps running.
ALTER TABLE blocks ADD COLUMN sport TEXT CHECK(sport IN ('run','ride','swim'));
