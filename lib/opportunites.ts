// Collecte automatique des « Opportunités de missions hors plateforme ».
// Côté serveur uniquement : récupère les missions publiées sur d'autres sites,
// les fait trier/résumer en français par Claude, les enregistre, puis revérifie
// celles déjà en base pour retirer les missions fermées.
import Anthropic from '@anthropic-ai/sdk';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { CATEGORY_KEYS, type CategoryKey } from '@/lib/opportunites-meta';

const UA = 'Mozilla/5.0 (compatible; EcoleDesFreelancesBot/1.0; +https://www.lecoledesfreelances.com)';
const EUR_FCFA = 655.957; // parité fixe
const USD_FCFA = 570; // approximatif (affiché avec « ≈ »)
const DAY = 24 * 60 * 60 * 1000;

type Candidate = {
  key: string;
  source: 'codeur' | 'freelancer' | 'remotive';
  external_id: string;
  url: string;
  title: string;
  description: string;
  hint: string; // catégories / tags d'origine, pour aider le tri
  language: string;
  budget: string | null;
  budget_fcfa: string | null;
  bids_count: number | null;
  published_at: string;
};

type Analysis = {
  key: string;
  garder: boolean;
  categorie: CategoryKey;
  titre: string;
  resume: string;
  competences: string[];
  niveau: 'debutant' | 'intermediaire' | 'confirme';
};

/* ───────────────────────── utilitaires ───────────────────────── */

function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function stripHtml(s: string): string {
  return decode(s).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function tag(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : '';
}

async function get(url: string, timeoutMs = 15000): Promise<Response> {
  return fetch(url, {
    headers: { 'User-Agent': UA, Accept: '*/*' },
    cache: 'no-store',
    signal: AbortSignal.timeout(timeoutMs),
  });
}

const fcfa = (n: number) => `${(Math.round(n / 1000) * 1000).toLocaleString('fr-FR').replace(/ | /g, ' ')}`;

/** « 500 € à 1 000 € » → « ≈ 328 000 à 656 000 FCFA » */
function eurToFcfa(budget: string): string | null {
  if (!/€/.test(budget)) return null;
  const out = budget
    .replace(/(\d[\d\s  ]*)\s*€/g, (_, n: string) => fcfa(Number(n.replace(/\D/g, '')) * EUR_FCFA))
    .trim();
  return `≈ ${out.charAt(0).toLowerCase() + out.slice(1)} FCFA`;
}

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    })
  );
  return out;
}

/* ───────────────────────── sources ───────────────────────── */

/** Codeur.com (France) : flux RSS de tous les projets, ~35 par page, ~1 page par jour. */
async function fromCodeur(pages: number): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (let p = 1; p <= pages; p++) {
    const r = await get(`https://www.codeur.com/projects.rss${p > 1 ? `?page=${p}` : ''}`);
    if (!r.ok) break;
    const xml = await r.text();
    const items = xml.split('<item>').slice(1);
    if (!items.length) break;
    for (const it of items) {
      const id = stripHtml(tag(it, 'guid'));
      const title = stripHtml(tag(it, 'title'));
      const raw = decode(tag(it, 'description'));
      if (!id || !title) continue;
      if (/masquer son projet|confidentiel/i.test(raw + title)) continue; // projets réservés aux abonnés
      const head = raw.match(/Budget\s*:\s*([^<]*?)\s*-\s*Catégories\s*:\s*([^<]*)</i);
      const budget = head?.[1]?.trim() || null;
      const paras = raw.split(/<\/p>/i).map(stripHtml).filter(Boolean);
      const description = (paras[1] ?? '').replace(/\s*…\s*$/, '…');
      out.push({
        key: `codeur:${id}`,
        source: 'codeur',
        external_id: id,
        url: stripHtml(tag(it, 'link')),
        title,
        description,
        hint: head?.[2]?.trim() ?? '',
        language: 'fr',
        budget,
        budget_fcfa: budget ? eurToFcfa(budget) : null,
        bids_count: null,
        published_at: new Date(stripHtml(tag(it, 'pubDate')) || Date.now()).toISOString(),
      });
    }
  }
  return out;
}

