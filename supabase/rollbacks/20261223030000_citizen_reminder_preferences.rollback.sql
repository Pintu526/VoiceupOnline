begin;
drop function if exists public.voiceup_save_my_reminder_preference(text, text, text, text, boolean, integer);
drop function if exists public.voiceup_get_my_reminder_preferences(text, text);
drop table if exists public.voiceup_citizen_reminder_preferences;
commit;
