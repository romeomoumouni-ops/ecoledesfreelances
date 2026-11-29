import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { runOpportunites } from '@/lib/opportunites';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Cron Vercel, ?token=CHARIOW_WEBHOOK_TOKEN, ou super admin connecté. */
async function autorise(req: NextRequest): Promise<boolean> {
  const auth = req.headers.get('authorization');
  if (process.env.CRON_SECRET && auth === `Bearer ${process.env.CRON_SECRET}`) return true;
  if (process.env.CHARIOW_WEBHOOK_TOKEN && req.nextUrl.searchParams.get('token') === process.env.CHARIOW_WEBHOOK_TOKEN) return true;
  const sb = createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return false;
  const { data: prof } = await sb.from('profiles').select('is_super_admin').eq('id', user.id).maybeSingle();
  return !!prof?.is_super_admin;
}

/**
 * Collecte des « Opportunités de missions hors plateforme » (Codeur, Freelancer, Remotive).
 * Tous les jours : nouvelles missions triées et résumées en français, missions fermées retirées.
 * Option : &deep=1 remonte ~10 jours en arrière (premier remplissage).
 */
export async function GET(req: NextRequest) {
  if (!(await autorise(req))) return NextResponse.json({ ok: false }, { status: 401 });
  const stats = await runOpportunites({ deep: req.nextUrl.searchParams.get('deep') === '1' });
  return NextResponse.json({ ok: true, ...stats });
}