const FREELANCER_QUERIES = [
  'copywriting', 'content writing', 'article writing', 'rédaction', 'blog writing', 'product description', 'sales copy', 'ghostwriting', 'translation french',
  'wordpress website', 'landing page', 'shopify store', 'site web',
  'logo design', 'graphic design', 'canva', 'flyer design', 'thumbnail design', 'presentation design', 'instagram post design',
  'video editing', 'ai video', 'youtube video', 'montage vidéo', 'ugc video', 'reels editing',
  'social media manager', 'instagram content', 'facebook ads', 'email marketing',
];

type FlProject = {
  id: number;
  title: string;
  seo_url: string;
  status: string;
  frontend_project_status?: string;
  description?: string;
  preview_description?: string;
  time_submitted: number;
  type: string;
  language?: string;
  nonpublic?: boolean;
  currency?: { code: string; exchange_rate: number };
  budget?: { minimum?: number; maximum?: number };
  bid_stats?: { bid_count?: number };
  jobs?: { name: string }[];
};

/** Freelancer.com : API publique des projets ouverts, une recherche par type de mission. */
async function fromFreelancer(): Promise<Candidate[]> {
  const seen = new Map<number, Candidate>();
  await pool(FREELANCER_QUERIES, 4, async (q) => {
    try {
      const r = await get(
        `https://www.freelancer.com/api/projects/0.1/projects/active/?query=${encodeURIComponent(q)}&limit=40&full_description=true&job_details=true&sort_field=time_updated`
      );
      if (!r.ok) return;
      const projects = ((await r.json())?.result?.projects ?? []) as FlProject[];
      for (const p of projects) {
        if (seen.has(p.id) || p.nonpublic || p.status !== 'active') continue;
        if (p.language && !['en', 'fr'].includes(p.language)) continue;
        if (Date.now() - p.time_submitted * 1000 > 5 * DAY) continue;
        const bids = p.bid_stats?.bid_count ?? 0;
        if (bids > 60) continue; // trop de concurrence
        const rate = p.currency?.exchange_rate ?? 1;
        const max = p.budget?.maximum ?? p.budget?.minimum ?? 0;
        if (max * rate < 30) continue; // budget dérisoire
        const hourly = p.type === 'hourly';
        const code = p.currency?.code ?? 'USD';
        const min = p.budget?.minimum;
        const fmt = (n: number) => Math.round(n).toLocaleString('fr-FR').replace(/ | /g, ' ');
        const budget = `${min && min !== max ? `${fmt(min)} à ` : ''}${fmt(max)} ${code}${hourly ? ' / heure' : ''}`;
        const fc = (n: number) => fcfa(n * rate * USD_FCFA);
        const budget_fcfa = `≈ ${min && min !== max ? `${fc(min)} à ` : ''}${fc(max)} FCFA${hourly ? ' / heure' : ''}`;
        seen.set(p.id, {
          key: `freelancer:${p.id}`,
          source: 'freelancer',
          external_id: String(p.id),
          url: `https://www.freelancer.com/projects/${p.seo_url}`,
          title: p.title,
          description: (p.description || p.preview_description || '').replace(/\s+/g, ' ').slice(0, 1200),
          hint: (p.jobs ?? []).map((j) => j.name).join(', '),
          language: p.language === 'fr' ? 'fr' : 'en',
          budget,
          budget_fcfa,
          bids_count: bids,
          published_at: new Date(p.time_submitted * 1000).toISOString(),
        });
      }
    } catch {
      /* une recherche en échec n'arrête pas les autres */
    }
  });
  return [...seen.values()];
}

