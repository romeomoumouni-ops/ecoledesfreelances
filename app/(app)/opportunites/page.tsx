import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import type { Opportunity } from '@/lib/opportunites-meta';
import OpportunitesClient from './OpportunitesClient';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Opportunités de missions hors plateforme' };

export default async function OpportunitesPage() {
  const supabase = createClient();
  const { data } = await supabase
    .from('mission_opportunities')
    .select('id, source, url, title, summary, category, skills, level, language, budget, budget_fcfa, bids_count, published_at, first_seen_at, pinned')
    .eq('status', 'active')
    .order('published_at', { ascending: false })
    .limit(1000);
  const items = (data ?? []) as Opportunity[];
  const lastUpdate = items.reduce((m, o) => (o.first_seen_at > m ? o.first_seen_at : m), '');
  return <OpportunitesClient items={items} lastUpdate={lastUpdate || null} />;
}
