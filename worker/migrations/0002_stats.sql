-- Daily sums for the owner's overview, without anything about a person.
CREATE TABLE readings (
  day TEXT NOT NULL, who TEXT NOT NULL, outcome TEXT NOT NULL,
  count INTEGER NOT NULL, cost REAL NOT NULL,
  PRIMARY KEY (day, who, outcome)
);