/** Remotive : missions freelance / contrat ouvertes au monde entier. */
async function fromRemotive(): Promise<Candidate[]> {
  const out: Candidate[] = [];
  const r = await get('https://remotive.com/api/remote-jobs');
  if (!r.ok) return out;
  const jobs = ((await r.json())?.jobs ?? []) as {
    id: number; url: string; title: string; category: string; job_type: string;
    publication_date: string; candidate_required_location: string; salary: string; description: string; tags?: string[];
  }[];
  for (const j of jobs) {
    if (!['freelance', 'contract'].includes(j.job_type)) continue;
    if (!/worldwide|anywhere|africa|afrique|emea|france|french|francophone/i.test(j.candidate_required_location ?? '')) continue;
    out.push({
      key: `remotive:${j.id}`,
      source: 'remotive',
      external_id: String(j.id),
      url: j.url,
      title: j.title,
      description: stripHtml(j.description ?? '').slice(0, 1200),
      hint: [j.category, ...(j.tags ?? [])].join(', '),
      language: 'en',
      budget: j.salary?.trim() || null,
      budget_fcfa: null,
      bids_count: null,
      published_at: new Date(j.publication_date + (j.publication_date.endsWith('Z') ? '' : 'Z')).toISOString(),
    });
  }
  return out;
}

/* ───────────────────────── tri + résumé par Claude ───────────────────────── */

const SYSTEM = `Tu tries des offres de missions freelance pour les élèves de L'École des Freelances (Afrique francophone).
Les élèves sont des freelances débutants à intermédiaires formés aux outils IA et no-code. Leurs métiers : copywriting et rédaction, création de sites web (WordPress, Wix, Shopify, no-code, landing pages), création de visuels (logos, flyers, Canva, design graphique, images IA), création et montage de vidéos (dont vidéos IA), gestion des réseaux sociaux, marketing digital et publicité, et autres petites missions faisables à distance (traduction FR/EN, assistance virtuelle, transcription, prospection).

Pour chaque offre :
- garder : true seulement si c'est une vraie mission faisable à distance par ces élèves. false pour : arnaques ou offres douteuses (paiement pour postuler, « gagnez X $ par tâche », faux avis, crypto louche), contenu adulte, triche scolaire, offres d'emploi salarié réservées à un pays, développement logiciel lourd (applications mobiles natives, back-end complexe, IA/ML, blockchain), métiers sans rapport (BTP, comptabilité, juridique, ingénierie), offres vides ou incompréhensibles.
- categorie : copywriting, site_web, visuels, video, reseaux_sociaux, marketing ou autres.
- titre : titre court et clair en français (traduis si besoin), 70 caractères maximum, sans majuscules partout.
- resume : 1 à 2 phrases simples en français qui disent ce que le client veut concrètement. Pas de jargon, pas de markdown, pas d'astérisque, n'invente rien.
- competences : 2 à 4 compétences ou outils utiles, en français, très courts (ex. « WordPress », « Canva », « Montage vidéo »).
- niveau : debutant, intermediaire ou confirme.
Renvoie une entrée par offre, avec la même clé « key ».`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['items'],
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'garder', 'categorie', 'titre', 'resume', 'competences', 'niveau'],
        properties: {
          key: { type: 'string' },
          garder: { type: 'boolean' },
          categorie: { type: 'string', enum: CATEGORY_KEYS },
          titre: { type: 'string' },
          resume: { type: 'string' },
          competences: { type: 'array', items: { type: 'string' } },
          niveau: { type: 'string', enum: ['debutant', 'intermediaire', 'confirme'] },
        },
      },
    },
  },
} as const;

async function analyse(client: Anthropic, batch: Candidate[]): Promise<Analysis[]> {
  const corpus = batch
    .map(
      (c) =>
        `<offre key="${c.key}">\nTitre : ${c.title}\nCatégories d'origine : ${c.hint || '—'}\nBudget : ${c.budget ?? '—'}\nDescription : ${c.description || '—'}\n</offre>`
    )
    .join('\n\n');
  const res = await client.beta.messages.create({
    model: process.env.OPPORTUNITES_AI_MODEL || 'claude-opus-5-5',
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: [{ model: 'claude-opus-4-8' }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA as unknown as Record<string, unknown> } },
    system: SYSTEM,
    messages: [{ role: 'user', content: `Voici ${batch.length} offres à trier :\n\n${corpus}` }],
  });
  if (res.stop_reason === 'refusal') return [];
  const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  try {
    const parsed = JSON.parse(text) as { items?: Analysis[] };
    return (parsed.items ?? []).filter((a) => batch.some((c) => c.key === a.key));
  } catch {
    return [];
  }
}

