-- 0001_init — backend contract (.shipsite/plan/backend-contract.md)
CREATE TABLE users(id TEXT PRIMARY KEY,google_sub TEXT UNIQUE NOT NULL,email TEXT NOT NULL,name TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires_at TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE plans(id TEXT PRIMARY KEY,billing_period TEXT NOT NULL,price_cents INTEGER NOT NULL,ai_limit INTEGER NOT NULL,max_input_words INTEGER NOT NULL,priority INTEGER NOT NULL DEFAULT 0,intro_price_cents INTEGER,intro_ends_at TEXT,currency TEXT NOT NULL DEFAULT 'USD');
CREATE TABLE orders(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),plan_id TEXT NOT NULL REFERENCES plans(id),provider_customer_id TEXT,provider_subscription_id TEXT UNIQUE,checkout_session_id TEXT UNIQUE,status TEXT NOT NULL,amount_cents INTEGER,currency TEXT,current_period_start TEXT,current_period_end TEXT,cancel_at_period_end INTEGER DEFAULT 0,buyer_cookie_hash TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX orders_user ON orders(user_id);
CREATE TABLE payment_events(provider_event_id TEXT PRIMARY KEY,processed_at TEXT NOT NULL);
CREATE TABLE usage_counters(id TEXT PRIMARY KEY,visitor_id TEXT NOT NULL,account_id TEXT NOT NULL DEFAULT '',route TEXT NOT NULL,period_start TEXT NOT NULL,period_end TEXT NOT NULL,success_count INTEGER NOT NULL DEFAULT 0,UNIQUE(visitor_id,account_id,route,period_start));
CREATE INDEX usage_account_period ON usage_counters(account_id,period_start);
CREATE TABLE ai_jobs(id TEXT PRIMARY KEY,account_id TEXT NOT NULL REFERENCES users(id),status TEXT NOT NULL,idempotency_key TEXT,source_text TEXT,result_json TEXT,error_code TEXT,question_count INTEGER NOT NULL,word_count INTEGER NOT NULL,consent_at TEXT NOT NULL,priority INTEGER NOT NULL DEFAULT 0,quota_counted INTEGER NOT NULL DEFAULT 0,lease_until TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,expires_at TEXT NOT NULL,purge_at TEXT NOT NULL,UNIQUE(account_id,idempotency_key));
CREATE INDEX ai_queue ON ai_jobs(status,priority DESC,created_at);
CREATE INDEX ai_owner ON ai_jobs(account_id,created_at);
CREATE INDEX ai_purge ON ai_jobs(expires_at,purge_at);
CREATE TABLE shipsite_contact_messages(id TEXT PRIMARY KEY,name TEXT NOT NULL,email TEXT NOT NULL,message TEXT NOT NULL,idempotency_key_hash TEXT UNIQUE,created_at TEXT NOT NULL,read_at TEXT);
CREATE INDEX contact_created ON shipsite_contact_messages(created_at);
CREATE TABLE rate_limits(key_hash TEXT NOT NULL,window_start INTEGER NOT NULL,count INTEGER NOT NULL,expires_at INTEGER NOT NULL,PRIMARY KEY(key_hash,window_start));
CREATE INDEX rate_expiry ON rate_limits(expires_at);
INSERT INTO plans(id,billing_period,price_cents,ai_limit,max_input_words,priority,intro_price_cents,intro_ends_at) VALUES
('free','none',0,0,0,0,NULL,NULL),
('pro','month',900,100,6000,0,300,NULL),
('pro-annual','year',9000,100,6000,0,NULL,NULL),
('studio','month',2900,400,20000,1,NULL,NULL),
('studio-annual','year',29000,400,20000,1,NULL,NULL);
