create extension if not exists supabase_vault with schema vault;

create function public.set_site_password(p_password text, p_hash text, p_admin uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  secret_id uuid;
begin
  if not exists (select 1 from public.admin_users where user_id = p_admin) then
    raise exception 'Administrator required';
  end if;

  -- Serialize password changes and commit the login hash and Vault value together.
  insert into public.site_settings (id, site_password_hash, updated_at, updated_by)
  values ('primary', p_hash, now(), p_admin)
  on conflict (id) do update set site_password_hash = excluded.site_password_hash,
    updated_at = excluded.updated_at, updated_by = excluded.updated_by;

  select id into secret_id from vault.secrets where name = 'studio_visitor_password';
  if secret_id is null then
    perform vault.create_secret(p_password, 'studio_visitor_password');
  else
    perform vault.update_secret(secret_id, p_password);
  end if;
end;
$$;

create function public.read_site_password()
returns table (password_value text, password_hash text)
language sql security definer set search_path = ''
as $$
  select v.decrypted_secret, s.site_password_hash
  from public.site_settings s
  join vault.decrypted_secrets v on v.name = 'studio_visitor_password'
  where s.id = 'primary';
$$;

revoke all on function public.set_site_password(text, text, uuid) from public, anon, authenticated;
revoke all on function public.read_site_password() from public, anon, authenticated;
grant execute on function public.set_site_password(text, text, uuid) to service_role;
grant execute on function public.read_site_password() to service_role;
