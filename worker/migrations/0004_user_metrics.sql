CREATE TABLE user_activity (
  actor TEXT NOT NULL,
  who TEXT NOT NULL,
  day TEXT NOT NULL,
  songs INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (actor, day)
);
CREATE INDEX user_activity_day ON user_activity(day);
