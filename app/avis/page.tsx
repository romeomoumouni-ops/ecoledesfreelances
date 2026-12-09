import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCurrentProfile } from '@/lib/user';
import { prettyName } from '@/lib/format';
import FeedbackForm from './FeedbackForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Ton avis compte — L’École des Freelances' };

/** Page temporaire de recueil de feedback : une question à la fois.
 *  Ouverte à tout élève connecté (même sans accès actif). Les admins voient
 *  un aperçu qui n'enregistre rien. */
export default async function AvisPage() {
  const profile = await getCurrentProfile();
  if (!profile) redirect('/connexion?next=/avis');

  const { data: existing } = await createClient()
    .from('feedback_responses')
    .select('user_id')
    .eq('user_id', profile.id)
    .maybeSingle();

  const firstName = (profile.full_name || prettyName(profile.email)).split(/\s+/)[0] || '';
  return <FeedbackForm userId={profile.id} firstName={firstName} alreadyAnswered={!!existing} preview={profile.is_admin} />;
}
