-- Blank-form recognition: a versioned layout template can carry the printed header tokens of the blank form it was taught from.
-- Additive. Existing templates keep working (empty signature = legacy behaviour). Older versions stay for audit; only the
-- highest active version per template name is used for recognition.
begin;

alter table public.voiceup_field_collection_layout_templates
  add column if not exists header_signature text[] not null default '{}'::text[];

alter table public.voiceup_field_collection_layout_templates
  drop constraint if exists voiceup_fc_layout_template_signature_size;
alter table public.voiceup_field_collection_layout_templates
  add constraint voiceup_fc_layout_template_signature_size check (cardinality(header_signature) <= 60);

create index if not exists voiceup_fc_layout_templates_active_idx
  on public.voiceup_field_collection_layout_templates (workspace_id, campaign_id, active, template_name, version desc);

commit;
