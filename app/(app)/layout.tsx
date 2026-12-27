import { redirect } from 'next/navigation';
import AppShell from '@/components/AppShell';
import OnboardingModal from '@/components/OnboardingModal';
import { ONBOARDING_SINCE } from '@/lib/onboarding';
import { getCurrentProfile, getMySpace, isFormationPreview } from '@/lib/user';
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// Tous les canaux de l'onglet « Communauté » (témoignages inclus désormais).
const COMMUNAUTE_CHANNELS = ['annonces', 'membres', 'victoires', 'challenge', 'ressources', 'temoignages'];

type Shell = {
  access: { active?: boolean; plan?: string; payments_count?: number; total_payments?: number } | null;
  contact_unread: number;
  suivi_unread: number;
  ann_unread: number;
  perso_unread: number;
  communaute_unread: number;
  needs_onboarding: boolean;
};

export default async function AppGroupLayout({ children }: { children: React.ReactNode }) {
  // Profil + (accès payé, toutes les pastilles, questionnaire d'accueil) EN
  // PARALLÈLE : un seul aller-retour vers la base au lieu d'une dizaine.
  const supabase = createClient();
  const [profile, { data: shellRaw }] = await Promise.all([
    getCurrentProfile(),
    supabase.rpc('my_shell', { p_channels: COMMUNAUTE_CHANNELS, p_onboarding_since: ONBOARDING_SINCE }),
  ]);
  if (!profile) redirect('/connexion');
  const shell = (shellRaw ?? null) as Shell | null;

  // Garde-fou paiement (secours — le middleware redirige déjà avant tout
  // rendu) : sans accès actif, direction la page de blocage /acces.
  // On récupère aussi le plan pour le bouton « Payer ma tranche » (2x/3x/6x).
  let installment: { plan: string; paymentsCount: number; totalPayments: number } | null = null;
  // Compte « formation seule » (acheté sans accompagnement) : menu réduit,
  // ni coachs, ni lives, ni suivi, ni communauté.
  let formationOnly = false;
  if (!profile.is_admin) {
    const a = shell?.access ?? null;
    if (a?.active !== true) {
      // Pas d'accès au programme complet : a-t-il acheté la formation seule ?
      if ((await getMySpace()) === 'formation') formationOnly = true;
      else redirect('/acces');
    }
    // Membre en 2x/3x/6x qui n'a pas fini de payer → bouton de règlement de tranche.
    if (
      !formationOnly &&
      a &&
      (a.plan === '2x' || a.plan === '3x' || a.plan === '6x') &&
      typeof a.payments_count === 'number' &&
      typeof a.total_payments === 'number' &&
      a.payments_count < a.total_payments
    ) {
      installment = { plan: a.plan, paymentsCount: a.payments_count, totalPayments: a.total_payments };
    }
  }

  // Aperçu admin : un compte à accès complet voit l'espace « formation seule »
  // exactement comme un acheteur (menu réduit, sans lien admin), avec un
  // bandeau pour en sortir.
  const formationPreview = !formationOnly && isFormationPreview();
  if (formationPreview) {
    formationOnly = true;
    installment = null;
  }

  const contactUnread = formationOnly ? 0 : shell?.contact_unread ?? 0;
  const suiviUnread = formationOnly ? 0 : shell?.suivi_unread ?? 0;
  const communauteUnread = formationOnly ? 0 : shell?.communaute_unread ?? 0;
  // Questionnaire d'accueil : nouveaux comptes (créés après le lancement) qui
  // n'ont pas encore répondu. Jamais pour les admins.
  // Pas pour la formation seule non plus (le questionnaire parle de l'accompagnement).
  const needsOnboarding = !profile.is_admin && !formationOnly && !isFormationPreview() && !!shell?.needs_onboarding;
  // Cloche = annonces de l'équipe + interactions personnelles (like/commentaire/réponse)
  const notifUnread = formationOnly ? 0 : (shell?.ann_unread ?? 0) + (shell?.perso_unread ?? 0);

  return (
    <AppShell
      profile={{
        id: profile.id,
        name: profile.full_name,
        handle: profile.handle,
        email: profile.email,
        avatarUrl: profile.avatar_url,
        isAdmin: profile.is_admin && !formationPreview,
      }}
      contactUnread={contactUnread}
      suiviUnread={suiviUnread}
      notifUnread={notifUnread}
      communauteUnread={communauteUnread}
      installment={installment}
      formationOnly={formationOnly}
      formationPreview={formationPreview}
    >
      {needsOnboarding && <OnboardingModal userId={profile.id} firstName={profile.full_name.split(' ')[0]} />}
      {children}
    </AppShell>
  );
}
