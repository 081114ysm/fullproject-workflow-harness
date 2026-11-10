CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  account_id TEXT NOT NULL,
  ref TEXT NOT NULL
);

INSERT INTO orders (account_id, ref) VALUES ('demo', 'ORDER-101'), ('other', 'ORDER-102');
