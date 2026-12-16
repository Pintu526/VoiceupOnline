-- Participant services: permanently record two Development permission corrections
-- that were verified manually. Narrow scope: exactly these two grants, nothing else.
--
-- Preserved by design (this migration does not touch them):
--   * existing RLS policies on public.voiceup_field_collection_batches
--   * restricted jurisdiction behaviour of voiceup_organise_path_contains callers
--   * anon / PUBLIC privileges (no grants or revokes are issued for them here)
--
-- Fails loudly if either object is missing, so schema drift is never hidden.
-- GRANT is idempotent; re-running this migration is safe.

DO $permission_sync$
BEGIN
  IF to_regclass('public.voiceup_field_collection_batches') IS NULL THEN
    RAISE EXCEPTION 'participant_services_permission_sync: table public.voiceup_field_collection_batches does not exist';
  END IF;

  IF to_regprocedure('public.voiceup_organise_path_contains(text[],text[])') IS NULL THEN
    RAISE EXCEPTION 'participant_services_permission_sync: function public.voiceup_organise_path_contains(text[],text[]) does not exist';
  END IF;

  GRANT SELECT ON public.voiceup_field_collection_batches TO authenticated;
  GRANT EXECUTE ON FUNCTION public.voiceup_organise_path_contains(text[], text[]) TO authenticated;
END
$permission_sync$;