/* ───────────────────────── vérification des missions en base ───────────────────────── */

type ToCheck = { id: number; source: string; external_id: string; url: string };
type Checked = { id: number; open: boolean; reason?: string; bids_count?: number };

async function checkFreelancer(list: ToCheck[]): Promise<Checked[]> {
  const out: Checked[] = [];
  for (let i = 0; i < list.length; i += 40) {
    const chunk = list.slice(i, i + 40);
    try {
      const qs = chunk.map((c) => `projects[]=${encodeURIComponent(c.external_id)}`).join('&');
      const r = await get(`https://www.freelancer.com/api/projects/0.1/projects/?${qs}`);
      if (!r.ok) continue;
      const projects = ((await r.json())?.result?.projects ?? []) as FlProject[];
      const byId = new Map(projects.map((p) => [String(p.id), p]));
      for (const c of chunk) {
        const p = byId.get(c.external_id);
        if (!p) out.push({ id: c.id, open: false, reason: 'supprimée' });
        else if (p.status !== 'active' || (p.frontend_project_status && p.frontend_project_status !== 'open'))
          out.push({ id: c.id, open: false, reason: p.frontend_project_status || p.status });
        else out.push({ id: c.id, open: true, bids_count: p.bid_stats?.bid_count });
      }
    } catch {
      /* réessayé au prochain passage */
    }
  }
  return out;
}

