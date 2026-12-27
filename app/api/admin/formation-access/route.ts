import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { sendFormationWelcomeEmail } from '@/lib/email';

export const dynamic = 'force-dynamic';

/**
 * Accès « formation seule » donné à la main par un admin (paiement reçu hors
 * Chariow, cadeau, test…). La personne n'aura QUE l'espace /mes-cours : cours,
 * tableau de bord, objectif, Super Coach, AI Post Maker, opportunités — sans
 * l'accompagnement. Envoie l'e-mail de bienvenue de la formation.
 */
export async function POST(req: NextRequest) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: 'Non connecté.' }, { status: 401 });

  const { data: prof } = await supabase.from('profiles').select('is_admin').eq('id', user.id).maybeSingle();
  if (!prof?.is_admin) return NextResponse.json({ error: 'Réservé aux administrateurs.' }, { status: 403 });

  let body: { email?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Requête invalide.' }, { status: 400 });
  }
  const email = (body.email ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return NextResponse.json({ error: 'Adresse e-mail invalide.' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('admin_formation_grant', { p_email: email });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const r = data as { status?: string; has_full?: boolean } | null;
  if (r?.status === 'already') return NextResponse.json({ ok: true, already: true });

  // A-t-elle déjà un compte ? (l'e-mail dit « connecte-toi » plutôt que « crée ton compte »)
  const { data: existing } = await supabase.from('profiles').select('id').ilike('email', email).maybeSingle();
  const mail = await sendFormationWelcomeEmail(email, !!existing);
  return NextResponse.json({ ok: true, hasFull: r?.has_full === true, emailSent: mail.ok });
}
