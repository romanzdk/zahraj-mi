ALTER TABLE users ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN subscription_id TEXT;
ALTER TABLE users ADD COLUMN subscription_status TEXT;
ALTER TABLE users ADD COLUMN subscription_period_end INTEGER;
ALTER TABLE users ADD COLUMN subscription_ends INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX users_customer ON users(stripe_customer_id);
CREATE UNIQUE INDEX users_subscription ON users(subscription_id);
-- One row per purchase. It outlives the account, because it proves what was agreed.
CREATE TABLE orders (
  id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, email TEXT NOT NULL,
  plan TEXT NOT NULL, lang TEXT NOT NULL, buyer TEXT NOT NULL, terms TEXT NOT NULL, contract TEXT NOT NULL,
  created_at INTEGER NOT NULL, checkout_id TEXT,
  songs INTEGER NOT NULL DEFAULT 0, used INTEGER NOT NULL DEFAULT 0 CHECK (used <= songs),
  payment_intent TEXT, invoice_id TEXT, subscription_id TEXT UNIQUE,
  paid_at INTEGER, confirmed_at INTEGER, withdrawn_at INTEGER, refunded_at INTEGER
);
CREATE INDEX orders_user ON orders(user_id, paid_at);
CREATE INDEX orders_payment ON orders(payment_intent);
CREATE TABLE withdrawals (
  id TEXT PRIMARY KEY, order_id TEXT, email TEXT NOT NULL, lang TEXT NOT NULL,
  statement TEXT NOT NULL, automatic INTEGER NOT NULL, created_at INTEGER NOT NULL, mailed_at INTEGER
);
CREATE TABLE reservations (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX reservation_order ON reservations(order_id, expires_at);
