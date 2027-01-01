import Database from "better-sqlite3";

export type Db = Database.Database;

/**
 * Schema changes, oldest first. Each entry runs once, in a transaction, and the
 * database remembers how many have been applied (`PRAGMA user_version`). To
 * change the schema, append a new entry. Never edit one that has shipped.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE customer_links (
    id              TEXT PRIMARY KEY,
    token           TEXT NOT NULL UNIQUE,
    customer_name   TEXT NOT NULL DEFAULT '',
    customer_phone  TEXT NOT NULL DEFAULT '',
    customer_email  TEXT NOT NULL DEFAULT '',
    note            TEXT NOT NULL DEFAULT '',
    expires_at      INTEGER NOT NULL,
    revoked_at      INTEGER,
    job_id          TEXT REFERENCES jobs(id) ON DELETE SET NULL,
    used_at         INTEGER,
    open_count      INTEGER NOT NULL DEFAULT 0,
    first_opened_at INTEGER,
    last_opened_at  INTEGER,
    is_demo         INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL
  );

  CREATE TABLE jobs (
    id                TEXT PRIMARY KEY,
    ref               TEXT NOT NULL UNIQUE,
    title             TEXT NOT NULL,
    description       TEXT NOT NULL DEFAULT '',
    category          TEXT NOT NULL,
    timeframe         TEXT NOT NULL DEFAULT 'flexible',
    budget_min        INTEGER,
    budget_max        INTEGER,
    property_type     TEXT,
    customer_type     TEXT,
    access_notes      TEXT NOT NULL DEFAULT '',
    admin_notes       TEXT NOT NULL DEFAULT '',
    customer_name     TEXT NOT NULL DEFAULT '',
    customer_phone    TEXT NOT NULL DEFAULT '',
    customer_email    TEXT NOT NULL DEFAULT '',
    preferred_contact TEXT,
    address_line      TEXT NOT NULL DEFAULT '',
    postcode          TEXT NOT NULL DEFAULT '',
    outcode           TEXT NOT NULL DEFAULT '',
    town              TEXT NOT NULL DEFAULT '',
    area_label        TEXT NOT NULL DEFAULT '',
    lat               REAL NOT NULL,
    lng               REAL NOT NULL,
    approx_lat        REAL NOT NULL,
    approx_lng        REAL NOT NULL,
    status            TEXT NOT NULL DEFAULT 'open',
    source            TEXT NOT NULL DEFAULT 'admin',
    link_id           TEXT REFERENCES customer_links(id) ON DELETE SET NULL,
    awarded_quote_id  TEXT,
    is_demo           INTEGER NOT NULL DEFAULT 0,
    created_at        INTEGER NOT NULL,
    updated_at        INTEGER NOT NULL
  );
  CREATE INDEX jobs_status ON jobs(status, created_at);

  CREATE TABLE media (
    id            TEXT PRIMARY KEY,
    job_id        TEXT REFERENCES jobs(id) ON DELETE CASCADE,
    -- Uploads made before a job exists belong to whoever is filling in the form:
    -- a customer link, or an admin draft identified by a key the browser made up.
    link_id       TEXT REFERENCES customer_links(id) ON DELETE SET NULL,
    draft_key     TEXT,
    kind          TEXT NOT NULL,
    mime          TEXT NOT NULL,
    file_key      TEXT NOT NULL,
    thumb_key     TEXT,
    thumb_mime    TEXT,
    bytes         INTEGER NOT NULL,
    width         INTEGER,
    height        INTEGER,
    duration      REAL,
    original_name TEXT NOT NULL DEFAULT '',
    sort          INTEGER NOT NULL DEFAULT 0,
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX media_job ON media(job_id, sort);
  CREATE INDEX media_link ON media(link_id);

  CREATE TABLE tradesmen (
    id              TEXT PRIMARY KEY,
    url_key         TEXT NOT NULL UNIQUE,
    name            TEXT NOT NULL,
    business_name   TEXT NOT NULL DEFAULT '',
    phone           TEXT NOT NULL DEFAULT '',
    email           TEXT NOT NULL DEFAULT '',
    trades          TEXT NOT NULL DEFAULT '[]',
    base_postcode   TEXT NOT NULL DEFAULT '',
    base_lat        REAL,
    base_lng        REAL,
    base_label      TEXT NOT NULL DEFAULT '',
    notes           TEXT NOT NULL DEFAULT '',
    pin_enc         TEXT NOT NULL,
    pin_version     INTEGER NOT NULL DEFAULT 1,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until    INTEGER,
    active          INTEGER NOT NULL DEFAULT 1,
    last_seen_at    INTEGER,
    is_demo         INTEGER NOT NULL DEFAULT 0,
    created_at      INTEGER NOT NULL,
    updated_at      INTEGER NOT NULL
  );

  CREATE TABLE quotes (
    id                 TEXT PRIMARY KEY,
    job_id             TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    tradesman_id       TEXT NOT NULL REFERENCES tradesmen(id) ON DELETE CASCADE,
    amount_pence       INTEGER NOT NULL,
    vat_mode           TEXT NOT NULL DEFAULT 'none',
    includes_materials INTEGER NOT NULL DEFAULT 1,
    start_date         TEXT,
    duration_text      TEXT NOT NULL DEFAULT '',
    note               TEXT NOT NULL DEFAULT '',
    status             TEXT NOT NULL DEFAULT 'submitted',
    submitted_by       TEXT NOT NULL DEFAULT 'tradesman',
    revision           INTEGER NOT NULL DEFAULT 1,
    created_at         INTEGER NOT NULL,
    updated_at         INTEGER NOT NULL,
    UNIQUE (job_id, tradesman_id)
  );
  CREATE INDEX quotes_tradesman ON quotes(tradesman_id);

  CREATE TABLE events (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    type         TEXT NOT NULL,
    actor        TEXT NOT NULL,
    job_id       TEXT,
    tradesman_id TEXT,
    link_id      TEXT,
    summary      TEXT NOT NULL,
    created_at   INTEGER NOT NULL
  );
  CREATE INDEX events_created ON events(created_at);

  CREATE TABLE geo_cache (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  `,

  // 2: optional accounts, the stages after a job is awarded, and paying tradesmen.
  `
  CREATE TABLE accounts (
    id               TEXT PRIMARY KEY,
    -- 'tradesman' (tied to one tradesman) or 'customer'.
    kind             TEXT NOT NULL,
    -- What they sign in with. Always stored lowercase.
    email            TEXT NOT NULL UNIQUE,
    password_hash    TEXT NOT NULL,
    name             TEXT NOT NULL DEFAULT '',
    phone            TEXT NOT NULL DEFAULT '',
    tradesman_id     TEXT UNIQUE REFERENCES tradesmen(id) ON DELETE CASCADE,
    -- Carried in the session cookie. Raising it signs every device out.
    session_version  INTEGER NOT NULL DEFAULT 1,
    failed_attempts  INTEGER NOT NULL DEFAULT 0,
    locked_until     INTEGER,
    -- A hash of the one unused password-reset link, if the admin has issued one.
    reset_hash       TEXT,
    reset_expires_at INTEGER,
    active           INTEGER NOT NULL DEFAULT 1,
    last_login_at    INTEGER,
    is_demo          INTEGER NOT NULL DEFAULT 0,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL
  );

  -- What a tradesman is owed, or has been paid, for a job they finished.
  CREATE TABLE invoices (
    id           TEXT PRIMARY KEY,
    number       TEXT NOT NULL UNIQUE,
    job_id       TEXT REFERENCES jobs(id) ON DELETE SET NULL,
    tradesman_id TEXT NOT NULL REFERENCES tradesmen(id) ON DELETE CASCADE,
    -- Copied from the job so the record still reads properly if the job is deleted.
    job_ref      TEXT NOT NULL DEFAULT '',
    job_title    TEXT NOT NULL DEFAULT '',
    job_area     TEXT NOT NULL DEFAULT '',
    -- The agreed price as the tradesman gave it; vat_mode says how VAT sits around it.
    amount_pence INTEGER NOT NULL,
    vat_mode     TEXT NOT NULL DEFAULT 'none',
    -- The tradesman's own invoice number, if they use one.
    supplier_ref TEXT NOT NULL DEFAULT '',
    note         TEXT NOT NULL DEFAULT '',
    status       TEXT NOT NULL DEFAULT 'due',
    paid_at      INTEGER,
    paid_ref     TEXT NOT NULL DEFAULT '',
    is_demo      INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL
  );
  CREATE INDEX invoices_tradesman ON invoices(tradesman_id, created_at);
  CREATE INDEX invoices_job ON invoices(job_id);

  -- What we charge the customer. Only the admin ever sees it.
  ALTER TABLE jobs ADD COLUMN customer_price_pence INTEGER;
  ALTER TABLE jobs ADD COLUMN customer_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL;
  ALTER TABLE jobs ADD COLUMN status_changed_at INTEGER;
  -- The status a job had when it was archived, so restoring puts it back there.
  ALTER TABLE jobs ADD COLUMN archived_from TEXT;
  UPDATE jobs SET status_changed_at = updated_at;
  CREATE INDEX jobs_customer_account ON jobs(customer_account_id);

  ALTER TABLE tradesmen ADD COLUMN address TEXT NOT NULL DEFAULT '';
  ALTER TABLE tradesmen ADD COLUMN vat_number TEXT NOT NULL DEFAULT '';
  ALTER TABLE tradesmen ADD COLUMN utr TEXT NOT NULL DEFAULT '';
  -- Bank details, encrypted. See setBank() in tradesmen.ts.
  ALTER TABLE tradesmen ADD COLUMN bank_enc TEXT;
  ALTER TABLE tradesmen ADD COLUMN bank_updated_at INTEGER;
  ALTER TABLE tradesmen ADD COLUMN bank_updated_by TEXT;
  -- When the admin last confirmed the details with the tradesman. Cleared when they change.
  ALTER TABLE tradesmen ADD COLUMN bank_checked_at INTEGER;

  -- Photos a signed-in customer has uploaded for a job they haven't sent yet.
  ALTER TABLE media ADD COLUMN account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL;
  CREATE INDEX media_account ON media(account_id);
  `,

  // 3: customers see prices, with a margin on top, and can accept one themselves.
  `
  -- What the customer is shown for this price, when the admin has set a figure.
  -- NULL means it is worked out: what the tradesman is paid plus the usual margin.
  -- Once the price is accepted this holds what was agreed, and stops changing.
  ALTER TABLE quotes ADD COLUMN customer_price_pence INTEGER;

  -- Whether the customer is shown the prices on this job and may accept one.
  ALTER TABLE jobs ADD COLUMN show_prices INTEGER NOT NULL DEFAULT 1;
  -- Who said yes to the accepted price, 'customer' or 'admin', and when.
  ALTER TABLE jobs ADD COLUMN accepted_by TEXT;
  ALTER TABLE jobs ADD COLUMN accepted_at INTEGER;

  -- Jobs awarded before this: what was being charged is the nearest thing to what was agreed.
  UPDATE quotes SET customer_price_pence = (SELECT j.customer_price_pence FROM jobs j WHERE j.awarded_quote_id = quotes.id)
   WHERE id IN (SELECT awarded_quote_id FROM jobs WHERE awarded_quote_id IS NOT NULL);
  UPDATE jobs SET accepted_by = 'admin' WHERE awarded_quote_id IS NOT NULL;

  -- When a file had the notes a phone writes into it (where it was taken, on what) blanked.
  -- NULL means it hasn't been looked at yet. See scrub.ts.
  ALTER TABLE media ADD COLUMN scrubbed_at INTEGER;
  `,

  // 4: videos are gone over again. The first pass emptied the boxes that hold a phone's notes, which
  // is all a player reads, but a real iPhone file turned out to carry its position a second time,
  // loose in the picture data. The cleaner now looks there too; this sends every video back through it.
  `
  UPDATE media SET scrubbed_at = NULL WHERE kind = 'video';
  `,

  // 5: accounts are proved by a code sent to the email and one sent to the phone, and tradesmen
  // get a profile a customer can judge them by: a photo, their reviews, their company, an ID tick.
  `
  -- Somebody part-way through making an account. It becomes an account once both codes are in.
  CREATE TABLE signups (
    -- Held by the browser that started it; long and random, so it can't be guessed.
    id                TEXT PRIMARY KEY,
    kind              TEXT NOT NULL,
    tradesman_id      TEXT REFERENCES tradesmen(id) ON DELETE CASCADE,
    link_id           TEXT REFERENCES customer_links(id) ON DELETE CASCADE,
    job_id            TEXT,
    email             TEXT NOT NULL,
    phone             TEXT NOT NULL,
    name              TEXT NOT NULL DEFAULT '',
    business_name     TEXT NOT NULL DEFAULT '',
    password_hash     TEXT NOT NULL,
    -- Only a keyed hash of each code is kept, unless the admin has to pass it on by hand, in which
    -- case it is kept encrypted as well so they can read it.
    email_code_hash   TEXT NOT NULL,
    sms_code_hash     TEXT NOT NULL,
    email_code_enc    TEXT,
    sms_code_enc      TEXT,
    -- 'sent' (a service delivered it) or 'manual' (the admin passes it on).
    email_delivery    TEXT NOT NULL,
    sms_delivery      TEXT NOT NULL,
    email_verified_at INTEGER,
    sms_verified_at   INTEGER,
    email_tries       INTEGER NOT NULL DEFAULT 0,
    sms_tries         INTEGER NOT NULL DEFAULT 0,
    email_sends       INTEGER NOT NULL DEFAULT 1,
    sms_sends         INTEGER NOT NULL DEFAULT 1,
    email_sent_at     INTEGER NOT NULL,
    sms_sent_at       INTEGER NOT NULL,
    is_demo           INTEGER NOT NULL DEFAULT 0,
    expires_at        INTEGER NOT NULL,
    created_at        INTEGER NOT NULL
  );
  CREATE INDEX signups_expires ON signups(expires_at);

  ALTER TABLE accounts ADD COLUMN email_verified_at INTEGER;
  ALTER TABLE accounts ADD COLUMN phone_verified_at INTEGER;

  -- What a tradesman points to as proof of who they are: their Google listing, their Facebook
  -- page, their company at Companies House. One of each at most.
  CREATE TABLE trade_links (
    tradesman_id TEXT NOT NULL REFERENCES tradesmen(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL,
    -- The service's own id for it: a place id, a page id or address, a company number.
    external_id  TEXT NOT NULL DEFAULT '',
    name         TEXT NOT NULL DEFAULT '',
    detail       TEXT NOT NULL DEFAULT '',
    url          TEXT NOT NULL DEFAULT '',
    -- For a company, what Companies House says of it: 'active', 'dissolved' and so on.
    status       TEXT NOT NULL DEFAULT '',
    -- Stars out of five, and how many reviews they are an average of.
    rating       REAL,
    review_count INTEGER,
    -- YYYY-MM-DD, for a company: the day it was incorporated.
    founded_on   TEXT,
    -- 'lookup' when the figures came from the service itself, 'typed' when a person entered them.
    source       TEXT NOT NULL,
    added_by     TEXT NOT NULL,
    -- When the admin confirmed it really is theirs. Customers are only shown checked ones.
    checked_at   INTEGER,
    fetched_at   INTEGER,
    created_at   INTEGER NOT NULL,
    updated_at   INTEGER NOT NULL,
    PRIMARY KEY (tradesman_id, kind)
  );

  ALTER TABLE tradesmen ADD COLUMN photo_key TEXT;
  ALTER TABLE tradesmen ADD COLUMN photo_updated_at INTEGER;
  -- When the admin looked at the photo and passed it. A picture can carry a name or a phone number
  -- as easily as words can, so customers are only shown one that has been looked at.
  ALTER TABLE tradesmen ADD COLUMN photo_checked_at INTEGER;
  -- Set when somebody has checked their passport or driving licence: the admin, or a checking service.
  ALTER TABLE tradesmen ADD COLUMN id_verified_at INTEGER;
  ALTER TABLE tradesmen ADD COLUMN id_verified_by TEXT;
  `,

  // 6: a tradesman can send a photo of their ID and a selfie for the admin to check, and the admin
  // can find tradesmen by town, which means remembering which town each one is in.
  `
  -- The two pictures somebody has sent to have their ID checked, until the admin has looked.
  -- A row goes when they are verified. The pictures go the moment a decision is made either way.
  CREATE TABLE id_checks (
    tradesman_id   TEXT PRIMARY KEY REFERENCES tradesmen(id) ON DELETE CASCADE,
    -- Each is the name of an encrypted file in the id-checks folder. The name says nothing of whose it is.
    document_key   TEXT,
    document_mime  TEXT,
    document_at    INTEGER,
    face_key       TEXT,
    face_mime      TEXT,
    face_at        INTEGER,
    -- When the second of the two arrived: the moment it became something for the admin to do.
    ready_at       INTEGER,
    -- Set when the admin sent it back, with the reason they gave, until something is sent again.
    refused_at     INTEGER,
    refused_reason TEXT NOT NULL DEFAULT '',
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );

  -- Where a listing is, when the service says: that is where its tradesman goes on the admin's map.
  ALTER TABLE trade_links ADD COLUMN lat REAL;
  ALTER TABLE trade_links ADD COLUMN lng REAL;
  ALTER TABLE trade_links ADD COLUMN town TEXT NOT NULL DEFAULT '';

  -- The town a tradesman's postcode is in. Until now only "Ward, Town" was kept, as one label.
  ALTER TABLE tradesmen ADD COLUMN base_town TEXT NOT NULL DEFAULT '';
  UPDATE tradesmen SET base_town = CASE WHEN instr(base_label, ', ') > 0 THEN substr(base_label, instr(base_label, ', ') + 2) ELSE base_label END;
  `,

  // 7: the admin can say no to a link or a photo, not only yes, and the tradesman is told why.
  `
  ALTER TABLE trade_links ADD COLUMN refused_reason TEXT NOT NULL DEFAULT '';
  ALTER TABLE tradesmen ADD COLUMN photo_refused_reason TEXT NOT NULL DEFAULT '';
  `,

  // 8: both sides tick what they agree to, the customer pays the business (by card, or as the admin
  // records it), the tradesman sends before and after photos, and public liability cover can be checked.
  `
  -- What somebody agreed to, and when. Only ever written when they ticked the boxes themselves:
  -- the admin can accept a price or book a job in for somebody, but can't agree for them.
  CREATE TABLE agreements (
    id            TEXT PRIMARY KEY,
    job_id        TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    -- Whose promise it is: 'customer' or 'tradesman'.
    party         TEXT NOT NULL,
    -- 'post' (sending the job), 'accept' (agreeing a price) or 'book' (taking the job on).
    stage         TEXT NOT NULL,
    tradesman_id  TEXT REFERENCES tradesmen(id) ON DELETE SET NULL,
    -- The price it was about, and its figure: the customer's for 'accept', the tradesman's for 'book'.
    quote_id      TEXT,
    amount_pence  INTEGER,
    terms_version TEXT NOT NULL,
    -- Every sentence as it was shown, which were ticked, and the figures the wording quoted. JSON.
    wording       TEXT NOT NULL,
    -- How they were let in: 'link', 'account' or 'pin'.
    via           TEXT NOT NULL,
    address       TEXT NOT NULL DEFAULT '',
    agent         TEXT NOT NULL DEFAULT '',
    created_at    INTEGER NOT NULL
  );
  CREATE INDEX agreements_job ON agreements(job_id, created_at);

  -- 'household' or 'business': how the customer said they are paying. It decides what paying late costs.
  ALTER TABLE jobs ADD COLUMN paying_as TEXT;
  -- Whether a private customer asked for the work to start inside their 14 days to cancel. NULL until they are asked.
  ALTER TABLE jobs ADD COLUMN early_start INTEGER;
  -- Set on jobs whose price was accepted before there was anything to tick, so nobody is chased for it.
  ALTER TABLE jobs ADD COLUMN legacy_terms INTEGER NOT NULL DEFAULT 0;
  UPDATE jobs SET legacy_terms = 1 WHERE awarded_quote_id IS NOT NULL;
  -- When the customer was asked to pay, and the day it is due. NULL while nothing is being asked for.
  ALTER TABLE jobs ADD COLUMN payment_asked_at INTEGER;
  ALTER TABLE jobs ADD COLUMN payment_due_on TEXT;
  -- A charge for paying late that the admin has added, and why.
  ALTER TABLE jobs ADD COLUMN late_fee_pence INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE jobs ADD COLUMN late_fee_note TEXT NOT NULL DEFAULT '';

  -- Money a customer has paid the business for a job, or is part-way through paying by card.
  CREATE TABLE customer_payments (
    -- Long and random: it is in the address a card payment comes back to.
    id                 TEXT PRIMARY KEY,
    job_id             TEXT REFERENCES jobs(id) ON DELETE SET NULL,
    -- Copied from the job, so the record still reads properly if the job is deleted.
    job_ref            TEXT NOT NULL DEFAULT '',
    -- 'card' (through the payment service) or 'manual' (the admin wrote down a transfer or cash).
    method             TEXT NOT NULL,
    -- 'open' (a card payment begun and not finished), 'paid', 'expired' or 'cancelled'.
    status             TEXT NOT NULL,
    amount_pence       INTEGER NOT NULL,
    -- The payment service's own id for the checkout, where to send the customer, and when it runs out.
    session_id         TEXT,
    session_url        TEXT,
    session_expires_at INTEGER,
    -- The payment service's id for the payment, or the reference the admin typed.
    payment_ref        TEXT NOT NULL DEFAULT '',
    paid_at            INTEGER,
    -- When the payment service was last asked what became of it.
    checked_at         INTEGER,
    is_demo            INTEGER NOT NULL DEFAULT 0,
    created_at         INTEGER NOT NULL,
    updated_at         INTEGER NOT NULL
  );
  CREATE INDEX customer_payments_job ON customer_payments(job_id, created_at);
  CREATE UNIQUE INDEX customer_payments_session ON customer_payments(session_id) WHERE session_id IS NOT NULL;
  -- One card payment in flight per job at most, so two taps can't set up two.
  CREATE UNIQUE INDEX customer_payments_one_open ON customer_payments(job_id) WHERE status = 'open';

  -- Photos of the work, taken by whoever did it: before they started and after they finished.
  -- Kept apart from the job's own photos, which every tradesman who can see the job is sent.
  CREATE TABLE work_photos (
    id           TEXT PRIMARY KEY,
    job_id       TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    tradesman_id TEXT REFERENCES tradesmen(id) ON DELETE SET NULL,
    -- 'before' or 'after'.
    phase        TEXT NOT NULL,
    mime         TEXT NOT NULL,
    file_key     TEXT NOT NULL,
    bytes        INTEGER NOT NULL,
    added_by     TEXT NOT NULL,
    created_at   INTEGER NOT NULL
  );
  CREATE INDEX work_photos_job ON work_photos(job_id, phase, created_at);

  -- Public liability insurance: who it is with, how much it covers, the day it runs out, and a
  -- photo of the certificate for the admin to check. Customers are shown it only once checked,
  -- and only until it runs out.
  ALTER TABLE tradesmen ADD COLUMN pl_insurer TEXT NOT NULL DEFAULT '';
  ALTER TABLE tradesmen ADD COLUMN pl_cover_pounds INTEGER;
  ALTER TABLE tradesmen ADD COLUMN pl_expires_on TEXT;
  ALTER TABLE tradesmen ADD COLUMN pl_doc_key TEXT;
  ALTER TABLE tradesmen ADD COLUMN pl_updated_at INTEGER;
  ALTER TABLE tradesmen ADD COLUMN pl_added_by TEXT;
  ALTER TABLE tradesmen ADD COLUMN pl_checked_at INTEGER;
  ALTER TABLE tradesmen ADD COLUMN pl_refused_reason TEXT NOT NULL DEFAULT '';
  `,

  // 9: the day work starts, agreed between the two sides; work photos sent in; and the tradesman's own invoice as a file.
  `
  -- The day suggested or agreed, whose suggestion it is ('customer' or 'tradesman'), and when the other side agreed.
  ALTER TABLE jobs ADD COLUMN start_on TEXT;
  ALTER TABLE jobs ADD COLUMN start_by TEXT;
  ALTER TABLE jobs ADD COLUMN start_agreed_at INTEGER;
  -- When the tradesman said their before and after photos and videos were all in.
  ALTER TABLE jobs ADD COLUMN work_submitted_at INTEGER;

  -- The invoice a tradesman sent: 'upload' (their own file) or 'made' (made here from their details).
  ALTER TABLE invoices ADD COLUMN doc_kind TEXT;
  ALTER TABLE invoices ADD COLUMN doc_key TEXT;
  ALTER TABLE invoices ADD COLUMN doc_mime TEXT;
  ALTER TABLE invoices ADD COLUMN doc_at INTEGER;
  -- The total on one made here, so a later change to the amount shows up. NULL for an upload, which nothing reads.
  ALTER TABLE invoices ADD COLUMN doc_total_pence INTEGER;

  -- Invoice files nothing points at any more, waiting to be deleted from disk. Filled by the triggers below, so a
  -- file can't be left behind whichever way its invoice goes (reopened job, deleted tradesman, replaced file).
  CREATE TABLE stale_files (file_key TEXT PRIMARY KEY);
  CREATE TRIGGER invoice_doc_gone AFTER DELETE ON invoices WHEN OLD.doc_key IS NOT NULL
  BEGIN INSERT OR IGNORE INTO stale_files (file_key) VALUES (OLD.doc_key); END;
  CREATE TRIGGER invoice_doc_replaced AFTER UPDATE OF doc_key ON invoices WHEN OLD.doc_key IS NOT NULL AND OLD.doc_key IS NOT NEW.doc_key
  BEGIN INSERT OR IGNORE INTO stale_files (file_key) VALUES (OLD.doc_key); END;
  `,

  // 10: what is and isn't included, from each side; the time a visit arrives; and the texts about it.
  `
  -- What the customer wants done and left out. \`scope_version\` goes up when they change it.
  ALTER TABLE jobs ADD COLUMN scope_in TEXT NOT NULL DEFAULT '';
  ALTER TABLE jobs ADD COLUMN scope_out TEXT NOT NULL DEFAULT '';
  ALTER TABLE jobs ADD COLUMN scope_version INTEGER NOT NULL DEFAULT 1;
  -- What a price covers and doesn't, and which version of the customer's list it was given for.
  ALTER TABLE quotes ADD COLUMN scope_in TEXT NOT NULL DEFAULT '';
  ALTER TABLE quotes ADD COLUMN scope_out TEXT NOT NULL DEFAULT '';
  ALTER TABLE quotes ADD COLUMN asked_version INTEGER NOT NULL DEFAULT 1;
  -- The arrival time that goes with \`start_on\`, as HH:MM in the UK. NULL where only a day was agreed.
  ALTER TABLE jobs ADD COLUMN start_time TEXT;

  -- Each text about a visit, written down before it is sent. \`visit\` is when that visit was agreed, which
  -- tells one booking of a job from the next. The key is what stops any text going twice.
  CREATE TABLE visit_texts (
    id         TEXT PRIMARY KEY,
    job_id     TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    visit      INTEGER NOT NULL,
    -- 'customer' or 'tradesman'.
    party      TEXT NOT NULL,
    -- 'booked', 'hour' or 'ten'.
    kind       TEXT NOT NULL,
    -- 'sending', 'sent', 'failed', 'unknown', 'limit', 'off', 'no_mobile' or 'skipped'.
    status     TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (job_id, visit, party, kind)
  );
  `,

  /* 11: texting local trades who aren't on here about an open job. */ `
  -- One press of the button. \`token\` is the public page's address; \`message\` is the text, fixed at the press.
  CREATE TABLE outreaches (
    id         TEXT PRIMARY KEY,
    job_id     TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    token      TEXT NOT NULL UNIQUE,
    message    TEXT NOT NULL,
    -- 'requested', 'sending', 'done' or 'failed'.
    status     TEXT NOT NULL,
    searches   INTEGER NOT NULL DEFAULT 0,
    closed_at  INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX outreaches_job ON outreaches(job_id, created_at);

  -- Businesses Google found for it. The number is always Google's. Each text is written down before it is sent.
  CREATE TABLE outreach_trades (
    outreach_id TEXT NOT NULL REFERENCES outreaches(id) ON DELETE CASCADE,
    place_id    TEXT NOT NULL,
    name        TEXT NOT NULL,
    phone       TEXT NOT NULL,
    miles       REAL NOT NULL,
    -- 'found', 'sending', 'sent', 'failed', 'opted_out' or 'unsure'.
    status      TEXT NOT NULL DEFAULT 'found',
    message_id  TEXT,
    texted_at   INTEGER,
    PRIMARY KEY (outreach_id, place_id)
  );
  CREATE INDEX outreach_trades_phone ON outreach_trades(phone, texted_at);
  `,

  /* 12: keys that let the team's own tools add jobs. */ `
  -- Only a hash is kept. \`hint\` is the key's last four characters, for telling keys apart.
  CREATE TABLE api_keys (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    key_hash     TEXT NOT NULL UNIQUE,
    hint         TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    last_used_at INTEGER,
    revoked_at   INTEGER
  );

  -- What each job was made from. Kept when the job is deleted, so a tool trying again can't bring it back.
  CREATE TABLE api_posts (
    external_id TEXT PRIMARY KEY,
    key_id      TEXT NOT NULL REFERENCES api_keys(id),
    job_id      TEXT REFERENCES jobs(id) ON DELETE SET NULL,
    created_at  INTEGER NOT NULL
  );
  CREATE INDEX api_posts_key ON api_posts(key_id, created_at);
  CREATE INDEX api_posts_job ON api_posts(job_id);
  `,

  `
  -- What is kept in R2 (see keeper.ts). No link to the job or the file's own row: this outlives both.
  CREATE TABLE kept_files (
    file_key      TEXT PRIMARY KEY,
    -- 1 for a before or after file, 0 for a job's video.
    work          INTEGER NOT NULL,
    mime          TEXT NOT NULL,
    bytes         INTEGER,
    md5           TEXT,
    job_id        TEXT NOT NULL,
    job_ref       TEXT NOT NULL,
    job_title     TEXT NOT NULL,
    phase         TEXT NOT NULL,
    created_at    INTEGER NOT NULL,
    -- When each copy was checked, and when this server's own was deleted.
    main_at       INTEGER,
    backup_at     INTEGER,
    local_gone_at INTEGER,
    -- When the job was finished, when the file came off it, and when the copy that is played was deleted.
    finished_at   INTEGER,
    gone_at       INTEGER,
    main_gone_at  INTEGER
  );
  CREATE INDEX kept_files_job ON kept_files(job_id);
  `,

  /* The admin alerting one tradesman, or WhatsApping a number, by hand. Claude's daily limit doesn't count these. */ `
  ALTER TABLE outreaches ADD COLUMN by_admin INTEGER NOT NULL DEFAULT 0;
  `,

  /* A tradesman's portfolio: photos of work they have done, which a customer sees beside their price once the admin has passed each one. */ `
  CREATE TABLE portfolio_photos (
    id             TEXT PRIMARY KEY,
    tradesman_id   TEXT NOT NULL REFERENCES tradesmen(id) ON DELETE CASCADE,
    file_key       TEXT NOT NULL,
    -- The box they ticked before it could be sent, word for word, and when.
    agreed_text    TEXT NOT NULL,
    checked_at     INTEGER,
    refused_reason TEXT NOT NULL DEFAULT '',
    created_at     INTEGER NOT NULL
  );
  CREATE INDEX portfolio_photos_tradesman ON portfolio_photos(tradesman_id, created_at);
  `,

  /* Reviews both ways on a finished job. \`customer_key\` is who the customer is across jobs: their account, or failing that their mobile. */ `
  CREATE TABLE reviews (
    id                 TEXT PRIMARY KEY,
    job_id             TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    -- 'customer' (rating the tradesman) or 'tradesman' (rating the customer).
    by_role            TEXT NOT NULL,
    tradesman_id       TEXT NOT NULL REFERENCES tradesmen(id) ON DELETE CASCADE,
    customer_key       TEXT NOT NULL,
    -- {attribute: 1 to 5}, and their average.
    scores             TEXT NOT NULL,
    rating             REAL NOT NULL,
    comment            TEXT NOT NULL DEFAULT '',
    -- Written words are shown only once the admin has passed them.
    comment_checked_at INTEGER,
    comment_hidden     INTEGER NOT NULL DEFAULT 0,
    created_at         INTEGER NOT NULL,
    UNIQUE (job_id, by_role)
  );
  CREATE INDEX reviews_tradesman ON reviews(tradesman_id, by_role);
  CREATE INDEX reviews_customer ON reviews(customer_key, by_role);
  `,
  /* One email can hold a tradesman's account and a customer's, one of each (Jordan, 2 December 2026). The table is rebuilt because SQLite can't drop a UNIQUE. */ `
  -- no-foreign-keys
  CREATE TABLE accounts_new (
    id               TEXT PRIMARY KEY,
    kind             TEXT NOT NULL,
    email            TEXT NOT NULL,
    password_hash    TEXT NOT NULL,
    name             TEXT NOT NULL DEFAULT '',
    phone            TEXT NOT NULL DEFAULT '',
    tradesman_id     TEXT UNIQUE REFERENCES tradesmen(id) ON DELETE CASCADE,
    session_version  INTEGER NOT NULL DEFAULT 1,
    failed_attempts  INTEGER NOT NULL DEFAULT 0,
    locked_until     INTEGER,
    reset_hash       TEXT,
    reset_expires_at INTEGER,
    active           INTEGER NOT NULL DEFAULT 1,
    last_login_at    INTEGER,
    is_demo          INTEGER NOT NULL DEFAULT 0,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL,
    email_verified_at INTEGER,
    phone_verified_at INTEGER,
    UNIQUE (email, kind)
  );
  INSERT INTO accounts_new (id, kind, email, password_hash, name, phone, tradesman_id, session_version, failed_attempts, locked_until, reset_hash, reset_expires_at, active, last_login_at, is_demo, created_at, updated_at, email_verified_at, phone_verified_at)
    SELECT id, kind, email, password_hash, name, phone, tradesman_id, session_version, failed_attempts, locked_until, reset_hash, reset_expires_at, active, last_login_at, is_demo, created_at, updated_at, email_verified_at, phone_verified_at FROM accounts;
  DROP TABLE accounts;
  ALTER TABLE accounts_new RENAME TO accounts;
  `,

  /* A customer asking to cancel a job whose price they accepted. It waits until the tradesman agrees or the admin decides (Jordan, 3 December 2026). */ `
  CREATE TABLE cancel_requests (
    id              TEXT PRIMARY KEY,
    job_id          TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    -- The accepted price it was asked about, and whose it was.
    quote_id        TEXT,
    tradesman_id    TEXT REFERENCES tradesmen(id) ON DELETE SET NULL,
    reason          TEXT NOT NULL DEFAULT '',
    asked_at        INTEGER NOT NULL,
    trade_agreed_at INTEGER,
    -- 'cancelled', 'refused' (by the admin) or 'withdrawn' (by the customer). Null while waiting.
    outcome         TEXT,
    decided_by      TEXT,
    note            TEXT NOT NULL DEFAULT '',
    decided_at      INTEGER
  );
  CREATE UNIQUE INDEX cancel_requests_one_open ON cancel_requests(job_id) WHERE outcome IS NULL;
  `,
  /* Signing up from the home page, with no link (Jordan, 3 December 2026). \`extra\` holds what a new tradesman typed beyond a sign-up's usual details; \`self_joined_at\` marks a tradesman who signed themselves up. */ `
  ALTER TABLE signups ADD COLUMN extra TEXT;
  ALTER TABLE tradesmen ADD COLUMN self_joined_at INTEGER;
  `,
  /* A margin of a tradesman's own, over the usual one (Jordan, 4 December 2026). Null follows the usual margin. */ `
  ALTER TABLE tradesmen ADD COLUMN margin_percent REAL;
  `,
  /* A biometric ID check through Stripe Identity (Jordan, 10 December 2026): a photo of their ID matched to a live selfie, done on Stripe's own pages. Only the outcome is kept here; Stripe keeps the pictures. */ `
  ALTER TABLE tradesmen ADD COLUMN bio_verified_at INTEGER;
  CREATE TABLE bio_checks (
    id            TEXT PRIMARY KEY,
    tradesman_id  TEXT NOT NULL REFERENCES tradesmen(id) ON DELETE CASCADE,
    session_id    TEXT NOT NULL UNIQUE,
    status        TEXT NOT NULL,
    error         TEXT,
    created_at    INTEGER NOT NULL,
    checked_at    INTEGER NOT NULL
  );
  CREATE INDEX bio_checks_by_tradesman ON bio_checks(tradesman_id, created_at);
  `,
  /* An internal job (Jordan, 11 December 2026): one the business did itself, so there is no tradesman to pay. Set by dragging a finished job to the Internal column; while it is set, no invoice is raised for the job and none can be paid, so nobody is paid twice. */ `
  ALTER TABLE jobs ADD COLUMN internal_at INTEGER;
  `,
  /*
   * Paying tradesmen through Stripe Connect (Jordan, 11 December 2026). See payouts.ts.
   * - A tradesman links an Express account of their own: its id, when Stripe last said it can take transfers, and when it was last asked.
   * - A customer's payment learns when its money cleared: a card payment from Stripe's balance transaction
   *   (`available_on`), with the charge it came from; one the admin wrote down cleared the day they say it was paid.
   * - Each payout is a row of its own, tied to the invoice it pays, so it can be scheduled, stopped, sent once and
   *   shown. Only one that hasn't been called off or reversed can exist for an invoice at a time.
   * - `payouts_from`: automatic payouts are only planned for invoices raised from now, so an older invoice that was
   *   paid off the app without being marked is never paid a second time. Older ones can still be paid by hand.
   */ `
  ALTER TABLE tradesmen ADD COLUMN stripe_account_id TEXT;
  ALTER TABLE tradesmen ADD COLUMN stripe_ready_at INTEGER;
  ALTER TABLE tradesmen ADD COLUMN stripe_checked_at INTEGER;
  ALTER TABLE customer_payments ADD COLUMN cleared_at INTEGER;
  ALTER TABLE customer_payments ADD COLUMN charge_ref TEXT NOT NULL DEFAULT '';
  UPDATE customer_payments SET cleared_at = paid_at WHERE method = 'manual' AND status = 'paid';
  CREATE TABLE trade_payouts (
    id             TEXT PRIMARY KEY,
    invoice_id     TEXT REFERENCES invoices(id) ON DELETE SET NULL,
    invoice_number TEXT NOT NULL DEFAULT '',
    job_id         TEXT,
    job_ref        TEXT NOT NULL DEFAULT '',
    tradesman_id   TEXT NOT NULL,
    amount_pence   INTEGER NOT NULL,
    due_at         INTEGER NOT NULL,
    -- scheduled, stopped, sending, sent, failed, cancelled or reversed.
    status         TEXT NOT NULL,
    by_admin       INTEGER NOT NULL DEFAULT 0,
    without_photos INTEGER NOT NULL DEFAULT 0,
    -- Each try that Stripe answered clearly gets a new idempotency key; one it didn't is looked for before trying again.
    attempts       INTEGER NOT NULL DEFAULT 0,
    unclear        INTEGER NOT NULL DEFAULT 0,
    transfer_id    TEXT,
    error          TEXT,
    created_at     INTEGER NOT NULL,
    updated_at     INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX trade_payouts_one_live ON trade_payouts(invoice_id) WHERE status NOT IN ('cancelled', 'reversed');
  CREATE INDEX trade_payouts_job ON trade_payouts(job_id, created_at);
  INSERT INTO meta (key, value) VALUES ('payouts_from', CAST(CAST(strftime('%s', 'now') AS INTEGER) * 1000 AS TEXT))
    ON CONFLICT(key) DO NOTHING;
  `,
  // Keep the team decision with the award. Editing a profile must never erase an existing debt.
  `
  ALTER TABLE tradesmen ADD COLUMN team_member INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE jobs ADD COLUMN team_job INTEGER NOT NULL DEFAULT 0;
  `,
  // A stop belongs to the job even if the invoice is replaced.
  `
  ALTER TABLE quotes ADD COLUMN valid_until TEXT;
  CREATE TABLE followups(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,source TEXT,owner TEXT,action TEXT,due TEXT,lost TEXT);
  CREATE TABLE handovers(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,quote_id TEXT,accepted INTEGER);
  CREATE TRIGGER clear_handover AFTER UPDATE OF status,awarded_quote_id ON jobs WHEN NEW.status!='completed' OR OLD.awarded_quote_id IS NOT NEW.awarded_quote_id BEGIN
    DELETE FROM handovers WHERE job_id=NEW.id;
    UPDATE extras SET decision='superseded' WHERE job_id=NEW.id AND decision IS NULL AND quote_id IS NOT NEW.awarded_quote_id;
  END;
  CREATE TABLE staff(id TEXT PRIMARY KEY,name TEXT UNIQUE,hash TEXT,active INTEGER DEFAULT 1);
  ALTER TABLE work_photos ADD COLUMN digest TEXT;
  CREATE TABLE payout_holds(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE);
  INSERT OR IGNORE INTO payout_holds SELECT job_id FROM trade_payouts WHERE status='stopped' AND job_id IN (SELECT id FROM jobs);
  CREATE TRIGGER price_changed AFTER UPDATE OF customer_price_pence ON jobs WHEN OLD.customer_price_pence IS NOT NEW.customer_price_pence BEGIN
    UPDATE trade_payouts SET status='cancelled' WHERE job_id=NEW.id AND status='scheduled' AND by_admin=0;
    UPDATE trade_payouts SET due_at=0 WHERE job_id=NEW.id AND status='stopped';
    UPDATE extras SET decision='superseded' WHERE job_id=NEW.id AND decision IS NULL;
  END;
  CREATE TRIGGER receipt_changed AFTER UPDATE OF status ON customer_payments WHEN OLD.status='paid' AND NEW.status!='paid' BEGIN
    UPDATE trade_payouts SET status='cancelled' WHERE job_id=OLD.job_id AND status='scheduled' AND by_admin=0;
    UPDATE trade_payouts SET due_at=0 WHERE job_id=OLD.job_id AND status='stopped';
  END;
  CREATE TRIGGER invoice_changed AFTER UPDATE OF amount_pence,vat_mode ON invoices WHEN OLD.amount_pence!=NEW.amount_pence OR OLD.vat_mode!=NEW.vat_mode BEGIN
    UPDATE trade_payouts SET status='cancelled' WHERE invoice_id=NEW.id AND status='scheduled';
    UPDATE trade_payouts SET due_at=0 WHERE invoice_id=NEW.id AND status='stopped';
  END;
  CREATE TABLE messages(id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE, channel TEXT NOT NULL, sender TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL, blocked INTEGER NOT NULL DEFAULT 0, previous INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE message_reports(message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,reason TEXT NOT NULL,at INTEGER NOT NULL);
  CREATE INDEX message_room ON messages(job_id,channel,id);
  CREATE INDEX message_history ON messages(job_id,id);
  CREATE TABLE message_reads(viewer TEXT,job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE,channel TEXT,seen INTEGER,PRIMARY KEY(viewer,job_id,channel));
  CREATE TABLE chat_limits(viewer TEXT PRIMARY KEY,until_at INTEGER NOT NULL);
  CREATE TABLE job_costs(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,labour INTEGER,materials INTEGER,other INTEGER);
  CREATE TABLE job_issues(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,reason TEXT,opened INTEGER,resolved INTEGER);
  CREATE TABLE extras(id INTEGER PRIMARY KEY,job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE,quote_id TEXT,reason TEXT,amount INTEGER,base INTEGER,decision TEXT,created INTEGER,decided INTEGER);
  -- Only fixed text goes into the timeline. Private event summaries never leave admin.
  CREATE TRIGGER message_updates AFTER INSERT ON events WHEN NEW.type IN ('job.start_suggested','job.start_agreed','job.completed','job.in_progress','job.awarded','job.accepted','job.work_submitted','quote.submitted','quote.updated') BEGIN
    INSERT INTO messages(job_id,channel,sender,body,created_at)
      SELECT j.id,q.id,'system',CASE NEW.type
        WHEN 'job.start_suggested' THEN 'New visit proposed for '||j.start_on||' '||coalesce(j.start_time,'')
        WHEN 'job.start_agreed' THEN 'Visit agreed for '||j.start_on||' '||coalesce(j.start_time,'')
        WHEN 'job.completed' THEN 'Work marked finished'
        WHEN 'job.work_submitted' THEN 'Work evidence submitted'
        WHEN 'job.in_progress' THEN 'Booking confirmed'
        WHEN 'quote.submitted' THEN 'New price submitted'
        WHEN 'quote.updated' THEN 'Price updated'
        ELSE 'Price accepted' END,NEW.created_at
      FROM jobs j JOIN quotes q ON q.job_id=j.id WHERE j.id=NEW.job_id AND
      (CASE WHEN NEW.type LIKE 'quote.%' THEN q.tradesman_id=NEW.tradesman_id ELSE q.id=j.awarded_quote_id END);
  END;
  CREATE TRIGGER message_agreement AFTER INSERT ON agreements WHEN NEW.quote_id IS NOT NULL BEGIN
    INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(NEW.job_id,NEW.quote_id,'system',CASE NEW.party WHEN 'customer' THEN 'Customer agreed to the terms' ELSE 'Tradesperson agreed to the terms' END,NEW.created_at);
  END;
  CREATE TRIGGER message_assignment AFTER UPDATE OF customer_account_id ON jobs WHEN OLD.customer_account_id IS NOT NULL AND OLD.customer_account_id IS NOT NEW.customer_account_id BEGIN
    UPDATE messages SET previous=1 WHERE job_id=NEW.id;
    DELETE FROM message_reads WHERE job_id=NEW.id;
  END;
  CREATE TABLE reminders(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,at INTEGER NOT NULL);
  CREATE TRIGGER desk_payment AFTER UPDATE OF payment_asked_at ON jobs WHEN NEW.payment_asked_at IS NOT NULL AND OLD.payment_asked_at IS NULL BEGIN
    INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(NEW.id,'desk','system','Payment requested. Check your job for the balance.',NEW.payment_asked_at);
  END;
  CREATE TRIGGER desk_manual AFTER INSERT ON customer_payments WHEN NEW.status='paid' AND NEW.job_id IS NOT NULL BEGIN
    INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(NEW.job_id,'desk','system','Payment recorded by Sleak Fix.',NEW.updated_at);
  END;
  CREATE TRIGGER desk_received AFTER UPDATE OF status ON customer_payments WHEN NEW.status='paid' AND NEW.job_id IS NOT NULL BEGIN
    INSERT INTO messages(job_id,channel,sender,body,created_at) VALUES(NEW.job_id,'desk','system','Payment received. Check your job for the receipt.',NEW.updated_at);
  END;
  CREATE TABLE refunds(id INTEGER PRIMARY KEY,job_id TEXT REFERENCES jobs(id) ON DELETE RESTRICT,amount INTEGER NOT NULL,reference TEXT NOT NULL UNIQUE,at INTEGER NOT NULL);
  CREATE TABLE surveys(id TEXT PRIMARY KEY,job_id TEXT REFERENCES jobs(id) ON DELETE CASCADE,tradesman_id TEXT REFERENCES tradesmen(id) ON DELETE CASCADE,UNIQUE(job_id,tradesman_id));
  CREATE TABLE travel(job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,quote_id TEXT,state TEXT,at INTEGER);

  `,
  // Operations are additive. Existing staff keep customer support access only.
  `
  ALTER TABLE staff ADD COLUMN role TEXT NOT NULL DEFAULT 'support';
  ALTER TABLE staff ADD COLUMN region TEXT NOT NULL DEFAULT '';
  ALTER TABLE work_photos ADD COLUMN upload_id TEXT;
  CREATE UNIQUE INDEX work_attempt ON work_photos(job_id,tradesman_id,phase,upload_id);
  CREATE TABLE ops_log(id INTEGER PRIMARY KEY, actor TEXT, activity TEXT, subject TEXT, detail TEXT, at INTEGER);
  CREATE TABLE qualifications(id TEXT PRIMARY KEY, trade TEXT REFERENCES tradesmen(id) ON DELETE CASCADE,name TEXT,reference TEXT,expiry TEXT,passed INTEGER,reviewer TEXT,at INTEGER);
  CREATE TABLE crews(id TEXT PRIMARY KEY,trade TEXT NOT NULL REFERENCES tradesmen(id) ON DELETE CASCADE,name TEXT,van TEXT,UNIQUE(trade,name));
  CREATE TABLE holidays(id TEXT PRIMARY KEY,trade TEXT REFERENCES tradesmen(id) ON DELETE CASCADE,crew TEXT,first TEXT,last TEXT);
  CREATE TABLE slots(job TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,quote TEXT,crew TEXT,minutes INTEGER,travel INTEGER);
  CREATE TRIGGER new_assignment AFTER UPDATE OF awarded_quote_id ON jobs WHEN OLD.awarded_quote_id IS NOT NEW.awarded_quote_id BEGIN DELETE FROM slots WHERE job=NEW.id; END;
  CREATE TABLE ad_spend(day TEXT,source TEXT,cost INTEGER,PRIMARY KEY(day,source));
  CREATE TABLE refund_requests(id TEXT PRIMARY KEY,job TEXT REFERENCES jobs(id) ON DELETE RESTRICT,payment TEXT,amount INTEGER,reason TEXT,requester TEXT,approver TEXT,status TEXT,provider TEXT UNIQUE,created INTEGER,sent INTEGER,updated INTEGER,reconciliation TEXT);
  CREATE UNIQUE INDEX one_refund ON refund_requests(job) WHERE status IN ('requested','sending','pending','uncertain');
  CREATE TABLE sanctions(id INTEGER PRIMARY KEY,viewer TEXT,kind TEXT,reason TEXT,at INTEGER,until_at INTEGER,reviewed INTEGER,appeal TEXT,decision TEXT);
  CREATE INDEX viewer_sanctions ON sanctions(viewer,at);
  CREATE TABLE cases(id TEXT PRIMARY KEY,job TEXT REFERENCES jobs(id) ON DELETE CASCADE,quote TEXT,customer TEXT,owner TEXT,opened INTEGER,due INTEGER,outcome TEXT,decision TEXT,closed INTEGER);
  CREATE UNIQUE INDEX active_case ON cases(job) WHERE closed IS NULL;
  INSERT INTO cases SELECT j.id,j.id,j.awarded_quote_id,j.customer_account_id,'Admin',i.opened,i.opened+604800000,NULL,NULL,NULL FROM jobs j JOIN job_issues i ON i.job_id=j.id WHERE i.resolved IS NULL;
  CREATE TABLE case_notes(id TEXT PRIMARY KEY,case_id TEXT REFERENCES cases(id) ON DELETE CASCADE,author TEXT,body TEXT,image BLOB,at INTEGER);
  CREATE TABLE push_clients(endpoint TEXT PRIMARY KEY,viewer TEXT,subscription TEXT,prefs TEXT,cursor INTEGER,created INTEGER);
  CREATE TABLE push_events(id INTEGER PRIMARY KEY AUTOINCREMENT,job TEXT REFERENCES jobs(id) ON DELETE CASCADE,channel TEXT,sender TEXT,kind TEXT);
  CREATE TRIGGER push_line AFTER INSERT ON messages WHEN NEW.blocked=0 BEGIN
    INSERT INTO push_events(job,channel,sender,kind) SELECT NEW.job_id,NEW.channel,NEW.sender,CASE WHEN NEW.sender!='system' THEN 'messages' WHEN NEW.channel='desk' THEN 'billing' WHEN NEW.body LIKE '%price%' THEN 'prices' ELSE 'visits' END FROM jobs WHERE id=NEW.job_id AND is_demo=0;
  END;
  CREATE TRIGGER push_job AFTER INSERT ON jobs WHEN NEW.status='open' AND NEW.is_demo=0 BEGIN INSERT INTO push_events(job,kind) VALUES(NEW.id,'leads'); END;
  CREATE TRIGGER push_open AFTER UPDATE OF status ON jobs WHEN OLD.status!='open' AND NEW.status='open' AND NEW.is_demo=0 BEGIN INSERT INTO push_events(job,kind) VALUES(NEW.id,'leads'); END;
  `,
];

