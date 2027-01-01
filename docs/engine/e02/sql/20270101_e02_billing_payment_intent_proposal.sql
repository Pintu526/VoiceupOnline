-- E02 isolated proposed SQL. Not a migration. Execute only against a temporary local database.
-- This proposal binds one exact bill to one payment intent and settles atomically.

create schema if not exists e02_proposed;

create table e02_proposed.bill (
  tenant_id uuid not null,
  bill_id uuid primary key,
  subscription_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'due' check (status in ('due', 'paid', 'withdrawn')),
  period_start timestamptz not null,
  period_end timestamptz not null
);

create table e02_proposed.payment_intent (
  tenant_id uuid not null,
  intent_id uuid primary key,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'created' check (status in ('created', 'pending', 'succeeded', 'expired', 'failed')),
  expires_at timestamptz not null
);

create table e02_proposed.billing_payment_intent (
  tenant_id uuid not null,
  bill_id uuid not null references e02_proposed.bill(bill_id),
  intent_id uuid not null references e02_proposed.payment_intent(intent_id),
  amount_minor bigint not null,
  currency text not null,
  associated_at timestamptz not null default now(),
  primary key (tenant_id, bill_id),
  unique (tenant_id, intent_id)
);

create table e02_proposed.subscription (
  tenant_id uuid not null,
  subscription_id uuid primary key,
  period_end timestamptz not null
);

create table e02_proposed.settlement_event (
  tenant_id uuid not null,
  callback_id text primary key,
  provider_event_id text not null,
  intent_id uuid not null,
  bill_id uuid not null,
  event_type text not null,
  amount_minor bigint not null,
  currency text not null,
  result text not null,
  received_at timestamptz not null default now(),
  unique (tenant_id, provider_event_id)
);

create table e02_proposed.settlement (
  tenant_id uuid not null,
  settlement_id uuid primary key default gen_random_uuid(),
  bill_id uuid not null,
  intent_id uuid not null,
  amount_minor bigint not null,
  currency text not null,
  settled_at timestamptz not null default now(),
  unique (tenant_id, bill_id),
  unique (tenant_id, intent_id)
);

create table e02_proposed.subscription_extension (
  tenant_id uuid not null,
  extension_id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null,
  settlement_id uuid not null,
  period_from timestamptz not null,
  period_to timestamptz not null,
  unique (tenant_id, settlement_id)
);

create function e02_proposed.associate_billing_intent(
  p_tenant_id uuid, p_bill_id uuid, p_intent_id uuid
) returns boolean language plpgsql as $$
declare b e02_proposed.bill; i e02_proposed.payment_intent;
begin
  select * into b from e02_proposed.bill where bill_id = p_bill_id for update;
  select * into i from e02_proposed.payment_intent where intent_id = p_intent_id for update;
  if b.bill_id is null or i.intent_id is null or b.tenant_id <> p_tenant_id or i.tenant_id <> p_tenant_id then raise exception 'tenant_or_record_not_found'; end if;
  if b.status <> 'due' or i.status not in ('created','pending') or i.expires_at <= now() then raise exception 'intent_or_bill_not_associable'; end if;
  if b.amount_minor <> i.amount_minor or b.currency <> i.currency then raise exception 'bill_intent_mismatch'; end if;
  insert into e02_proposed.billing_payment_intent(tenant_id,bill_id,intent_id,amount_minor,currency)
  values(p_tenant_id,p_bill_id,p_intent_id,b.amount_minor,b.currency)
  on conflict (tenant_id,bill_id) do update set intent_id = excluded.intent_id
  where e02_proposed.billing_payment_intent.intent_id = excluded.intent_id;
  if not found then raise exception 'bill_already_associated'; end if;
  return true;
end $$;

create function e02_proposed.settle_callback(
  p_tenant_id uuid,
  p_callback_id text,
  p_intent_id uuid,
  p_event_type text,
  p_amount_minor bigint,
  p_currency text,
  p_provider_event_id text
) returns text language plpgsql as $$
declare
  i e02_proposed.payment_intent;
  b e02_proposed.bill;
  a e02_proposed.billing_payment_intent;
  s e02_proposed.subscription;
  v_period_from timestamptz;
begin
  if p_event_type <> 'payment.captured' then raise exception 'unsupported_event'; end if;
  if exists(select 1 from e02_proposed.settlement_event where callback_id = p_callback_id) then return 'replayed'; end if;
  select * into i from e02_proposed.payment_intent where intent_id = p_intent_id for update;
  if i.intent_id is null or i.tenant_id <> p_tenant_id then raise exception 'tenant_or_intent_not_found'; end if;
  select * into a from e02_proposed.billing_payment_intent where tenant_id = p_tenant_id and intent_id = p_intent_id;
  if a.intent_id is null then raise exception 'bill_intent_association_not_found'; end if;
  select * into b from e02_proposed.bill where bill_id = a.bill_id for update;
  if b.bill_id is null or b.tenant_id <> p_tenant_id then raise exception 'tenant_or_bill_not_found'; end if;
  if i.expires_at <= now() then raise exception 'intent_expired'; end if;
  if i.status = 'succeeded' then
    begin
      insert into e02_proposed.settlement_event(tenant_id,callback_id,provider_event_id,intent_id,bill_id,event_type,amount_minor,currency,result)
      values(p_tenant_id,p_callback_id,p_provider_event_id,p_intent_id,b.bill_id,p_event_type,p_amount_minor,p_currency,'replayed')
      on conflict (callback_id) do nothing;
    exception when unique_violation then
      return 'replayed';
    end;
    return 'replayed';
  end if;
  if i.status not in ('created','pending') then raise exception 'intent_not_settleable'; end if;
  if p_amount_minor <> b.amount_minor or p_amount_minor <> i.amount_minor or p_currency <> b.currency or p_currency <> i.currency then raise exception 'amount_or_currency_mismatch'; end if;
  if b.status <> 'due' then raise exception 'bill_not_due'; end if;
  select * into s from e02_proposed.subscription where tenant_id = p_tenant_id and subscription_id = b.subscription_id for update;
  if s.subscription_id is null then raise exception 'subscription_not_found'; end if;
  begin
    insert into e02_proposed.settlement_event(tenant_id,callback_id,provider_event_id,intent_id,bill_id,event_type,amount_minor,currency,result)
    values(p_tenant_id,p_callback_id,p_provider_event_id,p_intent_id,b.bill_id,p_event_type,p_amount_minor,p_currency,'applied');
    update e02_proposed.payment_intent set status='succeeded' where intent_id=p_intent_id;
    update e02_proposed.bill set status='paid' where bill_id=b.bill_id;
    insert into e02_proposed.settlement(tenant_id,bill_id,intent_id,amount_minor,currency)
    values(p_tenant_id,b.bill_id,p_intent_id,p_amount_minor,p_currency);
    v_period_from := s.period_end;
    update e02_proposed.subscription set period_end = greatest(s.period_end, now()) + interval '1 month'
    where tenant_id=p_tenant_id and subscription_id=b.subscription_id
    returning period_end into s.period_end;
    insert into e02_proposed.subscription_extension(tenant_id,subscription_id,settlement_id,period_from,period_to)
    select p_tenant_id,b.subscription_id,settlement_id,v_period_from,s.period_end
    from e02_proposed.settlement where tenant_id=p_tenant_id and bill_id=b.bill_id;
  exception when unique_violation then
    return 'replayed';
  end;
  return 'applied';
end $$;
