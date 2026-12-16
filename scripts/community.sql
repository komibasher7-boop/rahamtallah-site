-- RAHAMTALLAH: public ratings + comments. Visitors only go through these functions (no direct table access).
create table if not exists public.comments (
  id bigint generated always as identity primary key,
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{2,140}$'),
  name text not null check (char_length(name) between 1 and 40),
  body text not null check (char_length(body) between 2 and 1500),
  lang text default 'ar',
  voter text,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists comments_slug on public.comments (slug, created_at desc) where not hidden;
create table if not exists public.ratings (
  slug text not null check (slug ~ '^[a-z0-9][a-z0-9-]{2,140}$'),
  voter text not null check (char_length(voter) between 8 and 64),
  stars smallint not null check (stars between 1 and 5),
  updated_at timestamptz not null default now(),
  primary key (slug, voter)
);
alter table public.comments enable row level security;
alter table public.ratings enable row level security;
revoke all on public.comments, public.ratings from anon, authenticated;

create or replace function public.article_meta(p_slug text) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'avg', (select round(avg(stars)::numeric, 2) from ratings where slug = p_slug),
    'n', (select count(*) from ratings where slug = p_slug),
    'comments', coalesce((select json_agg(c order by c.created_at desc) from (
      select id, name, body, created_at from comments where slug = p_slug and not hidden order by created_at desc limit 200) c), '[]'::json));
$$;

create or replace function public.rate(p_slug text, p_voter text, p_stars int) returns json
language plpgsql security definer set search_path = public as $$
begin
  insert into ratings (slug, voter, stars) values (p_slug, p_voter, p_stars)
  on conflict (slug, voter) do update set stars = excluded.stars, updated_at = now();
  return article_meta(p_slug);
end $$;

create or replace function public.add_comment(p_slug text, p_name text, p_body text, p_lang text, p_voter text) returns json
language plpgsql security definer set search_path = public as $$
declare b text := btrim(p_body); n text := btrim(p_name);
begin
  if b ~* '(https?://|www\.|\.com\b|\.net\b|t\.me/|wa\.me/)' then raise exception 'links are not allowed'; end if;
  if b ~* '(casino|viagra|porn|bet365|1xbet|crypto ?giveaway)' then raise exception 'not allowed'; end if;
  if (select count(*) from comments where voter = p_voter and created_at > now() - interval '10 minutes') >= 3 then raise exception 'slow down'; end if;
  if (select count(*) from comments where slug = p_slug and created_at > now() - interval '1 hour') >= 60 then raise exception 'busy'; end if;
  if exists (select 1 from comments where voter = p_voter and body = b and created_at > now() - interval '1 day') then raise exception 'duplicate'; end if;
  insert into comments (slug, name, body, lang, voter) values (p_slug, left(n, 40), left(b, 1500), left(coalesce(p_lang, 'ar'), 8), left(p_voter, 64));
  return article_meta(p_slug);
end $$;

revoke all on function public.article_meta(text), public.rate(text, text, int), public.add_comment(text, text, text, text, text) from public;
grant execute on function public.article_meta(text), public.rate(text, text, int), public.add_comment(text, text, text, text, text) to anon;