export type BioCheckRow = {
  id: string;
  tradesman_id: string;
  session_id: string;
  /** Stripe's word for it: requires_input, processing, verified or canceled. */
  status: string;
  /** Stripe's code for why it didn't pass, when it didn't. */
  error: string | null;
  created_at: number;
  checked_at: number;
};

export type CancelRequestRow = {
  id: string;
  job_id: string;
  quote_id: string | null;
  tradesman_id: string | null;
  reason: string;
  asked_at: number;
  trade_agreed_at: number | null;
  outcome: "cancelled" | "refused" | "withdrawn" | null;
  decided_by: string | null;
  note: string;
  decided_at: number | null;
};

export type ReviewRow = {
  id: string;
  job_id: string;
  by_role: "customer" | "tradesman";
  tradesman_id: string;
  customer_key: string;
  scores: string;
  rating: number;
  comment: string;
  comment_checked_at: number | null;
  comment_hidden: number;
  created_at: number;
};

export type PortfolioPhotoRow = {
  id: string;
  tradesman_id: string;
  file_key: string;
  agreed_text: string;
  checked_at: number | null;
  refused_reason: string;
  created_at: number;
};

export type KeptFileRow = {
  file_key: string;
  work: number;
  mime: string;
  bytes: number | null;
  md5: string | null;
  job_id: string;
  job_ref: string;
  job_title: string;
  phase: string;
  created_at: number;
  main_at: number | null;
  backup_at: number | null;
  local_gone_at: number | null;
  finished_at: number | null;
  gone_at: number | null;
  main_gone_at: number | null;
};

