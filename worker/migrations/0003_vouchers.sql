CREATE TABLE user_credits (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  songs INTEGER NOT NULL CHECK (songs >= 0)
);

CREATE TABLE vouchers (
  code TEXT PRIMARY KEY NOT NULL,
  batch_id TEXT NOT NULL,
  songs INTEGER NOT NULL CHECK (songs > 0),
  note TEXT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  redeemed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  redeemed_at INTEGER
);
CREATE INDEX vouchers_batch ON vouchers(batch_id);
CREATE INDEX vouchers_created ON vouchers(created_at);
CREATE INDEX vouchers_redeemed ON vouchers(redeemed_at);

-- A claim and its credit must commit together, even if the request disconnects.
CREATE TRIGGER voucher_credit AFTER UPDATE OF redeemed_at ON vouchers
WHEN OLD.redeemed_at IS NULL AND NEW.redeemed_at IS NOT NULL
BEGIN
  INSERT INTO user_credits(user_id, songs) VALUES (NEW.redeemed_by, NEW.songs)
  ON CONFLICT(user_id) DO UPDATE SET songs = songs + excluded.songs;
END;
