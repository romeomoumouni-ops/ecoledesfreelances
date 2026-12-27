import { cache } from 'react';
import { cookies } from 'next/headers';
import { PREVIEW_COOKIE } from '@/lib/space';
import { createClient } from '@/lib/supabase/server';
import { prettyName } from '@/lib/format';
import { SUPABASE_JWKS } from '@/lib/supabase/jwks';

export type Profile = {
  id: string;
  email: string;
  full_name: string;
  handle: string;
  avatar_url: string | null;
  is_admin: boolean;
  is_super_admin: boolean;
  points: number;
  streak: number;
  courses_completed: number;
};

/**
 * Identité de l'utilisateur connecté, vérifiée SUR PLACE (signature du jeton
 * contrôlée avec la clé publique Supabase) : plus d'aller-retour vers le
 * serveur d'authentification à chaque page. Mémorisée pour toute la requête
 * (la coque et la page partagent le même résultat).
 */
export const getAuthUser = cache(async (): Promise<{ id: string; email: string | null } | null> => {
  const supabase = createClient();
  const { data, error } = await supabase.auth.getClaims(undefined, { keys: SUPABASE_JWKS });
  const c = data?.claims;
  if (!c?.sub) {
    // Filet de sécurité : vérification locale impossible → on demande au serveur.
    if (!error) return null;
    const { data: u } = await supabase.auth.getUser();
    return u.user ? { id: u.user.id, email: u.user.email ?? null } : null;
  }
  return { id: c.sub, email: (c.email as string | undefined) ?? null };
});

/** Profil de l'utilisateur connecté (ou null). Une seule lecture par requête. */
export const getCurrentProfile = cache(async (): Promise<Profile | null> => {
  const user = await getAuthUser();
  if (!user) return null;
  const supabase = createClient();

  const { data: p } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  // Sans nom renseigné, on met en forme le début de l'e-mail
  // (« esnard.ngoua » → « Esnard Ngoua ») au lieu de l'afficher brut.
  const name = p?.full_name || prettyName(user.email);
  return {
    id: user.id,
    email: user.email ?? '',
    full_name: name,
    handle: p?.handle ?? '@' + name.toLowerCase().replace(/\s+/g, ''),
    avatar_url: p?.avatar_url ?? null,
    is_admin: p?.is_admin ?? false,
    is_super_admin: p?.is_super_admin ?? false,
    points: p?.points ?? 0,
    streak: p?.streak ?? 0,
    courses_completed: p?.courses_completed ?? 0,
  };
});

/**
 * Espace du compte connecté : 'full' (programme avec accompagnement),
 * 'formation' (cours seuls, acheté sans accompagnement) ou null (aucun accès).
 * Une seule lecture par requête.
 */
export const getMySpace = cache(async (): Promise<'full' | 'formation' | null> => {
  const supabase = createClient();
  const sp = await supabase.rpc('get_my_space');
  // Filet de sécurité : si cet appel échoue, on retombe sur l'accès complet seul.
  const data = sp.error ? (await supabase.rpc('get_my_access')).data : sp.data;
  const a = (data ?? null) as { active?: boolean; space?: string } | null;
  if (a?.active !== true) return null;
  return a.space === 'formation' ? 'formation' : 'full';
});

/** Aperçu admin de l'espace « formation seule » activé sur ce navigateur ? */
export function isFormationPreview(): boolean {
  return cookies().get(PREVIEW_COOKIE)?.value === 'formation';
}

/** Clés des tâches d'objectif complétées par l'utilisateur connecté. */
export async function getMyTaskKeys(): Promise<string[]> {
  const user = await getAuthUser();
  if (!user) return [];
  const supabase = createClient();
  const { data } = await supabase.from('task_completions').select('task_key').eq('user_id', user.id);
  return (data ?? []).map((r) => r.task_key as string);
}

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

export function profileInitials(p: { full_name: string; email: string }) {
  return initialsOf(p.full_name || p.email || 'M');
}