async function checkPage(c: ToCheck): Promise<Checked | null> {
  try {
    const r = await get(c.url, 12000);
    if (r.status === 404 || r.status === 410) return { id: c.id, open: false, reason: 'page supprimée' };
    if (!r.ok) return null;
    if (c.source === 'codeur') {
      const html = await r.text();
      const st = html.match(/fa-circle"\s*\/>\s*<\/svg>\s*([^<]+?)\s*<\/span>/)?.[1]?.trim();
      if (st && !/^ouvert/i.test(st)) return { id: c.id, open: false, reason: st.toLowerCase() };
    }
    return { id: c.id, open: true };
  } catch {
    return null;
  }
}

/* ───────────────────────── passage complet ───────────────────────── */

export type RunStats = {
  sources: Record<string, number | string>;
  nouvelles_analysees: number;
  a_analyser: number;
  erreur?: string;
  ajoutees: number;
  rejetees: number;
  verifiees: number;
  fermees: number;
  menage: unknown;
  duree_s: number;
};

/**
 * Un passage : collecte → tri IA des nouveautés → enregistrement → revérification → ménage.
 * `deep` remonte plus loin dans l'historique (premier remplissage).
 */
export async function runOpportunites(opts: { deep?: boolean; budgetMs?: number } = {}): Promise<RunStats> {
  const t0 = Date.now();
  const deadline = t0 + (opts.budgetMs ?? 270_000);
  const secret = process.env.CHARIOW_GRANT_SECRET;
  const sb = createSupabaseClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false },
    // Vercel met en cache les lectures de la base : on l'interdit (sinon listes figées).
    global: { fetch: (url: RequestInfo | URL, opts?: RequestInit) => fetch(url, { ...opts, cache: 'no-store' }) },
  });

  // 1. Collecte
  const sources: RunStats['sources'] = {};
  const results = await Promise.allSettled([fromCodeur(opts.deep ? 8 : 3), fromFreelancer(), fromRemotive()]);
  const names = ['codeur', 'freelancer', 'remotive'];
  const all: Candidate[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') {
      sources[names[i]] = r.value.length;
      all.push(...r.value);
    } else sources[names[i]] = `erreur : ${String(r.reason).slice(0, 80)}`;
  });
  const unique = [...new Map(all.map((c) => [c.key, c])).values()];

  // 2. Ce qu'on connaît déjà (marqué « vu » au passage)
  const known = new Set<string>();
  for (let i = 0; i < unique.length; i += 500) {
    const { data } = await sb.rpc('opportunites_known', { p_secret: secret, p_keys: unique.slice(i, i + 500).map((c) => c.key) });
    for (const k of (data ?? []) as string[]) known.add(k);
  }
  const fresh = unique
    .filter((c) => !known.has(c.key))
    .sort((a, b) => b.published_at.localeCompare(a.published_at))
    .slice(0, opts.deep ? 400 : 250);

  // 3. Tri + résumé en français par lots de 20
  let analysees = 0;
  let ajoutees = 0;
  let rejetees = 0;
  let erreurIA: string | undefined;
  const key = process.env.ANTHROPIC_API_KEY;
  if (key && fresh.length) {
    const client = new Anthropic({ apiKey: key });
    const batches: Candidate[][] = [];
    for (let i = 0; i < fresh.length; i += 20) batches.push(fresh.slice(i, i + 20));
    await pool(batches, 4, async (batch) => {
      if (Date.now() > deadline - 70_000) return; // le reste sera repris au prochain passage
      let res: Analysis[] = [];
      try {
        res = await analyse(client, batch);
      } catch (e) {
        erreurIA ??= e instanceof Error ? e.message.slice(0, 200) : String(e);
        return;
      }
      const byKey = new Map(res.map((a) => [a.key, a]));
      const rows = batch
        .filter((c) => byKey.has(c.key))
        .map((c) => {
          const a = byKey.get(c.key)!;
          return {
            source: c.source,
            external_id: c.external_id,
            url: c.url,
            title: (a.titre || c.title).replace(/\*/g, '').slice(0, 140),
            summary: (a.resume || c.description).replace(/\*/g, '').slice(0, 400),
            category: a.categorie,
            skills: (a.competences ?? []).slice(0, 4).map((s) => s.slice(0, 30)),
            level: a.niveau,
            language: c.language,
            budget: c.budget,
            budget_fcfa: c.budget_fcfa,
            bids_count: c.bids_count,
            client_location: null,
            published_at: c.published_at,
            status: a.garder ? 'active' : 'rejected',
            closed_reason: a.garder ? null : 'hors sujet',
          };
        });
      analysees += rows.length;
      if (!rows.length) return;
      const { data, error } = await sb.rpc('opportunites_insert', { p_secret: secret, p_items: rows });
      if (error) erreurIA ??= `enregistrement : ${error.message}`;
      if (typeof data === 'number') {
        const kept = rows.filter((r) => r.status === 'active').length;
        ajoutees += kept;
        rejetees += rows.length - kept;
      }
    });
  }

  // 4. Revérification des missions déjà affichées
  let verifiees = 0;
  let fermees = 0;
  if (Date.now() < deadline - 30_000) {
    const { data: toCheck } = await sb.rpc('opportunites_to_check', { p_secret: secret, p_limit: opts.deep ? 300 : 200 });
    const list = (toCheck ?? []) as ToCheck[];
    const checked: Checked[] = [
      ...(await checkFreelancer(list.filter((c) => c.source === 'freelancer'))),
      ...((await pool(list.filter((c) => c.source !== 'freelancer'), 6, async (c) =>
        Date.now() < deadline - 10_000 ? checkPage(c) : null
      )).filter(Boolean) as Checked[]),
    ];
    if (checked.length) await sb.rpc('opportunites_set_checked', { p_secret: secret, p_items: checked });
    verifiees = checked.length;
    fermees = checked.filter((c) => !c.open).length;
  }

  // 5. Ménage (trop anciennes, vieilles expirées)
  const { data: menage } = await sb.rpc('opportunites_cleanup', { p_secret: secret });

  return {
    sources,
    nouvelles_analysees: analysees,
    a_analyser: fresh.length,
    erreur: key ? erreurIA : 'ANTHROPIC_API_KEY absente',
    ajoutees,
    rejetees,
    verifiees,
    fermees,
    menage,
    duree_s: Math.round((Date.now() - t0) / 1000),
  };
}