export function migrate(db: Db): void {
  const current = db.pragma("user_version", { simple: true }) as number;
  for (let version = current; version < MIGRATIONS.length; version++) {
    // A migration that rebuilds a table others point at runs with foreign keys off, as SQLite's own
    // instructions say: dropping the old table with them on would empty or delete what points at it.
    const rebuild = MIGRATIONS[version].includes("-- no-foreign-keys");
    if (rebuild) db.pragma("foreign_keys = OFF");
    try {
      db.transaction(() => {
        db.exec(MIGRATIONS[version]);
        if (rebuild && (db.pragma("foreign_key_check") as unknown[]).length > 0) throw new Error(`Migration ${version + 1} left broken links`);
        db.pragma(`user_version = ${version + 1}`);
      })();
    } finally {
      if (rebuild) db.pragma("foreign_keys = ON");
    }
  }
}

/** Opens (and if needed creates) a database. Pass `":memory:"` in tests. */
export function openDatabase(file: string): Db {
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

/* ---------------------------------- rows ---------------------------------- */

export type JobRow = {
  id: string;
  ref: string;
  title: string;
  description: string;
  category: string;
  timeframe: string;
  budget_min: number | null;
  budget_max: number | null;
  property_type: string | null;
  customer_type: string | null;
  access_notes: string;
  admin_notes: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  preferred_contact: string | null;
  address_line: string;
  postcode: string;
  outcode: string;
  town: string;
  area_label: string;
  lat: number;
  lng: number;
  approx_lat: number;
  approx_lng: number;
  status: string;
  source: string;
  link_id: string | null;
  awarded_quote_id: string | null;
  is_demo: number;
  created_at: number;
  updated_at: number;
  customer_price_pence: number | null;
  customer_account_id: string | null;
  status_changed_at: number | null;
  archived_from: string | null;
  show_prices: number;
  accepted_by: string | null;
  accepted_at: number | null;
  /** 'household' or 'business', once the customer has said. */
  paying_as: string | null;
  /** Whether a private customer asked for work to start inside their 14 days to cancel. Null until asked. */
  early_start: number | null;
  /** 1 when the price was accepted before there was anything to tick. */
  legacy_terms: number;
  payment_asked_at: number | null;
  /** `YYYY-MM-DD`. */
  payment_due_on: string | null;
  /** When it was marked as done by the business itself (the Internal column): no tradesman is paid for it. */
  team_job: number;
  internal_at: number | null;
  late_fee_pence: number;
  late_fee_note: string;
  /** `YYYY-MM-DD`: the day suggested or agreed for the work to start. */
  start_on: string | null;
  /** `HH:MM` in the UK. Null where only a day was agreed. */
  start_time: string | null;
  scope_in: string;
  scope_out: string;
  scope_version: number;
  start_by: "customer" | "tradesman" | null;
  start_agreed_at: number | null;
  work_submitted_at: number | null;
};

export type ApiKeyRow = { id: string; name: string; key_hash: string; hint: string; created_at: number; last_used_at: number | null; revoked_at: number | null };

export type ApiPostRow = { external_id: string; key_id: string; job_id: string | null; created_at: number };

export type AgreementRow = {
  id: string;
  job_id: string;
  party: "customer" | "tradesman";
  stage: "post" | "accept" | "book";
  tradesman_id: string | null;
  quote_id: string | null;
  amount_pence: number | null;
  terms_version: string;
  wording: string;
  via: string;
  address: string;
  agent: string;
  created_at: number;
};

export type CustomerPaymentRow = {
  id: string;
  job_id: string | null;
  job_ref: string;
  method: "card" | "manual";
  status: "open" | "paid" | "expired" | "cancelled";
  amount_pence: number;
  session_id: string | null;
  session_url: string | null;
  session_expires_at: number | null;
  payment_ref: string;
  paid_at: number | null;
  checked_at: number | null;
  /** When the money is (or will be) available: Stripe's `available_on` for a card payment, the day paid for one written down. */
  cleared_at: number | null;
  /** The card charge the money came from (`ch_…`/`py_…`), so a payout can be tied to it. */
  charge_ref: string;
  is_demo: number;
  created_at: number;
  updated_at: number;
};

export type TradePayoutRow = {
  id: string;
  invoice_id: string | null;
  invoice_number: string;
  job_id: string | null;
  job_ref: string;
  tradesman_id: string;
  amount_pence: number;
  due_at: number;
  status: "scheduled" | "stopped" | "sending" | "sent" | "failed" | "cancelled" | "reversed";
  by_admin: number;
  without_photos: number;
  attempts: number;
  unclear: number;
  transfer_id: string | null;
  error: string | null;
  created_at: number;
  updated_at: number;
};

export type WorkPhotoRow = {
  id: string;
  job_id: string;
  tradesman_id: string | null;
  phase: "before" | "after";
  mime: string;
  file_key: string;
  bytes: number;
  added_by: string;
  created_at: number;
};

export type MediaRow = {
  id: string;
  job_id: string | null;
  link_id: string | null;
  account_id: string | null;
  draft_key: string | null;
  kind: "image" | "video";
  mime: string;
  file_key: string;
  thumb_key: string | null;
  thumb_mime: string | null;
  bytes: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  original_name: string;
  sort: number;
  created_at: number;
  scrubbed_at: number | null;
};

export type TradesmanRow = {
  id: string;
  url_key: string;
  name: string;
  business_name: string;
  phone: string;
  email: string;
  trades: string;
  base_postcode: string;
  base_lat: number | null;
  base_lng: number | null;
  base_label: string;
  notes: string;
  pin_enc: string;
  pin_version: number;
  failed_attempts: number;
  locked_until: number | null;
  active: number;
  last_seen_at: number | null;
  is_demo: number;
  created_at: number;
  updated_at: number;
  address: string;
  vat_number: string;
  utr: string;
  bank_enc: string | null;
  bank_updated_at: number | null;
  bank_updated_by: string | null;
  bank_checked_at: number | null;
  photo_key: string | null;
  photo_updated_at: number | null;
  photo_checked_at: number | null;
  /** Why the admin said no to it. Blank unless they have. */
  photo_refused_reason: string;
  id_verified_at: number | null;
  id_verified_by: string | null;
  base_town: string;
  /** Public liability insurance: the insurer, the cover in pounds, the day it runs out, and a photo of the certificate. */
  pl_insurer: string;
  pl_cover_pounds: number | null;
  pl_expires_on: string | null;
  pl_doc_key: string | null;
  pl_updated_at: number | null;
  pl_added_by: string | null;
  pl_checked_at: number | null;
  pl_refused_reason: string;
  /** Set when they signed themselves up from the home page rather than being added by the admin. */
  self_joined_at: number | null;
  /** Their own margin; null follows the usual one. */
  team_member: number;
  margin_percent: number | null;
  /** When Stripe confirmed their ID matched a live selfie; null if it hasn't. */
  bio_verified_at: number | null;
  /** Their Stripe Connect account, once they have started linking one (payouts.ts). */
  stripe_account_id: string | null;
  /** When Stripe last said that account can be sent transfers. Null until then, or once it says it can't. */
  stripe_ready_at: number | null;
  stripe_checked_at: number | null;
};

export type IdCheckRow = {
  tradesman_id: string;
  document_key: string | null;
  document_mime: string | null;
  document_at: number | null;
  face_key: string | null;
  face_mime: string | null;
  face_at: number | null;
  ready_at: number | null;
  refused_at: number | null;
  refused_reason: string;
  created_at: number;
  updated_at: number;
};

export type TradeLinkRow = {
  tradesman_id: string;
  kind: string;
  external_id: string;
  name: string;
  detail: string;
  url: string;
  status: string;
  rating: number | null;
  review_count: number | null;
  founded_on: string | null;
  source: string;
  added_by: string;
  checked_at: number | null;
  fetched_at: number | null;
  created_at: number;
  updated_at: number;
  lat: number | null;
  lng: number | null;
  town: string;
  /** Why the admin said no to it. Blank unless they have. */
  refused_reason: string;
};

export type SignupRow = {
  id: string;
  kind: "tradesman" | "customer";
  tradesman_id: string | null;
  link_id: string | null;
  job_id: string | null;
  email: string;
  phone: string;
  name: string;
  business_name: string;
  password_hash: string;
  email_code_hash: string;
  sms_code_hash: string;
  email_code_enc: string | null;
  sms_code_enc: string | null;
  email_delivery: string;
  sms_delivery: string;
  email_verified_at: number | null;
  sms_verified_at: number | null;
  email_tries: number;
  sms_tries: number;
  email_sends: number;
  sms_sends: number;
  email_sent_at: number;
  sms_sent_at: number;
  is_demo: number;
  expires_at: number;
  created_at: number;
  /** JSON: a new tradesman's trades and base, when they signed up from the home page. */
  extra: string | null;
};

export type AccountRow = {
  id: string;
  kind: "tradesman" | "customer";
  email: string;
  password_hash: string;
  name: string;
  phone: string;
  tradesman_id: string | null;
  session_version: number;
  failed_attempts: number;
  locked_until: number | null;
  reset_hash: string | null;
  reset_expires_at: number | null;
  active: number;
  last_login_at: number | null;
  is_demo: number;
  created_at: number;
  updated_at: number;
  email_verified_at: number | null;
  phone_verified_at: number | null;
};

export type InvoiceRow = {
  id: string;
  number: string;
  job_id: string | null;
  tradesman_id: string;
  job_ref: string;
  job_title: string;
  job_area: string;
  amount_pence: number;
  vat_mode: string;
  supplier_ref: string;
  note: string;
  status: "due" | "paid";
  paid_at: number | null;
  paid_ref: string;
  doc_kind: "upload" | "made" | null;
  doc_key: string | null;
  doc_mime: string | null;
  doc_at: number | null;
  doc_total_pence: number | null;
  is_demo: number;
  created_at: number;
  updated_at: number;
};

export type QuoteRow = {
  id: string;
  job_id: string;
  tradesman_id: string;
  amount_pence: number;
  vat_mode: string;
  includes_materials: number;
  start_date: string | null;
  duration_text: string;
  note: string;
  status: string;
  submitted_by: string;
  revision: number;
  created_at: number;
  updated_at: number;
  customer_price_pence: number | null;
  scope_in: string;
  scope_out: string;
  /** The version of the customer's list (`jobs.scope_version`) this price was given for. */
  valid_until?:string|null;
  asked_version: number;
};

export type OutreachRow = {
  id: string;
  job_id: string;
  token: string;
  message: string;
  status: "requested" | "sending" | "done" | "failed";
  searches: number;
  closed_at: number | null;
  created_at: number;
  by_admin: number;
};

export type OutreachTradeRow = {
  outreach_id: string;
  place_id: string;
  name: string;
  phone: string;
  miles: number;
  status: "found" | "sending" | "sent" | "failed" | "opted_out" | "unsure" | "whatsapp";
  message_id: string | null;
  texted_at: number | null;
};

export type LinkRow = {
  id: string;
  token: string;
  customer_name: string;
  customer_phone: string;
  customer_email: string;
  note: string;
  expires_at: number;
  revoked_at: number | null;
  job_id: string | null;
  used_at: number | null;
  open_count: number;
  first_opened_at: number | null;
  last_opened_at: number | null;
  is_demo: number;
  created_at: number;
};

export type EventRow = {
  id: number;
  type: string;
  actor: string;
  job_id: string | null;
  tradesman_id: string | null;
  link_id: string | null;
  summary: string;
  created_at: number;
};
