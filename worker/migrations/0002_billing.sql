ALTER TABLE users ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN subscription_id TEXT;
ALTER TABLE users ADD COLUMN subscription_status TEXT;
ALTER TABLE users ADD COLUMN subscription_period_end INTEGER;
ALTER TABLE users ADD COLUMN credits INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0);
CREATE UNIQUE INDEX users_customer ON users(stripe_customer_id);
CREATE UNIQUE INDEX users_subscription ON users(subscription_id);
CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, processed_at INTEGER NOT NULL,
  checkout_id TEXT UNIQUE
);
CREATE TABLE reservations (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX reservation_user ON reservations(user_id, expires_at);
