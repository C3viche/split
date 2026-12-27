-- What a pair is for, as a list of labels. Additive: the version before this one names the columns it writes.
ALTER TABLE shoes ADD COLUMN labels TEXT NOT NULL DEFAULT '["Training"]';
-- The usual pair for a label from a day on, the label in lower case. Training stays in shoe_defaults, which the
-- version before this one reads. Without a shoe, nothing is usual for the label from that day on.
CREATE TABLE shoe_label_defaults(
 owner TEXT NOT NULL REFERENCES users(athlete_id) ON DELETE CASCADE,
 label TEXT NOT NULL, day TEXT NOT NULL, shoe TEXT, PRIMARY KEY(owner,label,day),
 FOREIGN KEY(owner,shoe) REFERENCES shoes(owner,id) ON DELETE CASCADE
);
CREATE INDEX shoe_label_default ON shoe_label_defaults(owner,shoe);
