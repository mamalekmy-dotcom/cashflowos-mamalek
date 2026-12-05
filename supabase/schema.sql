-- ============================================================
-- CASHFLOWOS AI AGENTS — your Money Robot's database.
-- Paste this WHOLE block into the Supabase SQL Editor (your own free project)
-- and click Run once. Safe to re-run: it never duplicates or deletes your rows
-- (create-if-not-exists · add-column-if-not-exists · seeds guarded by NOT EXISTS).
-- ============================================================

-- ------------------------------------------------------------
-- 1) records — the business spine. One row = one thing you track.
--    Categories: cash_in | cash_out | lead | customer | content | task | doc
-- ------------------------------------------------------------
create table if not exists records (
  id          bigint generated always as identity primary key,
  title       text        not null,
  status      text        not null default 'open',   -- free text; leads use the funnel stages
  amount      numeric     default 0,                 -- RM value if money-related, else 0
  category    text,                                  -- cash_in | cash_out | lead | customer | content | task | doc
  due_date    date,
  notes       text,
  meta        jsonb       not null default '{}'::jsonb, -- extra per-tab fields (platform, format, views, next...)
  created_at  timestamptz not null default now()
);
alter table records add column if not exists meta jsonb not null default '{}'::jsonb;

-- ------------------------------------------------------------
-- 2) agent_actions — the proposals/approvals table. THE HITL HEART.
--    A robot's wish is written here ONCE, a human (or the autopilot dial) decides,
--    then it's claimed + executed exactly once. Never fold this into records.
-- ------------------------------------------------------------
create table if not exists agent_actions (
  id                bigint generated always as identity primary key,
  agent_key         text        not null,
  idempotency_key   text        not null unique,      -- dedupe: one wish per event
  payload           jsonb       not null,             -- written once, immutable
  status            text        not null default 'proposed',
                    -- proposed | approved | rejected | expired | executing | executed | failed
  proposed_at       timestamptz not null default now(),
  expires_at        timestamptz not null default (now() + interval '24 hours'),
  decided_at        timestamptz,
  executed_at       timestamptz,
  approver_chat_id  bigint,                            -- null = decided by the robot (autopilot)
  result            jsonb,
  error             text,
  notify_chat_id    bigint,                            -- captured from sendWithButtons()...
  notify_message_id bigint                             -- ...so the in-app approve path can strip the buttons
);
-- add-column-if-not-exists guards, in case an older version of this file ran first
alter table agent_actions add column if not exists notify_chat_id    bigint;
alter table agent_actions add column if not exists notify_message_id bigint;
alter table agent_actions add column if not exists result            jsonb;
alter table agent_actions add column if not exists error             text;

-- ------------------------------------------------------------
-- 3) agent_runs — one row per agent invocation. Feeds the Activity view.
-- ------------------------------------------------------------
create table if not exists agent_runs (
  id          bigint generated always as identity primary key,
  agent_key   text        not null,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  outcome     text,                                    -- ok | escalated | failed | noop ...
  detail      jsonb       not null default '{}'::jsonb
);

-- ------------------------------------------------------------
-- 4) vault_files — uploaded receipts/docs. The dedupe constraint lives HERE
--    (sha256 unique), not in a jsonb expression index.
-- ------------------------------------------------------------
create table if not exists vault_files (
  id                   bigint generated always as identity primary key,
  sha256               text        not null unique,     -- same file twice = same hash = skip
  storage_path         text,
  mime                 text,
  size_bytes           bigint,
  uploaded_by_chat_id  bigint,
  record_id            bigint,                           -- links to the records row it created
  created_at           timestamptz not null default now()
);

-- ------------------------------------------------------------
-- 5) bot_memory — the bot's short-term memory + per-chat daily counters
--    (e.g. the vision-call cost cap). Read/written by lib/bot-memory.ts.
-- ------------------------------------------------------------
create table if not exists bot_memory (
  chat_id     bigint      primary key,
  turns       jsonb       not null default '[]'::jsonb,
  counters    jsonb       not null default '{}'::jsonb,  -- {"vision:2026-07-23": 3}
  updated_at  timestamptz not null default now()
);
alter table bot_memory add column if not exists counters jsonb not null default '{}'::jsonb;

