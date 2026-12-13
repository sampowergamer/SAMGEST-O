-- SAM Gestão 2.3.1. Novas indicações em pausa. Preserva histórico e benefícios anteriores.
begin;
update public.sam23_referral_settings set enabled=false where id;
revoke execute on function public.sam23_claim_referral(text),public.sam23_configure_referrals(boolean,numeric),
  public.sam24_configure_referrals(boolean,numeric,text) from public,anon,authenticated;
update public.sam22_platform_settings set release_version='2.3.1' where id;
notify pgrst, 'reload schema';
commit;
