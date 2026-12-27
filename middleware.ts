import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { SUPABASE_JWKS } from '@/lib/supabase/jwks';
import { FORMATION_LOGIN, PREVIEW_COOKIE, PREVIEW_ON, SPACE_COOKIE, isFormationPath } from '@/lib/space';

// /mes-cours = page de connexion de l'espace « formation seule ».
const AUTH_PATHS = ['/connexion', '/inscription', FORMATION_LOGIN];
// Pages publiques accessibles SANS compte (page de vente, assistant d'accès ; /support redirige vers /assistance).
const PUBLIC_PATHS = ['/paiement', '/support', '/assistance'];
// Pages qui demandent un compte mais PAS d'accès payé actif (feedback temporaire).
const NO_ACCESS_CHECK_PATHS = ['/avis'];

// Mémo signé « accès payé actif » (10 min) : évite d'interroger la base à
// chaque clic. Lié au compte (id) et signé côté serveur → infalsifiable.
// La coque de l'appli revérifie de toute façon l'accès à chaque chargement.
const ACCESS_COOKIE = 'edf_acc';
const ACCESS_TTL_MS = 10 * 60 * 1000;
const ROLE_COOKIE = 'edf_role';

async function hmac(data: string): Promise<string | null> {
  const secret = process.env.CHARIOW_GRANT_SECRET;
  if (!secret) return null;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret + ':access-cache'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Le mémo porte aussi l'espace du compte : f = accès complet, c = formation
// seule (cours sans accompagnement). Signé → impossible de se « promouvoir ».
async function accessCookieSpace(value: string | undefined, uid: string): Promise<'full' | 'formation' | null> {
  if (!value) return null;
  const [id, exp, scope, sig] = value.split('.');
  if (id !== uid || !exp || !sig || (scope !== 'f' && scope !== 'c') || Number(exp) < Date.now()) return null;
  const expected = await hmac(`${id}.${exp}.${scope}`);
  if (!expected || expected !== sig) return null;
  return scope === 'c' ? 'formation' : 'full';
}

export async function middleware(request: NextRequest) {
  // Les routes API (webhooks…) gèrent leur propre authentification (token) :
  // on ne les redirige jamais vers la page de connexion.
  if (request.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const path = request.nextUrl.pathname;
  const isAuthPage = AUTH_PATHS.some((p) => path.startsWith(p));
  const isPublic = isAuthPage || PUBLIC_PATHS.some((p) => path === p || path.startsWith(p + '/'));
  const skipAccess = NO_ACCESS_CHECK_PATHS.includes(path);

  // Compte vérifié SUR PLACE (signature du jeton contrôlée avec la clé publique
  // Supabase) : plus d'aller-retour vers le serveur d'authentification.
  // Le jeton expiré est rafraîchi automatiquement au passage.
  type Access = { active?: boolean; space?: string } | null;
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims(undefined, { keys: SUPABASE_JWKS });
  let uid = (claimsData?.claims?.sub as string | undefined) ?? null;
  // Filet de sécurité : vérification locale impossible → on demande au serveur.
  if (!uid && claimsError) uid = (await supabase.auth.getUser()).data.user?.id ?? null;
  const user = uid ? { id: uid } : null;

  // Accès payé : mémo signé valable 10 min, sinon question à la base.
  let access: Access = null;
  let rememberAccess: string | null = null;
  if (user && !isPublic && !skipAccess) {
    // Sur /acces (écran de blocage), on ne se fie jamais au mémo : un accès
    // retiré depuis moins de 10 min renvoyait vers le tableau de bord, qui
    // renvoyait ici → boucle de redirections. On redemande à la base.
    const memo =
      path === '/acces' ? null : await accessCookieSpace(request.cookies.get(ACCESS_COOKIE)?.value, user.id);
    if (memo) {
      access = { active: true, space: memo };
    } else {
      // get_my_space = accès complet (get_my_access) OU, à défaut, formation seule.
      // Si cet appel échoue, on retombe sur l'accès complet seul (rien ne s'ouvre à tort).
      const sp = await supabase.rpc('get_my_space');
      access = sp.error ? ((await supabase.rpc('get_my_access')).data as Access) : (sp.data as Access);
      if (access?.active === true) {
        const exp = String(Date.now() + ACCESS_TTL_MS);
        const scope = access.space === 'formation' ? 'c' : 'f';
        const sig = await hmac(`${user.id}.${exp}.${scope}`);
        if (sig) rememberAccess = `${user.id}.${exp}.${scope}.${sig}`;
      }
    }
  }

  // Page publique (page de vente) : accessible sans compte, aucune vérif d'accès.
  if (isPublic && !isAuthPage) {
    return response;
  }

  // Non connecté → tout renvoie vers la connexion (sauf les pages d'auth).
  // On mémorise la page visée (?next=…) pour y revenir après connexion
  // (ex. lien partagé vers une publication : /post/xyz).
  if (!user && !isAuthPage) {
    const url = request.nextUrl.clone();
    // Navigateur d'un élève « formation seule » → sa propre page de connexion.
    url.pathname = request.cookies.get(SPACE_COOKIE)?.value === 'formation' ? FORMATION_LOGIN : '/connexion';
    url.search = '';
    if (path !== '/' && path !== '/tableau-de-bord') url.searchParams.set('next', path);
    return NextResponse.redirect(url);
  }

  // Déjà connecté → pas la peine de revoir connexion/inscription
  // Exception : /mes-cours ouvert par un compte déjà connecté → un admin y
  // bascule en APERÇU de l'espace « formation seule » (la route vérifie le
  // rôle ; un élève est simplement renvoyé à son tableau de bord).
  if (user && isAuthPage) {
    const url = request.nextUrl.clone();
    url.search = '';
    url.pathname = path === FORMATION_LOGIN || path.startsWith(FORMATION_LOGIN + '/') ? PREVIEW_ON : '/tableau-de-bord';
    return NextResponse.redirect(url);
  }

  // Compte « formation seule » : uniquement les cours, le tableau de bord,
  // l'objectif, le Super Coach, AI Post Maker et les opportunités. Toute autre
  // page (lives, suivi, communauté, coachs, admin…) renvoie au tableau de bord
  // AVANT tout rendu : rien de l'accompagnement n'est calculé ni exposé.
  const formationOnly = !!user && access?.active === true && access.space === 'formation';
  // Aperçu admin : même liste blanche qu'un vrai acheteur (admin compris),
  // pour voir la plateforme exactement comme lui. « Quitter l'aperçu » = route API.
  const preview = !!user && access?.active === true && request.cookies.get(PREVIEW_COOKIE)?.value === 'formation';
  if ((formationOnly || preview) && !isAuthPage && path !== '/acces' && !skipAccess && !isFormationPath(path)) {
    const url = request.nextUrl.clone();
    url.pathname = '/tableau-de-bord';
    url.search = '';
    return NextResponse.redirect(url);
  }

  // Espace admin réservé aux administrateurs (rôle mémorisé 10 min, signé)
  let rememberRole: string | null = null;
  if (user && path.startsWith('/admin')) {
    let prof: { is_admin: boolean; is_super_admin: boolean } | null = null;
    const roleCookie = request.cookies.get(ROLE_COOKIE)?.value;
    if (roleCookie) {
      const [id, exp, flags, sig] = roleCookie.split('.');
      if (id === user.id && Number(exp) > Date.now() && sig && sig === (await hmac(`${id}.${exp}.${flags}`))) {
        prof = { is_admin: flags.includes('a'), is_super_admin: flags.includes('s') };
      }
    }
    if (!prof) {
      const { data } = await supabase
        .from('profiles')
        .select('is_admin, is_super_admin')
        .eq('id', user.id)
        .maybeSingle();
      prof = data ? { is_admin: !!data.is_admin, is_super_admin: !!data.is_super_admin } : null;
      if (prof?.is_admin) {
        const exp = String(Date.now() + ACCESS_TTL_MS);
        const flags = 'a' + (prof.is_super_admin ? 's' : '');
        const sig = await hmac(`${user.id}.${exp}.${flags}`);
        if (sig) rememberRole = `${user.id}.${exp}.${flags}.${sig}`;
      }
    }
    if (!prof?.is_admin) {
      const url = request.nextUrl.clone();
      url.pathname = '/tableau-de-bord';
      return NextResponse.redirect(url);
    }
    // Espaces réservés au super admin : paiements (CA) et Bible de lancement
    if ((path.startsWith('/admin/paiements') || path.startsWith('/admin/lancement') || path.startsWith('/admin/profils') || path.startsWith('/admin/avis')) && !prof?.is_super_admin) {
      const url = request.nextUrl.clone();
      url.pathname = '/admin';
      return NextResponse.redirect(url);
    }
  }

  // Garde-fou paiement : sans accès actif (achat, autorisation manuelle ou
  // admin), on redirige vers /acces AVANT tout rendu de page — aucune donnée
  // (URLs vidéo signées…) n'est donc calculée ni exposée pour un compte bloqué.
  if (user && !isAuthPage && path !== '/acces' && !skipAccess) {
    const active = access?.active === true;
    if (!active) {
      const url = request.nextUrl.clone();
      url.pathname = '/acces';
      return NextResponse.redirect(url);
    }
  }

  // Compte redevenu actif : /acces renvoie vers l'application
  if (user && path === '/acces') {
    if (access?.active === true) {
      const url = request.nextUrl.clone();
      url.pathname = '/tableau-de-bord';
      return NextResponse.redirect(url);
    }
  }

  if (rememberRole) {
    response.cookies.set(ROLE_COOKIE, rememberRole, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/admin',
      maxAge: ACCESS_TTL_MS / 1000,
    });
  }
  if (rememberAccess) {
    response.cookies.set(ACCESS_COOKIE, rememberAccess, {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: ACCESS_TTL_MS / 1000,
    });
  }
  // Accès constaté inactif : on efface le mémo « accès actif » encore en place.
  if (user && path === '/acces' && access?.active !== true && request.cookies.get(ACCESS_COOKIE)) {
    response.cookies.delete(ACCESS_COOKIE);
  }
  // Mémo de l'espace (pour renvoyer vers la bonne page de connexion plus tard).
  const spaceMemo = request.cookies.get(SPACE_COOKIE)?.value;
  if (formationOnly && spaceMemo !== 'formation') {
    response.cookies.set(SPACE_COOKIE, 'formation', {
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 365,
    });
  } else if (!formationOnly && access?.active === true && spaceMemo) {
    response.cookies.delete(SPACE_COOKIE); // passé à l'accompagnement complet
  }
  return response;
}

export const config = {
  matcher: [
    // Tout sauf les assets statiques et l'icône (images + audio/vidéo publics)
    '/((?!_next/static|_next/image|favicon.ico|icon.svg|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|m4a|mp3|wav|ogg|aac|mp4)$).*)',
  ],
};