-- ------------------------------------------------------------
-- 6) tg_updates — Telegram delivery dedupe. Telegram RETRIES un-acked webhooks;
--    inserting the update_id here 'on conflict do nothing' means a retry of an
--    in-flight update is a 0-row no-op → we never double-process a photo.
-- ------------------------------------------------------------
create table if not exists tg_updates (
  update_id   bigint      primary key,
  received_at timestamptz not null default now()
);

-- Albums sent to a team group with "@bot" on them. Only the first photo of an album
-- carries the caption, so the rest look it up here.
create table if not exists tg_albums (
  media_group_id text        primary key,
  created_at     timestamptz not null default now()
);
alter table tg_albums enable row level security;
alter table tg_albums add column if not exists from_id bigint, add column if not exists chat_id bigint;
alter table tg_albums add column if not exists msg jsonb;   -- a file sent without @bot, held for a following "@bot"

-- ------------------------------------------------------------
-- 7) app_users — who can log in, and what they can reach. Passwords live in
--    Supabase Auth (auth_id links to it), never here. extra_tabs adds tabs on top
--    of the role. A disabled person keeps their row, so history keeps their name.
-- ------------------------------------------------------------
create table if not exists app_users (
  id                   bigint generated always as identity primary key,
  auth_id              uuid        unique,
  email                text        not null unique,
  name                 text        not null,
  role                 text        not null default 'staff',   -- owner | marketing | sales | ops | staff
  extra_tabs           text[]      not null default '{}',
  telegram_id          bigint      unique,
  active               boolean     not null default true,
  must_change_password boolean     not null default true,
  created_at           timestamptz not null default now()
);

-- ------------------------------------------------------------
-- 8) app_sessions — one row per logged-in device. Only a hash of the cookie is
--    stored. Deleting the rows logs that person out at once.
-- ------------------------------------------------------------
create table if not exists app_sessions (
  token_hash text        primary key,
  user_id    bigint      not null references app_users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists app_sessions_user_id_idx on app_sessions (user_id);

-- ------------------------------------------------------------
-- 9) daily_sales — one row per trading day, so re-uploading a report replaces the
--    day instead of doubling it. Kept out of records: it would grow past the API's
--    row limit and every page loads all of records.
-- ------------------------------------------------------------
create table if not exists daily_sales (
  sale_date  date        primary key,
  net_sales  numeric     not null default 0,
  dine_in    numeric     not null default 0,
  to_go      numeric     not null default 0,
  delivery   numeric     not null default 0,
  discount   numeric     not null default 0,
  voids      numeric     not null default 0,
  receipts   integer     not null default 0,
  pax        integer     not null default 0,
  cash       numeric     not null default 0,
  qr         numeric     not null default 0,
  card       numeric     not null default 0,
  online     numeric     not null default 0,
  source     text        not null default 'manual',    -- manual | colmo | geniuspos
  updated_at timestamptz not null default now()
);
-- What the POS charged on top of net sales, from GeniusPOS.
alter table daily_sales add column if not exists service_charge numeric not null default 0;
alter table daily_sales add column if not exists sst            numeric not null default 0;

-- ------------------------------------------------------------
-- 10) cost_entries — what P&L Pulse splits sales into.
-- ------------------------------------------------------------
create table if not exists cost_entries (
  id         bigint generated always as identity primary key,
  entry_date date        not null,
  category   text        not null check (category in ('food', 'labor', 'rent', 'other')),
  amount     numeric     not null check (amount >= 0),
  note       text,
  created_by bigint      references app_users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists cost_entries_date_idx on cost_entries (entry_date);

-- ------------------------------------------------------------
-- 11) suppliers + supplier_products — who you buy from, and what.
-- ------------------------------------------------------------
create table if not exists suppliers (
  id         bigint generated always as identity primary key,
  name       text        not null unique,
  phone      text,
  address    text,
  notes      text,
  created_at timestamptz not null default now()
);

create table if not exists supplier_products (
  id          bigint generated always as identity primary key,
  supplier_id bigint      not null references suppliers(id) on delete cascade,
  name        text        not null,
  unit        text,
  price       numeric,
  created_at  timestamptz not null default now()
);

