-- Acerto de contas linked to an expense (decided 08/12/2026).
--  * A received acerto (kind 'payback') can point at the expense it pays back (payback_of_id) and say how much of it
--    to discount (payback_cents, chosen by the user, at most the amount received). Unlinked paybacks stay as before:
--    neither income nor spending.
--  * transactions.paid_back_cents: on an expense, the sum of the acertos linked to it, kept by a trigger (never written
--    by the app). Spending counts the expense minus that, on the expense's own date and category.
--  * transactions.acerto: an expense the user paid to someone as their part of a bill that person paid (e.g. an MB Way
--    to a friend). It is still an expense in its category; the flag only labels it.
-- Split bills and shared flat bills already count only the user's part, so the app doesn't offer them as targets.

alter table public.transactions
  add column if not exists payback_of_id uuid references public.transactions on delete set null,
  add column if not exists payback_cents integer check (payback_cents > 0),
  add column if not exists paid_back_cents integer,
  add column if not exists acerto boolean not null default false;

alter table public.transactions drop constraint if exists transactions_payback_cents_check2;
alter table public.transactions
  add constraint transactions_payback_cents_check2 check (payback_cents is null or payback_cents <= amount_cents);

create index if not exists transactions_payback_of_id_idx on public.transactions (payback_of_id) where payback_of_id is not null;

-- keep paid_back_cents on the expenses a payback points (or pointed) at
create or replace function public.transactions_paid_back()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  ids uuid[];
begin
  if tg_op in ('UPDATE', 'DELETE') then ids := array[old.payback_of_id]; end if;
  if tg_op in ('INSERT', 'UPDATE') then ids := coalesce(ids, '{}') || new.payback_of_id; end if;
  update public.transactions t
  set paid_back_cents = nullif((
        select coalesce(sum(p.payback_cents), 0) from public.transactions p
        where p.payback_of_id = t.id and p.kind = 'payback' and p.payback_cents is not null), 0)
  where t.id = any(array_remove(ids, null));
  return null;
end $$;

drop trigger if exists transactions_paid_back on public.transactions;
create trigger transactions_paid_back after insert or delete or update of payback_of_id, payback_cents, kind on public.transactions
  for each row execute function public.transactions_paid_back();

-- Spending = the user's part (split_bills version) minus acertos received for the expense. Same columns as before.
create or replace view public.spend_facts with (security_invoker = true) as
  select x.user_id, x.date,
         case when x.split_people is null then round(x.total_cents * coalesce(x.share_pct, 100) / 100.0)::integer
              else round(x.total_cents::numeric * x.my_cents / nullif(x.consumed_sum, 0))::integer end as amount_cents,
         x.category_id, x.merchant_id, x.store_id, x.product_id, x.source, x.transaction_id
  from (
    select t.user_id, t.date, li.total_cents, li.consumed, t.share_pct, t.split_people, t.my_cents, li.category_id,
           t.merchant_id, t.store_id, li.product_id, t.source, t.id as transaction_id,
           sum(li.total_cents) filter (where li.consumed) over (partition by t.id) as consumed_sum
    from public.transactions t
    join public.line_items li on li.transaction_id = t.id
    where t.kind = 'expense'
  ) x
  where x.split_people is null or (x.consumed and x.consumed_sum > 0)
  union all
  select t.user_id, t.date,
         coalesce(t.my_cents, round(t.amount_cents * coalesce(t.share_pct, 100) / 100.0)::integer), t.category_id,
         t.merchant_id, t.store_id, null, t.source, t.id
  from public.transactions t
  where t.kind = 'expense'
    and (not exists (select 1 from public.line_items li where li.transaction_id = t.id)
         or (t.split_people is not null and coalesce((select sum(li.total_cents) from public.line_items li
                                                      where li.transaction_id = t.id and li.consumed), 0) <= 0))
  union all
  select r.user_id, r.date,
         -(case when o.split_people is not null then round(r.amount_cents::numeric * o.my_cents / nullif(o.amount_cents, 0))
                else round(r.amount_cents * coalesce(o.share_pct, 100) / 100.0) end)::integer,
         o.category_id, o.merchant_id, o.store_id, null, r.source, r.id
  from public.transactions r
  join public.transactions o on o.id = r.refund_of_id
  where r.kind = 'refund'
  union all
  -- acertos received: on the expense (its date, category and id), so drill-downs show the expense at its net amount
  select t.user_id, t.date, -t.paid_back_cents, t.category_id, t.merchant_id, t.store_id, null, t.source, t.id
  from public.transactions t
  where t.kind = 'expense' and t.paid_back_cents > 0;
