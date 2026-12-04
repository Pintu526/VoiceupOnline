-- REVIEW ONLY. Requires P04.
begin;

do $$
declare
    v_table text;
    v_column text;
    v_role text;
    v_privilege text;
begin
    foreach v_table in array array[
        'voiceup_workspaces',
        'voiceup_public_campaign_index'
    ]
    loop
        for v_column in
            select column_name
            from information_schema.columns
            where table_schema = 'public'
              and table_name = v_table
        loop
            execute format(
                'revoke all privileges (%I) on table public.%I from public, anon, authenticated, service_role',
                v_column, v_table
            );

            foreach v_role in array array[
                'anon', 'authenticated', 'service_role'
            ]
            loop
                foreach v_privilege in array array[
                    'SELECT', 'INSERT', 'UPDATE', 'REFERENCES'
                ]
                loop
                    if v_role = 'service_role'
                       and v_privilege = 'SELECT' then

                        if not has_column_privilege(
                            v_role,
                            'public.' || v_table,
                            v_column,
                            v_privilege
                        ) then
                            raise exception
                                'P0 required service read missing: %.%',
                                v_table, v_column;
                        end if;

                    elsif has_column_privilege(
                        v_role,
                        'public.' || v_table,
                        v_column,
                        v_privilege
                    ) then
                        raise exception
                            'P0 forbidden column privilege: % %.% %',
                            v_role, v_table, v_column, v_privilege;
                    end if;
                end loop;
            end loop;
        end loop;
    end loop;
end;
$$;

rollback;