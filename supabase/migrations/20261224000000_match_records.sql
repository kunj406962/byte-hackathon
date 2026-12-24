-- Player ratings and match results. Plain Postgres: runs on Supabase, Neon, Render or a laptop.
-- Only the match server touches these tables. They live outside `public`, so Supabase's REST API
-- never exposes them, and row level security denies every role without a policy.
create schema if not exists swarm;
revoke all on schema swarm from public;

create table swarm.players (
  id uuid primary key,
  name text not null check (char_length(name) between 1 and 16),
  rating integer not null default 1000,
  -- Ranked duels only.
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  draws integer not null default 0 check (draws >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index players_leaderboard_idx on swarm.players (rating desc, id)
  where wins + losses + draws > 0;

create table swarm.matches (
  id uuid primary key,
  ranked boolean not null,
  biome text not null,
  reason text not null check (reason in ('time', 'elimination', 'forfeit')),
  ticks integer not null check (ticks >= 0),
  -- The full match setup, seed included.
  config jsonb not null,
  population jsonb not null,
  ended_at timestamptz not null default now()
);

create table swarm.match_players (
  match_id uuid not null references swarm.matches (id) on delete cascade,
  player_id uuid not null references swarm.players (id) on delete cascade,
  species_id text not null,
  outcome text not null check (outcome in ('win', 'loss', 'draw')),
  rating_change integer not null default 0,
  primary key (match_id, player_id)
);

create index match_players_player_idx on swarm.match_players (player_id);

alter table swarm.players enable row level security;
alter table swarm.matches enable row level security;
alter table swarm.match_players enable row level security;

-- Grant this role to the login the server uses. It can add results but never delete them.
do $$
begin
  if not exists (select from pg_roles where rolname = 'swarm_server') then
    create role swarm_server nologin;
  end if;
end $$;
grant usage on schema swarm to swarm_server;
grant select, insert, update on swarm.players to swarm_server;
grant select, insert on swarm.matches, swarm.match_players to swarm_server;

create policy server_players on swarm.players
  to swarm_server using (true) with check (true);
create policy server_matches on swarm.matches
  to swarm_server using (true) with check (true);
create policy server_match_players on swarm.match_players
  to swarm_server using (true) with check (true);
