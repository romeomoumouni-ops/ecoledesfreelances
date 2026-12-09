import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { getCurrentProfile } from '@/lib/user';
import type { FeedbackRow } from '@/lib/feedback';
import AvisClient from './AvisClient';

export const dynamic = 'force-dynamic';

/** Onglet super admin : réponses au questionnaire de satisfaction (/avis) + synthèse en temps réel. */
export default async function AvisAdminPage() {
  const profile = await getCurrentProfile();
  if (!profile) redirect('/connexion');
  if (!profile.is_super_admin) redirect('/admin');

  const supabase = createClient();
  const rows: FeedbackRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase
      .from('feedback_responses')
      .select('*')
      .order('created_at', { ascending: false })
      .range(from, from + 999);
    rows.push(...((data ?? []) as FeedbackRow[]));
    if (!data || data.length < 1000) break;
  }

  const ids = rows.map((r) => r.user_id);
  const people = new Map<string, { full_name: string | null; email: string | null }>();
  for (let i = 0; i < ids.length; i += 500) {
    const { data } = await supabase.from('profiles').select('id, full_name, email').in('id', ids.slice(i, i + 500));
    for (const p of data ?? []) people.set(p.id, { full_name: p.full_name, email: p.email });
  }
  for (const r of rows) {
    const p = people.get(r.user_id);
    r.full_name = p?.full_name ?? null;
    r.email = p?.email ?? null;
  }

  return <AvisClient rows={rows} />;
}
