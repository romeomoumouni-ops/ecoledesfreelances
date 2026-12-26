import { NextRequest, NextResponse } from 'next/server';
import { sendAccessHelpEmail } from '@/lib/email';

export const dynamic = 'force-dynamic';

/**
 * Envoi manuel d'un rappel d'accès à une personne qui a payé mais dit ne pas
 * avoir reçu ses accès. Protégé par le token applicatif :
 * ?token=CHARIOW_WEBHOOK_TOKEN&to=email&prenom=…&compte=1 (compte déjà créé) ou 0.
 */
export async function GET(req: NextRequest) {
  const expected = process.env.CHARIOW_WEBHOOK_TOKEN;
  const q = req.nextUrl.searchParams;
  if (!expected || q.get('token') !== expected) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const to = (q.get('to') ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
    return NextResponse.json({ ok: false, error: 'Adresse invalide.' }, { status: 400 });
  }
  const compte = q.get('compte');
  if (compte !== '0' && compte !== '1') {
    return NextResponse.json({ ok: false, error: 'Préciser compte=1 ou compte=0.' }, { status: 400 });
  }
  const res = await sendAccessHelpEmail(to, (q.get('prenom') ?? '').slice(0, 60), compte === '1');
  return NextResponse.json({ ok: res.ok, error: res.error, to });
}
