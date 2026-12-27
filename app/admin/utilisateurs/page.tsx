import { createClient } from '@/lib/supabase/server';
import UtilisateursClient from './UtilisateursClient';

export const dynamic = 'force-dynamic';

export type Membre = {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  is_admin: boolean;
  banned: boolean;
};

export type AccesDonne = {
  email: string;
  plan: string;
  payments_count: number;
  total_payments: number;
  access_until: string | null;
};

export type AccesManuel = {
  email: string;
  source: string | null;
  created_at: string;
};
export type AccesFormation = {
  email: string;
  source: string;
  amount: number | null;
  created_at: string;
};
// (types importés par UtilisateursClient)

export default async function AdminUsersPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Supabase plafonne chaque requête à 1000 lignes : on pagine TOUT (il y a
  // plus de 2 000 membres — sans ça, les derniers inscrits étaient invisibles).
  const PAGE = 1000;
  type ProfilRow = { id: string; email: string | null; full_name: string | null; avatar_url: string | null; is_admin: boolean; banned: boolean | null };
  const profiles: ProfilRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await supabase
      .from('profiles')
      .select('id, email, full_name, avatar_url, is_admin, banned')
      .order('created_at', { ascending: true })
      .range(from, from + PAGE - 1);
    profiles.push(...((data ?? []) as ProfilRow[]));
    if (!data || data.length < PAGE) break;
  }

  // Accès donnés (achats Chariow) — paginé aussi
  const acces: AccesDonne[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data } = await supabase
      .from('access_grants')
      .select('email, plan, payments_count, total_payments, access_until')
      .order('updated_at', { ascending: false })
      .range(from, from + PAGE - 1);
    acces.push(...((data ?? []) as AccesDonne[]));
    if (!data || data.length < PAGE) break;
  }

  // Accès donnés manuellement (hors paiement Chariow)
  const { data: manuels } = await supabase
    .from('allowed_emails')
    .select('email, source, created_at')
    .order('created_at', { ascending: false });

  // Accès « formation seule » (espace /mes-cours : cours sans accompagnement)
  const { data: formations } = await supabase
    .from('formation_grants')
    .select('email, source, amount, created_at')
    .order('created_at', { ascending: false })
    .limit(1000);

  return (
    <UtilisateursClient
      meId={user?.id ?? ''}
      formations={(formations ?? []) as AccesFormation[]}
      membres={(profiles ?? []) as Membre[]}
      acces={acces}
      manuels={(manuels ?? []) as AccesManuel[]}
    />
  );
}
