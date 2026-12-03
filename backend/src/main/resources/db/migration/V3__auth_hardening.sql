-- Login throttling that survives restarts / free-tier sleep, and a marker so a password change invalidates older tokens.
create table login_throttle (
  key          text primary key,                 -- 'u:<username>' or 'ip:<address>|<username>'
  failures     int         not null default 0,
  window_start timestamptz not null default now(),
  locked_until timestamptz
);
alter table app_user add column password_changed_at timestamptz not null default now();