-- ------------------------------------------------------------
-- 12) documents — everything scanned: invoices, receipts and staff claims. A scan
--     starts 'new' and only becomes a cost once an owner accepts it, so a misread
--     photo can't reach the P&L on its own.
-- ------------------------------------------------------------
create table if not exists documents (
  id           bigint generated always as identity primary key,
  kind         text        not null default 'invoice',    -- invoice | receipt | claim | other
  status       text        not null default 'new',        -- new | accepted | rejected
  supplier_id  bigint      references suppliers(id) on delete set null,
  merchant     text,
  doc_date     date,
  amount       numeric,
  note         text,
  storage_path text,
  mime         text,
  created_by   bigint      references app_users(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists documents_created_by_idx on documents (created_by);

-- ------------------------------------------------------------
-- 13) app_settings — small shop-wide values, such as the Doc Center PIN hash.
-- ------------------------------------------------------------
create table if not exists app_settings (
  key        text        primary key,
  value      jsonb       not null,
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------
-- 14) shift_types + roster — the hours the shop runs, and who works which.
-- ------------------------------------------------------------
create table if not exists shift_types (
  code       text primary key,
  start_time time not null,
  end_time   time not null
);

create table if not exists roster (
  user_id    bigint not null references app_users(id) on delete cascade,
  work_date  date   not null,
  shift_code text   not null references shift_types(code) on update cascade,
  primary key (user_id, work_date)
);

-- ------------------------------------------------------------
-- 15) punches — clock in and out. Distance from the shop is stored at punch time,
--     so moving the shop pin later can't rewrite history.
-- ------------------------------------------------------------
create table if not exists punches (
  id          bigint generated always as identity primary key,
  user_id     bigint      not null references app_users(id) on delete cascade,
  kind        text        not null check (kind in ('in', 'out')),
  punched_at  timestamptz not null default now(),
  lat         double precision,
  lng         double precision,
  distance_m  integer,
  photo_path  text
);
create index if not exists punches_user_time_idx on punches (user_id, punched_at);

-- ------------------------------------------------------------
-- 16) ot_requests — one per clock-out past the shift's end. Hours only, not pay.
-- ------------------------------------------------------------
create table if not exists ot_requests (
  id         bigint generated always as identity primary key,
  user_id    bigint      not null references app_users(id) on delete cascade,
  work_date  date        not null,
  hours      numeric     not null,
  status     text        not null default 'pending',   -- pending | approved | denied
  decided_by bigint      references app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (user_id, work_date)
);

-- ------------------------------------------------------------
-- 17) chat_messages — the team rooms. Private rooms belong to one person.
-- ------------------------------------------------------------
create table if not exists chat_messages (
  id         bigint generated always as identity primary key,
  room       text        not null,                 -- ai | foh | kitchen | private
  user_id    bigint      references app_users(id) on delete cascade,  -- owner of the thread for ai/private; sender elsewhere
  is_ai      boolean     not null default false,
  body       text        not null,
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_room_idx on chat_messages (room, created_at);

-- ------------------------------------------------------------
-- 18) outlet_memory — what the AI should know about this shop.
-- ------------------------------------------------------------
create table if not exists outlet_memory (
  id         bigint generated always as identity primary key,
  kind       text        not null default 'note',   -- dish | phrase | note
  title      text        not null,
  body       text,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------
-- 19) review_links + review_events — table QR codes for guest reviews.
-- ------------------------------------------------------------
create table if not exists review_links (
  id         bigint generated always as identity primary key,
  token      text        not null unique,
  label      text        not null,
  platform   text        not null default 'google',
  review_url text,
  gift       text,
  created_at timestamptz not null default now()
);

