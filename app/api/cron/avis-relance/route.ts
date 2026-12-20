import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { avisEmail, sendBatchPersonalized, sendDetailed } from '@/lib/email';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Campagne « Ton avis » : e-mail à tous les élèves (compte + accès) qui n'ont
// pas encore répondu au questionnaire /avis. Heures du Bénin (UTC+1) :
// jeu. 10 déc. 9 h et 19 h, ven. 11 déc. 9 h et 19 h, sam. 12 déc. 9 h.
// Le cron repasse 1 h après chaque envoi pour rattraper d'éventuels restes
// (chaque élève ne reçoit qu'une fois chaque vague ; ceux qui ont répondu
// ne reçoivent plus rien).
const WAVES: Record<string, number> = {
  '2026-12-10-matin': 1,
  '2026-12-10-soir': 2,
  '2026-12-11-matin': 3,
  '2026-12-11-soir': 4,
  '2026-12-12-matin': 5,
};

function currentWave(now = new Date()): number | null {
  const benin = new Date(now.getTime() + 60 * 60 * 1000); // UTC+1
  const day = benin.toISOString().slice(0, 10);
  const moment = benin.getUTCHours() < 14 ? 'matin' : 'soir';
  return WAVES[`${day}-${moment}`] ?? null;
}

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

/** Options : &dry=1 (compte sans envoyer) · &test=email ou &test=me (les 5 versions à cette adresse) · &wave=N (forcer une vague). */
export async function GET(req: NextRequest) {
  if (!(await autorise(req))) return NextResponse.json({ ok: false }, { status: 401 });
  const sp = req.nextUrl.searchParams;
  let test = (sp.get('test') ?? '').trim().toLowerCase();
  // &test=me : envoie les 5 versions à l'adresse du super admin connecté
  if (test === 'me') {
    const { data: { user } } = await createClient().auth.getUser();
    test = (user?.email ?? '').toLowerCase();
    if (!test) return NextResponse.json({ ok: false, error: 'non connecté' }, { status: 400 });
  }

  if (test) {
    const r = [];
    for (let w = 1; w <= 5; w++) {
      const { subject, html } = avisEmail(w, 'Roméo');
      r.push((await sendDetailed(test, `[Test vague ${w}] ${subject}`, html)).error ?? 'envoyé');
      await new Promise((res) => setTimeout(res, 600));
    }
    return NextResponse.json({ ok: true, resultats: r });
  }

  const forced = Number(sp.get('wave'));
  const wave = forced >= 1 && forced <= 5 ? forced : currentWave();
  if (!wave) return NextResponse.json({ ok: true, skipped: 'aucune vague prévue à cette heure' });

  const supabase = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
    // Vercel met en cache les lectures de la base : on l'interdit (sinon listes figées).
    global: { fetch: (url: RequestInfo | URL, opts?: RequestInit) => fetch(url, { ...opts, cache: 'no-store' }) },
  });
  const secret = process.env.CHARIOW_GRANT_SECRET;
  // La base renvoie 1 000 lignes max par lecture : on lit par pages.
  const people: { user_id: string; email: string; prenom: string }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .rpc('feedback_people', { p_secret: secret, p_wave: wave })
      .range(from, from + 999);
    if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    people.push(...((data ?? []) as typeof people));
    if (!data || data.length < 1000) break;
  }
  if (sp.get('dry') === '1') return NextResponse.json({ ok: true, dry: true, wave, count: people.length });

  let sent = 0;
  let lastError: string | undefined;
  // Par paquets de 500 : on enregistre les envois au fur et à mesure.
  for (let i = 0; i < people.length; i += 500) {
    const part = people.slice(i, i + 500);
    const r = await sendBatchPersonalized(part.map((p) => ({ to: p.email, ...avisEmail(wave, p.prenom ?? '') })));
    const ids = r.okIndexes.map((k) => part[k].user_id);
    if (ids.length) await supabase.rpc('feedback_mark', { p_secret: secret, p_wave: wave, p_user_ids: ids });
    sent += ids.length;
    lastError ??= r.error;
    if (r.stopped) break;
  }
  return NextResponse.json({ ok: true, wave, count: people.length, sent, error: lastError });
}
