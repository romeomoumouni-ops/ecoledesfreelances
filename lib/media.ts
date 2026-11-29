import { createClient } from '@/lib/supabase/server';

// Durée de validité des URLs vidéo signées (7 jours) et marge de renouvellement
// (on re-signe quand il reste moins d'un jour). Une URL stable = le navigateur
// réutilise son cache d'une visite à l'autre au lieu de tout re-télécharger.
const SIGNED_TTL_SECONDS = 60 * 60 * 24 * 7;
const REFRESH_MARGIN_MS = 24 * 60 * 60 * 1000;

/**
 * Génère une URL signée (temporaire) pour un fichier du bucket privé course-media.
 * `path` = chemin de stockage (ex. videos/<cours>/<uuid>.mp4). Renvoie null si absent.
 */
export async function signMedia(
  path: string | null | undefined,
  expiresIn = 60 * 60 * 4
): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http')) return path; // déjà une URL complète (sécurité)
  const supabase = createClient();
  const { data } = await supabase.storage.from('course-media').createSignedUrl(path, expiresIn);
  return data?.signedUrl ?? null;
}

/**
 * Signe PLUSIEURS fichiers en UNE SEULE requête (createSignedUrls).
 * Indispensable pour les pages de cours : signer 49 chapitres un par un
 * faisait 49 allers-retours réseau (page très lente). Renvoie chemin -> URL ;
 * un chemin absent du stockage n'a simplement pas d'entrée.
 */
export async function signMediaMany(
  paths: (string | null | undefined)[],
  expiresIn = SIGNED_TTL_SECONDS
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const wanted = [...new Set(paths.filter((p): p is string => !!p && !p.startsWith('http')))];
  // URLs déjà complètes : on les renvoie telles quelles
  for (const p of paths) if (p && p.startsWith('http')) out.set(p, p);
  if (!wanted.length) return out;

  const supabase = createClient();

  // 1) URLs déjà en cache et encore valables un bon moment : on RÉUTILISE la
  //    même URL -> le navigateur retrouve la vidéo dans son cache (instantané).
  const freshUntil = new Date(Date.now() + REFRESH_MARGIN_MS).toISOString();
  const { data: cached } = await supabase
    .from('media_url_cache')
    .select('path, url')
    .in('path', wanted)
    .gt('expires_at', freshUntil);
  for (const row of cached ?? []) out.set(row.path as string, row.url as string);

  // 2) Ce qui manque (ou expire bientôt) : on signe en UNE requête
  const toSign = wanted.filter((p) => !out.has(p));
  if (!toSign.length) return out;

  const { data } = await supabase.storage.from('course-media').createSignedUrls(toSign, expiresIn);
  const rows: { path: string; url: string; expires_at: string; updated_at: string }[] = [];
  const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();
  const now = new Date().toISOString();
  for (const item of data ?? []) {
    if (item?.path && item?.signedUrl && !item.error) {
      out.set(item.path, item.signedUrl);
      rows.push({ path: item.path, url: item.signedUrl, expires_at: expiresAt, updated_at: now });
    }
  }
  // 3) Mémorisation pour les prochaines visites (et pour les autres élèves)
  if (rows.length) await supabase.from('media_url_cache').upsert(rows, { onConflict: 'path' });

  return out;
}

/**
 * Miniatures de cours : URL signée ET redimensionnée par Supabase (render/image,
 * WebP automatique), au lieu des PNG d'origine de ~2 Mo chacun. L'URL est
 * mémorisée 7 jours (media_url_cache, clé `<chemin>#w<largeur>`) : elle reste
 * identique d'une visite à l'autre, donc le navigateur la garde en cache.
 */
export async function signThumbs(
  paths: (string | null | undefined)[],
  width = 800
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const p of paths) if (p && p.startsWith('http')) out.set(p, p);
  const wanted = [...new Set(paths.filter((p): p is string => !!p && !p.startsWith('http')))];
  if (!wanted.length) return out;

  const supabase = createClient();
  const key = (p: string) => `${p}#w${width}`;
  const freshUntil = new Date(Date.now() + REFRESH_MARGIN_MS).toISOString();
  const { data: cached } = await supabase
    .from('media_url_cache')
    .select('path, url')
    .in('path', wanted.map(key))
    .gt('expires_at', freshUntil);
  const byKey = new Map((cached ?? []).map((r) => [r.path as string, r.url as string]));
  for (const p of wanted) {
    const u = byKey.get(key(p));
    if (u) out.set(p, u);
  }

  const toSign = wanted.filter((p) => !out.has(p));
  if (!toSign.length) return out;
  const expiresAt = new Date(Date.now() + SIGNED_TTL_SECONDS * 1000).toISOString();
  const now = new Date().toISOString();
  const rows: { path: string; url: string; expires_at: string; updated_at: string }[] = [];
  await Promise.all(
    toSign.map(async (p) => {
      const { data } = await supabase.storage
        .from('course-media')
        .createSignedUrl(p, SIGNED_TTL_SECONDS, { transform: { width, quality: 70, resize: 'contain' } });
      if (data?.signedUrl) {
        out.set(p, data.signedUrl);
        rows.push({ path: key(p), url: data.signedUrl, expires_at: expiresAt, updated_at: now });
      }
    })
  );
  if (rows.length) await supabase.from('media_url_cache').upsert(rows, { onConflict: 'path' });
  return out;
}