create table if not exists review_events (
  id         bigint generated always as identity primary key,
  link_id    bigint      not null references review_links(id) on delete cascade,
  rating     integer,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------
-- monthly_pnl — one row per month, copied from the TMS report. When a month has a
-- row here, P&L Pulse uses it instead of adding up daily_sales and cost_entries.
-- ------------------------------------------------------------
create table if not exists monthly_pnl (
  month             text        primary key,
  gross_sales       numeric     not null default 0,
  net_sales         numeric     not null default 0,
  cogs              numeric     not null default 0,
  variable_costs    numeric     not null default 0,
  purchases         numeric     not null default 0,
  opening_stock     numeric     not null default 0,
  closing_stock     numeric     not null default 0,
  labor             numeric     not null default 0,
  rent              numeric     not null default 0,
  fixed_costs       numeric     not null default 0,
  profit_before_tax numeric     not null default 0,
  tax_estimate      numeric     not null default 0,
  pax               integer     not null default 0,
  source            text        not null default 'tms',
  updated_at        timestamptz not null default now()
);

-- ------------------------------------------------------------
-- purchases + stock_counts — loaded from the Stock workbook by scripts/import-stock.mjs.
-- ------------------------------------------------------------
create table if not exists purchases (
  id            bigint generated always as identity primary key,
  purchase_date date    not null,
  supplier      text    not null,
  amount        numeric not null
);
create index if not exists purchases_date_idx on purchases (purchase_date);

create table if not exists stock_counts (
  id             bigint generated always as identity primary key,
  month          text    not null,
  area           text    not null default '',
  section        text    not null default '',
  item           text    not null,
  uom            text,
  unit_price     numeric not null default 0,
  opening_qty    numeric not null default 0,
  opening_amount numeric not null default 0,
  bought_qty     numeric not null default 0,
  bought_amount  numeric not null default 0,
  closing_qty    numeric not null default 0,
  closing_amount numeric not null default 0
);
create index if not exists stock_counts_month_idx on stock_counts (month);

-- What came in each day, item by item, from the Stock workbook's day columns.
create table if not exists stock_daily (
  id         bigint generated always as identity primary key,
  stock_date date    not null,
  item       text    not null,
  qty        numeric not null,
  amount     numeric not null
);
create index if not exists stock_daily_date_idx on stock_daily (stock_date);

-- The outlet's item list, by area and category. Stock imports never touch it.
create table if not exists stock_items (
  id         bigint generated always as identity primary key,
  area       text        not null,
  section    text        not null,
  name       text        not null,
  uom        text,
  unit_price numeric     not null default 0,
  sort_order integer     not null default 100000,
  added_by   bigint      references app_users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists stock_items_name_idx on stock_items (upper(trim(name)));
-- Older spellings of the same item in the Stock workbook.
alter table stock_items add column if not exists aliases text[] not null default '{}';
-- What one unit holds, e.g. 250 G. Stock quantities are always counted in units.
alter table stock_items add column if not exists pack_size text;

-- ------------------------------------------------------------
-- Daily Report — what the team keys in. Kept apart from daily_sales and purchases,
-- which the POS upload and the Stock 2026 import replace wholesale.
-- ------------------------------------------------------------
create table if not exists daily_reports (
  report_date date        primary key,
  cash        numeric     not null default 0,
  qr          numeric     not null default 0,
  card        numeric     not null default 0,
  updated_by  bigint      references app_users(id) on delete set null,
  updated_at  timestamptz not null default now()
);

alter table daily_reports
  add column if not exists sales_total    numeric not null default 0,
  add column if not exists cost_total     numeric not null default 0,
  add column if not exists profit_total   numeric not null default 0,
  add column if not exists total_discount numeric not null default 0,
  add column if not exists total_void     numeric not null default 0,
  add column if not exists total_tax      numeric not null default 0,
  add column if not exists unpaid_total   numeric not null default 0,
  add column if not exists total_pay_in   numeric not null default 0,
  add column if not exists total_pay_out  numeric not null default 0,
  add column if not exists receipt_count  numeric not null default 0,
  add column if not exists receipt_avg    numeric not null default 0,
  add column if not exists total_pax      numeric not null default 0,
  add column if not exists avg_per_pax    numeric not null default 0;

create table if not exists daily_purchases (
  id            bigint generated always as identity primary key,
  purchase_date date        not null,
  supplier      text        not null,
  amount        numeric     not null check (amount > 0),
  note          text,
  created_by    bigint      references app_users(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists daily_purchases_date_idx on daily_purchases (purchase_date);
-- The invoice photo in the vault bucket. app/report/actions.ts requires one.
alter table daily_purchases add column if not exists photo_path text;

-- Labour and rental for the FLR Report, keyed in once a month. A month with no row
-- here falls back to monthly_pnl (TMS).
create table if not exists monthly_costs (
  month      text        primary key,
  labour     numeric     not null default 0,
  rent       numeric     not null default 0,
  updated_by bigint      references app_users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Months whose month-end stock count is done in Stock 2026. The COGS Report shows a
-- month's COGS only once it is here.
create table if not exists stock_closed (
  month     text        primary key,
  closed_by bigint      references app_users(id) on delete set null,
  closed_at timestamptz not null default now()
);

-- Month-end stock count from the app (/count). One row per stock-sheet item counted;
-- the owner's Approve writes them into the sheet's CLOSING column and marks stock_closed.
create table if not exists stock_count_entries (
  month      text        not null,
  row_no     integer     not null,
  item       text        not null,
  section    text        not null default '',
  qty        numeric     not null,
  counted_by bigint      references app_users(id) on delete set null,
  counted_at timestamptz not null default now(),
  primary key (month, row_no)
);
-- Who counts which sheet section.
create table if not exists stock_count_sections (
  section text   not null,
  user_id bigint not null references app_users(id) on delete cascade,
  primary key (section, user_id)
);

-- ------------------------------------------------------------
-- Security: server-side only. Your Next.js server uses the SERVICE_ROLE key,
-- which bypasses RLS. Enabling RLS with NO policies means anon/public gets
-- nothing — exactly what we want. Never expose these rows via a public route.
-- ------------------------------------------------------------
alter table records       enable row level security;
alter table agent_actions enable row level security;
alter table agent_runs    enable row level security;
alter table vault_files   enable row level security;
alter table bot_memory    enable row level security;
alter table tg_updates    enable row level security;
alter table app_users     enable row level security;
alter table app_sessions  enable row level security;
alter table daily_sales   enable row level security;
alter table cost_entries  enable row level security;
alter table suppliers     enable row level security;
alter table supplier_products enable row level security;
alter table documents     enable row level security;
alter table app_settings  enable row level security;
alter table shift_types   enable row level security;
alter table roster        enable row level security;
alter table punches       enable row level security;
alter table ot_requests   enable row level security;
alter table chat_messages enable row level security;
alter table outlet_memory enable row level security;
alter table review_links  enable row level security;
alter table review_events enable row level security;
alter table monthly_pnl   enable row level security;
alter table purchases     enable row level security;
alter table stock_counts  enable row level security;
alter table daily_reports enable row level security;
alter table daily_purchases enable row level security;
alter table stock_items   enable row level security;
alter table stock_daily   enable row level security;
alter table monthly_costs enable row level security;
alter table stock_closed  enable row level security;
alter table stock_count_entries  enable row level security;
alter table stock_count_sections enable row level security;

-- ------------------------------------------------------------
-- Private storage bucket for uploaded photos/PDFs. public=false → the UI can only
-- reach files through short-lived server-generated signed URLs.
-- If your Supabase blocks this insert, create a bucket named "vault" (Public =
-- OFF) in the dashboard Storage tab — 2 clicks. The app shows a calm banner if
-- the bucket is missing.
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('vault', 'vault', false)
on conflict (id) do nothing;


-- ------------------------------------------------------------
-- Management Report. Every expense that isn't food cost sits under one category.
-- Bills sent to the bot become `records` rows (cash_out) with meta.expense set to the
-- category name. Fixed monthly costs with no bill are keyed in to monthly_expenses.
-- Salaries and rental come from monthly_costs (FLR page).
-- ------------------------------------------------------------
create table if not exists expense_categories (
  id         bigint generated always as identity primary key,
  name       text        not null unique,
  sort       integer     not null default 100,
  created_at timestamptz not null default now()
);
alter table expense_categories enable row level security;

create table if not exists monthly_expenses (
  month       text        not null,
  category_id bigint      not null references expense_categories(id) on delete cascade,
  amount      numeric     not null default 0,
  updated_by  bigint      references app_users(id) on delete set null,
  updated_at  timestamptz not null default now(),
  primary key (month, category_id)
);
alter table monthly_expenses enable row level security;

insert into expense_categories (name, sort) values
  ('Utilities', 10), ('WiFi Internet', 20), ('Dishwasher Rental', 30), ('Pest Control', 40),
  ('Accounting Fee', 50), ('Bukku Accounting', 60), ('AI Subscription', 70),
  ('Queueing System (Oneway SMS)', 80), ('Season Pass', 90), ('Bank Merchant Charges', 100),
  ('Marketing Agency / Ads', 110), ('Repair & Maintenance', 120), ('Machinery', 130),
  ('Vehicle Maintenance', 140), ('Cleaning & Supplies', 150), ('Transportation', 160),
  ('Training Expenses', 170)
on conflict (name) do nothing;

-- ------------------------------------------------------------
-- Who may send bills to the bot. Owners always may. Existing linked staff keep sending.
-- ------------------------------------------------------------
alter table app_users add column if not exists can_send_bills boolean not null default false;
update app_users set can_send_bills = true where telegram_id is not null and active;

-- ------------------------------------------------------------
-- subscriptions: paid services and servers, and when each renews (Subscriptions page).
-- The daily cron reminds owners 14 days, 3 days and on the day. `reminded` holds the
-- stages already sent, as 'YYYY-MM-DD:14'.
-- ------------------------------------------------------------
create table if not exists subscriptions (
  id            bigint generated always as identity primary key,
  name          text        not null,
  amount        numeric     not null default 0,
  currency      text        not null default 'MYR',
  cycle         text        not null default 'monthly' check (cycle in ('monthly', 'yearly', 'once')),
  next_renewal  date        not null,
  where_invoice text,
  notes         text,
  active        boolean     not null default true,
  reminded      text[]      not null default '{}',
  updated_at    timestamptz not null default now()
);
alter table subscriptions enable row level security;
insert into subscriptions (name, amount, currency, cycle, next_renewal, where_invoice, notes, active)
select * from (values
  ('ChatGPT Business (3 seats)', 0, 'USD', 'monthly', date '2026-11-26', 'chatgpt.com → Settings → Billing', 'Amount not in the renewal email: fill it in', true),
  ('Google AI Plus (Google One 400 GB)', 239.90, 'MYR', 'yearly', date '2027-09-26', 'Google Play → Order history', 'Mastercard 1976', true),
  ('Vercel Pro (CashFlowOS app)', 20, 'USD', 'monthly', date '2026-12-01', 'vercel.com → Settings → Billing → Invoices', 'Upgrade before December, then set the real date', false),
  ('Supabase Pro (CashFlowOS database)', 25, 'USD', 'monthly', date '2026-12-01', 'supabase.com → Organization → Billing → Invoices', 'Upgrade before December, then set the real date', false)
) as v(name, amount, currency, cycle, next_renewal, where_invoice, notes, active)
where not exists (select 1 from subscriptions);

-- ------------------------------------------------------------
-- Staff sign-up (/join/<token>): the login ID staff pick for themselves.
-- ------------------------------------------------------------
alter table app_users add column if not exists username text unique;

-- ------------------------------------------------------------
-- seen_files: the exact same file sent twice is stopped before it's read.
-- key: 'app:<sha256 of the original photos>' or 'tg:<Telegram file_unique_id>'.
-- ------------------------------------------------------------
create table if not exists seen_files (
  key        text        primary key,
  label      text,
  sent_by    text,
  created_at timestamptz not null default now()
);
alter table seen_files enable row level security;

-- ------------------------------------------------------------
-- Leave types (25 Nov 2026). MC is 2 days a month, no carry-over (checked in lib/leaves.ts).
-- ------------------------------------------------------------
insert into hr_leave_types (code, name, allow_half_day, allow_negative, active, notes) values
 ('AL', 'Annual leave', true, false, true, '8 days a year (part-time pro-rated)'),
 ('MC', 'Medical leave (MC)', false, false, true, '2 days a month, no carry-over'),
 ('UPL', 'Unpaid leave', true, true, true, null),
 ('CL', 'Compensation leave', true, true, true, null)
on conflict (code) do nothing;
-- ------------------------------------------------------------
-- Clock-in v2 (26 Nov 2026): breaks, shop photo, accuracy, devices, flags,
-- shift breaks / split shifts, manual attendance marks.
-- ------------------------------------------------------------
alter table punches drop constraint if exists punches_kind_check;
alter table punches add constraint punches_kind_check check (kind in ('in', 'out', 'break_out', 'break_in'));
alter table punches add column if not exists shop_photo_path text;
alter table punches add column if not exists accuracy_m integer;
alter table punches add column if not exists device_id text;
alter table punches add column if not exists flags text[] not null default '{}';
alter table punches add column if not exists added_by bigint references app_users(id) on delete set null;

alter table shift_types add column if not exists break_minutes integer not null default 0;
alter table shift_types add column if not exists start2 time;
alter table shift_types add column if not exists end2 time;

-- One phone per staff: the first is approved; another waits for an owner.
create table if not exists staff_devices (
  id          bigint generated always as identity primary key,
  user_id     bigint      not null references app_users(id) on delete cascade,
  device_id   text        not null,
  label       text,
  status      text        not null default 'pending' check (status in ('approved', 'pending', 'rejected')),
  decided_by  bigint      references app_users(id) on delete set null,
  created_at  timestamptz not null default now(),
  decided_at  timestamptz,
  unique (user_id, device_id)
);
alter table staff_devices enable row level security;

-- Absent marks and notes by an owner for a day.
create table if not exists attendance_marks (
  id          bigint generated always as identity primary key,
  user_id     bigint      not null references app_users(id) on delete cascade,
  work_date   date        not null,
  kind        text        not null check (kind in ('absent')),
  note        text,
  created_by  bigint      references app_users(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (user_id, work_date, kind)
);
alter table attendance_marks enable row level security;

-- Doc Center cabinet (26 Nov 2026): one of 8 folders per document, and its Drive copy.
alter table documents add column if not exists category text not null default 'other';
alter table documents add column if not exists title text;
alter table documents add column if not exists drive_id text;
alter table documents add column if not exists drive_link text;
update documents set category = case kind when 'invoice' then 'supplier' when 'claim' then 'claim' else 'other' end where category = 'other';
create index if not exists documents_category_idx on documents (category, doc_date);

-- Personal invite links (/join/<token>, lib/invites.ts): one per person not yet registered.
create table if not exists invites (
  id         bigint generated always as identity primary key,
  token      text        not null unique,
  person_id  bigint      not null references hr_people(id) on delete cascade,
  level      text        not null default 'crew',   -- manager | supervisor | crew
  created_by bigint      references app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  used_at    timestamptz
);
create index if not exists invites_person_idx on invites (person_id);
alter table invites enable row level security;
-- Levels (2026-11-30): owner | manager | supervisor | crew. Old roles became crew.
-- update app_users set role = 'crew' where role in ('staff', 'ops', 'marketing', 'sales');

-- Crew screens (2026-11-30): profile photo + language per login; claims and MCs live in
-- documents (category claim | mc) with dates, paid time and the leave they became.
alter table app_users add column if not exists photo_path text;
alter table app_users add column if not exists lang text not null default 'en';   -- en | ms | zh | my
alter table documents add column if not exists start_date date;
alter table documents add column if not exists end_date date;
alter table documents add column if not exists paid_at timestamptz;
alter table documents add column if not exists decided_by bigint references app_users(id) on delete set null;
alter table documents add column if not exists leave_request_id bigint;

-- Roster publishing (2 Dec 2026): the team only sees weeks listed here (Monday date).
create table if not exists roster_weeks (
  week_start   date primary key,
  published_at timestamptz not null default now(),
  published_by bigint references app_users(id) on delete set null
);
alter table roster_weeks enable row level security;
-- Editing a shift's times keeps past days on an archived copy "F1@2026-12-02".
alter table shift_types add column if not exists archived boolean not null default false;
-- Management Report v2 (2 Dec 2026): TMS-style groups, editable lines, bill habits.
alter table expense_categories add column if not exists grp text not null default 'operating';
alter table expense_categories add column if not exists active boolean not null default true;
alter table expense_categories add column if not exists carry boolean not null default false;
alter table expense_categories add column if not exists link text;  -- 'labour' | 'rent': value lives in monthly_costs

-- Unused names get the TMS wording (bills match categories by name; these have none).
update expense_categories set name = 'Electricity', grp = 'utilities', sort = 320 where name = 'Utilities';
update expense_categories set name = 'WiFi / Internet', grp = 'utilities', carry = true, sort = 330 where name = 'WiFi Internet';
update expense_categories set name = 'Season pass parking', grp = 'rental', carry = true, sort = 230 where name = 'Season Pass';
update expense_categories set name = 'Bank charges', grp = 'operating', sort = 500 where name = 'Bank Merchant Charges';
update expense_categories set name = 'Accounting fee', grp = 'professional', carry = true, sort = 700 where name = 'Accounting Fee';
update expense_categories set grp = 'rental', carry = true, sort = 220 where name = 'Dishwasher Rental';
update expense_categories set grp = 'operating', carry = true, sort = 590 where name = 'Pest Control';
update expense_categories set grp = 'operating', carry = true, sort = 610 where name = 'Bukku Accounting';
update expense_categories set grp = 'operating', sort = 620 where name = 'AI Subscription';
update expense_categories set grp = 'operating', carry = true, sort = 630 where name = 'Queueing System (Oneway SMS)';
update expense_categories set grp = 'marketing', sort = 400 where name = 'Marketing Agency / Ads';
update expense_categories set grp = 'operating', sort = 560 where name = 'Repair & Maintenance';
update expense_categories set grp = 'operating', sort = 640 where name = 'Machinery';
update expense_categories set grp = 'operating', sort = 650 where name = 'Vehicle Maintenance';
update expense_categories set grp = 'operating', sort = 570 where name = 'Cleaning & Supplies';
update expense_categories set grp = 'operating', sort = 520 where name = 'Transportation';
update expense_categories set grp = 'labour', sort = 150 where name = 'Training Expenses';
update expense_categories set grp = 'other', sort = 990 where name = 'Others';

insert into expense_categories (name, grp, sort, carry, link) values
  ('Salaries & wages', 'labour', 100, false, 'labour'),
  ('Performance bonus', 'labour', 110, false, null),
  ('Staff meal / allowance', 'labour', 120, false, null),
  ('Staff hostel', 'labour', 130, true, null),
  ('Foreign worker levy', 'labour', 140, false, null),
  ('Recruitment expenses', 'labour', 160, false, null),
  ('Premise rental', 'rental', 200, true, 'rent'),
  ('Water', 'utilities', 310, false, null),
  ('Printing & signage', 'marketing', 410, false, null),
  ('Delivery platform commission', 'operating', 510, false, null),
  ('Petrol', 'operating', 530, false, null),
  ('Entertainment', 'operating', 540, false, null),
  ('POS system / software', 'operating', 600, true, null),
  ('License / permit', 'operating', 660, false, null),
  ('Insurance', 'operating', 670, false, null),
  ('Audit fee', 'professional', 710, false, null),
  ('Tax agent fee', 'professional', 720, false, null),
  ('Company secretary fee', 'professional', 730, false, null)
on conflict (name) do nothing;

-- A supplier's usual line: after one tap, their next bills file themselves.
create table if not exists expense_habits (
  merchant   text primary key,          -- normalised name
  category   text not null,
  taps       integer not null default 1,
  updated_at timestamptz not null default now()
);
alter table expense_habits enable row level security;

-- A month's sales and COGS keyed in (TMS months, or Grab delivery / refunds on top of POS).
create table if not exists pnl_month (
  month          text primary key,
  gross_sales    numeric, discount numeric, voids numeric, refund numeric,
  dine_in        numeric, dine_out numeric, delivery numeric,
  service_charge numeric, sst numeric, pax integer,
  opening_stock  numeric, purchase numeric, closing_stock numeric,
  source         text not null default 'manual',
  updated_by     bigint references app_users(id) on delete set null,
  updated_at     timestamptz not null default now()
);
alter table pnl_month enable row level security;


-- Scan result shown to staff (green recorded / amber waiting or check / red duplicate or error)
-- and the earlier bill a duplicate matches.
alter table documents add column if not exists scan_state text;
alter table documents add column if not exists scan_note text;
alter table documents add column if not exists twin jsonb;
