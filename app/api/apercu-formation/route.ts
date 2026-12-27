import { NextRequest, NextResponse } from 'next/server';
import { getCurrentProfile } from '@/lib/user';
import { FORMATION_LOGIN, PREVIEW_COOKIE } from '@/lib/space';

export const dynamic = 'force-dynamic';

/**
 * Aperçu de l'espace « formation seule » pour un ADMIN : il voit la plateforme
 * exactement comme un acheteur de la formation (menu réduit, pages
 * d'accompagnement fermées), avec son propre compte.
 *
 *   /api/apercu-formation          → active l'aperçu (admins uniquement)
 *   /api/apercu-formation?off=1    → le quitte
 *
 * Le cookie ne fait que restreindre l'affichage ; il n'ouvre aucun droit.
 * Un compte non admin est simplement renvoyé à sa destination.
 */
export async function GET(req: NextRequest) {
  const url = req.nextUrl.clone();
  const off = url.searchParams.get('off') === '1';
  const n = url.searchParams.get('next');
  const next = n && n.startsWith('/') && !n.startsWith('//') ? n : '/tableau-de-bord';
  url.search = '';

  const profile = await getCurrentProfile();
  if (!profile) {
    url.pathname = FORMATION_LOGIN;
    return NextResponse.redirect(url);
  }

  if (off) {
    url.pathname = '/tableau-de-bord';
    const res = NextResponse.redirect(url);
    res.cookies.delete(PREVIEW_COOKIE);
    return res;
  }

  // `next` peut contenir une requête (?…) : on la sépare du chemin.
  const [pathname, search] = next.split('?');
  url.pathname = pathname;
  url.search = search ? `?${search}` : '';
  const res = NextResponse.redirect(url);
  if (profile.is_admin) {
    res.cookies.set(PREVIEW_COOKIE, 'formation', {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 12,
    });
  }
  return res;
}
