-- Campaign Studio uses CSS zoom percentages (100–220). Preserve stored ratios
-- and all other validation. No campaign, revision, grant or policy is rewritten.
do $studio_zoom$
declare
  validator regprocedure := 'public.voiceup_campaign_studio_validate_configuration(jsonb)'::regprocedure;
  original text := pg_get_functiondef(validator);
  previous_check constant text := $old$if (v#>>'{}')::numeric not between 0.1 and 5 then return false; end if;$old$;
  compatible_check constant text := $new$if (v#>>'{}')::numeric not between 0.1 and 5
      and (v#>>'{}')::numeric not between 100 and 220 then return false; end if;$new$;
  fixture jsonb := public.voiceup_campaign_studio_configuration(
    '{"title":"QA Petition","description":"Synthetic","appealContent":"QA","consentText":"QA only","requiredFields":["name","phone"]}'::jsonb);
  zoom numeric;
begin
  if strpos(original, compatible_check) = 0 then
    if cardinality(string_to_array(original, previous_check)) <> 2
       or strpos(original, 'heroImageZoom') = 0 then
      raise exception 'Unexpected Studio validator contract';
    end if;
    execute replace(original, previous_check, compatible_check);
  end if;
  foreach zoom in array array[0.1, 1.2, 5, 100, 120, 220] loop
    if public.voiceup_campaign_studio_validate_configuration(
       fixture || jsonb_build_object('heroImageZoom', zoom)) is not true then
      raise exception 'Studio zoom rejected %', zoom;
    end if;
  end loop;
  foreach zoom in array array[-1, 0, 6, 99, 221] loop
    if public.voiceup_campaign_studio_validate_configuration(
       fixture || jsonb_build_object('heroImageZoom', zoom)) is not false then
      raise exception 'Studio zoom accepted invalid %', zoom;
    end if;
  end loop;
  if public.voiceup_campaign_studio_validate_configuration(fixture || '{"heroImageZoom":"120"}') is not false
     or public.voiceup_campaign_studio_validate_configuration(fixture || '{"heroImageZoom":120,"goal":-1}') is not false then
    raise exception 'Studio configuration validation failed';
  end if;
end;
$studio_zoom$;
