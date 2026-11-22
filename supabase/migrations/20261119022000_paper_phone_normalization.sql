BEGIN;

-- Keep the Coordinator's Indian-mobile normalizer unchanged. Field Collection
-- and public signing instead use the same public phone identity contract.
-- Replace only the reviewed statements in the existing approval RPC so its
-- authorization, workspace lock, consent and audit behavior remain intact.
-- Abort rather than silently patch a different version of that RPC.
DO $migration$
DECLARE
  v_oid regprocedure := to_regprocedure(
    'public.approve_voiceup_scan_review_item(text,text,text,integer,text,text,text,text,jsonb,jsonb,jsonb)'
  );
  v_definition text;
  v_old text;
  v_new text;
  v_pair integer;
  v_old_statements text[] := ARRAY[
    'v_normalized_phone := public.voiceup_normalize_indian_phone(p_supporter_fields ->> ''phone'');',
    'supporter.normalized_phone = v_normalized_phone',
    'public.voiceup_normalize_indian_phone(signer ->> ''phone'') = v_normalized_phone'
  ];
  v_new_statements text[] := ARRAY[
    'v_normalized_phone := public.voiceup_normalize_public_phone(p_supporter_fields ->> ''phone'');',
    'public.voiceup_normalize_public_phone(coalesce(nullif(btrim(supporter.raw_fields ->> ''phone''), ''''), supporter.normalized_phone)) = v_normalized_phone',
    'public.voiceup_normalize_public_phone(signer ->> ''phone'') = v_normalized_phone'
  ];
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'Paper approval RPC is missing; phone normalization migration aborted';
  END IF;
  IF to_regprocedure('public.voiceup_normalize_public_phone(text)') IS NULL THEN
    RAISE EXCEPTION 'Public phone normalizer is missing; phone normalization migration aborted';
  END IF;

  v_definition := pg_get_functiondef(v_oid);
  FOR v_pair IN 1..array_length(v_old_statements, 1) LOOP
    v_old := v_old_statements[v_pair];
    v_new := v_new_statements[v_pair];
    IF (length(v_definition) - length(replace(v_definition, v_old, ''))) <> length(v_old) THEN
      RAISE EXCEPTION 'Paper approval RPC has an unexpected definition at phone normalization step %', v_pair;
    END IF;
    v_definition := replace(v_definition, v_old, v_new);
  END LOOP;

  EXECUTE v_definition;
END;
$migration$;

COMMIT;
